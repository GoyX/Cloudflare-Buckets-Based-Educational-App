/** Is the way from this server to the storage and the database in order? Measured from here, because it is this server that serves the videos. */
import { randomUUID } from "node:crypto";
import { StorageError, browserMayRead, send } from "../../http/storage";
import { db } from "../db";
import { env } from "../env";
import { throttle } from "../limits";
import { type Ctx, mustSuper } from "../session";

const timed = async (work: () => Promise<unknown>) => {
  const from = Date.now();
  try { await work(); return { ms: Date.now() - from, ok: true }; } catch (error) { return { ms: Date.now() - from, ok: error instanceof StorageError && error.status === 404 }; }
};
export const health = async (ctx: Ctx) => {
  const me = await mustSuper(ctx);
  if (await throttle("health", me.id, 6, 60_000)) return null; // each run makes a dozen requests
  const storage: { ms: number; ok: boolean }[] = [];
  const database: { ms: number; ok: boolean }[] = [];
  for (let i = 0; i < 5; i++) {
    storage.push(await timed(() => send("HEAD", `hls/__diagnostic__/${randomUUID()}`)));
    database.push(await timed(async () => (await db()).command({ ping: 1 })));
  }
  let direct: { ms: number; ok: boolean; allowed: boolean } | null = null;
  if (env().r2.publicUrl) {
    let allowed = false;
    const result = await timed(async () => { const response = await fetch(`${env().r2.publicUrl}/hls/__diagnostic__/probe.ts`, { headers: { origin: new URL(env().baseUrl).origin }, signal: AbortSignal.timeout(8000) }); await response.body?.cancel(); allowed = !!response.headers.get("access-control-allow-origin"); });
    direct = { ...result, allowed };
  } else if (env().video.direct) {
    let allowed = false;
    const result = await timed(async () => { allowed = await browserMayRead(); });
    direct = { ...result, allowed };
  }
  return { at: new Date().toISOString(), storage, database, direct };
};
