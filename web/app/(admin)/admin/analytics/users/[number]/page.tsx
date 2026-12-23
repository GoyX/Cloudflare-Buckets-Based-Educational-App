import { Name } from "@/ui/name";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { get, words } from "@/server/page";
import { adminText } from "@/text/admin";
import { fill } from "@/text/fill";
import { Badge, Head, Meter, Panel } from "@/ui/admin/bits";
import { Trends } from "@/ui/admin/chart";
import { trendWords } from "@/ui/admin/tabs";
import { date, device, spent, when } from "@/ui/admin/when";
import { Go } from "@/ui/go";
import { Icon } from "@/ui/icon";

export const generateMetadata = async (): Promise<Metadata> => ({ title: adminText((await words()).lang).reports.people });
export default async function Page({ params }: { params: Promise<{ number: string }> }) {
  const [{ lang }, { number }] = await Promise.all([words(), params]);
  const data = await get("studentRecord", number);
  if (!data) notFound();
  const all = adminText(lang);
  const t = all.record;
  const { account: a, activity } = data;
  const time = (seconds: number) => spent(seconds, all.reports);
  const List = <T,>({ items, none, children }: { items: T[]; none: string; children: (item: T, i: number) => ReactNode }) => (items.length ? <ul className="rows">{items.map((item, i) => <li key={i}>{children(item, i)}</li>)}</ul> : <p className="muted small">{none}</p>);
  return (
    <main id="main" className="wrap">
      <Head title={<Name>{a.name}</Name>} up={[{ href: "/admin/analytics/users", label: all.reports.people }]} />
      <div className="stack" style={{ gap: "1.25rem" }}>
        <div className="cluster">
          {data.superAdmin && <a className="btn btn-sm" href={`/admin/analytics/users/${a.number}/export`} download><Icon name="download" />{t.export}</a>}
          <Go className="btn btn-sm btn-line" href={`/admin/manage/${a.number}`}><Icon name="sliders" />{t.manage}</Go>
        </div>
        <Panel id="account" title={t.account}>
          <dl className="kv kv-tight">
            <dt>{all.number}</dt><dd className="num">{a.number}</dd><dt>{t.email}</dt><dd className="small"><bdi dir="ltr" className="anywhere">{a.email}</bdi></dd><dt>{t.emailState}</dt><dd>{a.verified ? t.verified : t.unverified}</dd><dt>{t.role}</dt><dd>{a.admin ? all.roles.admin : all.roles.student}</dd>
            <dt>{t.joined}</dt><dd>{date(a.joinedAt, lang)}</dd><dt>{t.devices}</dt><dd>{a.moreThanOneDevice ? t.many : t.one}</dd><dt>{t.push}</dt><dd>{a.pushDevices ? t.on : t.off}</dd><dt>{t.lastDay}</dt><dd>{activity.lastActiveDay ? date(activity.lastActiveDay, lang) : all.reports.never}</dd>
          </dl>
        </Panel>
        <section className="stats" aria-label={t.summary}>{[[t.activeDays, activity.activeDaysLast30], [t.watch, time(activity.watchSeconds)], [t.files, data.downloads.length]].map(([label, value]) => <div className="stat" key={label}><p className="stat-label">{label}</p><p className="stat-value">{value}</p></div>)}</section>
        <Trends days={activity.days} series={{ watchMinutes: activity.watchMinutes, lectureViews: activity.lectureViews, downloads: activity.downloads }} show={["watchMinutes", "lectureViews", "downloads"]} title={t.activity} lang={lang} t={trendWords(all)} dayForms={all.days} />
        <Panel id="progress" title={t.progress}>
          {data.courses.length === 0 && <p className="muted small">{t.noCourses}</p>}
          {data.courses.map((x, i) => (
            <details className="chapter" key={i}>
              <summary><span className="grow"><Name>{x.title}</Name> {!x.enrolled && <Badge kind="warn">{t.removed}</Badge>}</span><span className="num small faint">{x.percent}%</span><Icon name="chevron-down" /></summary>
              <ul className="rows chapter-files">{x.lectures.map((l, n) => <li key={n}><div className="metric-row"><span className="metric-name"><Name>{l.title}</Name></span><span className="small faint">{fill(t.lectureLine, { views: l.views, time: time(l.watchSeconds) })}{l.lastAt && ` · ${fill(t.lastAt, { at: when(l.lastAt, lang) })}`}{l.completedAt && ` · ${fill(t.completedAt, { at: date(l.completedAt, lang) })}`}</span><Meter percent={l.percent} label={fill(all.reports.watched, { n: l.percent })} /><span className="small num metric-value">{l.percent}%</span></div></li>)}</ul>
            </details>
          ))}
        </Panel>
        <Panel id="downloads" title={t.downloads}><List items={data.downloads} none={t.noDownloads}>{(d) => <><div className="grow" style={{ minWidth: 0 }}><p className="metric-name"><Name>{d.title}</Name></p><p className="small faint"><Name>{d.course}</Name> · {fill(t.lastAt, { at: when(d.lastAt, lang) })}</p></div><span className="small num">×{d.count}</span></>}</List></Panel>
        <Panel id="signins" title={t.signIns}>
          <h3 className="small muted">{t.open}</h3>
          <List items={data.sessions} none={t.none}>{(s) => <div><p className="small">{device(s.userAgent, t)} · <Name className="mono">{s.ip || "—"}</Name></p><p className="small faint">{fill(t.lastSeen, { at: when(s.lastSeenAt, lang) })}</p></div>}</List>
          <h3 className="small muted">{t.entries}</h3>
          <List items={data.signIns} none={t.noEntries}>{(s) => <><span className="small">{when(s.at, lang)}</span><span className="small faint">{device(s.userAgent, t)} · <Name className="mono">{s.ip || "—"}</Name></span></>}</List>
        </Panel>
        <Panel id="support" title={t.support}><List items={data.supportReports} none={t.noSupport}>{(x) => <><Go className="link grow" href={`/admin/support/${x.id}`}>{x.issue}</Go><span className="small faint">{x.status === "resolved" ? all.support.resolved : all.support.open} · {date(x.at, lang)}</span></>}</List></Panel>
        <Panel id="notices" title={t.notices}><List items={data.notifications} none={t.none}>{(n) => <><div className="grow" style={{ minWidth: 0 }}><p className="small">{t.kinds[n.kind] ?? n.kind}{n.about && <> · <Name>{n.about}</Name></>}</p><p className="small faint"><Name>{n.detail}</Name></p></div><span className="small faint">{n.readAt ? fill(t.read, { at: date(n.readAt, lang) }) : t.unread}</span></>}</List></Panel>
      </div>
    </main>
  );
}
