import { Name } from "@/ui/name";
import type { Metadata } from "next";
import { get, words } from "@/server/page";
import { adminText } from "@/text/admin";
import { fill } from "@/text/fill";
import { Act } from "@/ui/admin/act";
import { Badge, Head, Mail, Pager, Views } from "@/ui/admin/bits";
import { when } from "@/ui/admin/when";
import { Go } from "@/ui/go";
import { Empty } from "@/ui/parts";
import { answerPayment } from "../../actions";

export const generateMetadata = async (): Promise<Metadata> => ({ title: adminText((await words()).lang).payments.title });
export default async function Page({ searchParams }: { searchParams: Promise<{ show?: string; page?: string }> }) {
  const [{ lang }, { show, page }] = await Promise.all([words(), searchParams]);
  const done = show === "done";
  const data = await get("payments", done ? "done" : "waiting", page);
  const all = adminText(lang);
  const t = all.payments;
  return (
    <main id="main" className="wrap-narrow">
      <Head title={t.title} up={[{ href: "/dashboard", label: all.back }]}><p className="lede">{t.about}</p></Head>
      <Views label={t.filter} items={[{ href: "/admin/payments", label: t.waiting, count: data.waiting, on: !done }, { href: "/admin/payments?show=done", label: t.done, on: done }]} />
      {data.items.length === 0 ? <Empty icon="check-circle" title={done ? t.noneDone : t.none} /> : (
        <ul className="stack" style={{ gap: ".75rem" }}>
          {data.items.map((r) => (
            <li className="panel stack" key={r.id} style={{ gap: ".75rem" }}>
              <div className="between"><div style={{ minWidth: 0 }}><p style={{ fontWeight: 600 }}><Go className="link" href={`/admin/manage/${r.student.number}`}><Name>{r.student.name}</Name></Go> <span className="faint num small">#{r.student.number}</span></p><Mail>{r.student.email}</Mail></div>
                {r.status !== "waiting" && <Badge kind={r.status === "active" ? "ok" : "warn"}>{r.status === "active" ? t.active : t.declined}</Badge>}</div>
              <div className="between"><p><Name>{r.course.title}</Name></p><span className="price num">{fill(all.currency, { n: r.course.price })}</span></div>
              <p className="small faint">{fill(t.asked, { at: when(r.at, lang) })}{r.answeredAt && <> · <Name>{fill(t.by, { who: r.answeredBy, at: when(r.answeredAt, lang) })}</Name></>}</p>
              {r.status === "waiting" && <div className="cluster"><Act action={answerPayment} hidden={{ id: r.id, answer: "yes" }} className="btn btn-sm" icon="check">{t.activate}</Act><Act action={answerPayment} hidden={{ id: r.id, answer: "no" }} className="btn btn-sm btn-line">{t.decline}</Act></div>}
            </li>
          ))}
        </ul>
      )}
      <Pager page={data.page} more={data.more} t={all} href={(n) => `/admin/payments?${done ? "show=done&" : ""}page=${n}`} />
    </main>
  );
}
