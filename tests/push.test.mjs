/** Push messages: a browser can read them, big audiences go in batches, dead devices are reported. */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";

const web = path.join(import.meta.dirname, "../web");
const ready = fs.existsSync(path.join(web, "node_modules/esbuild"));
const skip = !ready && "the new app is not installed (npm ci --prefix web)";
const real = globalThis.fetch;
let push, dir;
before(async () => {
  if (skip) return;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ohs-push-"));
  const { build } = createRequire(path.join(web, "package.json"))("esbuild");
  await build({ entryPoints: [path.join(web, "server/core/push.ts")], bundle: true, platform: "node", format: "esm", outfile: path.join(dir, "push.mjs"), logLevel: "error" });
  Object.assign(process.env, { PRIVATE_KEY: "local-only-local-only-local-only-local-only-0123456789", MONGO_URI: "mongodb://unused", LOCAL_TEST: "1", BASE_URL: "https://example.test", LOG_LEVEL: "error" });
  push = await import(pathToFileURL(path.join(dir, "push.mjs")));
});
after(() => { globalThis.fetch = real; if (dir) fs.rmSync(dir, { recursive: true, force: true }); });

/** What a browser does with a message, by RFC 8291. */
const read = (body, browser, auth) => {
  const [salt, sender, sealed] = [body.subarray(0, 16), body.subarray(21, 86), body.subarray(86)];
  const seed = Buffer.from(crypto.hkdfSync("sha256", browser.computeSecret(sender), auth, Buffer.concat([Buffer.from("WebPush: info\0"), browser.getPublicKey(), sender]), 32));
  const part = (info, size) => Buffer.from(crypto.hkdfSync("sha256", seed, salt, `Content-Encoding: ${info}\0`, size));
  const open = crypto.createDecipheriv("aes-128-gcm", part("aes128gcm", 16), part("nonce", 12)).setAuthTag(sealed.subarray(-16));
  return JSON.parse(Buffer.concat([open.update(sealed.subarray(0, -16)), open.final()]).subarray(0, -1).toString());
};
test("95 devices: three batches, each message readable by its own device, dead ones reported", { skip }, async () => {
  const devices = Array.from({ length: 95 }, (_, i) => { const key = crypto.createECDH("prime256v1"); key.generateKeys(); return { key, auth: crypto.randomBytes(16), url: `https://fcm.googleapis.com/fcm/send/${i}` }; });
  const got = new Map();
  globalThis.fetch = async (url, { headers, body }) => {
    const i = Number(String(url).split("/").pop());
    assert.match(headers.authorization, /^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]+$/);
    got.set(i, read(Buffer.from(body), devices[i].key, devices[i].auth));
    return new Response(null, { status: i === 7 ? 410 : i === 50 ? 500 : 201 });
  };
  const sizes = [];
  push.useDelivery((jobs) => { sizes.push(jobs.length); return push.sendBatch(jobs); });
  const results = await push.sendAll(devices.map((d, i) => ({ to: { endpoint: d.url, p256dh: d.key.getPublicKey("base64url"), auth: d.auth.toString("base64url") }, message: { tag: "files:1", title: `درس ${i}` } })));
  assert.deepEqual(sizes, [40, 40, 15]);
  assert.equal(got.size, 95);
  for (const [i, message] of got) assert.equal(message.title, `درس ${i}`);
  assert.deepEqual([results[7], results[50], results.filter((r) => r === "sent").length], ["gone", "failed", 93]);
});
test("only real push services are contacted", { skip }, async () => {
  let asked = 0;
  globalThis.fetch = async () => { asked++; return new Response(null, { status: 201 }); };
  assert.deepEqual(await push.sendBatch([{ to: { endpoint: "https://internal.example/x", p256dh: "", auth: "" }, message: { tag: "x" } }]), ["gone"]);
  assert.equal(asked, 0);
});
