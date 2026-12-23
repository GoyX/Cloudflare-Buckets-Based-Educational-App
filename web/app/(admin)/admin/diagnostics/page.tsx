import type { Metadata } from "next";
import { get, words } from "@/server/page";
import { adminText } from "@/text/admin";
import { fill } from "@/text/fill";
import { Badge, Head, Panel } from "@/ui/admin/bits";
import { when } from "@/ui/admin/when";
import { Icon } from "@/ui/icon";
import { Notice } from "@/ui/parts";

export const generateMetadata = async (): Promise<Metadata> => ({ title: adminText((await words()).lang).health.title });
type Try = { ms: number; ok: boolean };
export default async function Page() {
  const [data, { lang }] = await Promise.all([get("health"), words()]);
  const all = adminText(lang);
  const t = all.health;
  const head = <Head title={t.title} up={[{ href: "/dashboard", label: all.back }]}><p className="lede">{t.about}</p></Head>;
  if (!data) return <main id="main" className="wrap-narrow">{head}<Notice>{t.busy}</Notice></main>;
  const judge = (tries: Try[], slow: number) => { const times = tries.map((x) => x.ms).sort((a, b) => a - b); const typical = times[Math.floor(times.length / 2)]!; return { typical, worst: times.at(-1)!, state: tries.some((x) => !x.ok) ? ("bad" as const) : typical > slow ? ("slow" as const) : ("good" as const) }; };
  const parts = [{ id: "storage", title: t.storage, ...judge(data.storage, 300) }, { id: "database", title: t.database, ...judge(data.database, 200) }];
  const worst = parts.some((p) => p.state === "bad") ? "broken" : parts.some((p) => p.state === "slow") ? "someSlow" : "allGood";
  return (
    <main id="main" className="wrap-narrow">
      {head}
      <div className="stack">
        <Notice kind={worst === "broken" ? "error" : worst === "allGood" ? "ok" : undefined}>{t[worst]}</Notice>
        {parts.map((p) => <Panel key={p.id} id={p.id} title={p.title} beside={<Badge kind={p.state === "good" ? "ok" : "warn"}>{t[p.state]}</Badge>}><dl className="kv kv-tight"><dt>{t.typical}</dt><dd className="num">{fill(t.ms, { n: p.typical })}</dd><dt>{t.worst}</dt><dd className="num">{fill(t.ms, { n: p.worst })}</dd></dl></Panel>)}
        <Panel id="direct" title={t.direct}>{!data.direct ? <p className="muted small">{t.noDirect}</p> : !data.direct.allowed ? <Notice kind="error">{t.cors}</Notice> : <p className="num">{fill(t.ms, { n: data.direct.ms })}</p>}</Panel>
        <div className="between"><p className="small faint">{when(data.at, lang)}</p><a className="btn btn-sm btn-quiet" href="/admin/diagnostics"><Icon name="refresh" />{t.again}</a></div>
      </div>
    </main>
  );
}
