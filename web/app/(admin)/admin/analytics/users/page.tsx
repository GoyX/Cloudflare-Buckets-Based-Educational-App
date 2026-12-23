import { Name } from "@/ui/name";
import type { Metadata } from "next";
import { get, words } from "@/server/page";
import { adminText } from "@/text/admin";
import { count, fill } from "@/text/fill";
import { Find, Pager, Panel } from "@/ui/admin/bits";
import { ReportHead } from "@/ui/admin/tabs";
import { date, number, spent } from "@/ui/admin/when";
import { Go } from "@/ui/go";

export const generateMetadata = async (): Promise<Metadata> => ({ title: adminText((await words()).lang).reports.people });
export default async function Page({ searchParams }: { searchParams: Promise<{ q?: string; page?: string }> }) {
  const [{ lang }, asked] = await Promise.all([words(), searchParams]);
  const q = typeof asked.q === "string" ? asked.q : "";
  const data = await get("studentList", q, asked.page);
  const all = adminText(lang);
  const t = all.reports;
  return (
    <main id="main" className="wrap">
      <ReportHead on="people" t={all} />
      <Panel id="people" title={<>{t.people} <span className="faint num">({number(data.total, lang)})</span></>} beside={<span className="small faint">{t.month}</span>}>
        <Find action="/admin/analytics/users" value={q} label={t.find} t={all} />
        <ul className="rows">{data.items.map((s) => <li key={s.email}><Go className="metric-row" href={`/admin/analytics/users/${s.number}`}><span className="metric-name"><Name>{s.name}</Name> <span className="faint small num">{s.number}</span></span><span className="small faint">{fill(t.personLine, { courses: count(s.courses, all.courseCount), days: count(s.activeDays, all.days), time: spent(s.watchSeconds, t) })}</span><span className="small faint metric-value">{s.last ? date(s.last, lang) : t.never}</span></Go></li>)}</ul>
        {data.items.length === 0 && <p className="muted small">{t.noMatch}</p>}
        <Pager page={data.page} more={data.page < data.pages} t={all} href={(n) => `/admin/analytics/users?${q ? `q=${encodeURIComponent(q)}&` : ""}page=${n}`} />
      </Panel>
    </main>
  );
}
