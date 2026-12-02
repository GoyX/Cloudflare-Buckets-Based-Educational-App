const { test, before, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const bcrypt = require("bcrypt");
const path = require("path");
const { Readable } = require("stream");
const { setup, start } = require("./helpers/harness.js");

const env = setup();
const { models } = env;
const S = (p) => require(path.join(env.src, p));
let app;
before(() => { app = env.createApp({ config: env.getConfig() }); });
beforeEach(() => { Object.values(models).forEach((m) => m.reset()); S("utils/catalog.js").resetForTests(); S("utils/sessionManager.js").resetForTests(); S("utils/ownership.js").resetForTests(); });

const BIG = "<p>" + "x".repeat(4000) + "</p>";

test("responses are compressed (brotli preferred, gzip fallback); media is not", async () => {
  const c = await start(app);
  const css = await c.get("/styles/build.css", { headers: { "accept-encoding": "br" } });
  assert.equal(css.headers.get("content-encoding"), "br");
  const gz = await c.get("/styles/build.css", { headers: { "accept-encoding": "gzip" } });
  assert.equal(gz.headers.get("content-encoding"), "gzip");
  const html = await c.get("/", { headers: { "accept-encoding": "br, gzip" } });
  assert.equal(html.headers.get("content-encoding"), "br");
  const plain = await c.get("/styles/build.css", { headers: { "accept-encoding": "identity" } });
  assert.ok(Buffer.byteLength(plain.text) > 100000);
  await c.close();
});

test("static assets: immutable when versioned/content-addressed, revalidated otherwise", async () => {
  const c = await start(app);
  const h = async (u) => (await c.get(u)).headers.get("cache-control");
  assert.match(await h("/styles/build.css?v=abc"), /max-age=31536000, immutable/);
  assert.match(await h("/js/vendor/videojs/video.js"), /immutable/);
  assert.match(await h("/styles/build.css"), /max-age=0, must-revalidate/);
  assert.match(await h("/icons/192.png"), /max-age=86400/);
  assert.equal(await h("/sw.js"), "no-cache");
  const page = (await c.get("/")).text;
  assert.match(page, /\/styles\/build\.css\?v=[0-9a-f]{10}/, "HTML references content-hashed assets");
  assert.match(page, /\/js\/ui\.js\?v=[0-9a-f]{10}/);
  await c.close();
});

test("page weight: no third-party font/FA/jQuery requests, deferred scripts, one icon sheet", async () => {
  const c = await start(app);
  const html = (await c.get("/")).text;
  assert.doesNotMatch(html, /fonts\.googleapis|fonts\.gstatic|fontawesome|jquery|jsdelivr/);
  assert.equal((html.match(/uicons-[a-z-]+\.css/g) || []).length, 1);
  for (const tag of html.match(/<script[^>]*>/g) || []) assert.match(tag, /defer|type="module"/, tag);
  assert.doesNotMatch(html, /icons\/favicon\.svg/);
  await c.close();
});

test("service worker: versioned, root scope, never intercepts auth/media/admin", async () => {
  const c = await start(app);
  const r = await c.get("/sw.js");
  assert.equal(r.headers.get("service-worker-allowed"), "/");
  assert.match(r.text, /const BUILD_ID = "[0-9a-f]{10}"/, "build id substituted");
  assert.doesNotMatch(r.text, /__BUILD_ID__"/);
  for (const must of ["stream", "admin", "api", "login", "reset-password", "profile", "watch"]) assert.match(r.text, new RegExp(must));
  assert.match(r.text, /request\.method !== "GET"/);
  assert.match(r.text, /headers\.has\("range"\)/);
  assert.match(r.text, /const cacheable = response\.ok && response\.type === "basic" && !\/no-store\/i\.test/, "only cacheable same-origin responses are stored");
  assert.match(r.text, /respondWith\(fetch\(request\)\.catch\(async \(\) => \(await caches\.match\("\/offline"\)\)/, "navigations are network-first with offline fallback");
  await c.close();
});

test("/offline needs no database and no user data (it is precached)", async () => {
  const c = await start(app);
  Object.values(models).forEach((m) => { m.failWith = new Error("db down"); });
  const r = await c.get("/offline");
  assert.equal(r.status, 200);
  assert.equal(Object.values(models).reduce((n, m) => n + m.calls.length, 0), 0);
  assert.doesNotMatch(r.text, /href="\/profile"/);
  await c.close();
});

test("catalog queries are cached: 5 page views -> 2 database reads (was 5+)", async () => {
  const c = await start(app);
  for (let i = 1; i <= 3; i++) await models.Course.create({ title: `Course ${i}`, price: i, thumbnail: "t.jpg", students: 0 });
  for (let i = 0; i < 3; i++) await c.get("/");
  for (let i = 0; i < 2; i++) await c.get("/courses");
  const reads = models.Course.calls.filter((x) => x === "find" || x === "findOne").length;
  assert.equal(reads, 2);
  const home = (await c.get("/")).text;
  assert.match(home, /Course 3/, "home shows the newest course");
  assert.doesNotMatch(home, /Course 1/);
  await c.close();
});

test("view counter batches writes instead of one write per page view", async () => {
  const counter = S("utils/viewsCounter.js");
  const c = await start(app);
  for (let i = 0; i < 25; i++) await c.get("/login");
  assert.equal(models.Counter.calls.length, 0, "no per-request database write");
  await counter.flush();
  assert.equal(models.Counter.calls.filter((x) => x === "updateOne").length, 1);
  assert.equal(models.Counter.docs[0].count >= 25, true);
  await c.close();
});

test("session validation is cached for the TTL: 20 authenticated requests -> 1 session lookup", async () => {
  const c = await start(app);
  await models.User.create({ userName: "u", email: "u@example.com", userId: 1, verified: true, password: await bcrypt.hash("Some-Long-Passphrase-1", 4) });
  assert.equal((await c.post("/login", { form: { email: "u@example.com", password: "Some-Long-Passphrase-1" } })).status, 302);
  models.SessionGroup.calls.length = 0;
  for (let i = 0; i < 20; i++) assert.equal((await c.get("/profile")).status, 200);
  assert.equal(models.SessionGroup.calls.filter((x) => x === "findOne").length, 1);
  await c.close();
});

test("HLS segments: private-cacheable + length set; key stays no-store", async () => {
  const vid = "33333333-3333-4333-8333-333333333333";
  S("utils/videoDelivery.js")._setClientForTests({ send: async () => ({ Body: Readable.from([Buffer.alloc(64, 1)]), ContentLength: 64 }) });
  const c = await start(app);
  const course = await models.Course.create({ title: "C", chapters: [{ videos: [{ videoId: vid, keyHex: "00".repeat(16), qualities: [{ label: "720p" }] }] }] });
  await models.User.create({ userName: "u", email: "u@example.com", userId: 1, verified: true, courses: [course._id], password: await bcrypt.hash("Some-Long-Passphrase-1", 4) });
  await c.post("/login", { form: { email: "u@example.com", password: "Some-Long-Passphrase-1" } });
  const seg = await c.get(`/stream/${vid}/720p/seg_000.ts`, { headers: { "accept-encoding": "gzip" } });
  assert.equal(seg.status, 200);
  assert.equal(seg.headers.get("cache-control"), "private, max-age=600");
  assert.equal(seg.headers.get("content-type"), "video/mp2t");
  assert.equal(seg.headers.get("content-encoding"), null, "already-compressed media is not re-compressed");
  assert.equal((await c.get(`/stream/${vid}/key`)).headers.get("cache-control"), "no-store, private");
  assert.equal((await c.get(`/stream/${vid}/1080p/seg_000.ts`)).status, 404, "quality not owned/listed");
  await c.close();
});

test("web vitals endpoint accepts valid metrics only", async () => {
  const c = await start(app);
  const send = (b) => c.request("POST", "/api/vitals", { body: JSON.stringify(b), headers: { "content-type": "application/json" } });
  assert.equal((await send({ name: "LCP", value: 1234.5, path: "/" })).status, 204);
  assert.equal((await send({ name: "CLS", value: 0.05, path: "/courses" })).status, 204);
  assert.equal((await send({ name: "INP", value: 180, path: "/" })).status, 204);
  assert.equal((await send({ name: "BOGUS", value: 1 })).status, 400);
  assert.equal((await send({ name: "LCP", value: -1 })).status, 400);
  assert.equal((await send({ name: "LCP", value: "9" })).status, 400);
  assert.equal((await send({ name: "CLS", value: 99 })).status, 400);
  const big = await c.request("POST", "/api/vitals", { body: JSON.stringify({ name: "LCP", value: 1, pad: "x".repeat(5000) }), headers: { "content-type": "application/json" } });
  assert.equal(big.status, 413);
  await c.close();
});
