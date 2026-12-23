/**
 * Runs the app on Cloudflare Workers. Built with `npm run build:worker`, tried with `wrangler dev`.
 *
 * A Worker lives for one request, so it cannot keep a database connection. One Durable Object ("Core") holds the
 * connection and does everything that needs the database; the Worker asks it by a direct call. Passwords are hashed
 * in objects of their own, because hashing is slow on purpose and would hold everybody else up.
 */
import { DurableObject, env as bindings, waitUntil } from "cloudflare:workers";
import bcrypt from "bcryptjs";
// @ts-ignore: made by the build
import pages from "../.open-next/worker.js";
import { type Answer, run } from "../server/core";
import { forgetDb } from "../server/core/db";
import { housekeeping } from "../server/core/housekeeping";
import { log, onBackgroundWork } from "../server/core/log";
import { useEmbedder } from "../server/core/meaning";
import { onSoon } from "../server/core/notify";
import { useHasher } from "../server/core/passwords";
import { front } from "../server/http/front";

interface Bindings { AI?: { run(model: string, input: { text: string[] }): Promise<{ data: number[][] }> }; CORE: Room<Core>; PASSWORDS: Room<Passwords>; ASSETS: { fetch(request: Request): Promise<Response> } }
interface Room<T> { getByName(name: string): T }
const env = bindings as unknown as Bindings;
const HOUR = 3_600_000;

export class Core extends DurableObject {
  constructor(ctx: never, settings: never) {
    super(ctx, settings);
    forgetDb();
    // Several, so that people who sign in at the same moment do not wait for each other.
    const one = () => env.PASSWORDS.getByName(String(Math.floor(Math.random() * 8)));
    useHasher({ hash: (password, rounds) => one().hash(password, rounds), compare: (password, hash) => one().compare(password, hash) });
    const ai = env.AI;
    if (ai) useEmbedder(async (text) => (await ai.run("@cf/baai/bge-m3", { text })).data);
    onSoon((ms) => { void this.wake(ms); });
    void this.wake(HOUR);
  }
  /** Brings the next round of housekeeping forward, never back. */
  private async wake(ms: number) {
    const at = await this.ctx.storage.getAlarm();
    if (at === null || at > Date.now() + ms) await this.ctx.storage.setAlarm(Date.now() + ms);
  }
  run(name: string, args: unknown[]): Promise<Answer<unknown>> { return run(name, args); }
  async alarm() {
    const again = await housekeeping().catch((err) => { log.warn("housekeeping.failed", { err }); return false; });
    await this.wake(again ? 20_000 : HOUR);
  }
}
export class Passwords extends DurableObject {
  hash(password: string, rounds: number) { return bcrypt.hash(password, rounds); }
  compare(password: string, hash: string) { return bcrypt.compare(password, hash); }
}

onBackgroundWork((work) => waitUntil(work));
globalThis.__ohsRun = (name, args) => env.CORE.getByName("core").run(name, args);

export default {
  async fetch(request: Request, settings: unknown, ctx: unknown): Promise<Response> {
    try {
      const { pathname } = new URL(request.url);
      if (pathname.startsWith("/_next/")) return await pages.fetch(request, settings, ctx);
      const headers = new Headers(request.headers);
      for (const name of [...headers.keys()]) if (name.startsWith("x-ohs-")) headers.delete(name);
      const outcome = await front(request, request.headers.get("cf-connecting-ip") ?? "");
      if ("response" in outcome) return outcome.response;
      for (const [name, value] of Object.entries(outcome.page.request)) headers.set(name, value);
      const page: Response = await pages.fetch(new Request(request, { headers }), settings, ctx);
      const answer = new Response(page.body, page);
      for (const [name, value] of Object.entries(outcome.page.response)) if (!answer.headers.has(name)) answer.headers.set(name, value);
      return answer;
    } catch (err) {
      log.error("http.crashed", { err });
      return new Response(null, { status: 500 });
    }
  },
};
