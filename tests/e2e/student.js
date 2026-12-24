/**
 * A student's day in a real browser: moving around without reloads, the player, search, forms on a bad connection,
 * offline and signing out. Run: npm run test:e2e   (see admin.js for what it needs)
 */
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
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

const open = async (who, options = {}) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, locale: "ar", ...options });
  context.setDefaultTimeout(12_000);
  const page = await context.newPage();
  page.on("pageerror", (error) => problems.push(`${page.url()}: ${error.message}`));
  page.on("console", (message) => { if (/Content Security Policy/i.test(message.text())) problems.push(`${page.url()}: ${message.text().slice(0, 200)}`); });
  if (who) {
    await page.goto(`${base}/login`);
    await page.fill('[name="email"]', USERS[who].email);
    await page.fill('[name="password"]', PASSWORD);
    await page.locator('main form button[type="submit"]').first().click();
    await page.waitForURL(`${base}/`);
  }
  return page;
};
const tab = (page, href) => page.locator(`.tabbar a[href="${href}"]`).click();
const path = (page) => new URL(page.url()).pathname;
const playing = (page, from = 0) => page.waitForFunction((t) => { const v = document.querySelector("hlsjs-video"); return v && !v.paused && v.currentTime > t; }, from);
const lecture = (ci, vi) => `/watch/${idOf("course-accounting")}/${idOf(`lecture-accounting-${ci}-${vi}`)}`;

test("the tabs change the page without loading the app again, and back returns to the same place", async () => {
  const page = await open("student");
  await page.evaluate(() => { window.alive = true; });
  for (const href of ["/courses", "/notifications", "/profile", "/"]) {
    await tab(page, href);
    await page.waitForURL(`${base}${href}`);
    assert.equal(await page.evaluate(() => window.alive), true, href);
  }
  await page.waitForTimeout(400);
  assert.equal(await page.locator(".loader").count(), 0, "the loading line goes when the page is there");
  await page.setViewportSize({ width: 390, height: 480 }); // short, so that a few courses are already a long page
  // On a slow phone and line, where the loading outline is seen before the content.
  const slow = await page.context().newCDPSession(page);
  await slow.send("Emulation.setCPUThrottlingRate", { rate: 6 });
  await page.route(/_rsc=/, async (route) => { await new Promise((r) => setTimeout(r, 400)); await route.continue(); });
  const shown = () => page.locator('main a[href^="/course/"]').nth(1).waitFor();
  // Playwright itself scrolls to what it taps, so the place that counts is the one at the moment of the tap.
  await page.evaluate(() => addEventListener("click", () => { window.left = scrollY; }, { capture: true }));
  let left;
  const leave = async (link) => { await link.click(); left = await page.evaluate(() => window.left); assert.ok(left > 450, `${left} is further down than the loading outline is long`); };
  const atPlace = async (why) => { await shown(); await page.waitForTimeout(500); assert.equal(await page.evaluate(() => scrollY), left, why); };
  await tab(page, "/courses");
  await shown();
  await page.evaluate(() => scrollTo(0, 600));
  await page.waitForTimeout(100);
  await leave(page.locator('main a[href^="/course/"]').nth(3));
  await page.waitForURL(/\/course\//);
  await page.goBack();
  await page.waitForURL(`${base}/courses`);
  await atPlace("after going back");
  await leave(page.locator('.tabbar a[href="/profile"]'));
  await page.waitForURL(`${base}/profile`);
  await tab(page, "/courses");
  await page.waitForURL(`${base}/courses`);
  await atPlace("after another tab");
  await page.context().close();
});

test("a wrong password, or no connection, keeps what was typed and says what to do", async () => {
  const page = await open();
  await page.goto(`${base}/login`);
  await page.fill('[name="email"]', USERS.student.email);
  await page.fill('[name="password"]', "not-the-password");
  const send = page.locator('main form button[type="submit"]').first();
  await send.click();
  await page.locator(".notice-error").waitFor();
  assert.equal(await page.inputValue('[name="email"]'), USERS.student.email);
  await page.context().setOffline(true);
  await page.fill('[name="password"]', PASSWORD);
  await send.click();
  await page.locator(".notice-error", { hasText: "ما كتبته ما زال هنا" }).waitFor();
  assert.equal(await page.inputValue('[name="email"]'), USERS.student.email);
  await page.context().setOffline(false);
  await send.click();
  await page.waitForURL(`${base}/`);
  await page.context().close();
});

test("the player: plays, remembers the place, goes on where it stopped, and falls silent when left", async () => {
  const page = await open("student");
  await page.goto(`${base}${lecture(2, 0)}`);
  await page.locator("video").waitFor({ state: "attached" });
  await page.evaluate(() => { const v = document.querySelector("hlsjs-video"); v.muted = true; return v.play(); });
  await playing(page, 1);
  await page.evaluate(() => { document.querySelector("hlsjs-video").currentTime = 6; });
  await playing(page, 7);
  await tab(page, "/");
  await page.waitForURL(`${base}/`);
  assert.equal(await page.evaluate(() => [...document.querySelectorAll("hlsjs-video")].some((v) => !v.paused)), false, "nothing plays behind the page");
  await page.waitForTimeout(500);
  const row = await db.collection("lectureprogresses").findOne({ userId: idOf("user-student"), lectureId: idOf("lecture-accounting-2-0") });
  assert.ok(row, "the visit is stored on the server");
  assert.ok(row.position >= 7 && row.position < 9.9, `the place is stored too, not ${row.position}`);
  const other = await page.context().newPage(); // another page has nothing in memory: the place comes from what was kept
  await other.goto(`${base}${lecture(2, 0)}`);
  await other.waitForFunction(() => document.querySelector("hlsjs-video")?.currentTime > 5);
  await page.context().close();
});

test("a lost connection during playback is survived without losing the place", async () => {
  const page = await open("student");
  let broken = false;
  await page.route(/\/stream\/.*\.ts/, (route) => (broken ? route.abort("internetdisconnected") : route.continue()));
  await page.goto(`${base}${lecture(1, 1)}`);
  await page.locator("video").waitFor({ state: "attached" });
  await page.evaluate(() => { const v = document.querySelector("hlsjs-video"); v.muted = true; return v.play(); });
  await playing(page, 1);
  broken = true;
  await page.evaluate(() => { document.querySelector("hlsjs-video").currentTime = 14; });
  await page.waitForTimeout(2500);
  broken = false;
  await page.waitForFunction(() => { const v = document.querySelector("hlsjs-video"); if (v.paused) v.play().catch(() => {}); return v.currentTime > 14.5; }, null, { timeout: 25_000 });
  await page.context().close();
});

test("search opens over the page, takes the keyboard, and the second tap starts again", async () => {
  const page = await open("student");
  await tab(page, "/courses");
  await page.waitForURL(`${base}/courses`);
  const field = page.locator("#find");
  const focused = () => page.evaluate(() => document.activeElement?.id);
  await tab(page, "/search");
  // Within the tap itself: iPhones show the keyboard only then.
  assert.equal(await focused(), "find");
  assert.equal(path(page), "/courses", "the page stays where it was");
  await page.waitForTimeout(500);
  const [box, bar] = [await field.boundingBox(), await page.locator(".tabbar").boundingBox()];
  assert.ok(box.y > 844 / 2 && box.y + box.height <= bar.y, "the field is at the bottom, above the bar");
  await field.fill("محاسبة");
  await page.locator(".finder a", { hasText: "المحاسبة" }).first().waitFor();
  await field.evaluate((el) => el.blur());
  await tab(page, "/search");
  assert.deepEqual([await field.inputValue(), await focused()], ["", "find"]);
  await page.goBack();
  await field.waitFor({ state: "detached" });
  assert.equal(path(page), "/courses", "back closes the search, not the page");
  await tab(page, "/search");
  await field.fill("محاسبة");
  await page.locator(".finder a", { hasText: "المحاسبة" }).first().click();
  await page.waitForURL(/\/course\//);
  await field.waitFor({ state: "detached" });
  await page.goto(`${base}/search?q=${encodeURIComponent("محاسبة")}`); // the old address still answers
  await page.locator(".finder a, main a", { hasText: "المحاسبة" }).first().waitFor();
  await page.context().close();
});

test("the next lecture is of the course one goes on with", async () => {
  const page = await open("student");
  const course = async (where) => /\/watch\/([0-9a-f]{24})/.exec(await page.locator(where).first().getAttribute("href"))[1];
  assert.equal(await course('section[aria-labelledby^="next"] a[href^="/watch/"], #next a[href^="/watch/"]'), await course('main a.resume[href^="/watch/"], .resume a[href^="/watch/"]'));
  await page.context().close();
});

test("search answers as one types, in Arabic, without a request for each letter", async () => {
  const page = await open("student");
  await tab(page, "/search");
  await page.waitForTimeout(600);
  let asked = 0;
  page.on("request", (r) => { if (/search/.test(r.url())) asked++; });
  await page.locator("#find").pressSequentially("محاسب", { delay: 30 });
  await page.locator(".finder a", { hasText: "المحاسبة" }).first().waitFor();
  assert.ok(asked <= 1, `${asked} requests`);
  await page.context().close();
});

test("a question whose words are in no title still finds what it means, below everything else", async () => {
  const page = await open("student");
  await tab(page, "/search");
  const ask = async (words) => { await page.locator("#find").fill(""); await page.locator("#find").fill(words); };
  await ask("كود");
  for (let i = 0; i < 10 && !(await page.locator("section[aria-labelledby=close] a").count()); i++) { await page.waitForTimeout(700); if (i) await ask(i % 2 ? "كود " : "كود"); } // the titles are read in the background at the first question
  await ask("أين كود");
  await page.locator("section[aria-labelledby=close] a", { hasText: "Python" }).first().waitFor();
  assert.ok(await page.locator("section[aria-labelledby=close]").innerText().then((text) => text.includes("قد يفيدك أيضاً")));
  await page.context().close();
});

test("offline: a clear page instead of the browser's own, and nothing private is kept for others", async () => {
  const page = await open("student");
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForTimeout(800);
  await page.context().setOffline(true);
  await page.goto(`${base}/courses`).catch(() => {});
  await page.locator("h1, h2", { hasText: "لا يوجد اتصال" }).first().waitFor();
  await page.context().setOffline(false);
  const kept = await page.evaluate(async () => (await Promise.all((await caches.keys()).map(async (name) => (await (await caches.open(name)).keys()).map((r) => new URL(r.url).pathname)))).flat());
  assert.deepEqual(kept, [], "the service worker keeps no page, file, video or key");
  await page.context().close();
});

test("light, dark, or as the device: chosen in the settings, kept on the next page, with the app's own colours", async () => {
  const page = await open("student", { colorScheme: "light" });
  const back = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const light = await back();
  await page.emulateMedia({ colorScheme: "dark" });
  const dark = await back();
  assert.notEqual(dark, light);
  const choose = async (theme) => { await page.goto(`${base}/profile?tab=settings`); await page.locator(`[name="theme"][value="${theme}"]`).click(); await page.locator(`[name="theme"][value="${theme}"][aria-pressed="true"]`).waitFor(); await page.goto(`${base}/courses`); };
  await choose("light");
  assert.equal(await back(), light);
  await page.emulateMedia({ colorScheme: "light" });
  await choose("dark");
  assert.equal(await back(), dark);
  assert.equal(await page.locator('meta[name="theme-color"]').count(), 1);
  await choose("device");
  assert.equal(await back(), light);
  await page.context().close();
});
test("signing out leaves nothing of the student on the device", async () => {
  const page = await open("student");
  await tab(page, "/search");
  await page.locator("#find").fill("محاسبة");
  await page.locator(".finder a", { hasText: "المحاسبة" }).first().waitFor();
  await tab(page, "/profile");
  await page.waitForURL(/\/profile/);
  await page.locator('form:has([name="logout"]) button').click();
  await page.waitForURL((url) => !url.pathname.startsWith("/profile"));
  await page.waitForTimeout(400);
  const left = await page.evaluate(async () => ({ local: Object.entries(localStorage).map(([k, v]) => k + v).join(), dbs: (await indexedDB.databases()).map((d) => d.name) }));
  assert.ok(!/تمارين|خطة الدورة|سارة/.test(left.local), left.local);
  await page.goto(`${base}/profile`);
  assert.equal(path(page), "/login");
  await page.context().close();
});

test("places kept by the earlier app move to the account once: only one's own, never over something newer", async () => {
  // Made exactly as in src/app.js (userKey); the contract tests compare it with what today's app really writes into its page.
  const code = (who) => crypto.createHash("sha1").update(USERS[who].email).digest("hex").slice(0, 12);
  const course = await db.collection("courses").findOne({ _id: idOf("course-python") });
  const [first, second, third] = course.chapters.flatMap((ch) => ch.videos);
  const rows = db.collection("lectureprogresses");
  const mine = (lecture) => rows.findOne({ userId: idOf("user-student"), lectureId: lecture._id });
  const now = Date.now();
  await rows.updateOne({ userId: idOf("user-student"), lectureId: second._id }, { $set: { position: 10, positionAt: new Date(now) }, $setOnInsert: { courseId: course._id, duration: 600 } }, { upsert: true });
  await rows.deleteOne({ userId: idOf("user-student"), lectureId: third._id });
  const page = await open(null);
  await page.goto(`${base}/login`);
  await page.evaluate(([own, other, entries, theirs]) => { localStorage.setItem(`ohs:v1:${own}:progress`, JSON.stringify(entries)); localStorage.setItem(`ohs:v1:${other}:progress`, JSON.stringify(theirs)); },
    [code("student"), code("finished"), { [second.videoId]: { t: 300, d: 600, done: false, u: now - 86_400_000 }, [third.videoId]: { t: 123, d: 600, done: false, u: now - 3_600_000 } }, { [first.videoId]: { t: 77, d: 600, done: false, u: now + 1000 } }]);
  const before = await mine(first);
  await page.fill('[name="email"]', USERS.student.email);
  await page.fill('[name="password"]', PASSWORD);
  await page.locator('main form button[type="submit"]').first().click();
  await page.waitForFunction((key) => localStorage.getItem(`ohs:v1:${key}:progress`) === null, code("student"));
  assert.equal((await mine(third)).position, 123);
  assert.equal((await mine(second)).position, 10, "newer place kept");
  assert.equal((await mine(first))?.position, before?.position, "the other student's place is not mine");
  assert.notEqual(await page.evaluate((key) => localStorage.getItem(`ohs:v1:${key}:progress`), code("finished")), null, "and is still there for them");
  await page.context().close();
});

test("pages stay small: scripts, everything together, and the next page", async () => {
  const page = await open("student");
  const seen = { js: 0, all: 0, requests: 0 };
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
  const script = new Set();
  const pieces = new Map();
  cdp.on("Network.responseReceived", (e) => { if (e.type === "Script") script.add(e.requestId); });
  cdp.on("Network.dataReceived", (e) => pieces.set(e.requestId, (pieces.get(e.requestId) ?? 0) + e.encodedDataLength));
  cdp.on("Network.loadingFinished", (e) => { const size = Math.max(e.encodedDataLength, pieces.get(e.requestId) ?? 0); seen.all += size; seen.requests++; if (script.has(e.requestId)) seen.js += size; });
  const during = async (what) => { Object.assign(seen, { js: 0, all: 0, requests: 0 }); await what(); await page.waitForTimeout(1200); return { js: Math.round(seen.js / 1024), all: Math.round(seen.all / 1024), requests: seen.requests }; };
  const first = await during(() => page.goto(`${base}/`));
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: false });
  const next = await during(async () => { await tab(page, "/notifications"); await page.waitForURL(`${base}/notifications`); });
  console.log(`# first visit: ${first.all} KB, scripts ${first.js} KB; the next page: ${next.all} KB in ${next.requests} requests`);
  // The local Workers runtime packs with gzip; Cloudflare itself uses brotli like the Node host, so there it is about a fifth less.
  const room = process.env.E2E_APP === "worker" ? 1.25 : 1;
  assert.ok(first.js <= 170 * room, `${first.js} KB of scripts`);
  assert.ok(first.all <= 365 * room, `${first.all} KB`);
  assert.ok(next.all <= 40 * room, `${next.all} KB`);
  await page.context().close();
});

test("no page reported an error of its own", () => assert.deepEqual(problems, []));
