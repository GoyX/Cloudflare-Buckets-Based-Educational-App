/**
 * A copy of the whole database every night, in the private bucket beside the files: the free database plan keeps
 * none. Packed and encrypted with a key made from PRIVATE_KEY, so the bucket alone is not enough to read it.
 * `npm run restore` (host/restore.ts) puts a copy back into an empty database; docs/runbooks.md says how.
 *
 * backups/<date>/<n>  gzip + AES-256-GCM of BSON documents { c: collection, d: one stored document, byte for byte }
 * backups/<date>/done written last: { parts, counts, indexes }. A copy without it is unfinished and is not used.
 */
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import { BSON } from "mongodb";
import { listObjects, openObject, send } from "../http/storage";
import { db } from "./db";
import { env } from "./env";
import { log } from "./log";

const KEEP_DAYS = 14;
const PART = 8 * 1024 * 1024;
/** Made again by the app itself, or worthless a minute later. */
const SKIP = new Set(["searchvectors", "ratelimits"]);
const bucket = () => env().r2.documentsBucket;
const secret = () => Buffer.from(hkdfSync("sha256", env().privateKey, "", "ohs backup", 32));

const seal = (plain: Uint8Array, name: string) => {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", secret(), iv).setAAD(Buffer.from(name));
  return Buffer.concat([iv, cipher.update(gzipSync(plain)), cipher.final(), cipher.getAuthTag()]);
};
export const unseal = (sealed: Buffer, name: string) => {
  const decipher = createDecipheriv("aes-256-gcm", secret(), sealed.subarray(0, 12)).setAAD(Buffer.from(name));
  decipher.setAuthTag(sealed.subarray(-16));
  return gunzipSync(Buffer.concat([decipher.update(sealed.subarray(12, -16)), decipher.final()]));
};

/** `indexes` as the database describes them: they also hold rules, such as one account per e-mail address. */
export interface Finished { parts: number; counts: Record<string, number>; indexes: Record<string, { key: Record<string, 1>; name: string }[]> }
export const backup = async (now = new Date()) => {
  if (!env().documents.private) throw new Error("the bucket is public: no backup is written to it");
  const base = `backups/${now.toISOString().slice(0, 16).replace(":", "-")}`;
  const database = await db();
  const counts: Finished["counts"] = {};
  const indexes: Finished["indexes"] = {};
  let waiting: Uint8Array[] = [];
  let size = 0;
  let parts = 0;
  const flush = async () => {
    if (!size) return;
    const name = `${base}/${parts++}`;
    await send("PUT", name, { bucket: bucket(), body: new Uint8Array(seal(Buffer.concat(waiting), name)), headers: { "content-type": "application/octet-stream" } });
    waiting = [];
    size = 0;
  };
  for (const { name } of await database.listCollections({ type: "collection" }, { nameOnly: true }).toArray()) {
    if (name.startsWith("system.") || SKIP.has(name)) continue;
    counts[name] = 0;
    indexes[name] = (await database.collection(name).indexes()).filter((index) => index.name !== "_id_") as never;
    for await (const row of database.collection(name).find({}, { raw: true, batchSize: 500 })) {
      const line = BSON.serialize({ c: name, d: new BSON.Binary(row as unknown as Uint8Array) });
      waiting.push(line);
      size += line.length;
      counts[name]++;
      if (size >= PART) await flush();
    }
  }
  await flush();
  await send("PUT", `${base}/done`, { bucket: bucket(), body: JSON.stringify({ parts, counts, indexes } satisfies Finished), headers: { "content-type": "application/json" } });
  log.info("backup.done", { parts, documents: Object.values(counts).reduce((a, b) => a + b, 0) });

  const oldest = now.getTime() - KEEP_DAYS * 86_400_000;
  // A few at a time: on Workers one round may only contact fifty addresses. The rest goes tomorrow.
  for (const { key } of (await listObjects("backups/", bucket())).objects.filter((o) => o.at < oldest).slice(0, 25)) await send("DELETE", key, { bucket: bucket() });
  return base;
};

const whole = async (key: string) => Buffer.from(await (await openObject(key, { bucket: bucket() })).arrayBuffer());
/** The finished copies, newest last. */
export const backups = async () => {
  const found: string[] = [];
  let next: string | undefined;
  do { const page = await listObjects("backups/", bucket(), next); found.push(...page.objects.filter((o) => o.key.endsWith("/done")).map((o) => o.key.slice(0, -"/done".length))); next = page.next; } while (next);
  return found.sort();
};
export const finished = async (base: string) => JSON.parse((await whole(`${base}/done`)).toString()) as Finished;
/** Every stored document of a copy, as its bytes. */
export const contents = async function* (base: string, parts: number) {
  for (let part = 0; part < parts; part++) {
    const plain = unseal(await whole(`${base}/${part}`), `${base}/${part}`);
    for (let at = 0; at < plain.length;) {
      const length = plain.readInt32LE(at);
      const { c, d } = BSON.deserialize(plain.subarray(at, at + length)) as { c: string; d: { buffer: Uint8Array } };
      yield { collection: c, bytes: d.buffer };
      at += length;
    }
  }
};
