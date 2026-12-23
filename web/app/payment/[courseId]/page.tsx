import { Name } from "@/ui/name";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { iHavePaid } from "@/app/actions";
import { get, words } from "@/server/page";
import { CopyId } from "@/ui/copy";
import { Send } from "@/ui/form";
import { Go } from "@/ui/go";
import { Icon } from "@/ui/icon";
import { Cover, Notice } from "@/ui/parts";

type Props = { params: Promise<{ courseId: string }> };
const load = cache(async (id: string) => {
  await get("mustBeSignedIn");
  const found = (await get("payment", id)) ?? notFound();
  return "redirect" in found ? redirect(found.redirect!) : found;
});
export const generateMetadata = async ({ params }: Props): Promise<Metadata> => { await load((await params).courseId); return { title: (await words()).t.payment.title }; };
export default async function Page({ params }: Props) {
  const [course, { t }] = await Promise.all([load((await params).courseId), words()]);
  const p = t.payment;
  const status = course.request?.status;
  return (
    <main id="main" className="wrap-narrow">
      <header className="page-head"><h1>{p.title}</h1></header>
      <div className="stack">
        <section className="mine" aria-label={p.course}><Cover name={course.cover} sizes="84px" /><div className="grow"><h2 style={{ fontSize: "1.0625rem", lineHeight: 1.5 }}><Name>{course.title}</Name></h2><span className="price" style={{ marginTop: ".25rem" }}>${course.price}</span></div></section>
        {status === "waiting" && <Notice kind="ok">{p.waiting}</Notice>}
        {status === "declined" && <Notice kind="error" role="status">{p.declined}</Notice>}
        <section className="panel stack" aria-labelledby="how-title">
          <h2 id="how-title" className="panel-title">{p.steps}</h2>
          <ol className="steps">
            <li><div><strong>{p.copyId}</strong>{course.studentId !== null && <div className="idrow" style={{ marginTop: ".375rem", flexWrap: "wrap" }}><CopyId big id={course.studentId} t={{ copy: t.account.copy, copied: t.account.copied }} /></div>}</div></li>
            <li><div><strong>{p.send}</strong><span className="muted">{p.sendBody}</span></div></li>
            <li><div><strong>{p.activated}</strong><span className="muted">{p.activatedBody}</span></div></li>
          </ol>
          <a href={course.telegram} target="_blank" rel="noopener noreferrer" className="btn btn-telegram btn-block"><Icon name="send" />{p.telegram}</a>
          {status !== "waiting" && <form action={iHavePaid} className="stack" style={{ gap: ".5rem" }}><input type="hidden" name="course" value={course.id} /><Send className="btn btn-quiet btn-block" icon="check">{p.paid}</Send><p className="hint" style={{ textAlign: "center" }}>{p.paidHint}</p></form>}
        </section>
        <p style={{ textAlign: "center" }}><Go href={`/course/${course.id}`} className="link small">{p.back}</Go></p>
      </div>
    </main>
  );
}
