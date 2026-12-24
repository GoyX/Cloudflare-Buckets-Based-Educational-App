import type { Metadata } from "next";
import { get, words } from "@/server/page";
import { adminText } from "@/text/admin";
import { fill } from "@/text/fill";
import { Act } from "@/ui/admin/act";
import { Badge, Find, Head, Mail, Meter, Pager, Panel, Views } from "@/ui/admin/bits";
import { when } from "@/ui/admin/when";
import { Go } from "@/ui/go";
import { Name } from "@/ui/name";
import { Empty, Notice } from "@/ui/parts";
import { importMails, mailAgain, verifyStudent } from "../../actions";

export const generateMetadata = async (): Promise<Metadata> => ({ title: adminText((await words()).lang).mail.title });
const GOOD = { delivered: "ok", bounced: "warn", failed: "warn", suppressed: "warn", complained: "warn" } as Record<string, "ok" | "warn">;
export default async function Page({ searchParams }: { searchParams: Promise<Record<"show" | "q" | "campaign" | "page", string | undefined>> }) {
  const [{ lang }, asked] = await Promise.all([words(), searchParams]);
  const [show, q, campaign] = [asked.show, asked.q, asked.campaign].map((x) => (typeof x === "string" ? x : ""));
  const data = await get("mailsPage", show!, q!, campaign!, asked.page);
  const all = adminText(lang);
  const t = all.mail;
  const at = (view: string, page?: number) => `/admin/mail?${new URLSearchParams({ show: view, ...(q ? { q } : {}), ...(campaign ? { campaign } : {}), ...(page ? { page: String(page) } : {}) })}`;
  return (
    <main id="main" className="wrap">
      <Head title={t.title} up={[{ href: "/dashboard", label: all.back }]} beside={<Go href="/admin/mail/write" className="btn btn-sm btn-quiet">{t.write}</Go>}><p className="lede">{t.about}</p></Head>
      <div className="stack">
        {data.refused && <Notice kind="error"><span><strong>{t.refusedTitle}</strong> {data.backup ? t.refusedBackup : t.refusedAlone}</span></Notice>}
        <Panel id="domains" title={t.domains} beside={<Act action={importMails} className="btn btn-sm btn-line" icon="refresh">{t.fetch}</Act>}>
          {data.domains.length === 0 ? <p className="muted small">{t.noDomains}</p> : <ul className="rows">{data.domains.map((d) => <li key={d.name}><div className="grow" style={{ minWidth: 0 }}><p><bdi dir="ltr" className="anywhere">{d.name}</bdi></p><Meter percent={Math.round((d.delivered / d.all) * 100)} /><p className="small muted">{fill(t.domainLine, { delivered: d.delivered, all: d.all, missed: d.missed })}</p></div></li>)}</ul>}
          {!data.hook && <p className="small faint anywhere">{t.noHook}</p>}
        </Panel>
        <Find action="/admin/mail" value={q!} label={t.find} t={all} />
        <Views label={t.filter} items={(["missed", "waiting", "delivered", "all"] as const).map((view) => ({ href: at(view), label: t[view], count: view === "missed" ? data.missed : undefined, on: data.view === view }))} />
        {data.view === "missed" && <p className="muted small">{t.missedAbout}</p>}
        {data.items.length === 0 ? <Empty icon="mail" title={data.view === "missed" ? t.noneMissed : t.none} /> : (
          <ul className="stack" style={{ gap: ".75rem" }}>
            {data.items.map((m) => (
              <li className="panel stack" key={m.id} style={{ gap: ".625rem" }}>
                <div className="between">
                  <div style={{ minWidth: 0 }}>{m.user ? <p style={{ fontWeight: 600 }}><Name>{m.user.name}</Name>{m.user.number !== null && <> <span className="faint num small">#{m.user.number}</span></>}</p> : <p className="faint small">{t.noAccount}</p>}<Mail>{m.to}</Mail></div>
                  <div className="cluster" style={{ gap: ".375rem" }}>{m.user && <Badge kind={m.user.verified ? "ok" : undefined}>{m.user.verified ? t.confirmed : t.unconfirmed}</Badge>}<Badge kind={GOOD[m.status]}>{t.status[m.status]}</Badge></div>
                </div>
                <p className="small faint">{t.kinds[m.kind]} · {when(m.at, lang)}{m.times > 1 && <> · {fill(t.times, { n: m.times })}</>}{m.via === "gmail" && <> · {t.byGmail}</>}</p>
                {m.why && <p className="small">{t.why[m.why]}</p>}
                {m.detail && <details><summary className="small muted">{t.said}</summary><p className="small muted anywhere" dir="ltr">{m.detail}</p></details>}
                {m.user && m.user.number !== null && (
                  <div className="cluster">
                    {!m.user.verified && <Act action={verifyStudent} sure={fill(t.confirmSure, { to: m.to })} hidden={{ number: String(m.user.number) }} className="btn btn-sm" icon="check">{t.confirm}</Act>}
                    {(m.kind === "verify" ? !m.user.verified : m.kind === "reset" && m.user.verified) && !m.user.stopped && <Act action={mailAgain} hidden={{ id: m.id }} className="btn btn-sm btn-quiet" icon="send">{t.again}</Act>}
                    <Go href={`/admin/manage/${m.user.number}`} className="btn btn-sm btn-line">{t.open}</Go>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        <Pager page={data.page} more={data.more} t={all} href={(n) => at(data.view, n)} />
      </div>
    </main>
  );
}
