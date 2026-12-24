/** Talks to the app and to the storage, and does not give up because a line is bad. Only this file knows what a failed request means. */
import { DETOUR_BYTES } from "./rules";
import { Stop, type Trouble } from "./talk";

/** No byte moved for this long: the connection is dead, whatever the system believes. */
const STALL_MS = 40_000;
const APP_MS = 60_000;
let wakers = new Set<() => void>();
/** The browser says the network is back: nobody waits any longer. */
export const online = () => { const now = wakers; wakers = new Set(); for (const go of now) go(); };
/** 1, 2, 4 … 60 seconds, each a little different, so that many requests do not come back at the same moment. */
export const pause = (tries: number, control: AbortSignal, least = 0) => new Promise<void>((go, no) => {
  const done = () => { clearTimeout(timer); wakers.delete(done); control.removeEventListener("abort", quit); go(); };
  const quit = () => { clearTimeout(timer); wakers.delete(done); no(control.reason); };
  const timer = setTimeout(done, Math.max(least, Math.min(60_000, 1000 * 2 ** Math.min(tries, 6)) * (0.6 + Math.random() * 0.4)));
  wakers.add(done);
  if (control.aborted) quit(); else control.addEventListener("abort", quit, { once: true });
});

export type Offline = (now: boolean, signedOut?: boolean) => void;
/** The session ended. Signing in again, in any tab, is enough: nothing that was made is thrown away for it. */
const signIn = (control: AbortSignal, offline: Offline) => { offline(true, true); return pause(4, control); };
const KNOWN: Trouble[] = ["badRequest", "missing", "tooBig", "tooTall", "tooMany", "titleBad", "chapterMissing", "incomplete", "uploadsOff"];
/** Asks the app. Without a network it waits as long as it takes; when the app itself is unwell, for some minutes. Every question may be asked twice. */
export const ask = async <T>(what: string, body: unknown, control: AbortSignal, offline: Offline = () => {}): Promise<T> => {
  for (let tries = 0, unwell = 0; ; tries++) {
    control.throwIfAborted();
    let response: Response, answer: Record<string, unknown>;
    try {
      response = await fetch(`/admin/videos/${what}`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(body), signal: AbortSignal.any([control, AbortSignal.timeout(APP_MS)]) });
      answer = (await response.json().catch(() => null)) ?? {};
    } catch { control.throwIfAborted(); offline(true); await pause(tries, control); continue; }
    if (response.status === 401) { await signIn(control, offline); continue; }
    offline(false);
    if (response.ok) return answer as T;
    if (response.status === 403) throw new Stop("signedOut", true);
    const trouble = KNOWN.find((code) => code === answer.code);
    if (trouble) throw new Refused(trouble, answer);
    if (response.status === 429) { await pause(3, control, Number(response.headers.get("retry-after") ?? 10) * 1000); continue; }
    // A plain "no" stays one; anything else may pass.
    if (++unwell > (response.status < 500 && response.status !== 408 ? 1 : 8)) throw new Stop("server", true);
    await pause(unwell, control);
  }
};
export class Refused extends Stop { constructor(trouble: Trouble, public answer: Record<string, unknown>) { super(trouble, false, { max: typeof answer.max === "number" ? answer.max : undefined }); } }

const put = (url: string, body: ArrayBuffer, control: AbortSignal) => new Promise<number>((go, no) => {
  const request = new XMLHttpRequest();
  let timer: ReturnType<typeof setTimeout>;
  const alive = () => { clearTimeout(timer); timer = setTimeout(() => request.abort(), STALL_MS); };
  const quit = () => request.abort();
  request.upload.onprogress = alive;
  request.onloadend = () => { clearTimeout(timer); control.removeEventListener("abort", quit); if (control.aborted) no(control.reason); else go(request.status); };
  request.open("PUT", url);
  if (control.aborted) return no(control.reason);
  control.addEventListener("abort", quit, { once: true });
  alive();
  request.send(body);
});

export interface Piece { videoId: string; q: string; n: number; body: ArrayBuffer; control: AbortSignal; offline: Offline; done: () => void; failed: (error: unknown) => void }
const FULL = 192 * 1024 ** 2;
const MOST = 8;
/** How long the way through the app is kept before the direct one is tried again. */
const DETOUR_MS = 5 * 60_000;
/** Sends finished pieces of all lectures. Starts with four at a time, sends more while that goes well and fewer when it does not. */
export class Sender {
  private queue: Piece[] = [];
  private urls = new Map<Piece, string>();
  private asking = new Map<string, Promise<void>>();
  private running = 0;
  private width = 4;
  private well = 0;
  private bytes = 0;
  private rooms: (() => void)[] = [];
  private detourUntil = 0;
  /** Waits until there is room for more, so that a slow line never fills the computer's memory. */
  async room(control: AbortSignal) { while (this.bytes > FULL) { control.throwIfAborted(); await new Promise<void>((go) => { this.rooms.push(go); control.addEventListener("abort", () => go(), { once: true }); }); } control.throwIfAborted(); }
  add(piece: Piece) { this.bytes += piece.body.byteLength; this.queue.push(piece); this.go(); }
  private go() { while (this.running < this.width && this.queue.length) { const piece = this.queue.shift()!; this.running++; void this.send(piece).then(piece.done, piece.failed).finally(() => { this.running--; this.urls.delete(piece); this.bytes -= piece.body.byteLength; const now = this.rooms; this.rooms = []; for (const go of now) go(); this.go(); }); } }
  /** One question to the app brings the addresses of all pieces that are waiting. */
  private async url(piece: Piece): Promise<string> {
    for (;;) {
      const url = this.urls.get(piece);
      if (url) return url;
      const busy = this.asking.get(piece.videoId);
      if (busy) { await busy.catch(() => {}); piece.control.throwIfAborted(); if (this.urls.has(piece)) continue; }
      const group = [piece, ...this.queue.filter((p) => p !== piece && p.videoId === piece.videoId && !this.urls.has(p))].slice(0, 24);
      const question = ask<{ urls: string[] }>("urls", { videoId: piece.videoId, pieces: group.map(({ q, n, body }) => ({ q, n, size: body.byteLength })) }, piece.control, piece.offline).then(({ urls }) => { for (const [i, p] of group.entries()) this.urls.set(p, urls[i]!); });
      this.asking.set(piece.videoId, question);
      try { await question; } finally { if (this.asking.get(piece.videoId) === question) this.asking.delete(piece.videoId); }
    }
  }
  private async send(piece: Piece) {
    const { control, body } = piece;
    for (let tries = 0, refused = 0, unreachable = 0; ; tries++) {
      control.throwIfAborted();
      const around = body.byteLength <= DETOUR_BYTES && (Date.now() < this.detourUntil || unreachable >= 3);
      const url = around ? `/admin/videos/piece/${piece.videoId}/${piece.q}/${piece.n}` : await this.url(piece);
      const status = await put(url, body, control);
      if (status >= 200 && status < 300) { piece.offline(false); if (around && Date.now() >= this.detourUntil) this.detourUntil = Date.now() + DETOUR_MS; if (++this.well >= 6 && this.width < MOST) { this.well = 0; this.width++; } return; }
      this.well = 0;
      this.width = Math.max(1, Math.ceil(this.width / 2));
      if (!status) { unreachable++; piece.offline(true); }
      else if (around && status === 401) { await signIn(control, piece.offline); continue; }
      else if (around && status === 403) throw new Stop("signedOut", true);
      else if (around && status === 404) throw new Stop("missing");
      else if (status === 403 || (status >= 400 && status < 500 && status !== 408 && status !== 429)) { this.urls.delete(piece); if (++refused > 4) throw new Stop("storage", true); }
      else if (++refused > 10) throw new Stop("storage", true);
      await pause(Math.max(refused, unreachable) - 1, control);
    }
  }
}
