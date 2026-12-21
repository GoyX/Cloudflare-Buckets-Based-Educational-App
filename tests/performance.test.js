const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const { setup, start } = require("./helpers/harness.js");

const env = setup();
const { models, app } = env;
const S = (p) => require(path.join(env.src, p));
beforeEach(() => { Object.values(models).forEach((m) => m.reset()); });

test("responses are compressed (brotli preferred, gzip fallback)", async () => {
  const c = await start(app);
  assert.equal((await c.get("/css/ohs.css", { headers: { "accept-encoding": "br" } })).headers.get("content-encoding"), "br");
  assert.equal((await c.get("/css/ohs.css", { headers: { "accept-encoding": "gzip" } })).headers.get("content-encoding"), "gzip");
  assert.equal((await c.get("/", { headers: { "accept-encoding": "br, gzip" } })).headers.get("content-encoding"), "br");
  await c.close();
});

test("static assets: immutable when versioned or pinned, HTML must be revalidated", async () => {
  const c = await start(app);
  const h = async (u) => (await c.get(u)).headers.get("cache-control");
  assert.match(await h("/css/ohs.css?v=abc"), /max-age=31536000, immutable/);
  assert.match(await h("/fonts/ibm-plex-sans-arabic-arabic-400-normal.woff2"), /immutable/);
  assert.match(await h("/js/vendor/videojs/video.js"), /immutable/);
  assert.match(await h("/js/vendor/jquery/jquery.min.js"), /immutable/);
  assert.equal(await h("/login"), "no-store");
  assert.equal(await h("/courses"), "private, no-cache");
  const page = (await c.get("/")).text;
  assert.match(page, /\/css\/ohs\.css\?v=[0-9a-z]+/, "HTML references content-hashed assets");
  await c.close();
});

test("page weight: zero third-party origins, self-hosted fonts, deferred scripts", async () => {
  const c = await start(app);
  for (const url of ["/", "/courses", "/support", "/login"]) {
    const html = (await c.get(url)).text;
    assert.doesNotMatch(html, /fonts\.googleapis|fonts\.gstatic|jsdelivr|code\.jquery|fontawesome|unpkg|cdnjs/, url);
    assert.match(html, /href="\/css\/fonts\.css\?v=[0-9a-z]+"/, url);
    assert.match(html, /rel="preload" href="\/fonts\/[^"]+\.woff2" as="font" type="font\/woff2" crossorigin/, url);
    for (const tag of html.match(/<script[^>]*>/g) || []) assert.match(tag, /defer|type="module"|type="application\/json"|src="/, tag);
  }
  await c.close();
});

test("fonts.css only declares the Arabic and Latin subsets that were shipped", async () => {
  const fs = require("fs");
  const css = fs.readFileSync(path.join(env.src, "public", "css", "fonts.css"), "utf8");
  assert.equal((css.match(/@font-face/g) || []).length, 14, "(4 + 3 weights) x 2 subsets");
  assert.match(css, /font-display: swap/);
  const bytes = fs.readdirSync(path.join(env.src, "public", "fonts")).filter((f) => f.endsWith(".woff2")).reduce((n, f) => n + fs.statSync(path.join(env.src, "public", "fonts", f)).size, 0);
  assert.ok(bytes < 450 * 1024, `all font files ${bytes} bytes`);
});

test("/offline renders without the database", async () => {
  const c = await start(app);
  Object.values(models).forEach((m) => { m.failWith = new Error("db down"); });
  const r = await c.get("/offline");
  assert.equal(r.status, 200);
  await c.close();
});

test("healthz stays outside rate limits and CSRF cookies", async () => {
  const c = await start(app);
  const r = await c.get("/healthz");
  assert.ok([200, 503].includes(r.status));
  assert.equal(r.headers.getSetCookie().length, 0, "no cookie on a probe");
  await c.close();
});

test("web vitals endpoint accepts valid metrics only and caps body size", async () => {
  const c = await start(app);
  const send = (b) => c.request("POST", "/api/vitals", { body: JSON.stringify(b), headers: { "content-type": "application/json" } });
  assert.equal((await send({ name: "LCP", value: 1234.5, path: "/" })).status, 204);
  assert.equal((await send({ name: "CLS", value: 0.05, path: "/courses" })).status, 204);
  assert.equal((await send({ name: "BOGUS", value: 1 })).status, 400);
  assert.equal((await send({ name: "LCP", value: -1 })).status, 400);
  assert.equal((await send({ name: "CLS", value: 99 })).status, 400);
  const big = await c.request("POST", "/api/vitals", { body: JSON.stringify({ name: "LCP", value: 1, pad: "x".repeat(5000) }), headers: { "content-type": "application/json" } });
  assert.equal(big.status, 413);
  await c.close();
});

test("thumbnail helpers: srcset only for generated webp, legacy names stay plain", () => {
  const { thumbAttrs } = S("utils/storageEngine.js");
  const n = "a".repeat(32) + ".webp";
  assert.match(thumbAttrs(n, "100vw"), /srcset="\/uploads\/a{32}-480\.webp 480w, \/uploads\/a{32}\.webp 1280w" sizes="100vw"/);
  assert.equal(thumbAttrs("legacy-photo.jpg", "100vw"), "");
  assert.equal(thumbAttrs('"><script>', "100vw"), "", "unvalidated names never reach markup");
});
