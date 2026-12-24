/** R2 through its S3 interface: one way for both hosts. Nothing here ever moves or renames a stored file. */
import { createHash, createHmac } from "node:crypto";
import { AwsClient } from "aws4fetch";
import { env } from "../core/env";

let client: AwsClient | null = null;
const signer = () => (client ??= new AwsClient({ accessKeyId: env().r2.keyId, secretAccessKey: env().r2.secret, region: "auto", service: "s3", retries: 0 }));
/** `<endpoint>/<bucket>/<key>`, also when the endpoint already ends with a bucket's name: that is where the files are. */
export const objectUrl = (key: string, bucket = env().r2.bucket) => `${env().r2.endpoint}/${bucket}/${key.split("/").map(encodeURIComponent).join("/")}`;

export class StorageError extends Error { constructor(public status: 404 | 502 | 504) { super(`storage ${status}`); } }
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const ATTEMPTS = 4;
/** R2 normally answers within 300 ms. After this long a second question is sent beside the first, and the quicker answer is used. */
const HEDGE_MS = 1500;
const HEADERS_MS = 8000;
const GIVE_UP_MS = 15_000;
/** Worth another try: a busy or failing storage, or a connection that broke. A refusal stays a refusal. */
const passing = (status: number) => status >= 500 || status === 429 || status === 408;
/** Longer after each failure, and never the same for everybody: a storage that comes back is not hit by all at once. */
const backoff = (failures: number) => Math.min(1200, 120 * 3 ** (failures - 1)) * (0.7 + Math.random() * 0.6);

/**
 * Opens an object. Only the wait for its headers is timed and repeated: bytes that have begun to flow cannot be sent again.
 * A slow answer does not cost the viewer the whole wait: another attempt overtakes it.
 */
export const openObject = async (key: string, { bucket, range, signal }: { bucket?: string; range?: string; signal?: AbortSignal } = {}): Promise<Response> => {
  type Outcome = { response: Response; control: AbortController } | { failure: StorageError; final: boolean };
  const end = Date.now() + GIVE_UP_MS;
  const running = new Map<AbortController, Promise<Outcome>>();
  const stop = () => { for (const control of running.keys()) control.abort(); };
  signal?.addEventListener("abort", stop, { once: true });
  const attempt = async (control: AbortController): Promise<Outcome> => {
    const timer = setTimeout(() => control.abort(), HEADERS_MS);
    try {
      const response = await fetch(await signer().sign(objectUrl(key, bucket), { headers: range ? { range } : {} }), { signal: control.signal });
      if (response.ok) return { response, control };
      await response.body?.cancel().catch(() => {});
      return { failure: new StorageError(response.status === 404 ? 404 : 502), final: !passing(response.status) };
    } catch {
      return { failure: new StorageError(control.signal.aborted ? 504 : 502), final: false };
    } finally {
      clearTimeout(timer);
    }
  };
  let failure = new StorageError(502);
  let failures = 0;
  for (let started = 0; ; ) {
    signal?.throwIfAborted();
    if (started < ATTEMPTS && Date.now() < end) {
      started++;
      const control = new AbortController();
      running.set(control, attempt(control));
    }
    if (!running.size) throw failure;
    const more = started < ATTEMPTS && running.size < 2;
    const first = await Promise.race([...[...running].map(([control, outcome]) => outcome.then((result) => ({ control, result }))), ...(more ? [pause(HEDGE_MS).then(() => null)] : [])]);
    if (!first) continue;
    running.delete(first.control);
    if ("response" in first.result) {
      for (const control of running.keys()) control.abort(); // the slower one is not needed any more
      running.clear();
      running.set(first.control, Promise.resolve(first.result)); // a viewer who leaves still ends this one
      return first.result.response;
    }
    signal?.throwIfAborted();
    failure = first.result.failure;
    if (first.result.final) { stop(); throw failure; }
    if (!running.size) await pause(backoff(++failures));
  }
};
export const storageAnswers = async () => {
  try {
    const response = await fetch(await signer().sign(objectUrl("hls/__diagnostic__/probe"), { method: "HEAD" }), { signal: AbortSignal.timeout(4000) });
    return response.ok || response.status === 404;
  } catch {
    return false;
  }
};
/** Each of these may be repeated without harm: the same bytes under the same name, or the same name removed. */
export const send = async (method: "PUT" | "DELETE" | "HEAD", key: string, { bucket, body, headers }: { bucket?: string; body?: BodyInit; headers?: Record<string, string> } = {}) => {
  const tries = body instanceof ReadableStream ? 1 : 3; // a stream can be read only once
  for (let attempt = 1; ; attempt++) {
    const response = await signer().sign(objectUrl(key, bucket), { method, body, headers }).then((request) => fetch(request, { signal: AbortSignal.timeout(30_000) })).catch((error: Error) => { if (attempt === tries || error.name === "TimeoutError") throw error; return null; });
    if (response) {
      await response.body?.cancel();
      if (response.ok || (method === "DELETE" && response.status === 404)) return response.headers;
      if (!passing(response.status) || attempt === tries) throw new StorageError(response.status === 404 ? 404 : 502);
    }
    await pause(backoff(attempt));
  }
};

let signingKey = { day: "", secret: "", key: Buffer.alloc(0) };
const hmac = (key: string | Buffer, value: string) => createHmac("sha256", key).update(value).digest();
/**
 * Addresses from which a browser may read these objects, and nothing else, for a limited time (AWS signature 4 in the query).
 * Signed here and not with aws4fetch because a lecture has hundreds of pieces: this takes a few milliseconds for all of them.
 */
export const readUrls = (keys: string[], seconds: number, now = new Date()) => {
  const { keyId, secret } = env().r2;
  const time = now.toISOString().replace(/[-:]|\.\d+/g, "");
  const day = time.slice(0, 8);
  if (signingKey.day !== day || signingKey.secret !== secret) signingKey = { day, secret, key: hmac(hmac(hmac(hmac(`AWS4${secret}`, day), "auto"), "s3"), "aws4_request") };
  const scope = `${day}/auto/s3/aws4_request`;
  const query = `X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=${encodeURIComponent(`${keyId}/${scope}`)}&X-Amz-Date=${time}&X-Amz-Expires=${seconds}&X-Amz-SignedHeaders=host&response-content-type=application%2Foctet-stream`; // not announced as video
  return keys.map((key) => {
    const url = objectUrl(key);
    const { host, pathname } = new URL(url);
    const asked = createHash("sha256").update(`GET\n${pathname}\n${query}\nhost:${host}\n\nhost\nUNSIGNED-PAYLOAD`).digest("hex");
    return `${url}?${query}&X-Amz-Signature=${hmac(signingKey.key, `AWS4-HMAC-SHA256\n${time}\n${scope}\n${asked}`).toString("hex")}`;
  });
};
/** May a browser on our site read from the storage? Asked the way a browser asks (CORS), without reading anything. */
export const browserMayRead = async () => {
  const response = await fetch(objectUrl("hls/__diagnostic__/probe.ts"), { method: "OPTIONS", headers: { origin: new URL(env().baseUrl).origin, "access-control-request-method": "GET" }, signal: AbortSignal.timeout(8000) });
  await response.body?.cancel();
  return response.ok && !!response.headers.get("access-control-allow-origin") && /GET|\*/.test(response.headers.get("access-control-allow-methods") ?? "GET");
};
/** An address the admin's browser may upload one file to, for a limited time. Its length and type are part of the signature. */
export const uploadUrl = async (key: string, { bucket, seconds, headers }: { bucket?: string; seconds: number; headers?: Record<string, string> }) => {
  const url = new URL(objectUrl(key, bucket));
  url.searchParams.set("X-Amz-Expires", String(seconds));
  return (await signer().sign(url.toString(), { method: "PUT", headers, aws: { signQuery: true, allHeaders: true } })).url;
};
/** How many bytes an object has, or null when it is not there. */
export const sizeOf = async (key: string, bucket?: string) => {
  try { return Number((await send("HEAD", key, { bucket })).get("content-length")); } catch (error) { if (error instanceof StorageError && error.status === 404) return null; throw error; }
};
/** One piece of an object, whole, in memory. */
export const bytesOf = async (key: string, bucket: string, at: number, length: number) => Buffer.from(await (await openObject(key, { bucket, range: `bytes=${at}-${at + length - 1}` })).arrayBuffer());

// Requests put `<bucket>/<key>` after the endpoint's own path (see objectUrl). A copy's source and a listing
// are addressed to a real bucket instead, so for these two the path has to be taken apart.
const inside = () => new URL(env().r2.endpoint).pathname.split("/").filter(Boolean);
/** Copies inside one bucket, done by the storage itself. Keys are our own and safe in an address. */
export const copyObject = async (from: string, to: string, bucket: string) => { await send("PUT", to, { bucket, headers: { "x-amz-copy-source": `/${[...inside(), bucket, from].join("/")}` } }); };
export const listObjects = async (prefix: string, bucket: string, after?: string) => {
  const [real = "", ...above] = [...inside(), bucket];
  const base = above.map((part) => `${part}/`).join("");
  const url = new URL(`${new URL(env().r2.endpoint).origin}/${real}`);
  url.searchParams.set("list-type", "2");
  url.searchParams.set("prefix", base + prefix);
  if (after) url.searchParams.set("continuation-token", after);
  const response = await fetch(await signer().sign(url.toString()), { signal: AbortSignal.timeout(30_000) });
  const xml = await response.text();
  if (!response.ok) throw new StorageError(502);
  const one = (from: string, tag: string) => new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(from)?.[1];
  return {
    objects: [...xml.matchAll(/<Contents>[\s\S]*?<\/Contents>/g)].map(([row]) => ({ key: (one(row, "Key") ?? "").slice(base.length), size: Number(one(row, "Size") ?? 0), at: Date.parse(one(row, "LastModified") ?? "") })),
    next: one(xml, "IsTruncated") === "true" ? one(xml, "NextContinuationToken") : undefined,
  };
};
