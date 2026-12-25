import { Name } from "@/ui/name";
import type { Metadata } from "next";
import { env } from "@/server/core/env";
import { siteIcon, words } from "@/server/page";
import { iconAt } from "@/ui/site-icon";
import { count } from "@/text/fill";
import { load } from "./load";
import { Go } from "@/ui/go";
import { PickLectures } from "@/ui/finish";
import { Icon } from "@/ui/icon";
import { Progress } from "@/ui/progress";
import { Lessons } from "@/ui/lessons";
import { Cover, FileList } from "@/ui/parts";

type Props = { params: Promise<{ courseId: string }> };
export const generateMetadata = async ({ params }: Props): Promise<Metadata> => {
  const course = await load((await params).courseId);
  const cover = course.cover ? `/uploads/${course.cover}` : iconAt(await siteIcon(), 512);
  return { title: course.title, description: course.description.slice(0, 160), alternates: { canonical: `/course/${course.id}` }, robots: { index: true, follow: true }, openGraph: { title: course.title, description: course.description.slice(0, 160), images: [cover], type: "website" } };
};
export default async function Page({ params }: Props) {
  const [course, { t }] = await Promise.all([load((await params).courseId), words()]);
  const watch = `/watch/${course.id}`;
  const facts = { "@context": "https://schema.org", "@type": "Course", name: course.title, description: course.description.slice(0, 500), provider: { "@type": "Organization", name: "OHS Academy", url: env().baseUrl }, offers: { "@type": "Offer", price: course.price, priceCurrency: "USD", category: "Paid" } };
  // The chapter one is in, or the first.
  const open = Math.max(0, course.chapters.findIndex((ch) => ch.lectures.some((x) => x.id === course.next?.id)));
  const chips = (
          <ul className="chips">
            <li className="chip"><Icon name="users" size="sm" />{count(course.students, t.units.students)}</li>
            {course.language && <li className="chip"><Icon name="globe" size="sm" />{course.language}</li>}
            {course.hours > 0 && <li className="chip"><Icon name="clock" size="sm" />{count(course.hours, t.units.hours)}</li>}
            {course.lectures > 0 && <li className="chip"><Icon name="video" size="sm" />{count(course.lectures, t.units.lectures)}</li>}
          </ul>
  );
  const about = (
    <>
          {course.description && <section aria-labelledby="about-title"><h2 className="section-title" id="about-title">{t.course.about}</h2><p className="prose">{course.description}</p></section>}
          {course.learn.length > 0 && <section aria-labelledby="learn-title"><h2 className="section-title" id="learn-title">{t.course.learn}</h2><ul className="learn">{course.learn.map((point, i) => <li key={i}><Icon name="check" size="sm" /><span>{point}</span></li>)}</ul></section>}
    </>
  );
  const files = course.files.length > 0 && <section aria-labelledby="files"><h2 className="section-title" id="files">{t.course.files}</h2><FileList files={course.files} t={t.files} /></section>;
  const outline = course.chapters.length > 0 && (
            <section aria-labelledby="outline-title">
              <div className="between"><h2 className="section-title" id="outline-title">{t.course.outline}</h2><span className="small faint">{count(course.chapters.length, t.units.chapters)}، {count(course.lectures, t.units.lectures)}</span></div>
              {course.marks && course.lectures > 0 && <div className="pick-head cluster"><PickLectures courseId={course.id} all={course.chapters.flatMap((ch) => ch.lectures.map((x) => x.id))} t={t.finish} /></div>}
              <div className="chapters">
                {course.chapters.map((chapter, i) => (
                  <details className="chapter" key={i} open={i === open}>
                    <summary><span><Name>{chapter.title}</Name><span className="chapter-sub">{count(chapter.lectures.length, t.units.lectures)}</span></span><Icon name="chevron-down" /></summary>
                    <Lessons rows={chapter.lectures.map((x) => (course.owned ? [x.title, x.seconds, x.id, x.done ? 1 : 0] : [x.title, x.seconds]))} to={watch} locked={t.course.locked} done={t.watch.done} t={course.marks ? t.finish : null} />
                    {chapter.files.length > 0 && <div className="chapter-files"><p className="label">{t.course.chapterFiles}</p><FileList files={chapter.files} t={t.files} /></div>}
                  </details>
                ))}
              </div>
            </section>
          );
  const lectures = course.chapters.flatMap((ch) => ch.lectures);
  return (
    <main id="main" className="wrap">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(facts).replace(/</g, "\\u003c") }} />
      {course.owned ? (
        // Bought: how far one is and where to go on come first. What the course is about is one tap away.
        <div className="stack my-course">
          <header className="page-head"><h1><Name>{course.title}</Name></h1></header>
          <section className="panel stack" aria-label={t.course.yours}>
            {lectures.length > 0 && <Progress all={lectures.map((x) => [x.id, x.done ? 1 : 0] as const)} t={{ progress: t.watch.progress }} />}
            {course.next && <p className="muted small"><Name>{course.next.title}</Name></p>}
            {!course.next && lectures.length > 0 && <p className="muted small">{t.course.allDone}</p>}
            <Go className="btn btn-block" href={course.next ? `${watch}/${course.next.id}` : watch} play>{!course.next && lectures.length > 0 ? t.course.again : course.started ? t.course.goOn : t.course.start}<Icon name="play" /></Go>
          </section>
          <details className="chapter drawer" id="details">
            <summary><span className="grow">{t.course.details}</span><Icon name="chevron-down" /></summary>
            <div className="drawer-in detail-body"><Cover name={course.cover} sizes="(min-width: 64rem) 44rem, 100vw" />{chips}{about}</div>
          </details>
          <div className="detail-body">{outline}{files}</div>
        </div>
      ) : (
        <div className="detail">
          <header className="detail-head">
            <Cover name={course.cover} sizes="(min-width: 64rem) 44rem, 100vw" first />
            <h1><Name>{course.title}</Name></h1>
            {chips}
          </header>
          <aside className="buy panel" aria-label={t.course.buyBox}>
            <div className="buy-price"><span className="muted small">{t.course.price}</span><strong>${course.price}</strong></div>
            <Go className="btn btn-block" href={`/payment/${course.id}`}>{t.course.buy}<Icon name="arrow" flip /></Go>
            <p className="small faint">{t.course.buyHint}</p>
          </aside>
          <div className="detail-body">{about}{files}{outline}</div>
        </div>
      )}
    </main>
  );
}
