/**
 * Files on their way into a course: reserve a place, send the bytes straight to the storage, then let the server check
 * them. It lives outside the pages, so an upload goes on while the admin moves around in the app.
 */
import type { AdminFile } from "@/server/core/admin/files";
import type { AdminText } from "@/text/admin";
import { fill } from "@/text/fill";

export interface Place { courseId: string; chapterId?: string | null; lectureId?: string | null }
export const placeKey = (p: Place) => `${p.courseId}/${p.chapterId ?? ""}/${p.lectureId ?? ""}`;
type T = AdminText["files"];
export class Problem extends Error { constructor(message: string, public more: { status?: number; code?: string; waivable?: boolean; retry?: boolean } = {}) { super(message); } }

export const api = async <R,>(path: string, t: T, data?: object): Promise<R> => {
  let response: Response;
  try {
    response = await fetch(`/admin/documents/${path}`, { method: data ? "POST" : "GET", cache: "no-store", ...(data ? { headers: { "content-type": "application/json" }, body: JSON.stringify(data) } : {}) });
  } catch { throw new Problem(t.noServer, { retry: true }); }
  const body = await response.json().catch(() => null);
  if (response.ok && body) return body as R;
  if (response.status === 401) throw new Problem(t.signedOut, { status: 401, retry: true });
  throw new Problem(typeof body?.error === "string" && /[^a-z_]/.test(body.error) ? body.error : fill(t.requestFailed, { status: response.status }), { status: response.status, code: body?.code, waivable: !!body?.waivable, retry: response.status >= 500 || response.status === 429 });
};

export interface Upload { id: number; place: Place; file: File; replaces: AdminFile | null; state: "waiting" | "sending" | "checking" | "done" | "failed"; sent: number; why: string; retry: boolean; waivable: boolean; fileId: string | null }
interface Job extends Upload { published: boolean; trusted: boolean; stored: boolean; gone: boolean; request: XMLHttpRequest | null; t: T }

let jobs: readonly Job[] = [];
let shown: readonly Upload[] = [];
const listeners = new Set<() => void>();
const finished = new Set<(upload: Upload) => void>();
const isBusy = () => jobs.some((j) => j.state === "waiting" || j.state === "sending" || j.state === "checking");
const warn = (event: BeforeUnloadEvent) => event.preventDefault();
const tellAll = () => {
  shown = jobs.map(({ id, place, file, replaces, state, sent, why, retry, waivable, fileId }) => ({ id, place, file, replaces, state, sent, why, retry, waivable, fileId }));
  window[isBusy() ? "addEventListener" : "removeEventListener"]("beforeunload", warn);
  for (const listener of listeners) listener();
};
const set = (job: Job, values: Partial<Job>) => { Object.assign(job, values); tellAll(); };
export const uploads = {
  subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  now: () => shown,
  none: (): readonly Upload[] => NOTHING,
  /** Called after an upload ends well, or is given up. */
  onEnd: (listener: (upload: Upload) => void) => { finished.add(listener); return () => { finished.delete(listener); }; },
};
const NOTHING: readonly Upload[] = [];

// Places are reserved one after the other, so files keep the order they were chosen in.
let line: Promise<unknown> = Promise.resolve();
const inLine = <R,>(work: () => Promise<R>): Promise<R> => { const result = line.then(work); line = result.catch(() => {}); return result; };
const forget = async (job: Job) => { const { fileId } = job; job.fileId = null; job.stored = false; if (fileId) await api(`${fileId}/delete`, job.t, {}).catch(() => {}); }; // already gone, or cleaned up later
const put = (job: Job, to: { url: string; headers: Record<string, string> }) => new Promise<void>((resolve, reject) => {
  const request = new XMLHttpRequest(); // fetch() cannot report how much has been sent
  job.request = request;
  request.open("PUT", to.url);
  for (const [name, value] of Object.entries(to.headers)) request.setRequestHeader(name, value);
  request.upload.onprogress = (e) => { if (e.lengthComputable) set(job, { sent: e.loaded / e.total }); };
  request.onload = () => (request.status >= 200 && request.status < 300 ? resolve() : reject(new Problem(fill(job.t.storageRefused, { status: request.status }), { retry: true })));
  request.onerror = request.onabort = () => reject(new Problem(job.t.cut, { retry: true }));
  request.send(job.file);
});
const end = (job: Job) => { jobs = jobs.filter((j) => j !== job); tellAll(); for (const listener of finished) listener(job); };

const run = async (job: Job) => {
  try {
    if (!job.stored) {
      await forget(job); // what a failed attempt left behind
      set(job, { state: "sending", sent: 0 });
      const { file, upload } = await inLine(() => api<{ file: AdminFile; upload: { url: string; headers: Record<string, string> } }>("uploads", job.t, { ...job.place, replaceId: job.replaces?.id, published: job.published, filename: job.file.name, size: job.file.size }));
      job.fileId = file.id;
      if (job.gone) return await forget(job);
      await put(job, upload);
      job.stored = true;
    }
    if (job.gone) return await forget(job);
    set(job, { state: "checking" });
    for (let i = 0; ; i++) {
      try { await api(`${job.fileId}/complete`, job.t, job.trusted ? { trusted: true } : {}); break; } catch (error) {
        if ((error as Problem).more?.code !== "processing" || i >= 60) throw error;
        await new Promise((done) => setTimeout(done, 2000));
      }
    }
    job.state = "done";
    if (!job.gone) end(job);
  } catch (error) {
    if (job.gone) return;
    const more = error instanceof Problem ? error.more : { retry: true };
    if (more.code === "missing") job.stored = false;
    const retry = !!more.retry || more.code === "missing" || more.code === "processing";
    if (!retry) await forget(job);
    set(job, { state: "failed", why: (error as Error).message, retry, waivable: !!more.waivable && !job.trusted });
  } finally {
    job.request = null;
  }
};
let running = 0;
const pump = () => {
  while (running < 3) {
    const job = jobs.find((j) => j.state === "waiting");
    if (!job) return;
    job.state = "sending";
    running++;
    void run(job).finally(() => { running--; pump(); });
  }
};
let last = 0;
export const send = (place: Place, file: File, t: T, { replaces = null, published = true }: { replaces?: AdminFile | null; published?: boolean } = {}) => {
  jobs = [...jobs, { id: ++last, place, file, replaces, published, t, state: "waiting", sent: 0, why: "", retry: false, waivable: false, trusted: false, stored: false, gone: false, request: null, fileId: null }];
  pump();
  tellAll();
};
const find = (id: number) => jobs.find((j) => j.id === id);
export const again = (id: number, trusted = false) => { const job = find(id); if (job) { set(job, { state: "waiting", why: "", trusted: trusted || job.trusted, waivable: false }); pump(); } };
export const giveUp = async (id: number) => { const job = find(id); if (!job) return; job.gone = true; job.request?.abort(); jobs = jobs.filter((j) => j !== job); tellAll(); await forget(job); for (const listener of finished) listener(job); };

/** Files chosen for something that did not exist yet. The course page picks them up when it opens. */
export const chosen: { place: Place; files: File[] }[] = [];
