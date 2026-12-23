/**
 * Attempt counters, shared by every server because they live in the database. Keys are hashed: the
 * collection holds no address, e-mail or IP. Never limit a sensitive action by IP alone: thousands of
 * students share one carrier address.
 */
import { createHash } from "node:crypto";
import { c, upserting } from "./db";
import { env } from "./env";

const idOf = (name: string, key: string) => `${name}|${createHash("sha256").update(key).digest("base64url").slice(0, 24)}`;
const secondsLeft = (until: Date) => Math.max(1, Math.ceil((until.getTime() - Date.now()) / 1000));

/** Counts one attempt. */
export const hit = async (name: string, key: string, windowMs: number) => {
  const now = new Date();
  const until = new Date(now.getTime() + windowMs);
  const live = { $gt: ["$until", now] };
  const row = await upserting(async () =>
    (await c("ratelimits")).findOneAndUpdate({ _id: idOf(name, key) as never }, [{ $set: { n: { $cond: [live, { $add: ["$n", 1] }, 1] }, until: { $cond: [live, "$until", until] } } }], { upsert: true, returnDocument: "after" }),
  );
  return row as unknown as { n: number; until: Date };
};
/** Counts one attempt: 0 when it is allowed, otherwise the seconds to wait. */
export const throttle = async (name: string, key: string, max: number, windowMs: number) => {
  if (!key || !env().rateLimits) return 0;
  const row = await hit(name, key, windowMs);
  return row.n <= max ? 0 : secondsLeft(row.until);
};
/** True for one caller per period, however many servers there are. For repeated work, so it does not depend on the limits above being on. */
export const turn = async (name: string, windowMs: number) => (await hit(name, "all", windowMs)).n === 1;
/** Seconds left on a lock, without counting an attempt. */
export const lockedFor = async (name: string, key: string, max: number) => {
  if (!env().rateLimits) return 0;
  const row = await (await c("ratelimits")).findOne({ _id: idOf(name, key) as never });
  return row && row.until > new Date() && row.n >= max ? secondsLeft(row.until) : 0;
};
export const forget = async (name: string, key: string) => { await (await c("ratelimits")).deleteOne({ _id: idOf(name, key) as never }); };
export const minutes = (seconds: number) => Math.max(1, Math.ceil(seconds / 60));
