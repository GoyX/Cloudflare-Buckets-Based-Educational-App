import { Name } from "@/ui/name";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { get, words } from "@/server/page";
import { adminText } from "@/text/admin";
import { Act, CopyText } from "@/ui/admin/act";
import { Badge, Head, Panel } from "@/ui/admin/bits";
import { when } from "@/ui/admin/when";
import { Go } from "@/ui/go";
import { deleteTicket, setTicket } from "../../../actions";

type Ticket = NonNullable<Awaited<ReturnType<typeof get<"ticket">>>>;
const LOG = (x: Ticket["browser"][number]) => `[${x.t}] [${x.l}] [${x.p}] ${x.m}`;
/** Everything as plain text, for whoever has to look into it. */
const reportOf = (x: Ticket, t: ReturnType<typeof adminText>["support"]) => [
  `${t.message} #${x.ref}`, x.at, `${t.sender}: ${x.number ? `${x.name} | ${x.number} | ${x.email}` : `${x.name || t.visitor} | ${x.contact}`}`, `${t.page}: ${x.page}`, `${t.issue}: ${x.issue}`, ...(x.from ? [`${t.from}: ${x.from}`] : []), "", x.message, "",
  `--- ${t.device} ---`, `IP: ${x.ip || "-"}`, `User-Agent: ${x.userAgent || "-"}`, ...x.context.map(([key, v]) => `${key}: ${v}`), "", `--- ${t.browserLog} ---`, ...x.browser.map(LOG), ...(x.server.length ? ["", `--- ${t.serverLog} ---`, ...x.server.map(LOG)] : []),
].join("\n");
export const generateMetadata = async (): Promise<Metadata> => ({ title: adminText((await words()).lang).support.message });
export default async function Page({ params }: { params: Promise<{ ticketId: string }> }) {
  const [{ lang }, { ticketId }] = await Promise.all([words(), params]);
  const x = await get("ticket", ticketId);
  if (!x) notFound();
  const all = adminText(lang);
  const t = all.support;
  const Log = ({ id, title, about, lines }: { id: string; title: string; about?: string; lines: Ticket["browser"] }) => (
    <Panel id={id} title={title} beside={<span className="badge num">{lines.length}</span>}>
      {about && <p className="small muted">{about}</p>}
      {lines.length === 0 ? <p className="muted small">{t.noLog}</p> : <div className="logbox" tabIndex={0} role="region" aria-label={title}>{lines.map((e, i) => <div key={i} className={`logline lv-${/^[a-z]+$/.test(e.l) ? e.l : "log"}`}><span className="lt">{e.t}</span> <b>{e.l}</b> <span className="lp">{e.p}</span> {e.m}</div>)}</div>}
    </Panel>
  );
  return (
    <main id="main" className="wrap-narrow">
      <Head title={<>{t.message} <span className="num">#{x.ref}</span></>} up={[{ href: "/admin/support", label: t.title }]} beside={<Badge kind={x.open ? "warn" : "ok"}>{x.open ? t.open : t.resolved}</Badge>}><p className="small faint">{when(x.at, lang)}</p></Head>
      <div className="stack">
        <Panel id="who" title={t.sender}><dl className="kv"><dt>{t.name}</dt><dd><Name>{x.name || t.visitor}</Name></dd>{x.number ? <><dt>{all.number}</dt><dd><Go className="link num" href={`/admin/manage/${x.number}`}>{x.number}</Go></dd><dt>{t.email}</dt><dd className="mono">{x.email}</dd></> : <><dt>{t.contact}</dt><dd className="mono">{x.contact}</dd><dt>{t.account}</dt><dd>{t.noAccount}</dd></>}</dl></Panel>
        <Panel id="issue" title={t.issue}><dl className="kv"><dt>{t.page}</dt><dd>{x.page}</dd><dt>{t.kind}</dt><dd>{x.issue}</dd>{x.from && <><dt>{t.from}</dt><dd className="mono">{x.from}</dd></>}</dl><hr className="divider" /><p style={{ whiteSpace: "pre-line" }} dir="auto" className="anywhere">{x.message}</p></Panel>
        <Panel id="device" title={t.device}><dl className="kv"><dt>IP</dt><dd className="mono">{x.ip || "-"}</dd><dt>{t.browser}</dt><dd className="mono">{x.userAgent || "-"}</dd>{x.context.map(([key, v]) => [<dt key={key}>{t.context[key] ?? key}</dt>, <dd key={`${key}-v`} className={typeof v === "string" ? "mono" : undefined}>{v === true ? t.yes : v === false ? t.no : v}</dd>])}</dl></Panel>
        <Log id="browser" title={t.browserLog} about={t.browserLogAbout} lines={x.browser} />
        {x.server.length > 0 && <Log id="server" title={t.serverLog} lines={x.server} />}
        <div className="cluster">
          <Act action={setTicket} hidden={{ id: x.id, action: x.open ? "resolve" : "reopen" }} className={x.open ? "btn" : "btn btn-line"} icon="check">{x.open ? t.resolve : t.reopen}</Act>
          <CopyText text={reportOf(x, t)} label={t.copyReport} done={all.copied} />
          <Act action={deleteTicket} sure={t.deleteSure} hidden={{ id: x.id }} className="btn btn-danger" icon="trash">{t.delete}</Act>
        </div>
      </div>
    </main>
  );
}
