import { Name } from "@/ui/name";
import type { Metadata } from "next";
import { get, words } from "@/server/page";
import { adminText } from "@/text/admin";
import { fill } from "@/text/fill";
import { Act, Ask, Press } from "@/ui/admin/act";
import { Badge, Head, Panel } from "@/ui/admin/bits";
import { when } from "@/ui/admin/when";
import { block, unblock } from "../../actions";

export const generateMetadata = async (): Promise<Metadata> => ({ title: adminText((await words()).lang).security.title });
export default async function Page() {
  const [blocks, { lang }] = await Promise.all([get("blocks"), words()]);
  const all = adminText(lang);
  const t = all.security;
  return (
    <main id="main" className="wrap">
      <Head title={t.title} up={[{ href: "/dashboard", label: all.back }]}><p className="lede">{t.about}</p></Head>
      <div className="admin-cols">
        <Panel id="block" title={t.add}>
          <p className="muted small">{t.shared}</p>
          <Ask action={block} clear>
            <div className="field"><label htmlFor="blockType">{t.type}</label><select name="type" id="blockType" required className="select" defaultValue="device"><option value="device">{t.device}</option><option value="ip">{t.ip}</option></select></div>
            <div className="field"><label htmlFor="blockValue">{t.value}</label><input type="text" name="value" id="blockValue" required maxLength={100} className="input mono" dir="ltr" autoComplete="off" autoCapitalize="none" spellCheck={false} /></div>
            <div className="field"><label htmlFor="blockReason">{t.reason}</label><input type="text" name="reason" id="blockReason" maxLength={300} className="input" /></div>
            <Press className="btn btn-block" icon="ban">{t.block}</Press>
          </Ask>
        </Panel>
        <Panel id="blocks" title={t.list}>
          {blocks.length === 0 ? <p className="muted">{t.none}</p> : (
            <ul className="rows">{blocks.map((b) => <li key={b.id}><div className="grow" style={{ minWidth: 0 }}><div className="cluster" style={{ gap: ".5rem" }}><Badge kind={b.type === "ip" ? "brand" : undefined}>{b.type === "ip" ? "IP" : t.device}</Badge><bdi dir="ltr" className="mono small anywhere">{b.value}</bdi></div>{b.reason && <p className="small muted"><Name>{b.reason}</Name></p>}<p className="small faint">{when(b.at, lang)}</p></div><Act action={unblock} hidden={{ id: b.id }} className="btn btn-danger btn-sm" label={fill(t.unblockLabel, { value: b.value })}>{t.unblock}</Act></li>)}</ul>
          )}
        </Panel>
      </div>
    </main>
  );
}
