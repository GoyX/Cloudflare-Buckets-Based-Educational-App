/**
 * In a real browser: the splash screen when the app is opened, with and without a connection, and what a super admin changes about it.
 * Run: npm run test:e2e   (see admin.js for what it needs)
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { at, problems, open, phone, shot, eventually, settled, PICTURE } = require("../local/visitors.js");

const state = (page) => page.evaluate(() => document.documentElement.dataset.splash ?? null);
const gone = (page) => page.waitForFunction(() => !document.documentElement.dataset.splash);
/** Opens an address and says whether the splash screen played there. */
const plays = async (page, address) => { await page.goto(`${at.base}${address}`, { waitUntil: "commit" }); await page.locator("h1").first().waitFor({ state: "attached" }); return page.evaluate(() => !!document.documentElement.dataset.splash); };
/** The app opened anew: a tab that remembers nothing. */
const anew = (page) => page.evaluate(() => sessionStorage.clear());
const save = async (page) => { await page.locator("#splash-screen button[type=submit]").click(); await page.locator(".toast").waitFor(); await settled(); };

test("it plays once when the app is opened on the home page, and leaves by itself", async () => {
  const page = await open(null, phone);
  assert.equal(await plays(page, "/"), true);
  assert.equal(await page.locator("#splash .splash-logo").evaluate((img) => img.naturalWidth > 0), true);
  assert.equal(await page.locator("#splash .credit").innerText().then((x) => x.replace(/\s+/g, " ").trim()), "from Westkern Productions");
  await page.waitForTimeout(700);
  await shot(page, "splash");
  await gone(page);
  assert.equal(await page.locator("#splash").isVisible(), false);
  assert.equal(await plays(page, "/"), false, "not again in the same tab");
  assert.equal(await page.locator("#splash img").count(), 0, "and then its pictures are not fetched either");
  await anew(page);
  assert.equal(await plays(page, "/courses"), false, "only where it was chosen");
  assert.equal(await page.locator(".page-credit").count(), 0);
  await page.context().close();
});

test("without a connection it stands before the offline page, with its pictures", async () => {
  const page = await open(null, phone);
  await page.goto(`${at.base}/`);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForTimeout(800);
  await anew(page);
  await page.context().setOffline(true);
  await page.goto(`${at.base}/`).catch(() => {});
  assert.equal(await state(page), "on");
  assert.equal(await page.locator("#splash .splash-logo").evaluate((img) => img.decode().then(() => img.naturalWidth > 0)), true);
  await page.waitForTimeout(600);
  await shot(page, "splash-offline");
  await gone(page);
  assert.equal(await page.locator("h1", { hasText: "لا يوجد اتصال" }).isVisible(), true);
  await page.context().close();
});

test("a super admin changes its words, place, picture and screens; nonsense is refused", async () => {
  const boss = await open("super");
  await boss.goto(`${at.base}/admin/settings#splash-screen`);
  await boss.waitForLoadState("networkidle");
  const form = boss.locator("#splash-screen");
  // Written as text, whatever it is.
  await form.locator("[name=line1]").fill("<b>Westkern</b>");
  await form.locator("[name=line2]").fill("2026");
  await form.locator("[name=size1]").selectOption("large");
  await form.locator("[name=splash-side][value=end]").check({ force: true });
  await form.locator("[name=splash-open][value=all]").check({ force: true });
  await form.locator("[name=splash-where][value=some]").check({ force: true });
  await form.locator("button[type=submit]").click();
  await form.getByText("Choose at least one screen").waitFor();
  await form.locator("[name=whereScreens][value=courses]").check({ force: true });
  await save(boss);
  await shot(form, "splash-form");
  const guest = await open(null, phone);
  assert.equal(await plays(guest, "/courses"), true);
  assert.deepEqual(await guest.locator("#splash .credit span").allInnerTexts(), ["from", "<b>Westkern</b>", "2026"]);
  assert.equal(await guest.locator("#splash .credit").getAttribute("data-side"), "end");
  await gone(guest);
  assert.equal(await guest.locator(".page-credit").innerText().then((x) => x.includes("Westkern")), true);
  await shot(guest, "splash-credit");
  await guest.goto(`${at.base}/`);
  await guest.locator("h1, h2").first().waitFor();
  assert.equal(await guest.locator(".page-credit").count(), 0);

  await form.locator("[name=splash-kind][value=picture]").check({ force: true });
  await form.locator("input[type=file]").setInputFiles({ name: "westkern.png", mimeType: "image/png", buffer: await PICTURE("teal", 900, 300)(boss) });
  await form.locator('.splash-preview img[src^="/splash/"]').waitFor();
  await form.locator("[name=wide]").fill("200");
  await save(boss);
  await anew(guest);
  assert.equal(await plays(guest, "/"), true);
  const picture = guest.locator("#splash .credit img");
  await eventually("the picture at the bottom is drawn", () => picture.evaluate((img) => img.naturalWidth === 560 && img.clientWidth === 200));
  const worker = await (await guest.request.get(`${at.base}/sw.js`)).text();
  assert.match(worker, /data:image\/(webp|png);base64/);
  assert.equal(worker.includes("/splash/"), false, "offline there is nowhere to fetch it from");
  assert.equal((await guest.request.get(`${at.base}/splash/..%2Ffiles.png`)).status(), 404);

  await form.locator("[name=splashOn]").uncheck({ force: true });
  await save(boss);
  await gone(guest);
  await anew(guest);
  assert.equal(await plays(guest, "/"), false, "switched off");
  // An admin who is not a super admin reaches neither the form nor its answers.
  const admin = await open("admin");
  await admin.goto(`${at.base}/admin/settings`);
  assert.equal(new URL(admin.url()).pathname, "/dashboard");
  await Promise.all([boss, guest, admin].map((page) => page.context().close()));
});

test("no page broke along the way", () => assert.deepEqual(problems, []));
