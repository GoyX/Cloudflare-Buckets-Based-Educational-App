import type { AdminText } from "@/text/admin";
import { Go } from "../go";
import { Icon } from "../icon";
import { Head } from "./bits";

export const ReportHead = ({ on, t }: { on: "overview" | "people" | "history"; t: AdminText }) => (
  <>
    <Head title={t.reports.title} up={[{ href: "/dashboard", label: t.back }]} />
    <nav className="seg profile-tabs" aria-label={t.reports.sections}>
      <Go href="/admin/analytics" aria-current={on === "overview" ? "page" : undefined}><Icon name="chart" size="sm" />{t.reports.overview}</Go>
      <Go href="/admin/analytics/users" aria-current={on === "people" ? "page" : undefined}><Icon name="users" size="sm" />{t.reports.people}</Go>
      <Go href="/admin/analytics/history" aria-current={on === "history" ? "page" : undefined}><Icon name="clock" size="sm" />{t.reports.history}</Go>
    </nav>
  </>
);
/** The part of the words the chart needs in the browser. */
export const trendWords = ({ reports: r }: AdminText) => ({ span: r.span, summary: r.summary, dayByDay: r.dayByDay, what: r.what, numbers: r.numbers, arrows: r.arrows, day: r.day, noCompare: r.noCompare, compare: r.compare, under: r.under, hm: r.hm, m: r.m, stats: r.stats, measures: r.measures });
