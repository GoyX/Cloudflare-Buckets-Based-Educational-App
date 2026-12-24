"use client";
import { useRef, useState, useSyncExternalStore } from "react";
import { GB, type VideoRules } from "@/encoder/rules";
import type { AdminText } from "@/text/admin";
import { bytes, fill } from "@/text/fill";
import { Icon } from "../icon";
import { Name } from "../name";
import { type Picked, VIDEO_TYPES, addVideos, canEncode, canRemember, pickVideos, titleOf } from "./video-queue";

type T = AdminText["newVideos"];
export type Chosen = Picked & { key: number; title: string };
let last = 0;
const nothing = () => () => {};
/** Held here because browsers forget an input nobody points to, even while its window is open; the choice would be lost. */
let chooser: HTMLInputElement | null = null;
/** The window of the browser for choosing files. One that remembers them where there is one. */
export const chooseFiles = async (multiple: boolean): Promise<Picked[]> => {
  if (multiple && canRemember()) return pickVideos();
  return new Promise((go) => { const input = document.createElement("input"); chooser = input; input.type = "file"; input.accept = VIDEO_TYPES; input.multiple = multiple; input.onchange = () => go([...(chooser?.files ?? [])].map((file) => ({ file }))); input.oncancel = () => go([]); input.click(); });
};
/** Chooses videos and gives each a title. Nothing is sent yet. */
export function VideoPicker({ label, hint, rules, t, value, onChange }: { label?: string; hint?: string; rules: VideoRules; t: T; value: Chosen[]; onChange: (videos: Chosen[]) => void }) {
  const able = useSyncExternalStore(nothing, canEncode, () => true);
  const [errors, setErrors] = useState<string[]>([]);
  const latest = useRef(value);
  latest.current = value;
  const choose = async () => {
    const picked = await chooseFiles(true).catch(() => []);
    if (!picked.length) return;
    // In the order of their names, with "2" before "10": that is how lectures are numbered.
    picked.sort((a, b) => a.file.name.localeCompare(b.file.name, undefined, { numeric: true }));
    const wrong: string[] = [];
    const same = (a: File, b: File) => a.name === b.name && a.size === b.size && a.lastModified === b.lastModified;
    const good = picked.filter(({ file }) => { const { name } = file; if (!file.size) wrong.push(fill(t.empty, { name })); else if (file.size > rules.maxGb * GB) wrong.push(fill(t.tooBig, { name, gb: rules.maxGb })); else return !latest.current.some((v) => same(v.file, file)); return false; });
    setErrors(wrong);
    onChange([...latest.current, ...good.map((v) => ({ ...v, key: ++last, title: titleOf(v.file.name) }))]);
  };
  if (!able) return <p className="muted small">{t.unsupported}</p>;
  return (
    <div className="field" role="group" aria-label={label ?? t.choose}>
      {label && <span className="label">{label}</span>}
      {value.length > 0 && (
        <ul className="stack" aria-label={t.chosen} style={{ gap: ".75rem" }}>
          {value.map((v) => (
            <li key={v.key} className="field">
              <span className="hint"><Name>{v.file.name}</Name> · <span className="num">{bytes(v.file.size)}</span></span>
              <div className="cluster joined">
                <input className="input grow" required maxLength={256} dir="auto" aria-label={fill(t.lectureTitle, { name: v.file.name })} value={v.title} onChange={(e) => onChange(value.map((x) => (x.key === v.key ? { ...x, title: e.target.value } : x)))} />
                <button type="button" className="btn btn-quiet btn-icon" aria-label={fill(t.takeOut, { name: v.file.name })} onClick={() => onChange(value.filter((x) => x.key !== v.key))}><Icon name="x" /></button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <button type="button" className="btn btn-quiet" onClick={() => void choose()}><Icon name="video" />{t.choose}</button>
      <span className="hint">{hint ? `${hint} ` : ""}{fill(t.limits, { gb: rules.maxGb, height: rules.maxHeight })}</span>
      {errors.map((e) => <p key={e} className="upload-status is-error" role="alert">{e}</p>)}
    </div>
  );
}
export function AddVideos({ courseId, chapters, chapterWord, rules, t }: { courseId: string; chapters: { id: string; title: string }[]; chapterWord: string; rules: VideoRules; t: T }) {
  const [chosen, setChosen] = useState<Chosen[]>([]);
  const submit = (event: React.FormEvent<HTMLFormElement>) => { event.preventDefault(); if (!chosen.length) return; addVideos(courseId, String(new FormData(event.currentTarget).get("chapterId")), chosen); setChosen([]); };
  return (
    <form className="form" id="add-videos" onSubmit={submit}>
      <p className="muted small">{t.about}</p>
      <div className="field"><label htmlFor="videosChapter">{chapterWord}</label><select id="videosChapter" name="chapterId" className="select" required defaultValue={chapters.at(-1)?.id}>{chapters.map((ch) => <option key={ch.id} value={ch.id}>{ch.title}</option>)}</select></div>
      <VideoPicker rules={rules} t={t} value={chosen} onChange={setChosen} />
      {chosen.length > 0 && <button type="submit" className="btn btn-block"><Icon name="upload" />{t.start}</button>}
    </form>
  );
}
