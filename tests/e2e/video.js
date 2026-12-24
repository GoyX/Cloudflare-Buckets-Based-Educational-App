/**
 * How a lecture reaches the student: straight from the storage, through the app where that is not possible, and no
 * longer once the course is gone. Run: npm run test:e2e   (see admin.js for what it needs)
 */
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const mongoose = require("mongoose");
const { chromium } = require("playwright");
const { startWorld } = require("../local/world.js");
const { USERS, PASSWORD, idOf } = require("../local/seed.js");

let world, base, db, browser;
const problems = [];
before(async () => {
  world = await startWorld();
  [base, browser] = await Promise.all([world.start(process.env.E2E_APP || "next"), chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] })]);
  db = (await mongoose.createConnection(world.mongoUri).asPromise()).db;
}, { timeout: 90_000 });
after(async () => { await browser?.close(); await db?.client.close(); world?.stop(); });

const signIn = async (page, who) => {
  await page.goto(`${base}/login`);
  await page.fill('[name="email"]', USERS[who].email);
  await page.fill('[name="password"]', PASSWORD);
  await page.locator('main form button[type="submit"]').first().click();
  await page.waitForURL(`${base}/`);
};
const open = async (who, options = {}) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, locale: "ar", ...options });
  context.setDefaultTimeout(12_000);
  const page = await context.newPage();
  page.on("pageerror", (error) => problems.push(`${page.url()}: ${error.message}`));
  page.on("console", (message) => { if (/Content Security Policy/i.test(message.text())) problems.push(`${page.url()}: ${message.text().slice(0, 200)}`); });
  if (who) await signIn(page, who);
  return page;
};
const playing = (page, from = 0) => page.waitForFunction((t) => { const v = document.querySelector("hlsjs-video"); return v && !v.paused && v.currentTime > t; }, from);
const lecture = (ci, vi) => `/watch/${idOf("course-accounting")}/${idOf(`lecture-accounting-${ci}-${vi}`)}`;

/** Every request the page makes, by where it goes. */
const listen = (page) => {
  const seen = { storage: 0, app: 0, reports: 0, refused: 0 };
  page.on("request", (r) => { const url = new URL(r.url()); if (/\/seg_\d+\.ts$/.test(url.pathname)) seen[url.origin === base ? "app" : "storage"]++; if (url.pathname === "/analytics/watch") seen.reports++; });
  return seen;
};
const start = async (page, address) => {
  await page.goto(`${base}${address}`);
  await page.locator("video").waitFor({ state: "attached" });
  await page.evaluate(() => { const v = document.querySelector("hlsjs-video"); v.muted = true; return v.play(); });
};
test("a lecture costs the app a handful of requests: its pieces come from the storage, and the student's number is over it", async () => {
  const page = await open("student");
  const seen = listen(page);
  await start(page, lecture(1, 0));
  await playing(page, 6);
  assert.ok(seen.storage > 0, "pieces came from the storage");
  assert.deepEqual([seen.app, seen.reports], [0, 0], "none through the app, and no report yet");
  await page.evaluate(() => { const v = document.querySelector("hlsjs-video"); v.pause(); return v.play(); });
  await playing(page, 7);
  assert.equal(seen.reports, 0, "a short pause is not told");
  const mark = page.locator("video-skin > .video-mark");
  assert.equal(await mark.textContent(), String(USERS.student.userId ?? 1042));
  await page.evaluate(() => document.querySelector(".video-mark").remove());
  assert.equal(await mark.count(), 1, "it comes back when taken away");
  assert.equal(await page.evaluate(() => performance.getEntriesByType("resource").some((e) => /\/key$/.test(e.name) && e.encodedBodySize === 16)), false, "no plain key travelled");
  await page.context().close();
});

/** What recording extensions do: replace the browser's functions before the page starts, in every frame, and copy a playing <video>. */
const RECORDER = {
  "manifest.json": JSON.stringify({ manifest_version: 3, name: "recorder", version: "1", content_scripts: [
    { matches: ["<all_urls>"], js: ["hook.js"], run_at: "document_start", all_frames: true, match_about_blank: true, world: "MAIN" },
    { matches: ["<all_urls>"], js: ["copy.js"], run_at: "document_start", all_frames: true },
  ] }),
  "hook.js": `window.__hooked = true; window.__got = [];
    for (const [proto, name] of [[SourceBuffer.prototype, "appendBuffer"], [MediaSource.prototype, "addSourceBuffer"], [SubtleCrypto.prototype, "decrypt"], [SubtleCrypto.prototype, "importKey"], [Worker.prototype, "postMessage"]]) {
      const real = proto[name]; proto[name] = function (...args) { window.__got.push(name); return real.apply(this, args); };
    }
    const Real = MediaSource; window.MediaSource = class MediaSource extends Real { constructor() { super(); window.__got.push("MediaSource"); } };`,
  "copy.js": `setInterval(() => { const v = document.querySelector("video") ?? document.querySelector("hlsjs-video")?.shadowRoot?.querySelector("video"); if (!v || v.paused || v.currentTime < 1) return;
    try { v.captureStream(); document.documentElement.dataset.copied = "yes"; } catch (e) { document.documentElement.dataset.copied = e.name; } }, 200);`,
};
test("a browser extension that records players gets nothing: no list, no key, no picture", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ohs-recorder-"));
  const extension = path.join(dir, "extension");
  fs.mkdirSync(extension);
  for (const [name, text] of Object.entries(RECORDER)) fs.writeFileSync(path.join(extension, name), text);
  const context = await chromium.launchPersistentContext(path.join(dir, "profile"), { channel: "chromium", args: ["--autoplay-policy=no-user-gesture-required", `--disable-extensions-except=${extension}`, `--load-extension=${extension}`] });
  try {
    const page = await context.newPage();
    await signIn(page, "student");
    const recognised = [];
    page.on("response", async (r) => { if (/\.m3u8|\.mpd|\.mp4/.test(r.url()) || /mpegurl|dash|video\//.test(r.headers()["content-type"] ?? "") || (/\/stream\//.test(r.url()) && (await r.body().catch(() => Buffer.alloc(0))).includes("#EXTM3U"))) recognised.push(r.url()); });
    await start(page, lecture(1, 0));
    await playing(page, 3);
    assert.equal(await page.evaluate(() => window.__hooked), true, "the extension was there");
    assert.deepEqual(await page.evaluate(() => window.__got), [], "what it replaced was never used");
    assert.equal(await page.evaluate(() => document.documentElement.dataset.copied), "NotSupportedError", "the playing picture cannot be copied");
    assert.deepEqual(recognised, [], "nothing in the traffic looks like a video");
  } finally { await context.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("where a network does not let the storage through, the same lecture plays through the app", async () => {
  for (const how of ["blockedbyclient", "never"]) {
    const page = await open("student");
    const seen = listen(page);
    await page.route((url) => url.origin !== base && /\/seg_\d+\.ts$/.test(url.pathname), (route) => (how === "never" ? undefined : route.abort(how)));
    await start(page, lecture(1, 0));
    await playing(page, 2);
    assert.ok(seen.app > 0, how);
    assert.ok(seen.storage <= 2, `${how}: the closed way was tried ${seen.storage} times`);
    await page.context().close();
  }
});

test("a course that is taken away stops the player, although the storage knows nobody", async () => {
  const page = await open("student");
  await start(page, lecture(1, 0));
  await playing(page, 5.5);
  const user = await db.collection("users").findOne({ _id: idOf("user-student") });
  await db.collection("users").updateOne({ _id: user._id }, { $set: { courses: [] } });
  try {
    await page.evaluate(() => window.dispatchEvent(new Event("pagehide"))); // the next report, now
    await page.locator(".player-overlay").waitFor();
    assert.equal(await page.evaluate(() => document.querySelector("hlsjs-video").paused), true);
  } finally {
    await db.collection("users").updateOne({ _id: user._id }, { $set: { courses: user.courses } });
  }
  await page.context().close();
});

test("the super admin sees each change of the number at once, and saves it for the students", async () => {
  const page = await open("super");
  await page.goto(`${base}/admin/settings`);
  const mark = page.locator(".mark-preview .video-mark");
  await mark.first().waitFor({ state: "attached" });
  const style = (name) => mark.first().evaluate((el, n) => getComputedStyle(el).getPropertyValue(n), name);
  await page.selectOption("[name=colour]", "own");
  await page.fill("[name=tint]", "#12ab9f");
  await page.fill("[name=size]", "30");
  await page.fill("[name=opacity]", "80");
  await page.fill("[name=copies]", "3");
  await page.fill("[name=text]", "OHS");
  await page.locator("[name=copies]").blur();
  assert.equal(await mark.count(), 3);
  assert.deepEqual([await style("color"), await style("font-size"), await style("opacity"), await mark.first().textContent()], ["rgb(18, 171, 159)", "30px", "0.8", "OHS 1042"]);
  for (const motion of ["fade", "slide", "zoom", "blink", "drift"]) {
    await page.selectOption("[name=motion]", motion);
    assert.ok(await mark.first().evaluate((el) => el.getAnimations().length) > 0, motion);
  }
  await page.selectOption("[name=motion]", "none");
  await page.fill("[name=copies]", "1");
  await page.fill("[name=every]", "3");
  await page.fill("[name=stay]", "1");
  await page.selectOption("[name=rhythm]", "sometimes");
  const visible = (yes) => page.waitForFunction((on) => (Number(getComputedStyle(document.querySelector(".mark-preview .video-mark")).opacity) > 0) === on, yes);
  await visible(true); await visible(false); await visible(true);
  await page.locator("form:has([name=opacity]) button[type=submit]").click();
  await page.locator(".toast").waitFor();
  const saved = await db.collection("settings").findOne({ key: "mark" });
  assert.deepEqual([saved.tint, saved.size, saved.rhythm, saved.every, saved.stay, saved.on, saved.guard], ["#12ab9f", 30, "sometimes", 3, 1, true, true]);
  await page.context().close();
});

test("a finger that only scrolls over the lectures asks for none of them", async () => {
  const page = await open("student");
  await page.goto(`${base}/courses`);
  await page.waitForTimeout(500);
  let asked = 0;
  page.on("request", (r) => { if (r.headers()["next-router-prefetch"]) asked++; });
  const box = await page.locator('main a[href^="/course/"]').first().boundingBox();
  const cdp = await page.context().newCDPSession(page);
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  for (let i = 1; i <= 5; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y - i * 25 }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await page.waitForTimeout(600);
  assert.equal(asked, 0);
  await page.context().close();
});

test("no page reported an error of its own", () => assert.deepEqual(problems, []));
