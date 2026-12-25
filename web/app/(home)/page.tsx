import { Name } from "@/ui/name";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { words } from "@/server/page";
import { load } from "./load";
import { fill } from "@/text/fill";
import type { Part } from "@/text/parts-of-day";
import { CourseCard, time } from "@/ui/course-parts";
import { Go } from "@/ui/go";
import { Hello } from "@/ui/hello";
import { Icon } from "@/ui/icon";
import { InstallTip } from "@/ui/install-tip";
import { Cover, Empty, FileList, Notice, Ring, Stitch } from "@/ui/parts";
import { PushOffer } from "@/ui/push";
import { Slides } from "@/ui/slides";

export const metadata: Metadata = { title: { absolute: "OHS Academy" }, alternates: { canonical: "/" }, robots: { index: true, follow: true } };
const Section = ({ id, title, more, children }: { id: string; title: string; more?: ReactNode; children: ReactNode }) => (
  <section aria-labelledby={id}><div className="between"><h2 className="section-title" id={id}>{title}</h2>{more}</div>{children}</section>
);
/** The server does not know the reader's clock; this is right for most, and the page puts it right for everybody else. */
const baghdadNow = () => { const at = Date.now() + 3 * 3_600_000; return { day: Math.floor(at / 86_400_000), hour: new Date(at).getUTCHours() }; };
export default async function Page() {
  const [home, { t }] = await Promise.all([load(), words()]);
  const h = t.home;
  const { status, cards } = home;
  const announcement = status && (
    <section className={`status status-${status.level}`} role="status" aria-label={h.statusLabel}>
      <Icon name={status.level === "warning" ? "alert" : status.level === "maintenance" ? "wrench" : "info"} size="lg" />
      <div className="grow"><strong>{h.status[status.level as keyof typeof h.status] ?? h.status.info}</strong><p>{status.message}</p></div>
    </section>
  );
  const slides = home.slides && <Slides {...home.slides} t={h.slides} />;
  const catalogue = (title: string) => cards.length > 0 ? <Section id="cards" title={title}><ul className="grid">{cards.map((card, i) => <li key={card.id}><CourseCard card={card} t={t} first={i < 2} /></li>)}</ul></Section> : null;

  if (!home.me) return (
    <main id="main" className="wrap desk">
      {announcement}
      {slides}
      <section className="panel" aria-label={h.guest}>
        <div className="between" style={{ flexWrap: "wrap" }}>
          <div><h1 className="panel-title">{h.guest}</h1><p className="muted small">{h.guestBody}</p></div>
          <div className="cluster"><Go className="btn btn-sm" href="/login">{t.auth.login}</Go><Go className="btn btn-sm btn-line" href="/signup">{t.auth.signup}</Go></div>
        </div>
      </section>
      {catalogue(h.catalogue) ?? <Empty icon="book" title={t.courses.emptyTitle} body={t.courses.emptyBody} />}
      <InstallTip t={t.install} />
      <p style={{ textAlign: "center" }}><Go className="link small" href="/support">{t.support.title}</Go></p>
    </main>
  );

  const { me, mine, fresh, files, waiting } = home;
  const now = mine.find((x) => x.next);
  const baghdad = baghdadNow();
  const progress = (x: (typeof mine)[number]) => fill(h.done, { done: x.done, total: x.total });
  return (
    <>
      {mine.length > 0 && home.push && <PushOffer t={t.push} />}
      <main id="main" className="wrap desk">
        {announcement}
        {slides}
        <header className="desk-head"><Hello name={me.name} words={{ ...h.greetings, ...home.greetings } as Record<Part, readonly string[]>} day={baghdad.day} hour={baghdad.hour} /></header>
        {waiting.map((w) => <Notice key={w.id}><span><strong>{h.waitingTitle}</strong><br />{fill(h.waitingBody, { title: w.title })}</span></Notice>)}
        {now?.next && (
          <section aria-label={now.started ? h.continue : h.start}>
            <Go href={`/watch/${now.id}/${now.next.id}`} className="resume resume-big" now play>
              <Ring share={now.next.share} />
              <span className="grow">
                <span className="small faint" style={{ display: "block" }}>{now.started ? h.continue : h.start}</span>
                <strong style={{ display: "block" }}><Name>{now.next.title}</Name></strong>
                <span className="small muted" style={{ display: "block" }}><Name>{now.title}</Name>{now.next.position > 0 && now.next.seconds > now.next.position && <> · {fill(h.left, { time: time(now.next.seconds - now.next.position) })}</>}</span>
              </span>
              <Icon name="arrow" flip style={{ color: "var(--ink-3)" }} />
            </Go>
          </section>
        )}
        {now?.then && (
          <Section id="next" title={h.next}>
            <ul className="list-rows"><li><Go className="row-link" href={`/watch/${now.id}/${now.then.id}`} play><Icon name="play-circle" /><span className="grow"><strong><Name>{now.then.title}</Name></strong><span className="small muted"><Name>{now.title}</Name></span></span>{now.then.seconds > 0 && <span className="num small faint">{time(now.then.seconds)}</span>}</Go></li></ul>
          </Section>
        )}
        {me.admin && (
          <ul className="list-rows"><li><Go className="row-link" href="/dashboard"><Icon name="grid" /><span className="grow"><strong>{h.dashboard}</strong><span className="small muted">{h.dashboardBody}</span></span><Icon name="arrow" flip /></Go></li></ul>
        )}
        {mine.length > 0 && (
          <Section id="mine" title={h.mine} more={mine.length > 4 ? <Go className="link small" href="/profile">{h.all}</Go> : undefined}>
            <ul className="course-rows">
              {mine.slice(0, 4).map((x) => (
                <li key={x.id}><Go className="mine mine-link" href={x.next ? `/watch/${x.id}/${x.next.id}` : `/course/${x.id}`}>
                  <Cover name={x.cover} sizes="84px" />
                  <span className="grow"><strong style={{ fontWeight: 600, lineHeight: 1.5 }}><Name>{x.title}</Name></strong>{x.total > 0 && <><Stitch done={x.done} total={x.total} label={progress(x)} /><span className="small muted">{x.done === x.total ? h.finished : progress(x)}</span></>}</span>
                </Go></li>
              ))}
            </ul>
          </Section>
        )}
        {(fresh.length > 0 || files.length > 0) && (
          <div className={fresh.length && files.length ? "desk-two" : "desk"}>
            {fresh.length > 0 && <Section id="fresh" title={h.fresh}><ul className="list-rows">{fresh.map((x) => <li key={x.href + x.title}><Go className="row-link" href={x.href}><Icon name={x.kind === "file" ? "paperclip" : "play-circle"} /><span className="grow"><strong><Name>{x.title}</Name></strong><span className="small muted">{x.kind === "file" ? h.newFile : h.newLecture} · <Name>{x.course}</Name></span></span><Icon name="arrow" flip /></Go></li>)}</ul></Section>}
            {files.length > 0 && <Section id="files" title={h.files}><FileList files={files} t={t.files} /></Section>}
          </div>
        )}
        {mine.length === 0 && !waiting.length && !me.admin && <Empty panel icon="book" title={h.emptyTitle} body={h.emptyBody}><Go className="btn btn-quiet" href="/courses">{t.account.browse}</Go></Empty>}
        {catalogue(mine.length ? h.more : h.catalogue)}
        <InstallTip t={t.install} />
      </main>
    </>
  );
}
