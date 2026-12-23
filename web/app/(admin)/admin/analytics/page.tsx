import { Name } from "@/ui/name";
import type { Metadata } from "next";
import { get, words } from "@/server/page";
import { adminText } from "@/text/admin";
import { fill } from "@/text/fill";
import { Meter, Panel } from "@/ui/admin/bits";
import { Trends } from "@/ui/admin/chart";
import { ReportHead, trendWords } from "@/ui/admin/tabs";
import { spent } from "@/ui/admin/when";
import { Go } from "@/ui/go";

export const generateMetadata = async (): Promise<Metadata> => ({ title: adminText((await words()).lang).reports.title });
export default async function Page() {
  const [data, { lang }] = await Promise.all([get("overview"), words()]);
  const all = adminText(lang);
  const t = all.reports;
  return (
    <main id="main" className="wrap">
      <ReportHead on="overview" t={all} />
      <div className="stack" style={{ gap: "1.25rem" }}>
        <Trends days={data.days} series={data.series} totals={data.totals} show={["active", "watchMinutes", "lectureViews", "downloads", "signups"]} lang={lang} t={trendWords(all)} dayForms={all.days} />
        <Panel id="courses" title={t.courses} beside={<span className="small faint">{t.month}</span>}>
          {data.courses.length === 0 ? <p className="muted small">{t.noCourses}</p> : (
            <><ul className="rows">{data.courses.map((x) => <li key={x.id}><Go className="metric-row" href={`/admin/analytics/courses/${x.id}`}><span className="metric-name"><Name>{x.title}</Name></span><span className="small faint">{fill(t.courseLine, { enrolled: x.enrolled, active: x.active, time: spent(x.watchSeconds, t), finished: x.finished })}</span><Meter percent={x.avgPercent} label={fill(t.average, { n: x.avgPercent })} /><span className="small num metric-value">{x.avgPercent}%</span></Go></li>)}</ul><p className="small faint">{t.barAbout}</p></>
          )}
        </Panel>
        <p className="small faint">{t.since}</p>
      </div>
    </main>
  );
}
