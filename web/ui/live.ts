/**
 * The app's one open connection (server/core/lines.ts). Numbers, news, messages and who is there arrive over it by themselves,
 * so nothing asks for them again and again. It is given up a few minutes after the app goes into the background, and comes back
 * with it. Whoever connects is told how things stand, so nothing that happened meanwhile is missed.
 */
import type { Told } from "@/server/core/live";

export type Heard = Exclude<Told, { t: "answer" }> | { t: "open" } | { t: "lost" };
const PING_MS = 30_000;
const PONG_MS = 8000;
const HIDDEN_MS = 5 * 60_000;
const ANSWER_MS = 10_000;
const LONGEST_MS = 60_000;

let socket: WebSocket | null = null;
let wanted = false;
let was = false; // a connection has worked since the app was opened
let tries = 0;
let reading = "";
let retry: ReturnType<typeof setTimeout> | undefined;
let beat: ReturnType<typeof setTimeout> | undefined;
let silence: ReturnType<typeof setTimeout> | undefined;
let rest: ReturnType<typeof setTimeout> | undefined;
let count = 0;
let without: () => void = () => {};
const answers = new Map<number, (answer: Answer | null) => void>();
const listeners = new Set<(heard: Heard) => void>();
const tell = (heard: Heard) => { for (const listener of listeners) listener(heard); };
const isOpen = () => socket?.readyState === WebSocket.OPEN;
const seen = () => document.visibilityState === "visible";
const put = (message: object) => { if (isOpen()) socket!.send(JSON.stringify(message)); };
const here = () => put({ t: "here", on: seen(), with: reading });

const ping = () => {
  if (!isOpen()) return;
  clearTimeout(beat); clearTimeout(silence);
  socket!.send("ping");
  silence = setTimeout(() => drop(true), PONG_MS); // the network went without a word
};
/** Lets go of a connection at once; the browser may take long to notice that a dead one is closed. */
const drop = (again: boolean) => {
  const old = socket;
  socket = null;
  clearTimeout(beat); clearTimeout(silence);
  for (const answer of answers.values()) answer(null);
  answers.clear();
  if (old) { old.onopen = old.onmessage = old.onclose = null; old.close(); tell({ t: "lost" }); }
  if (again) later();
};
const later = (soon = false) => {
  clearTimeout(retry);
  if (!wanted || !seen()) return;
  if (!soon && tries > 0) without();
  // Everyone is cut off at the same moment when a new version is released, so nobody comes back in step.
  const wait = soon ? Math.random() * 1500 : !was && tries > 3 ? 5 * 60_000 : Math.min(LONGEST_MS, 1000 * 2 ** tries) * (0.5 + Math.random() / 2);
  tries++;
  retry = setTimeout(open, wait);
};
const open = () => {
  clearTimeout(retry);
  if (!wanted || socket || !seen() || navigator.onLine === false) return;
  let mine: WebSocket;
  try { mine = new WebSocket(`${location.origin.replace(/^http/, "ws")}/live`); } catch { return later(); }
  socket = mine;
  silence = setTimeout(() => drop(true), 15_000);
  mine.onopen = () => { clearTimeout(silence); was = true; here(); beat = setTimeout(ping, PING_MS); tell({ t: "open" }); };
  mine.onmessage = ({ data }: MessageEvent<string>) => {
    clearTimeout(silence); clearTimeout(beat);
    beat = setTimeout(ping, PING_MS);
    tries = 0;
    if (data === "pong") return;
    let heard: Told;
    try { heard = JSON.parse(data) as Told; } catch { return; }
    if (heard.t === "answer") { answers.get(heard.n)?.({ status: heard.status, body: heard.body as Record<string, unknown> }); answers.delete(heard.n); } else tell(heard);
  };
  mine.onclose = ({ code }) => {
    drop(false);
    // Signed out. After a changed password the app has a new sign-in already, so it does ask again, only not at once.
    if (code === 4401) { tries = Math.max(tries, 2); dispatchEvent(new Event("ohs:signed-out")); }
    later(code === 4000);
  };
};
const shown = () => {
  clearTimeout(rest);
  if (!seen()) { here(); clearTimeout(retry); rest = setTimeout(() => drop(false), HIDDEN_MS); return; }
  if (isOpen()) { here(); ping(); } else { tries = 0; open(); }
};
const online = () => { tries = 0; if (isOpen()) ping(); else { drop(false); open(); } };
const leave = () => drop(false); // otherwise the browser cannot keep the page for the "back" button
const back = (e: PageTransitionEvent) => { if (e.persisted) shown(); };

export interface Answer { status: number; body: Record<string, unknown> }
export const live = {
  subscribe: (listener: (heard: Heard) => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  isOpen,
  /** `fallback` runs when no connection can be had, once for each attempt. */
  start: (fallback: () => void) => {
    wanted = true; tries = 0; without = fallback;
    document.addEventListener("visibilitychange", shown);
    addEventListener("online", online); addEventListener("pagehide", leave); addEventListener("pageshow", back);
    open();
    return () => {
      wanted = false;
      clearTimeout(retry); clearTimeout(rest);
      document.removeEventListener("visibilitychange", shown);
      removeEventListener("online", online); removeEventListener("pagehide", leave); removeEventListener("pageshow", back);
      drop(false);
    };
  },
  /** Whose chat is on the screen, so that no notification is sent for what is being read. */
  reading: (id: string) => { if (reading !== id) { reading = id; here(); } },
  typing: (id: string) => put({ t: "typing", with: id }),
  /** Over the connection when there is one, as a request when not. Everything asked this way may be asked twice. */
  ask: async (verb: string, body: object): Promise<Answer> => {
    if (isOpen()) {
      const n = ++count;
      const answer = await new Promise<Answer | null>((done) => {
        const timer = setTimeout(() => { answers.delete(n); done(null); }, ANSWER_MS);
        answers.set(n, (a) => { clearTimeout(timer); done(a); });
        put({ t: "chat", n, verb, body });
      });
      if (answer) return answer;
    }
    const answer = await fetch(`/admin/chat/${verb}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) }).catch(() => null);
    if (answer?.status === 401) dispatchEvent(new Event("ohs:signed-out"));
    return { status: answer?.status ?? 0, body: ((await answer?.json().catch(() => ({}))) ?? {}) as Record<string, unknown> };
  },
};
