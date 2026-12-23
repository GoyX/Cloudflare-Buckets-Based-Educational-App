/**
 * Search by meaning, for questions whose words are in no title. A language model turns every title into numbers
 * once; a question's numbers are then compared with them here, in memory. It only ever adds results after the ones
 * the device found, and only from what this student may see: the candidates are the student's own search index.
 */
import { type Entry, entriesOf } from "@/search/engine";
import { normalise } from "@/search/words";
import { c } from "./db";
import { env } from "./env";
import { throttle } from "./limits";
import { background, log } from "./log";
import { searchIndex } from "./search";
import type { Ctx } from "./session";
import { sha256Hex } from "./tokens";

/** Turns texts into numbers. Workers use Cloudflare's own model; a Node server can call the same one with AI_URL and AI_TOKEN. */
export type Embedder = (texts: string[]) => Promise<number[][]>;
let embedder: Embedder | null = null;
export const useEmbedder = (other: Embedder) => { embedder = other; };
const overHttp: Embedder = async (text) => {
  const response = await fetch(env().ai.url, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${env().ai.token}` }, body: JSON.stringify({ text }), signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`embedding answered ${response.status}`);
  return ((await response.json()) as { result: { data: number[][] } }).result.data;
};
const embed = () => embedder ?? (env().ai.url ? overHttp : null);
export const meaningIsOn = () => !!embed();

/** One byte for each number is enough to compare by, and a quarter of the memory. */
const small = (numbers: number[]) => { const length = Math.hypot(...numbers) || 1; return Int8Array.from(numbers, (n) => Math.round((n / length) * 127)); };
const likeness = (a: Int8Array, b: Int8Array) => { let sum = 0; for (let i = 0; i < a.length; i++) sum += a[i]! * b[i]!; return sum / (127 * 127); };

const known = new Map<string, Int8Array>();
const textOf = (entry: Entry) => (entry.where ? `${entry.title} (${entry.where})` : entry.title);
const idOf = (text: string) => sha256Hex(`bge-m3|${text}`).slice(0, 24);
const PER_CALL = 50;
let learning = false;
/** Fetches what is stored, and has the model read what is new. The first time takes a few seconds, so nobody waits for it. */
const learn = async (texts: Map<string, string>) => {
  if (learning) return;
  learning = true;
  try {
    const store = await c("searchvectors");
    const missing = () => [...texts.keys()].filter((id) => !known.has(id));
    for (let ids = missing(), at = 0; at < ids.length; at += 1000) for (const row of await store.find({ _id: { $in: ids.slice(at, at + 1000) as never } }).toArray()) known.set(String(row._id), new Int8Array(Uint8Array.from((row.v as { buffer: Uint8Array }).buffer).buffer));
    const fresh = missing().slice(0, 20 * PER_CALL);
    for (let at = 0; at < fresh.length; at += PER_CALL) {
      const ids = fresh.slice(at, at + PER_CALL);
      const vectors = (await embed()!(ids.map((id) => texts.get(id)!))).map(small);
      ids.forEach((id, i) => known.set(id, vectors[i]!));
      await store.bulkWrite(ids.map((id, i) => ({ updateOne: { filter: { _id: id as never }, update: { $set: { v: Buffer.from(vectors[i]!.buffer), at: new Date() } }, upsert: true } })), { ordered: false });
    }
  } finally {
    learning = false;
  }
};

/** Measured with the real model on tests/search: at 0.50 almost nothing unrelated is shown; at 0.45 nonsense begins to match. */
const LEAST = 0.5;
const MOST = 8;
const asked = new Map<string, Int8Array>();
/** The keys of what fits the question best, best first. Never fails: search works without it. */
export const searchMeaning = async (ctx: Ctx, question: string): Promise<string[]> => {
  const words = normalise(question).slice(0, 80);
  if (words.length < 3 || !meaningIsOn() || (await throttle("search-meaning", ctx.token ?? ctx.ip, 30, 60_000))) return [];
  try {
    const data = await searchIndex(ctx, "");
    if (data === "same") return [];
    const entries = entriesOf(data);
    const texts = new Map(entries.map((entry) => { const text = textOf(entry); return [idOf(text), text] as const; }));
    if ([...texts.keys()].some((id) => !known.has(id))) background("learnTitles", () => learn(texts));
    let wanted = asked.get(words);
    if (!wanted) {
      wanted = small((await embed()!([question.slice(0, 80)]))[0]!);
      asked.set(words, wanted);
      if (asked.size > 500) asked.delete(asked.keys().next().value!);
    }
    return entries.flatMap((entry) => { const v = known.get(idOf(textOf(entry))); const score = v ? likeness(wanted, v) : 0; return score >= LEAST ? [{ key: entry.key, score }] : []; }).sort((a, b) => b.score - a.score).slice(0, MOST).map((r) => r.key);
  } catch (err) {
    log.warn("search.meaning_failed", { err });
    return [];
  }
};
