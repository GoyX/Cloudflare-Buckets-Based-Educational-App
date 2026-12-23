"use client";
import { startTransition, useActionState, useRef, useState } from "react";
import type { Made } from "@/server/core/admin/courses";
import type { Rules } from "@/server/core/admin/files";
import type { AdminText } from "@/text/admin";
import { bytes, fill } from "@/text/fill";
import { type Outcome, Told } from "../form";
import { Icon } from "../icon";
import { say } from "./act";
import { accepts, useFiles } from "./files";
import { type Video, VideoFolder } from "./video";

type Making = Outcome & { made?: Made };
/** Files for something that does not exist yet: they are sent once it does. */
export const Later = ({ id, label, hint, rules, onFiles }: { id: string; label: string; hint?: string; rules: Rules; onFiles: (files: File[]) => void }) => (rules.off ? null : (
  <div className="field"><label htmlFor={id}>{label}</label><input type="file" id={id} multiple accept={accepts(rules)} className="input" onChange={(e) => onFiles([...(e.target.files ?? [])])} />{hint && <span className="hint">{hint}</span>}</div>
));
/** Runs an action that needs more than a form can hold, and keeps what was typed after a problem. */
const useMaking = (work: (form: FormData) => Promise<Making>, onMade: (made: Made) => void) => {
  const form = useRef<HTMLFormElement>(null);
  const [round, setRound] = useState(0);
  const [outcome, run, pending] = useActionState<Outcome, FormData>(async (_, data) => {
    const answer = await work(data);
    if (answer.note) say(answer.note);
    if (answer.made) { onMade(answer.made); form.current?.reset(); setRound((n) => n + 1); }
    return { errors: answer.errors };
  }, {});
  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => { event.preventDefault(); const data = new FormData(event.currentTarget); if (!pending) startTransition(() => run(data)); };
  return { form, round, outcome, pending, onSubmit };
};

export function AddChapter({ courseId, action, rules, t }: { courseId: string; action: (id: string, title: string) => Promise<Making>; rules: Rules; t: AdminText["manage"] }) {
  const desk = useFiles();
  const files = useRef<File[]>([]);
  const { form, round, outcome, pending, onSubmit } = useMaking((data) => action(courseId, String(data.get("title"))), (made) => { const chapterId = made.chapters[0]!.id; void desk.add({ courseId, chapterId }, files.current); files.current = []; });
  return (
    <form ref={form} className="form" onSubmit={onSubmit}>
      <Told outcome={outcome} />
      <div className="field"><label htmlFor="chapTitle">{t.chapterTitle}</label><div className="cluster joined"><input id="chapTitle" name="title" className="input grow" required maxLength={256} dir="auto" autoComplete="off" /><button type="submit" className="btn" aria-busy={pending || undefined}><Icon name="plus" />{t.add}</button></div></div>
      <Later key={round} id="chapterDocs" label={t.chapterFiles} rules={rules} onFiles={(chosen) => { files.current = chosen; }} />
    </form>
  );
}
export function AddLecture({ courseId, chapters, action, rules, t, video: words }: { courseId: string; chapters: { id: string; title: string }[]; action: (id: string, chapterId: string, lecture: Video & { title: string }) => Promise<Making>; rules: Rules; t: AdminText["manage"]; video: AdminText["video"] }) {
  const desk = useFiles();
  const files = useRef<File[]>([]);
  const title = useRef<HTMLInputElement>(null);
  const [video, setVideo] = useState<Video | null>(null);
  const chapter = useRef("");
  const { form, round, outcome, pending, onSubmit } = useMaking(
    (data) => { chapter.current = String(data.get("chapterId")); return action(courseId, chapter.current, { ...video!, title: String(data.get("title")) }); },
    (made) => { void desk.add({ courseId, chapterId: chapter.current, lectureId: made.chapters[0]!.lectures[0]! }, files.current); files.current = []; setVideo(null); },
  );
  const took = (read: Video | null) => { setVideo(read); if (read?.title && title.current && !title.current.value) title.current.value = read.title; };
  return (
    <form ref={form} className="form" onSubmit={onSubmit}>
      <Told outcome={outcome} />
      <div className="field"><label htmlFor="chapterSelect">{t.chapter}</label><select id="chapterSelect" name="chapterId" className="select" required defaultValue={chapters.at(-1)?.id}>{chapters.map((ch) => <option key={ch.id} value={ch.id}>{ch.title}</option>)}</select></div>
      <div className="field"><label htmlFor="videoTitle">{t.lectureTitle}</label><input ref={title} id="videoTitle" name="title" className="input" required maxLength={256} dir="auto" autoComplete="off" /></div>
      <VideoFolder key={`v${round}`} id="videoFolder" label={t.folder} hint={t.folderHint} t={words} onVideo={took} />
      <Later key={`f${round}`} id="videoDocs" label={fill(t.lectureFiles, { max: rules.maxPerLecture })} rules={rules} onFiles={(chosen) => { files.current = chosen; }} />
      <button type="submit" className="btn btn-block" disabled={!video} aria-busy={pending || undefined}><Icon name="plus" />{t.addLectureNow}</button>
    </form>
  );
}

/** The course's own details, the same fields when it is made and when it is changed. */
export const Basics = ({ t, value }: { t: AdminText["add"]; value?: { title: string; description: string; lang: string; hours: number; price: number; learn: string[] } }) => (
  <>
    <div className="field"><label htmlFor="courseTitle">{t.name}</label><input id="courseTitle" name="title" className="input" placeholder={t.nameExample} required minLength={8} maxLength={256} defaultValue={value?.title} dir="auto" /></div>
    <div className="field"><label htmlFor="courseDescription">{t.description}</label><textarea id="courseDescription" name="description" rows={6} className="textarea" required minLength={8} maxLength={2400} defaultValue={value?.description} dir="auto" /></div>
    <div className="grid thirds">
      <div className="field"><label htmlFor="courseLang">{t.lang}</label><input id="courseLang" name="lang" className="input" placeholder={t.langExample} required maxLength={60} defaultValue={value?.lang} dir="auto" /></div>
      <div className="field"><label htmlFor="courseHours">{t.hours}</label><input type="number" id="courseHours" name="hours" className="input" min={0} step={0.5} inputMode="decimal" required defaultValue={value?.hours} /></div>
      <div className="field"><label htmlFor="coursePrice">{t.price}</label><input type="number" id="coursePrice" name="price" className="input" min={0} step={0.01} inputMode="decimal" required defaultValue={value?.price} /></div>
    </div>
    <fieldset className="field plain"><legend className="label">{t.learn}</legend><div className="stack" style={{ gap: ".5rem" }}>{Array.from({ length: Math.max(5, value?.learn.length ?? 0) }, (_, i) => { const label = fill(t.point, { n: i + 1 }); return <input key={i} name="learnPoint" className="input" maxLength={120} aria-label={label} placeholder={label} defaultValue={value?.learn[i]} dir="auto" />; })}</div></fieldset>
  </>
);
export const filesHint = (t: AdminText["add"], rules: Rules): string => fill(t.filesHint, { max: `\u2066${bytes(rules.maxBytes)}\u2069` }) + (rules.zip ? ` ${t.zipHint}` : "");
