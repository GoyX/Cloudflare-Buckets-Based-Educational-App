import { Name } from "@/ui/name";
import type { Metadata } from "next";
import { words } from "@/server/page";
import { fill } from "@/text/fill";
import { FinishButton } from "@/ui/finish";
import { Go } from "@/ui/go";
import { Icon } from "@/ui/icon";
import { Empty, FileList } from "@/ui/parts";
import { type Props, read } from "./load";
import { Player } from "@/ui/player";
import { WatchMore } from "@/ui/watch-more";

export const generateMetadata = async ({ params }: Props): Promise<Metadata> => ({ title: (await read(params)).title });
export default async function Page({ params }: Props) {
  const [now, { t }] = await Promise.all([read(params), words()]);
  const w = t.watch;
  const groups = now.empty ? [{ id: "course" as const, files: now.files }] : (["lecture", "chapter", "course"] as const).map((id) => ({ id, files: now.files[id] }));
  const attached = groups.filter((g) => g.files.length);
  return (
    <section aria-label={w.player} className="stack" style={{ gap: "1rem", minWidth: 0 }}>
      {now.empty ? <Empty icon="video" title={w.emptyTitle} body={w.emptyBody} /> : (
          <Player key={now.id} lecture={{ id: now.id, courseId: now.courseId, videoId: now.videoId, title: now.title, course: now.course, position: now.position, positionAt: now.positionAt, previous: now.previous, next: now.next, mark: now.mark, guard: now.guard }} t={{ resumed: w.resumed, restart: w.restart, nextLecture: w.nextLecture, startsIn: w.startsIn, playNow: w.playNow, cancel: w.cancel, signedOutTitle: w.signedOutTitle, signedOutBody: w.signedOutBody, failedTitle: w.failedTitle, failedBody: w.failedBody, blockedTitle: w.blockedTitle, blockedBody: w.blockedBody, retry: w.retry, login: t.auth.login }}>
            <div className="watch-bar">
              <div className="now-playing"><h1><Name>{now.title}</Name></h1><p className="muted small"><Name>{now.chapter}</Name> · {fill(w.number, { n: now.number, total: now.total })}</p></div>
              <div className="watch-controls" role="group" aria-label={w.controls}>
                {now.marks && <FinishButton courseId={now.courseId} id={now.id} done={now.done} t={t.finish} />}
                <span className="watch-steps">
                  {now.previous && <Go play href={`/watch/${now.courseId}/${now.previous.id}`} className="doc-tool" aria-label={w.previous} title={`${w.previous}: ${now.previous.title}`}><Icon name="arrow" className="i-back" /></Go>}
                  {now.next && <Go play href={`/watch/${now.courseId}/${now.next.id}`} className="doc-tool" aria-label={w.next} title={`${w.next}: ${now.next.title}`}><Icon name="arrow" flip /></Go>}
                  <WatchMore help={`/support?page=watch&from=${encodeURIComponent(`/watch/${now.courseId}/${now.id}`)}#video-help`} t={{ more: w.more, autoNext: w.autoNext, help: w.help }} />
                </span>
              </div>
            </div>
          </Player>
      )}
      {attached.length > 0 && (
        <details className="chapter attachments" id="files">
          <summary><span>{w.attachments} <span className="num faint">({attached.reduce((n, g) => n + g.files.length, 0)})</span></span><Icon name="chevron-down" /></summary>
          {/* Where files belong is said only when they come from more than one place. */}
          {attached.map((g) => <div className="chapter-files" key={g.id}>{attached.length > 1 && <h2 className="resources-title">{w.files[g.id]}</h2>}<FileList files={g.files} t={t.files} /></div>)}
        </details>
      )}
    </section>
  );
}
