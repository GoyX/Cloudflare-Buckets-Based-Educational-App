import { Name } from "@/ui/name";
import type { Metadata } from "next";
import { env } from "@/server/core/env";
import { words } from "@/server/page";
import { count } from "@/text/fill";
import { load } from "./load";
import { Lecture } from "@/ui/course-parts";
import { Go } from "@/ui/go";
import { Icon } from "@/ui/icon";
import { Cover, FileList } from "@/ui/parts";

type Props = { params: Promise<{ courseId: string }> };
export const generateMetadata = async ({ params }: Props): Promise<Metadata> => {
  const course = await load((await params).courseId);
  const cover = course.cover ? `/uploads/${course.cover}` : "/icons/512.png";
  return { title: course.title, description: course.description.slice(0, 160), alternates: { canonical: `/course/${course.id}` }, robots: { index: true, follow: true }, openGraph: { title: course.title, description: course.description.slice(0, 160), images: [cover], type: "website" } };
};
export default async function Page({ params }: Props) {
  const [course, { t }] = await Promise.all([load((await params).courseId), words()]);
  const watch = `/watch/${course.id}`;
  const facts = { "@context": "https://schema.org", "@type": "Course", name: course.title, description: course.description.slice(0, 500), provider: { "@type": "Organization", name: "OHS Academy", url: env().baseUrl }, offers: { "@type": "Offer", price: course.price, priceCurrency: "USD", category: "Paid" } };
  return (
    <main id="main" className="wrap">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(facts).replace(/</g, "\\u003c") }} />
      <div className="detail">
        <header className="detail-head">
          <Cover name={course.cover} sizes="(min-width: 64rem) 44rem, 100vw" first />
          <h1><Name>{course.title}</Name></h1>
          <ul className="chips">
            <li className="chip"><Icon name="users" size="sm" />{count(course.students, t.units.students)}</li>
            {course.language && <li className="chip"><Icon name="globe" size="sm" />{course.language}</li>}
            {course.hours > 0 && <li className="chip"><Icon name="clock" size="sm" />{count(course.hours, t.units.hours)}</li>}
            {course.lectures > 0 && <li className="chip"><Icon name="video" size="sm" />{count(course.lectures, t.units.lectures)}</li>}
          </ul>
        </header>
        <aside className="buy panel" aria-label={t.course.buyBox}>
          {course.owned ? (
            <>
              <span className="badge badge-ok" style={{ justifySelf: "start" }}><Icon name="check" size="sm" style={{ "--sw": 2.5 } as React.CSSProperties} />{t.course.subscribed}</span>
              <Go className="btn btn-block" href={watch}>{t.course.start}<Icon name="play" /></Go>
            </>
          ) : (
            <>
              <div className="buy-price"><span className="muted small">{t.course.price}</span><strong>${course.price}</strong></div>
              <Go className="btn btn-block" href={`/payment/${course.id}`}>{t.course.buy}<Icon name="arrow" flip /></Go>
              <p className="small faint">{t.course.buyHint}</p>
            </>
          )}
        </aside>
        <div className="detail-body">
          {course.description && <section aria-labelledby="about-title"><h2 className="section-title" id="about-title">{t.course.about}</h2><p className="prose">{course.description}</p></section>}
          {course.learn.length > 0 && <section aria-labelledby="learn-title"><h2 className="section-title" id="learn-title">{t.course.learn}</h2><ul className="learn">{course.learn.map((point, i) => <li key={i}><Icon name="check" size="sm" /><span>{point}</span></li>)}</ul></section>}
          {course.files.length > 0 && <section aria-labelledby="files"><h2 className="section-title" id="files">{t.course.files}</h2><FileList files={course.files} t={t.files} /></section>}
          {course.chapters.length > 0 && (
            <section aria-labelledby="outline-title">
              <div className="between"><h2 className="section-title" id="outline-title">{t.course.outline}</h2><span className="small faint">{count(course.chapters.length, t.units.chapters)}، {count(course.lectures, t.units.lectures)}</span></div>
              <div className="chapters">
                {course.chapters.map((chapter, i) => (
                  <details className="chapter" key={chapter.id} open={i === 0}>
                    <summary><span><Name>{chapter.title}</Name><span className="chapter-sub">{count(chapter.lectures.length, t.units.lectures)}</span></span><Icon name="chevron-down" /></summary>
                    <ul className="lessons-list">{chapter.lectures.map((item, n) => <Lecture key={item.id} item={item} number={n + 1} href={course.owned ? `${watch}/${item.id}` : undefined} locked={t.course.locked} />)}</ul>
                    {chapter.files.length > 0 && <div className="chapter-files"><p className="label">{t.course.chapterFiles}</p><FileList files={chapter.files} t={t.files} /></div>}
                  </details>
                ))}
              </div>
            </section>
          )}
        </div>
      </div>
    </main>
  );
}
