"use client";
/** A new course with its chapters and lectures, sent in one go. Files chosen here follow once the course exists. */
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import type { CourseFields, Made } from "@/server/core/admin/courses";
import type { Rules } from "@/server/core/admin/files";
import type { AdminText } from "@/text/admin";
import { fill } from "@/text/fill";
import { sure } from "../dialog";
import { type Outcome, Told, notSent } from "../form";
import { Icon } from "../icon";
import { Basics, Later, filesHint } from "./course-parts";
import { chosen } from "./uploads";
import { type Video, VideoFolder } from "./video";
import { type Chosen, VideoPicker } from "./video-add";
import { addVideos } from "./video-queue";
import type { VideoRules } from "@/encoder/rules";

interface NewLecture { key: number; title: string; video: Video | null; files: File[] }
interface NewChapter { key: number; title: string; files: File[]; videos: Chosen[]; lectures: NewLecture[] }
type Create = (input: CourseFields & { chapters: { title: string; lectures: (Video & { title: string })[] }[] }) => Promise<Outcome & { made?: Made }>;

export function CourseForm({ uploads, action, rules, t, manage, video, newVideos, videoRules }: { /** lectures and files may be added now */ uploads: boolean; newVideos: AdminText["newVideos"]; videoRules: VideoRules; action: Create; rules: Rules; t: AdminText["add"]; manage: Pick<AdminText["manage"], "lectureTitle" | "folder" | "folderHint" | "lectureFiles">; video: AdminText["video"] }) {
  const router = useRouter();
  const [chapters, setChapters] = useState<NewChapter[]>([]);
  const [outcome, setOutcome] = useState<Outcome>({});
  const [busy, setBusy] = useState<Set<number>>(new Set());
  const [pending, start] = useTransition();
  const files = useRef<File[]>([]);
  const last = useRef(0);
  const touched = useRef(false);
  const made = useRef(false);
  const change = (key: number, values: Partial<NewChapter>) => setChapters((all) => all.map((ch) => (ch.key === key ? { ...ch, ...values } : ch)));
  const changeLecture = (chapter: number, key: number, values: (lecture: NewLecture) => Partial<NewLecture>) => setChapters((all) => all.map((ch) => (ch.key === chapter ? { ...ch, lectures: ch.lectures.map((l) => (l.key === key ? { ...l, ...values(l) } : l)) } : ch)));
  const working = useCallback((key: number, on: boolean) => setBusy((all) => { if (all.has(key) === on) return all; const next = new Set(all); if (on) next.add(key); else next.delete(key); return next; }), []);
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => { if (touched.current && !made.current) event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending || made.current) return;
    const form = new FormData(event.currentTarget);
    if (chapters.some((ch) => ch.lectures.some((l) => !l.video))) return setOutcome({ errors: [t.waitVideo] });
    start(async () => {
      const answer: Awaited<ReturnType<Create>> = await action({ title: form.get("title"), description: form.get("description"), lang: form.get("lang"), hours: form.get("hours"), price: form.get("price"), learn: form.getAll("learnPoint").map(String), chapters: chapters.map((ch) => ({ title: ch.title, lectures: ch.lectures.map((l) => ({ ...l.video!, title: l.title })) })) }).catch(notSent);
      if (!answer.made) return setOutcome({ errors: answer.errors });
      made.current = true;
      const { courseId } = answer.made;
      const hand = (place: object, list: File[]) => { if (list.length) chosen.push({ place: { courseId, ...place }, files: list }); };
      hand({}, files.current);
      chapters.forEach((ch, i) => { const { id: chapterId, lectures } = answer.made!.chapters[i]!; hand({ chapterId }, ch.files); if (ch.videos.length) addVideos(courseId, chapterId, ch.videos); ch.lectures.forEach((l, n) => hand({ chapterId, lectureId: lectures[n]! }, l.files)); });
      router.push(`/manage/${courseId}`);
    });
  };
  const unless = (empty: boolean, go: () => void) => { if (empty) go(); else void sure({ title: t.discard, yes: t.discardYes }).then((yes) => { if (yes) go(); }); };
  return (
    <form className="stack" onSubmit={submit} onChange={() => { touched.current = true; }}>
      <Told outcome={outcome} />
      <section className="panel form" aria-labelledby="basics-title">
        <h2 className="panel-title" id="basics-title">{t.basics}</h2>
        <Basics t={t} />
        <Later id="courseDocs" label={t.files} hint={filesHint(t, rules)} rules={rules} onFiles={(list) => { files.current = list; }} />
      </section>
      <section className="panel stack" aria-labelledby="chapters-title">
        <div className="subhead"><h2 className="panel-title" id="chapters-title">{t.chapters}</h2><button type="button" className="btn btn-quiet btn-sm" onClick={() => setChapters([...chapters, { key: ++last.current, title: "", files: [], videos: [], lectures: [] }])}><Icon name="plus" />{t.addChapter}</button></div>
        {chapters.length === 0 && <p className="muted small">{t.chaptersAbout}</p>}
        {chapters.map((ch, i) => (
          <div className="sub" key={ch.key} role="group" aria-label={fill(t.chapter, { n: i + 1 })}>
            <div className="subhead"><h3 style={{ fontSize: "1rem" }}>{fill(t.chapter, { n: i + 1 })}</h3><button type="button" className="btn btn-danger btn-sm btn-icon" aria-label={fill(t.removeChapter, { n: i + 1 })} onClick={() => unless(!ch.title && !ch.lectures.length && !ch.videos.length, () => setChapters((all) => all.filter((x) => x.key !== ch.key)))}><Icon name="trash" /></button></div>
            <div className="field"><label htmlFor={`c${ch.key}`}>{t.chapterTitle}</label><input id={`c${ch.key}`} className="input" required maxLength={256} value={ch.title} onChange={(e) => change(ch.key, { title: e.target.value })} /></div>
            <Later id={`cf${ch.key}`} label={t.chapterFiles} rules={rules} onFiles={(list) => change(ch.key, { files: list })} />
            {!uploads ? <p className="muted small">{newVideos.troubles.uploadsOff}</p> : <VideoPicker label={newVideos.inCourse} hint={newVideos.inCourseHint} rules={videoRules} t={newVideos} value={ch.videos} onChange={(videos) => { touched.current = true; change(ch.key, { videos }); }} />}
            {ch.lectures.map((l, n) => (
              <div className="sub sub-plain" key={l.key} role="group" aria-label={fill(t.lecture, { n: n + 1 })}>
                <div className="subhead"><h4 style={{ fontSize: "1rem" }}>{fill(t.lecture, { n: n + 1 })}</h4><button type="button" className="btn btn-danger btn-sm btn-icon" aria-label={fill(t.removeLecture, { n: n + 1 })} onClick={() => unless(!l.title && !l.video && !busy.has(l.key), () => { working(l.key, false); change(ch.key, { lectures: ch.lectures.filter((x) => x.key !== l.key) }); })}><Icon name="trash" /></button></div>
                <div className="field"><label htmlFor={`l${l.key}`}>{manage.lectureTitle}</label><input id={`l${l.key}`} className="input" required maxLength={256} value={l.title} onChange={(e) => { const title = e.target.value; changeLecture(ch.key, l.key, () => ({ title })); }} /></div>
                <VideoFolder id={`v${l.key}`} label={manage.folder} hint={manage.folderHint} t={video} onVideo={(read) => changeLecture(ch.key, l.key, (now) => ({ video: read, title: now.title || read?.title || "" }))} onBusy={(on) => working(l.key, on)} />
                <Later id={`lf${l.key}`} label={fill(manage.lectureFiles, { max: rules.maxPerLecture })} rules={rules} onFiles={(list) => changeLecture(ch.key, l.key, () => ({ files: list }))} />
              </div>
            ))}
            {uploads && <div><button type="button" className="btn btn-quiet btn-sm" onClick={() => change(ch.key, { lectures: [...ch.lectures, { key: ++last.current, title: "", video: null, files: [] }] })}><Icon name="plus" />{t.addLecture}</button></div>}
          </div>
        ))}
      </section>
      <div className="form-actions"><button type="submit" className="btn btn-block" disabled={busy.size > 0} aria-busy={pending || undefined}><Icon name="upload" />{busy.size > 0 ? t.waitVideo : pending ? t.sending : t.submit}</button></div>
    </form>
  );
}
