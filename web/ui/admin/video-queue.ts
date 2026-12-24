/**
 * New videos on their way: chosen here, encoded and sent by the encoder's own thread (encoder/worker.ts). It lives outside the
 * pages, so everything goes on while the admin moves around in the app. After a closed tab the server still knows what was
 * begun, and the browser remembers where the file lies.
 */
import type { News, Order, ToWorker, Trouble } from "@/encoder/talk";
import { ENCODER_JS } from "@/ui/generated";

type Handle = FileSystemFileHandle & { queryPermission?: (o: object) => Promise<PermissionState>; requestPermission?: (o: object) => Promise<PermissionState> };
export interface Picked { file: File; handle?: Handle }
export interface Waiting { videoId: string; courseId: string; chapterId: string; title: string; batch: string; place: number; file: { name: string; size: number; print: string } }
/** `open`: begun earlier and not running here. `elsewhere`: another tab is working on it. */
export interface Row { id: string; title: string; name: string; news: News | null; state: News["step"] | "open" | "elsewhere"; remembered?: boolean; courseId: string; /** stopped, and tries again by itself */ soon?: boolean }

let rows: Row[] = [];
const orders = new Map<string, Order>();
const handles = new Map<string, Handle>();
const waiting = new Map<string, Waiting>();
const listeners = new Set<() => void>();
const ended = new Set<() => void>();
const NOTHING: Row[] = [];
const RUNNING = ["waiting", "preparing", "working", "publishing"];
const running = (row: Row) => RUNNING.includes(row.state);
const busy = (row: Row) => running(row) || !!row.soon;
const warn = (event: BeforeUnloadEvent) => event.preventDefault();
let awake: WakeLockSentinel | null = null;
let asleep = true;
/** A computer that goes to sleep stops everything, so it is asked to stay awake while something runs. */
const stayAwake = async () => {
  const wanted = rows.some(busy);
  if (wanted && !awake && asleep && document.visibilityState === "visible") { asleep = false; try { awake = await navigator.wakeLock.request("screen"); awake.addEventListener("release", () => { awake = null; }); } catch { /* not offered: it goes on without */ } asleep = true; }
  if (!rows.some(busy) && awake) void awake.release();
};
const change = (next: Row[]) => { rows = next; window[rows.some(busy) ? "addEventListener" : "removeEventListener"]("beforeunload", warn); void stayAwake(); for (const listener of listeners) listener(); };
const set = (id: string, values: Partial<Row>) => change(rows.map((row) => (row.id === id ? { ...row, ...values } : row)));

/** Where the files lie, kept by the browser itself. Losing it only means that the file has to be chosen again. */
const memory = async <T,>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> => {
  try {
    const db = await new Promise<IDBDatabase>((go, no) => { const open = indexedDB.open("ohs-videos", 1); open.onupgradeneeded = () => open.result.createObjectStore("files"); open.onsuccess = () => go(open.result); open.onerror = open.onblocked = () => no(open.error); });
    try { return await new Promise<T>((go, no) => { const t = db.transaction("files", mode); const request = work(t.objectStore("files")); t.oncomplete = () => go(request.result); t.onerror = t.onabort = () => no(t.error); }); } finally { db.close(); }
  } catch { return undefined; }
};
const forget = (videoId?: string) => { if (videoId) void memory("readwrite", (s) => s.delete(videoId)); };

// ---------------------------------------------------------------- trying again
/** Trouble that passes: nobody has to sit beside it. After 15 seconds, 30, 60 and so on, up to every quarter of an hour. */
const PASSES: Trouble[] = ["server", "storage", "encode"];
const tries = new Map<string, { n: number; sent: number; timer?: ReturnType<typeof setTimeout> }>();
const calm = (id: string) => { clearTimeout(tries.get(id)?.timer); };
const later = (news: News): boolean => {
  const before = tries.get(news.id);
  // Something was sent since the last time: it is getting on, so the count begins anew.
  const n = before && news.sent <= before.sent ? before.n + 1 : 1;
  if (!news.again || !PASSES.includes(news.trouble!) || (news.trouble === "encode" && n > 3)) { tries.delete(news.id); return false; }
  clearTimeout(before?.timer);
  tries.set(news.id, { n, sent: news.sent, timer: setTimeout(() => retry(news.id), Math.min(900, 15 * 2 ** (n - 1)) * 1000) });
  return true;
};
const retry = (id: string) => { calm(id); const order = orders.get(id); if (!order || !rows.some((r) => r.id === id && r.soon)) return; set(id, { state: "waiting", soon: false }); post({ do: "add", order }); };

// ---------------------------------------------------------------- the worker
let worker: Worker | null = null;
let silent = 0;
let watch: ReturnType<typeof setInterval> | undefined;
const crashes = new Map<string, number>();
const post = (message: ToWorker) => { (worker ??= hire()).postMessage(message); };
const hire = () => {
  const made = new Worker(ENCODER_JS, { name: "encoder" });
  silent = 0;
  made.onmessage = ({ data }: MessageEvent<{ beat?: true; news?: News }>) => { silent = 0; if (data.news) heard(data.news); };
  made.onerror = (event) => { event.preventDefault(); restart(made); };
  // Counted in ticks, not in time: after the computer has slept, nothing has gone wrong yet.
  clearInterval(watch);
  watch = setInterval(() => { if (++silent > 12) restart(made); }, 5000);
  return made;
};
/** The thread died, out of memory for example. What it had sent is safe; a new one goes on from there. */
const restart = (dead: Worker) => {
  if (worker !== dead) return;
  dead.terminate();
  clearInterval(watch);
  worker = null;
  for (const row of rows.filter(running)) {
    const again = (crashes.get(row.id) ?? 0) + (row.state === "waiting" ? 0 : 1);
    crashes.set(row.id, again);
    const order = orders.get(row.id);
    // The same lecture three times: something about it is too much for this computer, and the others should get their turn.
    if (!order || again >= 3) set(row.id, { state: "failed", news: { ...(row.news ?? { id: row.id, encoded: 0, sent: 0 }), step: "failed", offline: false, trouble: "encode", again: true } });
    else setTimeout(() => { if (rows.some((r) => r.id === row.id)) post({ do: "add", order }); }, 1000 * again);
  }
};
const heard = (news: News) => {
  const row = rows.find((r) => r.id === news.id);
  const order = orders.get(news.id);
  if (!row || !order) return;
  if (news.videoId && order.videoId !== news.videoId) {
    order.videoId = news.videoId;
    const handle = handles.get(news.id);
    if (handle) void memory("readwrite", (s) => s.put(handle, news.videoId!));
    // The server knew this upload already: then its row "begun earlier" is this one.
    rows = rows.filter((r) => r.id === news.id || r.id !== news.videoId);
  }
  set(news.id, { news, state: news.step, soon: news.step === "failed" && later(news) });
  if (news.step === "done") { calm(news.id); tries.delete(news.id); forget(news.videoId); orders.delete(news.id); handles.delete(news.id); for (const listener of ended) listener(); }
};

// ---------------------------------------------------------------- what the pages use
export const canEncode = () => typeof VideoEncoder !== "undefined" && typeof VideoDecoder !== "undefined" && typeof OffscreenCanvas !== "undefined" && typeof Worker !== "undefined" && isSecureContext;
export const VIDEO_TYPES = "video/*,.mp4,.m4v,.mov,.mkv,.webm,.ts";
const newId = () => crypto.randomUUID();
export const titleOf = (name: string) => name.replace(/\.[^.]{1,5}$/, "").replace(/[_\s]+/g, " ").trim().slice(0, 256);
/** Asks the browser not to clear what it remembers when the disk fills up. Chrome and Edge decide without a question. */
const keep = () => { if (canRemember()) void navigator.storage?.persist?.().catch(() => {}); };
const begin = (order: Order, name: string, handle?: Handle) => {
  orders.set(order.id, order);
  if (handle) handles.set(order.id, handle);
  change([...rows.filter((r) => r.id !== order.videoId), { id: order.id, title: order.title, name, news: null, state: "waiting", courseId: order.courseId }]);
  post({ do: "add", order });
};
export const addVideos = (courseId: string, chapterId: string, videos: (Picked & { title: string })[]) => {
  const batch = newId();
  keep();
  for (const [place, { file, handle, title }] of videos.entries()) begin({ id: newId(), file, title, courseId, chapterId, batch, place }, file.name, handle);
};
/**
 * Browsers with this window remember the file, so that a closed tab needs one press to go on. Chromium 153 ends altogether when
 * a private window takes a remembered file out again; in 158 that is repaired. A page cannot tell a private window, so before
 * 158 nothing is remembered and the file is simply chosen again.
 */
const REPAIRED = 158;
export const canRemember = () => {
  const { userAgentData } = navigator as { userAgentData?: { brands: { brand: string; version: string }[] } };
  return typeof (window as { showOpenFilePicker?: unknown }).showOpenFilePicker === "function" && Number(userAgentData?.brands.find(({ brand }) => brand === "Chromium")?.version) >= REPAIRED;
};
export const pickVideos = async (): Promise<Picked[]> => {
  const open = (window as unknown as { showOpenFilePicker: (o: object) => Promise<Handle[]> }).showOpenFilePicker;
  try { return await Promise.all((await open({ id: "videos", multiple: true, types: [{ description: "Video", accept: { "video/*": [".mp4", ".m4v", ".mov", ".mkv", ".webm", ".ts"] } }] })).map(async (handle) => ({ handle, file: await handle.getFile() }))); } catch (error) { if ((error as Error).name === "AbortError") return []; throw error; }
};
const follow = (w: Waiting, file: File, handle?: Handle) => { waiting.delete(w.videoId); begin({ id: newId(), file, title: w.title, courseId: w.courseId, chapterId: w.chapterId, batch: w.batch, place: w.place, videoId: w.videoId, print: w.file.print }, w.file.name, handle); };
/** Goes on with one that was begun before. Answers false when the file has to be chosen again. */
const goOn = async (videoId: string, ask: boolean): Promise<boolean> => {
  const w = waiting.get(videoId);
  if (!w) return true;
  const handle = await memory<Handle | undefined>("readonly", (s) => s.get(videoId));
  if (!handle) return false;
  try {
    if (handle.queryPermission && (await handle.queryPermission({ mode: "read" })) !== "granted" && (!ask || (await handle.requestPermission!({ mode: "read" })) !== "granted")) return !ask;
    const file = await handle.getFile();
    if (file.size !== w.file.size) return false;
    if (waiting.has(videoId)) follow(w, file, handle);
    return true;
  } catch { return false; }
};
export const videos = {
  subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  now: () => rows,
  none: () => NOTHING,
  onDone: (listener: () => void) => { ended.add(listener); return () => { ended.delete(listener); }; },
  /** Asks what this admin began and did not finish. */
  load: async () => {
    try {
      const response = await fetch("/admin/videos/open", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      if (!response.ok) return;
      const { uploads } = (await response.json()) as { uploads: Waiting[] };
      const held = new Set((await navigator.locks.query()).held?.map((lock) => lock.name));
      const kept = new Set((await memory<IDBValidKey[]>("readonly", (s) => s.getAllKeys()))?.map(String));
      const mine = new Set([...orders.values()].map((o) => o.videoId));
      const others = uploads.filter((u) => !mine.has(u.videoId));
      waiting.clear();
      for (const u of others) waiting.set(u.videoId, u);
      change([...rows.filter((r) => r.state !== "open" && r.state !== "elsewhere"), ...others.map((u): Row => ({ id: u.videoId, title: u.title, name: u.file.name, news: null, state: held.has(`ohs-video-${u.videoId}`) ? "elsewhere" : "open", remembered: kept.has(u.videoId), courseId: u.courseId }))]);
      // Another tab has it, or had it a moment ago: when that tab lets go, look again.
      for (const u of others) if (held.has(`ohs-video-${u.videoId}`)) void navigator.locks.request(`ohs-video-${u.videoId}`, () => {}).then(() => { if (rows.some((r) => r.id === u.videoId && r.state === "elsewhere")) void videos.load(); });
      // Where the admin allowed it for good, it goes on by itself.
      for (const u of others) if (!held.has(`ohs-video-${u.videoId}`) && kept.has(u.videoId)) await goOn(u.videoId, false);
    } catch { /* without a network there is nothing to show yet */ }
  },
  goOn: async (id: string) => { if (await goOn(id, true)) return; if (rows.some((r) => r.id === id)) set(id, { remembered: false }); },
  goOnWith: (id: string, file: File) => { const w = waiting.get(id); if (w) follow(w, file); },
  again: (id: string, file?: File) => { crashes.delete(id); const order = orders.get(id); if (!order) return; if (file) order.file = file; calm(id); set(id, { state: "waiting", soon: false }); post({ do: "add", order }); },
  remove: (id: string) => {
    const videoId = orders.get(id)?.videoId ?? (waiting.has(id) ? id : undefined);
    const over = rows.find((r) => r.id === id)?.state === "done";
    if (orders.has(id)) post({ do: "drop", id });
    if (videoId && !over) void fetch("/admin/videos/drop", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ videoId }) }).catch(() => {});
    if (!over) forget(videoId);
    orders.delete(id); handles.delete(id); waiting.delete(id); crashes.delete(id); calm(id); tries.delete(id);
    change(rows.filter((r) => r.id !== id));
  },
};
if (typeof window !== "undefined") {
  // The network is back, or the admin is (having signed in in another tab, perhaps): nobody waits any longer.
  const go = () => { if (worker) post({ do: "online" }); };
  addEventListener("online", () => { go(); for (const row of rows) if (row.soon) retry(row.id); });
  document.addEventListener("visibilitychange", () => { void stayAwake(); if (document.visibilityState === "visible") go(); });
}
