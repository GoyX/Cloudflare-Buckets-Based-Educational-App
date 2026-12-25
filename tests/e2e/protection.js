/**
 * What protects a lecture: extensions that record get nothing, the student's number is on the picture in every full screen,
 * and the super admin decides how it looks. Run: npm run test:e2e   (see admin.js for what it needs)
 */
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const mongoose = require("mongoose");
const { chromium } = require("playwright");
const { createClient } = require("../contract/client.js");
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

const start = async (page, address) => {
  await page.goto(`${base}${address}`);
  await page.locator("video").waitFor({ state: "attached" });
  await page.evaluate(() => { const v = document.querySelector("hlsjs-video"); v.muted = true; return v.play(); });
};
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

/** An iPhone in the ways that matter here: a page cannot fill the screen, only the system's own player can. */
const asIphone = () => {
  for (const name of ["requestFullscreen", "webkitRequestFullscreen", "webkitRequestFullScreen"]) delete Element.prototype[name];
  for (const name of ["fullscreenEnabled", "fullscreenElement", "exitFullscreen", "webkitFullscreenEnabled", "webkitFullscreenElement", "webkitExitFullscreen", "pictureInPictureEnabled"]) delete Document.prototype[name];
  window.__system = [];
  Object.defineProperty(HTMLVideoElement.prototype, "webkitPresentationMode", { configurable: true, get() { return this.__mode ?? "inline"; } });
  HTMLVideoElement.prototype.webkitSetPresentationMode = function (mode) { window.__system.push(mode); this.__mode = mode; if (mode === "inline") this.pause(); this.dispatchEvent(new Event("webkitpresentationmodechanged")); };
};
test("full screen is our own player with the number on the picture, on Android and on an iPhone", async () => {
  const boss = createClient(base);
  await boss.signIn("super");
  await boss.submit("/admin/settings", "opacity", { place: "corners", copies: "4" });
  for (const iphone of [false, true]) {
    const page = await open("student");
    if (iphone) await page.addInitScript(asIphone);
    await start(page, lecture(1, 0));
    await playing(page, 1);
    const button = page.locator("video-skin media-fullscreen-button").first();
    const look = () => page.evaluate(() => {
      const skin = document.querySelector("hlsjs-video"), video = skin.querySelector("video") ?? skin.shadowRoot.querySelector("video");
      const box = video.getBoundingClientRect(), marks = [...document.querySelectorAll(".video-mark")].map((x) => x.getBoundingClientRect());
      const scale = Math.min(box.width / video.videoWidth, box.height / video.videoHeight), width = video.videoWidth * scale, height = video.videoHeight * scale;
      const left = box.left + (box.width - width) / 2, top = box.top + (box.height - height) / 2; // around it is black
      const front = document.elementFromPoint(innerWidth / 2, innerHeight - 5);
      return { full: !!document.fullscreenElement, size: [Math.round(box.width) - innerWidth, Math.round(box.height) - innerHeight], onPicture: marks.filter((at) => at.width > 0 && at.left >= left - 1 && at.right <= left + width + 1 && at.top >= top - 1 && at.bottom <= top + height + 1).length, covers: !!front?.closest(".player") };
    });
    await button.click();
    await page.waitForFunction(() => document.fullscreenElement);
    await page.waitForTimeout(300);
    assert.deepEqual(await look(), { full: true, size: [0, 0], onPicture: 4, covers: true }, iphone ? "iPhone" : "Android");
    assert.equal(await page.locator("video-skin media-pip-button").first().isVisible(), false, "the small window would show the video without the number");
    if (iphone) {
      assert.deepEqual(await page.evaluate(() => window.__system), [], "the system's player was not used");
      // A gesture opens it all the same: back in ours, and still playing.
      await page.evaluate(() => { const skin = document.querySelector("hlsjs-video"); (skin.querySelector("video") ?? skin.shadowRoot.querySelector("video")).webkitSetPresentationMode("fullscreen"); });
      assert.deepEqual(await page.evaluate(() => window.__system), ["fullscreen", "inline"]);
      await page.waitForFunction(() => !document.querySelector("hlsjs-video").paused);
      await page.setViewportSize({ width: 844, height: 390 }); // the phone is turned
      await page.waitForTimeout(300);
      assert.deepEqual(await look(), { full: true, size: [0, 0], onPicture: 4, covers: true }, "turned");
      await page.setViewportSize({ width: 390, height: 844 });
    }
    await page.mouse.move(100, 200);
    await button.click();
    await page.waitForFunction(() => !document.fullscreenElement);
    assert.equal(await page.evaluate(() => document.querySelector(".player").getBoundingClientRect().height < innerHeight / 2 && getComputedStyle(document.documentElement).overflow !== "hidden"), true, "and back");
    await page.waitForTimeout(300);
    assert.equal((await look()).onPicture, 4, "and the number is on the small picture again");
    await page.context().close();
  }
  await boss.submit("/admin/settings", "opacity", { place: "random", copies: "1" });
});

test("the super admin sees each change of the number at once, and saves it for the students", async () => {
  const page = await open("super");
  await page.goto(`${base}/admin/settings#video`);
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

test("no page reported an error of its own", () => assert.deepEqual(problems, []));
