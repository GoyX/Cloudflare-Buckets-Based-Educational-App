/**
 * Runs the app on Cloudflare Workers. Built with `npm run build:worker`, tried with `wrangler dev`.
 *
 * A Worker lives for one request, so it cannot keep a database connection. One Durable Object ("Core") holds the
 * connection and does everything that needs the database; the Worker asks it by a direct call. Passwords are hashed
 * and push messages sent by objects of their own ("Helper"): hashing is slow on purpose and would hold everybody
 * else up, and one call may only contact fifty addresses.
 *
 * Pages are drawn in Core as well: on the free plan a Worker may compute for 10 ms per request and an object for 30
 * seconds, and there the database is one step away. With PAGES_IN=worker (paid plan, many visitors at once) the
 * Workers draw them side by side instead.
 *
 * An object stays where it was first made. Its distance to the database is in the log line "db.connected"; above
 * 10 ms, set CORE_NAME to another word and a new one is made. Nothing is kept in it, so nothing is lost.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { DurableObject, env as bindings, waitUntil } from "cloudflare:workers";
import bcrypt from "bcryptjs";
// @ts-ignore: made by the build
import pages from "../.open-next/worker.js";
import { type Answer, run } from "../server/core";
import { ENDED, type Who, type Wire, useWires } from "../server/core/live";
import { enter, greet, heard, left, sweep } from "../server/core/lines";
import { forgetDb } from "../server/core/db";
import { housekeeping } from "../server/core/housekeeping";
import { log, onBackgroundWork } from "../server/core/log";
import { useEmbedder } from "../server/core/meaning";
import { onSoon } from "../server/core/later";
import { useHasher } from "../server/core/passwords";
import { type PushJob, sendBatch, useDelivery } from "../server/core/push";
import { LIVE, front, liveCookie, liveDoor } from "../server/http/front";

interface Bindings { LOCAL_TEST?: string; CORE_NAME?: string; PAGES_IN?: string; AI?: { run(model: string, input: { text: string[] }): Promise<{ data: number[][] }> }; CORE: Room<Core>; HELPER: Room<Helper>; ASSETS: { fetch(request: Request): Promise<Response> } }
interface Room<T> { getByName(name: string): T }
interface Page { request: Record<string, string>; response: Record<string, string> }
const env = bindings as unknown as Bindings;
const HOUR = 3_600_000;
/** Set while a page is drawn inside Core, where the core is called directly. */
const inside = new AsyncLocalStorage<true>();
const core = () => env.CORE.getByName(env.CORE_NAME || "core");
/**
 * An object is stopped for a moment at each release, and now and then moved by Cloudflare. Whoever asked just then would see
 * an error, so a question that only reads is asked again. What may have been carried out already is never repeated.
 */
const READS = new Set(["playable", "videoList", "videoKey", "fileAccess", "pulse", "news", "searchIndex", "signupState", "adminVideos", "appearance", "adminChat"]);
const again = async <T>(may: boolean, work: () => Promise<T>): Promise<T> => {
  for (let attempt = 1; ; attempt++) {
    try { return await work(); } catch (err) {
      if (!may || attempt === 3 || (err as { overloaded?: boolean }).overloaded) throw err; // an overloaded object gets no more work
      await new Promise((resolve) => setTimeout(resolve, 150 * attempt + Math.random() * 100));
    }
  }
};

const draw = async (request: Request, page: Page, settings: unknown, ctx: unknown): Promise<Response> => {
  const headers = new Headers(request.headers);
  for (const [name, value] of Object.entries(page.request)) headers.set(name, value);
  const drawn: Response = await pages.fetch(new Request(request, { headers }), settings, ctx);
  const answer = new Response(drawn.body, drawn);
  for (const [name, value] of Object.entries(page.response)) if (!answer.headers.has(name)) answer.headers.set(name, value);
  return answer;
};

/** An open connection as the runtime gives it. It outlives the object's memory, so who it belongs to is written on it. */
interface Socket { readyState: number; send(message: string): void; close(code?: number, reason?: string): void; accept(): void; serializeAttachment(value: unknown): void; deserializeAttachment(): { who: Who; at: number } }
interface Runtime { acceptWebSocket(socket: Socket): void; getWebSockets(): Socket[]; setWebSocketAutoResponse(pair: unknown): void; getWebSocketAutoResponseTimestamp(socket: Socket): Date | null }
declare const WebSocketPair: new () => { 0: Socket; 1: Socket };
declare const WebSocketRequestResponsePair: new (request: string, response: string) => unknown;

export class Core extends DurableObject {
  private lines = new Map<Socket, Wire>();
  private sweeping: ReturnType<typeof setInterval> | undefined;
  constructor(ctx: never, settings: never) {
    super(ctx, settings);
    forgetDb();
    // Several, so that people who sign in at the same moment do not wait for each other.
    const one = () => env.HELPER.getByName(String(Math.floor(Math.random() * 8)));
    useHasher({ hash: (password, rounds) => one().hash(password, rounds), compare: (password, hash) => one().compare(password, hash) });
    useDelivery((jobs, batch) => env.HELPER.getByName(`push-${batch}`).push(jobs));
    const ai = env.LOCAL_TEST ? undefined : env.AI; // the tests bring their own
    if (ai) useEmbedder(async (text) => (await ai.run("@cf/baai/bge-m3", { text })).data);
    onSoon((ms) => { void this.wake(ms); });
    // "ping" is answered by the runtime, without waking or billing the object.
    this.runtime.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    useWires(() => this.open());
    if (this.runtime.getWebSockets().length) this.watch();
    void this.wake(5000);
  }
  private get runtime() { return this.ctx as unknown as Runtime; }
  private line(socket: Socket): Wire {
    let wire = this.lines.get(socket);
    if (wire) return wire;
    const kept = socket.deserializeAttachment();
    wire = {
      who: kept.who, keep: () => socket.serializeAttachment({ who: wire!.who, at: Date.now() }), send: (message) => socket.send(message),
      close: (code) => { this.lines.delete(socket); socket.close(code); },
      silent: () => Date.now() - Math.max(kept.at, this.runtime.getWebSocketAutoResponseTimestamp(socket)?.getTime() ?? 0),
    };
    this.lines.set(socket, wire);
    return wire;
  }
  private open() { return this.runtime.getWebSockets().filter((socket) => socket.readyState === 1).map((socket) => this.line(socket)); }
  private watch() {
    this.sweeping ??= setInterval(() => { sweep(); if (!this.open().length) { clearInterval(this.sweeping); this.sweeping = undefined; } }, 30_000);
  }
  /** Opens a connection for whoever the door let in; someone who is signed out is told so and hung up on. */
  private async connect(asked: string): Promise<Response> {
    const { 0: theirs, 1: ours } = new WebSocketPair();
    const entry = await enter(JSON.parse(asked));
    const headers = new Headers(entry?.token ? { "set-cookie": liveCookie(entry.token) } : {});
    if (entry) {
      this.runtime.acceptWebSocket(ours);
      ours.serializeAttachment({ who: entry.who, at: Date.now() });
      this.watch();
      waitUntil(greet(this.line(ours)).catch((err) => log.warn("live.greet_failed", { err })));
    } else { ours.accept(); ours.close(ENDED.out); }
    return new Response(null, { status: 101, headers, webSocket: theirs } as ResponseInit);
  }
  webSocketMessage(socket: Socket, message: unknown) { return heard(this.line(socket), message); }
  webSocketClose(socket: Socket) { const { who } = this.line(socket); this.lines.delete(socket); left(who); }
  webSocketError(socket: Socket) { this.webSocketClose(socket); }
  /** Brings the next round of housekeeping forward, never back. */
  private async wake(ms: number) {
    const at = await this.ctx.storage.getAlarm();
    if (at === null || at > Date.now() + ms) await this.ctx.storage.setAlarm(Date.now() + ms);
  }
  run(name: string, args: unknown[]): Promise<Answer<unknown>> { return run(name, args); }
  /** Draws a page, or opens a connection. Only the Worker below can reach this. */
  fetch(request: Request): Promise<Response> {
    const headers = new Headers(request.headers);
    const asked = headers.get("x-ohs-live");
    if (asked) return this.connect(asked);
    const page = JSON.parse(headers.get("x-ohs-page")!) as Page;
    headers.delete("x-ohs-page");
    return inside.run(true, () => draw(new Request(request, { headers }), page, env, this.ctx));
  }
  async alarm() {
    const again = await housekeeping().catch((err) => { log.warn("housekeeping.failed", { err }); return false; });
    await this.wake(again ? 20_000 : HOUR);
  }
}
export class Helper extends DurableObject {
  hash(password: string, rounds: number) { return bcrypt.hash(password, rounds); }
  compare(password: string, hash: string) { return bcrypt.compare(password, hash); }
  push(jobs: PushJob[]) { return sendBatch(jobs); }
}

onBackgroundWork((work) => waitUntil(work));
globalThis.__ohsRun = (name, args) => (inside.getStore() ? run(name, args) : again(READS.has(name), () => core().run(name, args)));

export default {
  async fetch(request: Request, settings: unknown, ctx: unknown): Promise<Response> {
    try {
      const { pathname } = new URL(request.url);
      if (pathname.startsWith("/_next/")) return await pages.fetch(request, settings, ctx);
      const headers = new Headers(request.headers);
      for (const name of [...headers.keys()]) if (name.startsWith("x-ohs-")) headers.delete(name);
      const ip = request.headers.get("cf-connecting-ip") ?? "";
      if (pathname === LIVE) {
        const door = liveDoor(request, ip);
        if ("response" in door) return door.response;
        return await core().fetch(new Request(request.url, { headers: { upgrade: "websocket", "x-ohs-live": JSON.stringify(door.ctx) } }));
      }
      const outcome = await front(request, ip);
      if ("response" in outcome) return outcome.response;
      if (env.PAGES_IN === "worker") return await draw(new Request(request, { headers }), outcome.page, settings, ctx);
      headers.set("x-ohs-page", JSON.stringify(outcome.page));
      const drawn = await again(request.method === "GET" || request.method === "HEAD", () => core().fetch(new Request(request, { headers })));
      // In one piece: a page is ready within milliseconds, but on the way from the object to a far visitor every further piece costs a round trip.
      return new Response(drawn.body && await drawn.arrayBuffer(), drawn);
    } catch (err) {
      log.error("http.crashed", { err });
      return new Response(null, { status: 500 });
    }
  },
};
