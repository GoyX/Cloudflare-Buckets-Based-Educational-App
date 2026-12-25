/** People in a real browser, for extras.js and switches.js. Requiring it starts a made-up world before the tests of that file and stops it afterwards. */
const { before, after } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { chromium } = require("playwright");
const { startWorld } = require("./world.js");
const { USERS, PASSWORD, idOf } = require("./seed.js");

const COURSE = idOf("course-accounting");
const FIRST = idOf("lecture-accounting-0-0");
const person = (who) => idOf(`user-${who}`);
const at = {};
let world, base, db, browser;
const problems = [];
before(async () => {
  world = await startWorld();
  [base, browser] = await Promise.all([world.start(process.env.E2E_APP || "next"), chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] })]);
  db = (await mongoose.createConnection(world.mongoUri).asPromise()).db;
  Object.assign(at, { base, db });
}, { timeout: 90_000 });
after(async () => { await browser?.close(); await db?.client.close(); world?.stop(); });

const open = async (who, options = {}) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "en", ...options });
  await context.addCookies([{ name: "lang", value: options.locale ?? "en", url: base }]);
  context.setDefaultTimeout(12_000);
  const page = await context.newPage();
  page.on("pageerror", (error) => problems.push(`${page.url()}: ${error.message}`));
  page.on("console", (message) => { if (/Content Security Policy|hydrat/i.test(message.text())) problems.push(`${page.url()}: ${message.text().slice(0, 200)}`); });
  if (who) {
    await page.goto(`${base}/login`);
    await page.fill('[name="email"]', USERS[who].email);
    await page.fill('[name="password"]', PASSWORD);
    await page.locator('main form button[type="submit"]').first().click();
    await page.waitForURL(`${base}/`);
  }
  return page;
};
const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const shot = (page, name) => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) : null);
/** The same request the page would send, with this account's cookie. */
const post = (page, address, body) => page.evaluate(async ([to, data]) => { const r = await fetch(to, { method: "POST", headers: { "content-type": "application/json" }, body: data }); return { status: r.status, body: await r.json().catch(() => null) }; }, [address, JSON.stringify(body)]);
const eventually = async (what, check) => { for (let n = 0; n < 60; n++) { if (await check()) return; await new Promise((r) => setTimeout(r, 200)); } assert.fail(what); };
/** On Workers a second copy of the app may remember the old values for up to 15 seconds. */
const settled = () => new Promise((r) => setTimeout(r, process.env.E2E_APP === "worker" ? 15_500 : 0));
const features = async (page, values) => {
  await page.goto("about:blank"); // the same address with a # would not load the page anew
  await page.goto(`${base}/admin/settings#features`);
  await page.locator("#features[open] [name=chatOpen]").waitFor();
  await page.waitForLoadState("networkidle");
  for (const [name, on] of Object.entries(values)) await page.locator(`#features [name=${name}]`).setChecked(on, { force: true });
  await page.locator("#features button[type=submit]").click();
  await page.locator(".toast").waitFor();
  await settled();
};
const PICTURE = (color, width = 400, height = 400, type = "image/png") => async (page) => Buffer.from(await page.evaluate(([c, w, h, t]) => { const x = document.createElement("canvas"); x.width = w; x.height = h; const p = x.getContext("2d"); p.fillStyle = c; p.fillRect(0, 0, w, h); return x.toDataURL(t).split(",")[1]; }, [color, width, height, type]), "base64");
const GIF = Buffer.from("R0lGODlhAgACAIAAAP8AAAAA/yH/C05FVFNDQVBFMi4wAwEAAAAh+QQAFAAAACwAAAAAAgACAAACA0QCBQAh+QQAFAAAACwAAAAAAgACAAACA4xSBQA7", "base64");

module.exports = { at, problems, open, phone, shot, post, eventually, settled, features, PICTURE, GIF, COURSE, FIRST, person };
