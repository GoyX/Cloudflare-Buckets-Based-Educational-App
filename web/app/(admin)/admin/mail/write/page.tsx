import type { Metadata } from "next";
import { get, words } from "@/server/page";
import { adminText } from "@/text/admin";
import { fill } from "@/text/fill";
import { Ask, Press } from "@/ui/admin/act";
import { Badge, Head, Pager, Panel } from "@/ui/admin/bits";
import { when } from "@/ui/admin/when";
import { Go } from "@/ui/go";
import { Icon } from "@/ui/icon";
import { Name } from "@/ui/name";
import { setMailPace } from "../../../actions";

export const generateMetadata = async (): Promise<Metadata> => ({ title: adminText((await words()).lang).campaign.title });
export default async function Page({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const [{ lang }, { page }] = await Promise.all([words(), searchParams]);
  const data = await get("campaigns", page);
  const all = adminText(lang);
  const t = all.campaign;
  return (
    <main id="main" className="wrap">
      <Head title={t.title} up={[{ href: "/dashboard", label: all.back }, { href: "/admin/mail", label: all.mail.title }]} beside={<Go href="/admin/mail/write/new" className="btn btn-sm"><Icon name="plus" />{t.new}</Go>}><p className="lede">{t.about}</p></Head>
      <div className="stack">
        {data.items.length === 0 ? <p className="muted">{t.none}</p> : (
          <ul className="list-rows">{data.items.map((m) => (
            <li key={m.id}><Go className="row-link" href={`/admin/mail/write/${m.id}`}><Icon name="mail" /><span className="grow" style={{ minWidth: 0 }}><strong><Name>{m.subject || t.untitled}</Name></strong><span className="small muted" style={{ display: "block" }}><Name>{fill(t.by, { who: m.by, at: when(m.at, lang) })}</Name></span>{m.status !== "draft" && <span className="small muted" style={{ display: "block" }}>{fill(t.line, { delivered: m.delivered, under: m.under, missed: m.missed, left: m.left })}</span>}</span><Badge kind={m.status === "done" ? "ok" : m.status === "paused" ? "warn" : m.status === "draft" || m.status === "stopped" ? undefined : "brand"}>{t.status[m.status]}</Badge></Go></li>
          ))}</ul>
        )}
        <Pager page={data.page} more={data.more} t={all} href={(n) => `/admin/mail/write?page=${n}`} />
        <Panel id="pace" title={t.pace} wide={false}>
          <p className="muted small">{t.paceAbout}</p>
          <Ask action={setMailPace}><div className="field"><label htmlFor="perDay">{t.paceLabel}</label><input type="number" id="perDay" name="perDay" className="input" min={1} max={50000} step={1} required inputMode="numeric" defaultValue={data.perDay} /></div><Press>{t.save}</Press></Ask>
        </Panel>
      </div>
    </main>
  );
}
