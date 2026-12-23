/**
 * Downloads of course files. They live outside the pages, so moving through the app does not stop them.
 * A file comes in pieces of 4 MB: after a break it goes on from the last byte, and the server checks access for every piece.
 */
export type DownloadState = "queued" | "preparing" | "checking" | "connecting" | "downloading" | "paused" | "saving" | "completed" | "failed" | "cancelled" | "expired" | "revoked" | "interrupted" | "unavailable" | "browser";
export type DownloadNote = "changed" | "diskFailed" | "gone" | "waitTurn" | "again" | "tapToSave" | "inBrowser";
export interface Download { id: string; name: string; size: number; loaded: number; state: DownloadState; note?: DownloadNote; tries: number; canRetry: boolean; canSave: boolean; serverText?: string }

const MB = 1024 * 1024;
const PIECE = 4 * MB;
const MEMORY = 64 * MB; // above this the file goes straight to the disk
const ACTIVE = 2;
export const WAITS = [1000, 3000, 8000];
const LIVE: DownloadState[] = ["queued", "preparing", "checking", "connecting", "downloading", "saving", "interrupted"];

interface Writer { write(data: BufferSource): Promise<void>; truncate(size: number): Promise<void>; seek(at: number): Promise<void>; close(): Promise<void>; abort(): Promise<void> }
type Picker = (options: { suggestedName: string }) => Promise<{ createWritable(): Promise<Writer> }>;
interface Task { view: Download; mode: "memory" | "disk" | "browser"; attempt: number; running: boolean; control?: AbortController; timer?: ReturnType<typeof setTimeout>; bye?: ReturnType<typeof setTimeout>; chunks: Uint8Array<ArrayBuffer>[]; writer?: Writer; file?: Blob; url?: string; etag?: string; session?: string; type: string; restarted: boolean }

const tasks = new Map<string, Task>();
let shown: Download[] = [];
const listeners = new Set<() => void>();
const publish = () => { shown = [...tasks.values()].map((t) => ({ ...t.view })); for (const tell of listeners) tell(); };
export const subscribe = (tell: () => void) => { listeners.add(tell); return () => void listeners.delete(tell); };
export const downloads = () => shown;
const NONE: Download[] = [];
export const none = () => NONE;
export const busy = () => [...tasks.values()].some((t) => LIVE.includes(t.view.state) || t.view.state === "paused");

const picker = () => (window as { showSaveFilePicker?: Picker }).showSaveFilePicker;
const appleTouch = () => /iP(ad|hone|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
/** An installed iOS app ignores a scripted download: saving needs a tap there. */
const needsTap = () => appleTouch() && matchMedia("(display-mode: standalone)").matches;
const safeName = (name: string) => (name || "file").replace(/[\\/:*?"<>|]/g, "-");

const set = (task: Task, state: DownloadState, note?: DownloadNote) => { Object.assign(task.view, { state, note }); publish(); };
const stop = (task: Task) => { task.attempt++; task.running = false; clearTimeout(task.timer); task.control?.abort(); task.control = undefined; };
const discard = (task: Task) => { task.chunks = []; task.view.loaded = 0; task.view.canSave = false; task.file = undefined; if (task.url) URL.revokeObjectURL(task.url); task.url = undefined; task.writer?.abort().catch(() => {}); task.writer = undefined; };
const end = (task: Task, state: DownloadState, note?: DownloadNote) => { stop(task); discard(task); set(task, state, note); pump(); };
const hold = (task: Task, state: DownloadState, note?: DownloadNote) => { stop(task); set(task, state, note); pump(); };
export const remove = (id: string) => {
  const task = tasks.get(id);
  if (!task) return;
  stop(task);
  clearTimeout(task.bye);
  // An address just handed to the browser must outlive the row for a moment.
  const url = task.url;
  task.url = undefined;
  if (url) setTimeout(() => URL.revokeObjectURL(url), 60_000);
  discard(task);
  tasks.delete(id);
  publish();
  pump();
};
const removeLater = (task: Task, ms: number) => { clearTimeout(task.bye); task.bye = setTimeout(() => { if (tasks.get(task.view.id) === task) remove(task.view.id); }, ms); };
export const cancel = (id: string) => { const task = tasks.get(id); if (task) { end(task, "cancelled"); removeLater(task, 4000); } };
export const pause = (id: string) => { const task = tasks.get(id); if (task) hold(task, "paused"); };
export const retry = (id: string) => {
  const task = tasks.get(id);
  if (!task) return;
  clearTimeout(task.timer);
  task.view.tries = 0;
  task.restarted = false;
  // A failed download to the disk lost its place there: begin again from this tap.
  if (task.mode === "disk" && !task.writer) { remove(id); return start(task.view); }
  set(task, "queued");
  pump();
};
const pump = () => {
  let active = [...tasks.values()].filter((t) => t.running).length;
  for (const task of tasks.values()) if (active < ACTIVE && task.view.state === "queued" && !task.running) { active++; void run(task); }
};

class HttpError extends Error { constructor(message: string, public status: number, public after: number) { super(message); } }
class Changed extends Error {}
const request = async (url: string, options: RequestInit) => {
  const answer = await fetch(url, { cache: "no-store", redirect: "error", ...options });
  if (answer.ok) return answer;
  const body = (await answer.json().catch(() => ({}))) as { error?: string };
  throw new HttpError(body.error ?? "", answer.status, Number(answer.headers.get("retry-after")) || 0);
};
const append = async (task: Task, bytes: Uint8Array<ArrayBuffer>) => { task.view.loaded += bytes.byteLength; publish(); if (task.writer) await task.writer.write(bytes); else task.chunks.push(bytes); };
const restart = async (task: Task) => { task.chunks = []; task.view.loaded = 0; await task.writer?.truncate(0); await task.writer?.seek(0); };

const piece = async (task: Task, signal: AbortSignal, current: () => boolean) => {
  const from = task.view.loaded;
  const answer = await request(`/documents/${task.view.id}/content`, { signal, headers: { Range: `bytes=${from}-${Math.min(from + PIECE, task.view.size) - 1}`, "If-Range": task.etag!, "X-Download-Session": task.session! } });
  // Bytes of one version of a file are never joined to another version.
  if (answer.headers.get("etag") !== task.etag) throw new Changed();
  if (answer.status === 206 ? !(answer.headers.get("content-range") ?? "").startsWith(`bytes ${from}-`) : from > 0) throw new Changed();
  if (!current()) return;
  set(task, "downloading");
  const reader = answer.body!.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done || !current()) break;
    await append(task, value as Uint8Array<ArrayBuffer>);
  }
  if (current() && task.view.loaded === from) throw new TypeError("empty answer");
};
const click = (href: string, name: string) => { const a = Object.assign(document.createElement("a"), { href, download: name, rel: "noopener" }); document.body.append(a); a.click(); a.remove(); };
export const save = async (id: string) => {
  const task = tasks.get(id);
  if (!task?.file || !task.url) return;
  const file = new File([task.file], task.view.name, { type: task.type });
  if (needsTap() && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return remove(id); } catch (error) { if ((error as Error).name === "AbortError") return; }
  }
  click(task.url, task.view.name);
};
const finish = async (task: Task, current: () => boolean) => {
  if (task.view.loaded !== task.view.size) throw new Error("size mismatch");
  set(task, "saving");
  if (task.writer) { await task.writer.close(); task.writer = undefined; } else {
    task.file = new Blob(task.chunks, { type: task.type });
    task.chunks = [];
    task.url = URL.createObjectURL(task.file);
    task.view.canSave = true;
    if (!needsTap()) click(task.url, task.view.name);
  }
  if (!current()) return;
  task.running = false;
  const tap = !!task.file && needsTap();
  set(task, "completed", tap ? "tapToSave" : undefined);
  if (!tap) removeLater(task, 10_000);
};
const again = (task: Task, state: DownloadState, note: DownloadNote, ms: number) => { task.view.tries++; hold(task, state, note); task.timer = setTimeout(() => { set(task, "queued"); pump(); }, ms); };
const fail = (task: Task, error: unknown) => {
  if (error instanceof Changed || (error instanceof HttpError && error.status === 416)) {
    if (task.restarted) return end(task, "failed", "changed");
    task.restarted = true;
    hold(task, "preparing");
    return void restart(task).then(() => { if (task.view.state === "preparing") { set(task, "queued"); pump(); } }, () => end(task, "failed", "diskFailed"));
  }
  if (error instanceof HttpError) {
    task.view.serverText = error.message;
    if (error.status === 401) return expireAll();
    if (error.status === 403) return end(task, "revoked");
    if (error.status === 404) { task.view.canRetry = false; return end(task, "failed", "gone"); }
    if (error.status === 429 && task.view.tries < 5) return again(task, "preparing", "waitTurn", (error.after || 3) * 1000);
    return error.status >= 500 ? hold(task, "unavailable") : end(task, "failed");
  }
  // A lost connection is a TypeError; anything else is this device refusing to store the file.
  if ((error as Error).name !== "TypeError") return end(task, "failed", "diskFailed");
  if (task.view.tries < WAITS.length) return again(task, "interrupted", "again", WAITS[task.view.tries]!);
  hold(task, "interrupted");
};
const run = async (task: Task) => {
  const attempt = ++task.attempt;
  const current = () => task.attempt === attempt;
  const control = (task.control = new AbortController());
  task.running = true;
  try {
    set(task, "checking");
    const meta = await (await request(`/documents/${task.view.id}`, { signal: control.signal })).json();
    if (!current()) return;
    if (task.etag && task.etag !== meta.etag) await restart(task);
    Object.assign(task, { etag: meta.etag, session: meta.session, type: meta.type });
    Object.assign(task.view, { size: meta.size, name: safeName(meta.name) });
    if (task.mode === "browser") {
      click(`/documents/${task.view.id}/content?s=${encodeURIComponent(meta.session)}`, task.view.name);
      task.running = false;
      set(task, "browser", "inBrowser");
      return removeLater(task, 10_000);
    }
    set(task, "connecting");
    while (task.view.loaded < task.view.size) { await piece(task, control.signal, current); if (!current()) return; task.view.tries = 0; }
    await finish(task, current);
  } catch (error) {
    if (current()) fail(task, error);
  } finally {
    if (current()) task.running = false;
    pump();
  }
};
export const start = ({ id, name, size }: { id: string; name: string; size: number }) => {
  const existing = tasks.get(id);
  if (existing && LIVE.includes(existing.view.state)) return publish();
  if (existing) remove(id);
  const pick = picker();
  const task: Task = { view: { id, name: safeName(name), size, loaded: 0, state: "queued", tries: 0, canRetry: true, canSave: false }, mode: size <= MEMORY ? "memory" : pick ? "disk" : "browser", attempt: 0, running: false, chunks: [], type: "", restarted: false };
  tasks.set(id, task);
  if (task.mode !== "disk") { set(task, "queued"); return pump(); }
  set(task, "preparing");
  // The question where to save may only be asked during the tap itself.
  pick!.call(window, { suggestedName: task.view.name }).then(
    async (handle) => { try { task.writer = await handle.createWritable(); set(task, "queued"); pump(); } catch { end(task, "failed", "diskFailed"); } },
    (error: Error) => { if (error.name === "AbortError") return remove(id); task.mode = "browser"; set(task, "queued"); pump(); },
  );
};
/** The sign-in is gone: nothing goes on, and nothing half-read is kept. */
export const expireAll = () => { for (const task of tasks.values()) if (LIVE.includes(task.view.state) || task.view.state === "paused") end(task, "expired"); };
export const cancelAll = () => { for (const id of [...tasks.keys()]) remove(id); };
