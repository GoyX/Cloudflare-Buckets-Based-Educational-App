/** The way to the storage: signed addresses are the ones R2 accepts, a slow or failing storage is overtaken, and a key opens only for who asked. */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";

const web = path.join(path.dirname(fileURLToPath(import.meta.url)), "../web");
const ready = fs.existsSync(path.join(web, "node_modules/esbuild"));
const skip = !ready && "the new app is not installed (npm ci --prefix web)";
const real = globalThis.fetch;
const R2 = { id: "key-id", secret: "made-up-secret", endpoint: "https://account.example.test/files" };
let storage, lists, video, look, AwsClient, dir;
before(async () => {
  if (skip) return;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ohs-video-"));
  const from = createRequire(path.join(web, "package.json"));
  const entry = ["server/http/storage.ts", "server/http/playlists.ts", "server/core/video.ts", "mark/look.ts"].map((file, i) => `export * as m${i} from ${JSON.stringify(path.join(web, file))};`).join("\n");
  await from("esbuild").build({ stdin: { contents: `${entry}\nexport { AwsClient } from "aws4fetch";`, resolveDir: web }, bundle: true, platform: "node", format: "esm", external: ["mongodb"], outfile: path.join(dir, "video.mjs"), logLevel: "error", alias: { "@": web }, banner: { js: "" } });
  fs.symlinkSync(path.join(web, "node_modules"), path.join(dir, "node_modules"));
  Object.assign(process.env, { PRIVATE_KEY: "local-only-local-only-local-only-local-only-0123456789", MONGO_URI: "mongodb://unused", LOCAL_TEST: "1", BASE_URL: "https://example.test", LOG_LEVEL: "error", R2_ENDPOINT: R2.endpoint, R2_BUCKET: "files", R2_ACCESS_KEY_ID: R2.id, R2_SECRET_ACCESS_KEY: R2.secret });
  ({ m0: storage, m1: lists, m2: video, m3: look, AwsClient } = await import(pathToFileURL(path.join(dir, "video.mjs"))));
});
after(() => { globalThis.fetch = real; if (dir) fs.rmSync(dir, { recursive: true, force: true }); });
beforeEach(() => { globalThis.fetch = real; });

test("a signed address is the one another program computes for the same file, time and duration", { skip }, async () => {
  const now = new Date("2026-12-24T10:00:00.123Z");
  const [url] = storage.readUrls(["hls/0-1/480p/seg_000.ts"], 21_600, now);
  assert.ok(url.startsWith(`${R2.endpoint}/files/hls/0-1/480p/seg_000.ts?`), "the endpoint's own path stays");
  const other = new URL(url.split("?")[0]);
  other.searchParams.set("X-Amz-Expires", "21600");
  other.searchParams.set("response-content-type", "application/octet-stream");
  const signed = await new AwsClient({ accessKeyId: R2.id, secretAccessKey: R2.secret, region: "auto", service: "s3" }).sign(other.href, { method: "GET", aws: { signQuery: true, datetime: "20261224T100000Z" } });
  const sorted = (address) => [...new URL(address).searchParams].sort();
  assert.deepEqual(sorted(url), sorted(signed.url));
});
test("the addresses of a long lecture are ready within a few milliseconds", { skip }, () => {
  const keys = Array.from({ length: 1000 }, (_, i) => `hls/0-1/480p/seg_${i}.ts`);
  storage.readUrls(keys, 60);
  const from = performance.now();
  assert.equal(new Set(storage.readUrls(keys, 60)).size, 1000);
  assert.ok(performance.now() - from < 250, `${performance.now() - from} ms`);
});

const answer = (status, ms = 0) => (_, { signal } = {}) => new Promise((resolve, reject) => { const timer = setTimeout(() => resolve(new Response("x", { status })), ms); signal?.addEventListener("abort", () => { clearTimeout(timer); reject(signal.reason); }); });
const play = (...answers) => { const calls = []; globalThis.fetch = (request, options) => { calls.push(options?.signal); return answers[Math.min(calls.length, answers.length) - 1](request, options); }; return calls; };

test("a storage that fails for a moment is asked again; one that says no is believed at once", { skip }, async () => {
  let calls = play(answer(503), answer(500), answer(200));
  assert.equal((await storage.openObject("a")).status, 200);
  assert.equal(calls.length, 3);
  for (const [status, said] of [[404, 404], [403, 502]]) {
    calls = play(answer(status));
    await assert.rejects(storage.openObject("a"), (error) => error.status === said);
    assert.equal(calls.length, 1, `${status} is final`);
  }
  calls = play(answer(503));
  await assert.rejects(storage.openObject("a"), (error) => error.status === 502);
  assert.equal(calls.length, 4, "and it is given up in the end");
});
test("a request that hangs is overtaken by a second one, and then ended", { skip }, async () => {
  const calls = play(answer(200, 30_000), answer(200, 20));
  const from = Date.now();
  assert.equal(await (await storage.openObject("a")).text(), "x");
  assert.ok(Date.now() - from < 4000, `${Date.now() - from} ms instead of eight seconds and more`);
  assert.deepEqual(calls.map((signal) => signal.aborted), [true, false]);
});
test("a viewer who leaves ends every request, also after the first bytes", { skip }, async () => {
  const waiting = new AbortController();
  let calls = play(answer(200, 30_000));
  const asked = storage.openObject("a", { signal: waiting.signal });
  setTimeout(() => waiting.abort(), 50);
  await assert.rejects(asked);
  assert.deepEqual(calls.map((signal) => signal.aborted), [true]);
  const watching = new AbortController();
  calls = play(answer(200));
  await storage.openObject("a", { signal: watching.signal });
  watching.abort();
  assert.equal(calls[0].aborted, true);
});

test("a list leads to the storage for its pieces only; the key is always asked from the app", { skip }, () => {
  const text = '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="https://elsewhere.test/key",IV=0x1\n#EXTINF:6,\nseg_000.ts\n';
  assert.deepEqual(lists.piecesOf(text), ["seg_000.ts"]);
  assert.equal(lists.rewrite(text, "/stream/v/480p/", "v", (name) => `https://r2.test/${name}?signed`), '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="/stream/v/key",IV=0x1\n#EXTINF:6,\nhttps://r2.test/seg_000.ts?signed\n');
});
test("a locked key opens with the private half of who asked, and with no other", { skip }, async () => {
  const key = crypto.randomBytes(16);
  const [mine, other] = [0, 1].map(() => { const pair = crypto.createECDH("prime256v1"); pair.generateKeys(); return pair; });
  const locked = await video.lockFor(mine.getPublicKey("base64url"), "v", key);
  assert.equal(locked.length, 109);
  assert.equal(locked.includes(key), false);
  const open = (pair, id) => {
    const lock = Buffer.from(crypto.hkdfSync("sha256", pair.computeSecret(locked.subarray(0, 65)), "", `ohs-video-key ${id}`, 32));
    const box = crypto.createDecipheriv("aes-256-gcm", lock, locked.subarray(65, 77)).setAuthTag(locked.subarray(-16));
    return Buffer.concat([box.update(locked.subarray(77, -16)), box.final()]);
  };
  assert.deepEqual(open(mine, "v"), key);
  assert.throws(() => open(other, "v"));
  assert.throws(() => open(mine, "another video"));
});

test("the look of the number: a stored one that is damaged or older still gives a complete one", { skip }, () => {
  assert.deepEqual(look.lookOf({}), { look: look.LOOK, wrong: [] });
  const { look: now, wrong } = look.lookOf({ opacity: "500", motion: "explode", tint: "#FFAA00", text: " a\u202eb ", size: 20.5, on: "yes" });
  assert.deepEqual(wrong.sort(), ["opacity", "size"]);
  assert.deepEqual([now.opacity, now.motion, now.tint, now.text, now.size, now.on], [look.LOOK.opacity, "none", "#ffaa00", "a b", look.LOOK.size, true]);
});
