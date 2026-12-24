/**
 * How a lecture reaches the student: straight from the storage, through the app where that is not possible, and no
 * longer once the course is gone. Run: npm run test:e2e   (see admin.js for what it needs)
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
