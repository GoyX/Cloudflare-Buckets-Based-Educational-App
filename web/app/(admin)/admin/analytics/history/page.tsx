import { Name } from "@/ui/name";
import type { Metadata } from "next";
import { get, words } from "@/server/page";
import { adminText } from "@/text/admin";
import { Find, Pager, Panel } from "@/ui/admin/bits";
import { ReportHead } from "@/ui/admin/tabs";
import { when } from "@/ui/admin/when";

export const generateMetadata = async (): Promise<Metadata> => ({ title: adminText((await words()).lang).reports.history });
export default async function Page({ searchParams }: { searchParams: Promise<{ q?: string; page?: string }> }) {
  const [{ lang }, asked] = await Promise.all([words(), searchParams]);
  const q = typeof asked.q === "string" ? asked.q : "";
  const all = adminText(lang);
  const t = all.reports;
  // "uploaded a file" is a search for what was done, too: the words are matched here, where the language is known.
  const actions = q.trim().length > 1 ? Object.entries(all.actions).filter(([, label]) => label.toLowerCase().includes(q.trim().toLowerCase())).map(([key]) => key) : [];
  const data = await get("history", q, actions, asked.page);
  return (
    <main id="main" className="wrap">
      <ReportHead on="history" t={all} />
      <Panel id="history" title={t.who}>
        <Find action="/admin/analytics/history" value={q} label={t.findHistory} t={all} />
        <ul className="rows">{data.items.map((a) => <li key={a.id}><div className="grow" style={{ minWidth: 0 }}><p><b><Name>{a.admin}</Name></b> {all.actions[a.action] ?? a.action}{a.target && <>: <Name className="metric-name">{a.target}</Name></>}</p><p className="small faint">{when(a.at, lang)}{a.course && a.course !== a.target && <> · <Name>{a.course}</Name></>}</p></div></li>)}</ul>
        {data.items.length === 0 && <p className="muted small">{t.noHistory}</p>}
        <Pager page={data.page} more={data.more} t={all} href={(n) => `/admin/analytics/history?${q ? `q=${encodeURIComponent(q)}&` : ""}page=${n}`} />
        <p className="small faint">{t.historyAbout}</p>
      </Panel>
    </main>
  );
}
