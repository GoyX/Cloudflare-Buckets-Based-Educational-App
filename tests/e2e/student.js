/**
 * A student's day in a real browser: moving around without reloads, the player, search, forms on a bad connection,
 * offline and signing out. Run: npm run test:e2e   (see admin.js for what it needs)
 */
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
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
  for (const href of ["/courses", "/notifications", "/profile", "/search", "/"]) {
    await tab(page, href);
    await page.waitForURL(`${base}${href}`);
    assert.equal(await page.evaluate(() => window.alive), true, href);
  }
  await tab(page, "/courses");
  await page.waitForURL(`${base}/courses`);
  await page.evaluate(() => scrollTo(0, 600));
  const top = await page.evaluate(() => scrollY);
  await page.locator('main a[href^="/course/"]').nth(1).click();
  await page.waitForURL(/\/course\//);
  await page.goBack();
  await page.waitForURL(`${base}/courses`);
  await page.waitForFunction((y) => Math.abs(scrollY - y) < 40, top);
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

test("search answers as one types, in Arabic, without a request for each letter", async () => {
  const page = await open("student");
  await tab(page, "/search");
  await page.waitForURL(`${base}/search`);
  await page.waitForTimeout(600);
  let asked = 0;
  page.on("request", (r) => { if (/search/.test(r.url())) asked++; });
  await page.locator("#q").pressSequentially("محاسب", { delay: 30 });
  await page.locator("main a", { hasText: "المحاسبة" }).first().waitFor();
  assert.ok(asked <= 1, `${asked} requests`);
  await page.context().close();
});

test("a question whose words are in no title still finds what it means, below everything else", async () => {
  const page = await open("student");
  await tab(page, "/search");
  const ask = async (words) => { await page.locator("#q").fill(""); await page.locator("#q").fill(words); };
  await page.waitForURL(`${base}/search`);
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

test("signing out leaves nothing of the student on the device", async () => {
  const page = await open("student");
  await tab(page, "/search");
  await page.locator("#q").fill("محاسبة");
  await page.locator("main a", { hasText: "المحاسبة" }).first().waitFor();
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
