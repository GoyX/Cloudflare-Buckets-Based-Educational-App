import { Name } from "@/ui/name";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { get, words } from "@/server/page";
import { adminText } from "@/text/admin";
import { clock, fill } from "@/text/fill";
import { Head, Panel } from "@/ui/admin/bits";
import { Chart } from "@/ui/admin/chart";
import { placeLabels, spent } from "@/ui/admin/when";

export const generateMetadata = async (): Promise<Metadata> => ({ title: adminText((await words()).lang).reports.title });
export default async function Page({ params }: { params: Promise<{ courseId: string; lectureId: string }> }) {
  const [{ lang }, { courseId, lectureId }] = await Promise.all([words(), params]);
  const data = await get("lectureReport", courseId, lectureId);
  if (!data) notFound();
  const t = adminText(lang).reports;
  const labels = placeLabels(data.retention.length, data.duration);
  const words2 = { numbers: t.numbers, arrows: t.arrows };
  return (
    <main id="main" className="wrap">
      <Head title={<Name>{data.title}</Name>} up={[{ href: "/admin/analytics", label: t.title }, { href: `/admin/analytics/courses/${data.courseId}`, label: data.course }]}><p className="muted small"><Name>{data.chapter}</Name> · <span className="num">{clock(data.duration)}</span></p></Head>
      <div className="stack" style={{ gap: "1.25rem" }}>
        <section className="stats" aria-label={t.lectureSummary}>{[[t.viewers, data.viewers], [t.opens, data.views], [t.avg, `${data.avgPercent}%`], [t.completed, data.completed], [t.stats.watchSeconds, spent(data.watchSeconds, t)]].map(([label, value]) => <div className="stat" key={label}><p className="stat-label">{label}</p><p className="stat-value">{value}</p></div>)}</section>
        {!data.viewers ? <div className="panel"><p className="muted">{t.noViewers}</p></div> : (
          <>
            {(data.dropAt !== null || data.rewatchAt !== null) && (
              <Panel id="hard" title={t.hard}><ul className="rows">{data.dropAt !== null && <li><span>{t.dropAt} <b className="num">{clock(data.dropAt)}</b></span><span className="small faint">{fill(t.dropBy, { n: data.drop })}</span></li>}{data.rewatchAt !== null && <li><span>{t.againAt} <b className="num">{clock(data.rewatchAt)}</b></span><span className="small faint">{t.againWhy}</span></li>}</ul></Panel>
            )}
            <Panel id="stayed" title={t.stayed}><p className="small faint">{t.stayedAbout}</p><Chart values={data.retention} labels={labels} unit="%" title={t.measures.retention![1]} head={t.position} rtl={false} lang={lang} t={words2} /></Panel>
            <Panel id="plays" title={t.plays}><p className="small faint">{t.playsAbout}</p><Chart values={data.plays} labels={labels} unit="×" title={t.measures.plays![1]} head={t.position} rtl={false} lang={lang} t={words2} /></Panel>
          </>
        )}
      </div>
    </main>
  );
}
