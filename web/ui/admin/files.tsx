"use client";
/** The files of a course, one block for each place they can be: the course, a chapter, a lecture. */
import { Name } from "@/ui/name";
import { type ReactNode, createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { AdminFile, Rules } from "@/server/core/admin/files";
import type { AdminText } from "@/text/admin";
import { bytes, fill } from "@/text/fill";
import { sure } from "../dialog";
import { Icon, type IconName } from "../icon";
import { Menu, MenuItem } from "../menu";
import { working } from "../working";
import { type Batch, expand, extension, isZip } from "./unzip";
import { type Place, type Upload, again, api, chosen, giveUp, placeKey, send, uploads } from "./uploads";

type T = AdminText["files"];
interface Data { files: AdminFile[]; locks: { course: boolean; chapters: string[]; lectures: string[] }; rules: Rules }
/** Keeps "12 MB" from being reordered inside right-to-left text. */
const ltr = (text: string) => `\u2066${text}\u2069`;
const size = (n: number) => ltr(bytes(n));
export const accepts = (rules: Rules, zip = true) => [...rules.extensions, ...(rules.zip && zip ? ["zip"] : [])].map((e) => `.${e}`).join(",");

interface Desk { data: Data | null; failed: string; t: T; errors: AdminText["fileFaults"]; reload: () => Promise<void>; change: (key: string, work: () => Promise<unknown>) => Promise<void>; expect: (id: string, values: Partial<AdminFile>) => void; add: (place: Place, files: File[], replaces?: AdminFile) => Promise<void>; problems: Record<string, string>; good: Record<string, string>; opening: Record<string, boolean>; hidden: Set<string>; setHidden: (key: string, hidden: boolean) => void; ongoing: readonly Upload[] }
/**
 * Changes go to the server one after the other. Each says which state of the file it was meant for, so that two admins never
 * undo each other. What this page itself changed a moment ago counts as known, although the list has not come back yet.
 */
let line: Promise<unknown> = Promise.resolve();
const known = new Map<string, number>();
const revise = async (file: AdminFile, values: Partial<AdminFile>, t: T) => {
  let { revision } = file;
  for (let next; (next = known.get(`${file.id}@${revision}`)) !== undefined; ) revision = next;
  const { file: after } = await api<{ file: AdminFile }>(`${file.id}/update`, t, { revision, ...values });
  known.set(`${file.id}@${revision}`, after.revision);
};
const DeskContext = createContext<Desk | null>(null);
export const useFiles = () => useContext(DeskContext)!;

export function FileDesk({ courseId, t, errors, children }: { courseId: string; t: T; errors: AdminText["fileFaults"]; children: ReactNode }) {
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState("");
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [good, setGood] = useState<Record<string, string>>({});
  const [opening, setOpening] = useState<Record<string, boolean>>({});
  const [hidden, setHiddenSet] = useState<Set<string>>(new Set());
  const [spoken, setSpoken] = useState("");
  const ongoing = useSyncExternalStore(uploads.subscribe, uploads.now, uploads.none);
  const latest = useRef(data);
  latest.current = data;

  const reload = useCallback(async () => {
    try { setData(await api<Data>(`course/${courseId}`, t)); setFailed(""); } catch (error) { setFailed((error as Error).message); }
  }, [courseId, t]);
  const change = useCallback(async (key: string, work: () => Promise<unknown>) => {
    const focus = document.activeElement?.id;
    setProblems((p) => ({ ...p, [key]: "" }));
    setGood((g) => ({ ...g, [key]: "" }));
    const before = line;
    await working.during(line = (async () => {
      await before;
      try { await work(); } catch (error) { setProblems((p) => ({ ...p, [key]: (error as Error).message })); }
      await reload();
    })());
    // Moving a row can drop the focus: someone using the keyboard continues where they were.
    requestAnimationFrame(() => { if (focus && document.activeElement === document.body) document.getElementById(focus)?.focus(); });
  }, [reload]);

  /** Titles are shown at once, but never who may open a file: that waits for the server. The list that comes back with the answer corrects it if the server refused. */
  const expect = useCallback((id: string, values: Partial<AdminFile>) => setData((d) => d && { ...d, files: d.files.map((f) => (f.id === id ? { ...f, ...values } : f)) }), []);

  const add = useCallback(async (place: Place, files: File[], replaces?: AdminFile) => {
    const now = latest.current;
    if (!files.length) return;
    if (!now) { chosen.push({ place, files }); return; } // picked up as soon as the list has arrived
    const { rules } = now;
    const key = placeKey(place);
    const say = (text: string) => setProblems((p) => ({ ...p, [key]: text }));
    setGood((g) => ({ ...g, [key]: "" }));
    let batches: Batch[] = [{ from: null, files, skipped: [] }];
    if (files.some((file) => isZip(file, rules))) {
      if (replaces) return say(t.oneFile);
      setOpening((o) => ({ ...o, [key]: true }));
      batches = await expand(files, rules, t);
      setOpening((o) => ({ ...o, [key]: false }));
    }
    const here = now.files.filter((f) => placeKey({ courseId, ...f }) === key);
    const mine = uploads.now().filter((u) => placeKey(u.place) === key && !u.replaces && u.state !== "failed");
    let used = here.filter((f) => !mine.some((u) => u.fileId === f.id)).length + mine.length;
    const skipped: string[] = [];
    for (const batch of batches) {
      skipped.push(...batch.skipped.map((text) => `${batch.from}: ${text}`));
      const room = place.lectureId ? rules.maxPerLecture - used : Infinity;
      // An archive goes in whole or not at all, so it is never half uploaded by surprise.
      if (batch.from && batch.files.length > room) { skipped.push(`${batch.from}: ${fill(t.zipRoom, { n: batch.files.length, room: Math.max(0, room) })}`); continue; }
      for (const file of batch.files) {
        const wrong = !rules.extensions.includes(extension(file.name)) ? errors.badType : !file.size ? errors.empty : file.size > rules.maxBytes ? fill(errors.tooBig, { max: bytes(rules.maxBytes) }) : !replaces && place.lectureId && used >= rules.maxPerLecture ? fill(errors.lectureFull, { max: rules.maxPerLecture }) : null;
        if (wrong) { skipped.push(`${file.name}: ${wrong}`); continue; }
        const twin = !replaces && here.find((f) => f.originalName === file.name && f.size === file.size);
        if (twin && !(await sure({ title: fill(t.twin, { title: twin.title, name: file.name }), yes: t.anyway, danger: false }))) continue;
        used++;
        send(place, file, t, { replaces, published: !hidden.has(key) });
      }
    }
    say(skipped.join(" · "));
  }, [courseId, errors, hidden, t]);

  useEffect(() => { void reload(); }, [reload]);
  useEffect(() => uploads.onEnd((upload) => {
    if (upload.place.courseId !== courseId) return;
    if (upload.state === "done") { const text = fill(t.uploaded, { name: upload.file.name }); setGood((g) => ({ ...g, [placeKey(upload.place)]: text })); setSpoken(text); }
    void reload();
  }), [courseId, reload, t]);
  const failures = ongoing.filter((u) => u.state === "failed").map((u) => fill(t.notUploaded, { name: u.file.name, why: u.why })).join(". ");
  useEffect(() => { if (failures) setSpoken(failures); }, [failures]);
  // Files chosen while the course, chapter or lecture was being made.
  const loaded = !!data;
  useEffect(() => { if (loaded) for (let i = chosen.length - 1; i >= 0; i--) if (chosen[i]!.place.courseId === courseId) { const [{ place, files }] = chosen.splice(i, 1) as [(typeof chosen)[number]]; void add(place, files); } });
  // A file dropped beside a place must not replace the page with that file.
  useEffect(() => {
    const keep = (event: DragEvent) => { if (event.dataTransfer?.types.includes("Files")) event.preventDefault(); };
    window.addEventListener("dragover", keep);
    window.addEventListener("drop", keep);
    return () => { window.removeEventListener("dragover", keep); window.removeEventListener("drop", keep); };
  }, []);
  const setHidden = useCallback((key: string, off: boolean) => setHiddenSet((all) => { const next = new Set(all); if (off) next.add(key); else next.delete(key); return next; }), []);
  const desk = useMemo(() => ({ data, failed, t, errors, reload, change, expect, add, problems, good, opening, hidden, setHidden, ongoing }), [data, failed, t, errors, reload, change, expect, add, problems, good, opening, hidden, setHidden, ongoing]);
  return <DeskContext value={desk}>{children}<p className="sr-only" role="status" aria-live="polite">{spoken}</p></DeskContext>;
}

const Tool = ({ icon, label, id, danger, pressed, disabled, onClick }: { icon: IconName; label: string; id?: string; danger?: boolean; pressed?: boolean; disabled?: boolean; onClick: () => void }) => <button type="button" id={id} className={danger ? "doc-tool is-danger" : "doc-tool"} aria-label={label} title={label} aria-pressed={pressed} disabled={disabled} onClick={onClick}><Icon name={icon} /></button>;

function Row({ file, list, at, place, pick }: { file: AdminFile; list: AdminFile[]; at: number; place: Place; pick: (replaces: AdminFile) => void }) {
  const { t, change, expect } = useFiles();
  const [editing, setEditing] = useState(false);
  const key = placeKey(place);
  const named = (text: string) => fill(text, { title: file.title });
  const update = (values: Partial<AdminFile>) => { if (!("locked" in values || "published" in values)) expect(file.id, values); return change(key, () => revise(file, values, t)); };
  const move = (by: number) => { const ids = list.map((f) => f.id); ids.splice(at + by, 0, ...ids.splice(at, 1)); void change(key, () => api("reorder", t, { ...place, ids })); };
  const save = (event: React.FormEvent<HTMLFormElement>) => { event.preventDefault(); const form = new FormData(event.currentTarget); setEditing(false); void update({ title: String(form.get("title")), description: String(form.get("description")) }); };
  const ready = file.status === "ready";
  return (
    <li className="doc doc-admin has-menu">
      <span className="doc-icon" data-kind={file.kind}><Icon name={file.kind === "file" ? "file" : (`file-${file.kind}` as IconName)} size="lg" /></span>
      <div className="doc-text">
        <p className="doc-title"><Name>{file.title}</Name></p>
        <p className="doc-meta"><span className="num">{file.ext.toUpperCase()}</span><span>·</span><span className="num">{size(file.size)}</span>{file.originalName && <><span>·</span><Name className="anywhere">{file.originalName}</Name></>}</p>
        {file.description && <p className="doc-desc"><Name>{file.description}</Name></p>}
        {(!ready || !file.published || file.locked) && <p className="doc-flags">{!ready && <span className="badge badge-warn"><Icon name="alert" size="sm" />{file.status === "processing" ? t.processing : t.unfinished}</span>}{!file.published && <span className="badge"><Icon name="eye-off" size="sm" />{t.hidden}</span>}{file.locked && <span className="badge badge-warn"><Icon name="lock" size="sm" />{t.locked}</span>}</p>}
      </div>
      <Menu label={named(t.actions)} id={`${file.id}-menu`}>
        {ready && (
          <>
            <MenuItem id={`${file.id}-edit`} icon="edit" onClick={() => setEditing(true)}>{t.menu.edit}</MenuItem>
            <MenuItem id={`${file.id}-lock`} icon={file.locked ? "unlock" : "lock"} onClick={() => void update({ locked: !file.locked })}>{file.locked ? t.menu.unlock : t.menu.lock}</MenuItem>
            <MenuItem id={`${file.id}-show`} icon={file.published ? "eye-off" : "eye"} onClick={() => void update({ published: !file.published })}>{file.published ? t.menu.hide : t.menu.show}</MenuItem>
            {list.length > 1 && <MenuItem id={`${file.id}-up`} icon="arrow-up" disabled={at === 0} onClick={() => move(-1)}>{t.menu.up}</MenuItem>}
            {list.length > 1 && <MenuItem id={`${file.id}-down`} icon="arrow-down" disabled={at === list.length - 1} onClick={() => move(1)}>{t.menu.down}</MenuItem>}
            <MenuItem icon="refresh" onClick={() => pick(file)}>{t.menu.replace}</MenuItem>
            <a className="menu-item" href={`/documents/${file.id}/content`} download><Icon name="download" />{t.menu.download}</a>
          </>
        )}
        <MenuItem icon="trash" danger onClick={() => { void sure({ title: named(t.deleteSure), yes: t.menu.remove }).then((yes) => { if (yes) void change(key, () => api(`${file.id}/delete`, t, {})); }); }}>{t.menu.remove}</MenuItem>
      </Menu>
      {editing && (
        <form className="doc-edit" onSubmit={save}>
          <input name="title" className="input" defaultValue={file.title} maxLength={160} required aria-label={t.title} autoFocus />
          <textarea name="description" className="textarea" defaultValue={file.description} maxLength={500} rows={2} placeholder={t.descriptionHint} aria-label={t.description} />
          <EditButtons onCancel={() => setEditing(false)} />
        </form>
      )}
    </li>
  );
}
const WordsContext = createContext({ save: "", cancel: "" });
export const ButtonWords = ({ words, children }: { words: { save: string; cancel: string }; children: ReactNode }) => <WordsContext value={words}>{children}</WordsContext>;
const EditButtons = ({ onCancel }: { onCancel: () => void }) => { const words = useContext(WordsContext); return <div className="cluster"><button type="submit" className="btn btn-sm">{words.save}</button><button type="button" className="btn btn-sm btn-line" onClick={onCancel}>{words.cancel}</button></div>; };

function Going({ upload, t }: { upload: Upload; t: T }) {
  const { state, file, sent } = upload;
  const failed = state === "failed";
  const percent = Math.floor(sent * 100);
  const status = failed ? upload.why : state === "waiting" ? t.waiting : state === "sending" ? fill(t.uploading, { percent: ltr(`${percent}%`), done: size(sent * file.size), total: size(file.size) }) : t.verifying;
  const named = (text: string) => fill(text, { name: file.name });
  return (
    <li className="doc doc-upload" data-failed={failed || undefined}>
      <span className="doc-icon"><Icon name="upload" size="lg" /></span>
      <div className="doc-text">
        <p className="doc-title"><Name>{file.name}</Name></p>
        {upload.replaces && <p className="doc-desc">{fill(t.replacing, { title: upload.replaces.title })}</p>}
        {!failed && <div className="dl-bar" role="progressbar" aria-label={file.name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={state === "sending" ? percent : undefined} data-indeterminate={state !== "sending" || undefined}><span style={{ width: state === "sending" ? `${percent}%` : undefined }} /></div>}
        <p className="doc-meta">{status}</p>
        {failed && !upload.retry && upload.waivable && <p className="doc-why">{t.trust}</p>}
      </div>
      <div className="doc-tools">
        {failed && upload.retry && <Tool icon="refresh" label={named(t.again)} onClick={() => again(upload.id)} />}
        {failed && !upload.retry && upload.waivable && <button type="button" className="btn btn-sm btn-line" onClick={() => again(upload.id, true)}>{t.anyway}</button>}
        <Tool icon={failed ? "trash" : "x"} label={named(failed ? t.dismiss : t.cancelUpload)} onClick={() => void giveUp(upload.id)} />
      </div>
    </li>
  );
}

const useHere = (place: Place) => {
  const desk = useFiles();
  const key = placeKey(place);
  const going = desk.ongoing.filter((u) => placeKey(u.place) === key);
  const flying = new Set(going.map((u) => u.fileId));
  const files = desk.data?.files.filter((f) => placeKey({ courseId: place.courseId, ...f }) === key && !flying.has(f.id)) ?? [];
  const locks = desk.data?.locks;
  return { ...desk, key, going, files, used: files.length + going.filter((u) => !u.replaces && u.state !== "failed").length, locked: !!locks && (place.lectureId ? locks.lectures.includes(place.lectureId) : place.chapterId ? locks.chapters.includes(place.chapterId) : locks.course) };
};
export function FilePlace({ courseId, chapterId, lectureId }: Place) {
  const place = useMemo<Place>(() => ({ courseId, chapterId, lectureId }), [courseId, chapterId, lectureId]);
  const { data, failed, t, reload, change, add, problems, good, opening, hidden, setHidden, key, going, files, used, locked } = useHere(place);
  const picker = useRef<HTMLInputElement>(null);
  const replacing = useRef<AdminFile | undefined>(undefined);
  const [over, setOver] = useState(false);
  if (failed && !data) return <div className="docman"><p className="doc-error">{t.loadFailed} {failed} <button type="button" className="link" onClick={() => void reload()}>{t.retry}</button></p></div>;
  if (!data) return <div className="docman" aria-busy="true"><p className="small faint">{t.loading}</p></div>;
  const { rules } = data;
  const kind = lectureId ? "lecture" : chapterId ? "chapter" : "course";
  const full = !!lectureId && used >= rules.maxPerLecture;
  const pick = (replaces?: AdminFile) => { replacing.current = replaces; const input = picker.current!; input.multiple = !replaces; input.accept = accepts(rules, !replaces); input.click(); };
  const has = (event: React.DragEvent) => event.dataTransfer.types.includes("Files");
  return (
    <div className="docman" data-dragover={over || undefined} onDragOver={(e) => { if (has(e)) { e.preventDefault(); setOver(true); } }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); }} onDrop={(e) => { setOver(false); if (has(e)) { e.preventDefault(); if (!rules.off) void add(place, [...e.dataTransfer.files]); } }}>
      <div className="docman-head">
        <p className="label">{t.of[kind]} <span className="num faint">({used}{lectureId ? `/${rules.maxPerLecture}` : ""})</span></p>
        <label className="check"><input type="checkbox" className="switch" id={`${key}-lock`} checked={locked} onChange={(e) => { const { checked } = e.target; void change(key, () => api("locks", t, { ...place, locked: checked })); }} />{t.lock[kind]}</label>
      </div>
      {locked && <p className="doc-why">{kind === "course" ? t.lockedCourse : t.lockedPart}</p>}
      {problems[key] && <p className="doc-error" role="alert">{problems[key]}</p>}
      {good[key] && <p className="doc-ok">{good[key]}</p>}
      {opening[key] && <p className="doc-why" role="status">{t.unpacking}</p>}
      {(files.length > 0 || going.length > 0) && <ul className="docs">{files.map((file, i) => <Row key={file.id} file={file} list={files} at={i} place={place} pick={pick} />)}{going.map((u) => <Going key={u.id} upload={u} t={t} />)}</ul>}
      {rules.off ? <p className="doc-why">{rules.off}</p> : (
        <div className="dropzone">
          <button type="button" className="btn btn-sm btn-quiet" disabled={full} onClick={() => pick()}><Icon name="plus" />{t.add}</button>
          <span className="hint">{full ? t.full : <>{fill(t.drop, { max: size(rules.maxBytes) })}{rules.zip && ` · ${t.dropZip}`}</>}</span>
          <label className="check small"><input type="checkbox" checked={!hidden.has(key)} onChange={(e) => setHidden(key, !e.target.checked)} />{t.publishNow}</label>
          <input ref={picker} type="file" multiple accept={accepts(rules)} className="sr-only" tabIndex={-1} aria-hidden="true" onChange={(e) => { const chosenFiles = [...(e.target.files ?? [])]; e.target.value = ""; void add(place, chosenFiles, replacing.current); }} />
        </div>
      )}
    </div>
  );
}
/** A lecture's files, closed until they are wanted. A file dragged onto it opens it. */
export function LectureFiles(place: Place) {
  const { data, used, locked, t } = useHere(place);
  const box = useRef<HTMLDetailsElement>(null);
  return <details className="lecture-files" ref={box} onDragEnter={(e) => { if (e.dataTransfer.types.includes("Files")) box.current!.open = true; }}><summary><Icon name="paperclip" /><span>{t.of.lecture}{data && <span className="num"> ({used}/{data.rules.maxPerLecture})</span>}{locked && ` · ${t.isLocked}`}</span><Icon name="chevron-down" /></summary><FilePlace {...place} /></details>;
}
