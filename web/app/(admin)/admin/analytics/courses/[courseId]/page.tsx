import { Name } from "@/ui/name";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { get, words } from "@/server/page";
import { adminText } from "@/text/admin";
import { fill } from "@/text/fill";
import { Badge, Head, Meter, Panel } from "@/ui/admin/bits";
import { Trends } from "@/ui/admin/chart";
import { trendWords } from "@/ui/admin/tabs";
import { date, spent } from "@/ui/admin/when";
import { Go } from "@/ui/go";

export const generateMetadata = async (): Promise<Metadata> => ({ title: adminText((await words()).lang).reports.title });
export default async function Page({ params }: { params: Promise<{ courseId: string }> }) {
  const [{ lang }, { courseId }] = await Promise.all([words(), params]);
  const data = await get("courseReport", courseId);
  if (!data) notFound();
  const all = adminText(lang);
  const t = all.reports;
  return (
    <main id="main" className="wrap">
      <Head title={<Name>{data.title}</Name>} up={[{ href: "/admin/analytics", label: t.title }]} />
      <div className="stack" style={{ gap: "1.25rem" }}>
        <Panel id="funnel" title={t.progress} beside={<Badge kind="brand">{fill(t.average, { n: data.avgPercent })}</Badge>}>
          <ul className="bars">{(["enrolled", "started", "halfway", "finished"] as const).map((key) => <li key={key}><span>{t.funnel[key]}</span><Meter percent={data.enrolled ? Math.round((data[key] / data.enrolled) * 100) : 0} /><span className="num small">{data[key]}</span></li>)}</ul>
        </Panel>
        <Trends days={data.days} series={data.series} show={["watchMinutes", "lectureViews", "courseViews", "downloads", "active"]} lang={lang} t={trendWords(all)} dayForms={all.days} />
        <Panel id="lectures" title={t.lectures}>
          {data.lectures.length === 0 ? <p className="muted small">{t.noLectures}</p> : (
            <><ul className="rows">{data.lectures.map((l) => <li key={l.id}><Go className="metric-row" href={`/admin/analytics/courses/${data.id}/lectures/${l.id}`}><span className="metric-name"><Name>{l.title}</Name></span><span className="small faint"><Name>{fill(t.lectureLine, { chapter: l.chapter, viewers: l.viewers, completed: l.completed, time: spent(l.watchSeconds, t) })}</Name></span><Meter percent={l.avgPercent} label={fill(t.watched, { n: l.avgPercent })} /><span className="small num metric-value">{l.avgPercent}%</span></Go></li>)}</ul><p className="small faint">{t.lectureAbout}</p></>
          )}
        </Panel>
        <Panel id="files" title={t.files}>
          {data.files.length === 0 ? <p className="muted small">{t.noFiles}</p> : <ul className="rows">{data.files.map((f, i) => <li key={i}><div className="grow" style={{ minWidth: 0 }}><p className="metric-name"><Name>{f.title}</Name></p><p className="small faint">{fill(t.uploadedBy, { who: f.by || "—", at: date(f.at, lang) })}</p></div><span className="small">{fill(t.fileLine, { downloads: f.downloads, students: f.students })}</span></li>)}</ul>}
        </Panel>
      </div>
    </main>
  );
}
