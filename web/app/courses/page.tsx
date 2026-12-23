import type { Metadata } from "next";
import { get, words } from "@/server/page";
import { CourseCard } from "@/ui/course-parts";
import { Empty } from "@/ui/parts";

export const generateMetadata = async (): Promise<Metadata> => ({ title: (await words()).t.courses.title, alternates: { canonical: "/courses" }, robots: { index: true, follow: true } });
export default async function Page() {
  const [{ cards, mine }, { t }] = await Promise.all([get("courses"), words()]);
  return (
    <main id="main" className="wrap">
      <header className="page-head"><h1>{t.courses.title}</h1><p className="lede">{t.courses.lede}</p></header>
      {cards.length ? <ul className="grid">{cards.map((card, i) => <li key={card.id}><CourseCard card={card} owned={mine.includes(card.id)} t={t} first={i < 2} /></li>)}</ul> : <Empty icon="book" title={t.courses.emptyTitle} body={t.courses.emptyBody} />}
    </main>
  );
}
