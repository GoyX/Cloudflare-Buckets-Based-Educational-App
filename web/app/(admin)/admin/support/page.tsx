import { Name } from "@/ui/name";
import type { Metadata } from "next";
import { get, words } from "@/server/page";
import { adminText } from "@/text/admin";
import { Badge, Head, Pager, Views } from "@/ui/admin/bits";
import { when } from "@/ui/admin/when";
import { Go } from "@/ui/go";
import { Empty, Notice } from "@/ui/parts";

export const generateMetadata = async (): Promise<Metadata> => ({ title: adminText((await words()).lang).support.title });
export default async function Page({ searchParams }: { searchParams: Promise<{ status?: string; page?: string; done?: string }> }) {
  const [{ lang }, { status, page, done }] = await Promise.all([words(), searchParams]);
  const data = await get("tickets", String(status ?? ""), page);
  const all = adminText(lang);
  const t = all.support;
  return (
    <main id="main" className="wrap-narrow">
      <Head title={t.title} up={[{ href: "/dashboard", label: all.back }]} />
      {done === "deleted" && <Notice kind="ok">{t.gone}</Notice>}
      <Views label={t.filter} items={[{ href: "/admin/support?status=open", label: t.open, count: data.open, on: data.filter === "open" }, { href: "/admin/support?status=resolved", label: t.resolved, count: data.resolved, on: data.filter === "resolved" }, { href: "/admin/support?status=all", label: t.all, on: data.filter === "all" }]} />
      {data.items.length === 0 ? <Empty icon="check-circle" title={data.filter === "open" ? t.noneOpen : t.none} /> : (
        <ul className="stack" style={{ gap: ".75rem" }}>{data.items.map((x) => (
          <li key={x.id}><Go className="ticket" href={`/admin/support/${x.id}`}>
            <div className="between"><strong className="truncate"><Name>{x.name || t.visitor}</Name>{x.number && <> <span className="faint num" style={{ fontWeight: 400 }}>#{x.number}</span></>}</strong><Badge kind={x.open ? "warn" : "ok"}>{x.open ? t.open : t.resolved}</Badge></div>
            <p className="small">{x.page}: <span className="muted">{x.issue}</span></p><p className="small muted clamp-2" dir="auto">{x.message}</p><p className="small faint">{when(x.at, lang)}</p>
          </Go></li>
        ))}</ul>
      )}
      <Pager page={data.page} more={data.more} t={all} href={(n) => `/admin/support?status=${data.filter}&page=${n}`} />
    </main>
  );
}
