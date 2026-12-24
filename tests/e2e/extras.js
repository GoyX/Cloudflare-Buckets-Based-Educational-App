/**
 * What the owner asked for in December 2026, in a real browser: the greeting by the hour, "finished" set by the student,
 * the site's icon, the slides, the feature switches, the app notice with or without a notification, and the private chat.
 * Run: npm run test:e2e   (see admin.js for what it needs)
 */
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { chromium } = require("playwright");
const { startWorld } = require("../local/world.js");
const { USERS, PASSWORD, idOf } = require("../local/seed.js");

const COURSE = idOf("course-accounting");
const FIRST = idOf("lecture-accounting-0-0");
const person = (who) => idOf(`user-${who}`);
let world, base, db, browser;
const problems = [];
before(async () => {
  world = await startWorld();
  [base, browser] = await Promise.all([world.start(process.env.E2E_APP || "next"), chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] })]);
  db = (await mongoose.createConnection(world.mongoUri).asPromise()).db;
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
  await page.goto(`${base}/admin/settings`);
  await page.locator("#features [name=chatOpen]").waitFor();
  await page.waitForLoadState("networkidle");
  for (const [name, on] of Object.entries(values)) await page.locator(`#features [name=${name}]`).setChecked(on, { force: true });
  await page.locator("#features button[type=submit]").click();
  await page.locator(".toast").waitFor();
  await settled();
};
const PICTURE = (color, width = 400, height = 400, type = "image/png") => async (page) => Buffer.from(await page.evaluate(([c, w, h, t]) => { const x = document.createElement("canvas"); x.width = w; x.height = h; const p = x.getContext("2d"); p.fillStyle = c; p.fillRect(0, 0, w, h); return x.toDataURL(t).split(",")[1]; }, [color, width, height, type]), "base64");
const GIF = Buffer.from("R0lGODlhAgACAIAAAP8AAAAA/yH/C05FVFNDQVBFMi4wAwEAAAAh+QQAFAAAACwAAAAAAgACAAACA0QCBQAh+QQAFAAAACwAAAAAAgACAAACA4xSBQA7", "base64");

test("the greeting follows the clock of the reader, in both languages", async () => {
  const words = { night: /night|late/i, morning: /morning|new day|rise/i, evening: /evening|day is winding/i };
  for (const [part, at] of [["morning", "2026-12-20T05:30:00Z"], ["evening", "2026-12-20T16:30:00Z"], ["night", "2026-12-20T20:30:00Z"]]) {
    const page = await open("student", { timezoneId: "Asia/Baghdad" });
    await page.clock.setFixedTime(new Date(at));
    await page.goto(`${base}/`);
    await page.waitForFunction((r) => new RegExp(r, "i").test(document.querySelector(".desk-head h1")?.textContent ?? ""), words[part].source);
    assert.ok((await page.locator(".desk-head h1").textContent()).includes(USERS.student.userName));
    await page.context().close();
  }
  // The same moment is morning elsewhere, and it is said in Arabic.
  const far = await open("student", { timezoneId: "America/Los_Angeles", locale: "ar" });
  await far.clock.setFixedTime(new Date("2026-12-20T16:30:00Z"));
  await far.goto(`${base}/`);
  await far.waitForFunction(() => /صباح|يوم جديد/.test(document.querySelector(".desk-head h1").textContent));
  await far.context().close();
});

test("the line in the search button stands between the word and the key, in both directions", async () => {
  for (const locale of ["ar", "en"]) {
    const page = await open(null, { locale });
    await page.goto(`${base}/`);
    const { word, key, side } = await page.locator(".top-search").evaluate((el) => { const grow = el.querySelector(".grow"); const style = getComputedStyle(grow); return { word: grow.getBoundingClientRect(), key: el.querySelector("kbd").getBoundingClientRect(), side: { left: parseFloat(style.borderLeftWidth), right: parseFloat(style.borderRightWidth) } }; });
    if (locale === "ar") { assert.ok(key.right <= word.left); assert.ok(side.left > 0 && !side.right); } else { assert.ok(key.left >= word.right); assert.ok(side.right > 0 && !side.left); }
    await page.context().close();
  }
});

test("a student marks a lecture as finished beside the video, and takes it back", async () => {
  await db.collection("lectureprogresses").deleteMany({ userId: person("student") });
  const page = await open("student");
  await page.goto(`${base}/watch/${COURSE}/${FIRST}`);
  await page.waitForLoadState("networkidle");
  const button = page.locator(".finish");
  assert.equal(await button.getAttribute("aria-pressed"), "false");
  const saved = page.waitForResponse("**/lectures/finished");
  await button.click();
  await page.locator('.finish[aria-pressed="true"]').waitFor();
  assert.equal((await saved).status(), 200);
  const row = () => db.collection("lectureprogresses").findOne({ userId: person("student"), lectureId: FIRST });
  const marked = await row();
  assert.ok(marked.doneAt && marked.markedAt && !marked.completedAt, "what was watched is counted apart");
  await page.reload();
  await page.locator('.finish[aria-pressed="true"]').waitFor();
  const back = page.waitForResponse("**/lectures/finished");
  await page.locator(".finish").click();
  await back;
  const open_ = await row();
  assert.ok(!open_.doneAt && open_.reopenedAt);
  await page.reload();
  await page.locator('.finish[aria-pressed="false"]').waitFor();
  // Without a connection the tick is taken back and the reason is given.
  await page.waitForLoadState("networkidle");
  await page.route("**/lectures/finished", (route) => route.abort());
  await page.locator(".finish").click();
  await page.locator(".finish-wrong").waitFor();
  assert.equal(await page.locator(".finish").getAttribute("aria-pressed"), "false");
  await page.context().close();
});

test("several lectures are chosen on the course's page and marked together", async () => {
  await db.collection("lectureprogresses").deleteMany({ userId: person("student") });
  const page = await open("student", phone);
  await page.goto(`${base}/course/${COURSE}`);
  await page.waitForLoadState("networkidle");
  await page.locator(".pick-head button[aria-expanded]").click();
  await page.locator(".lesson-pick").nth(0).click();
  await page.locator(".lesson-pick").nth(2).click();
  await page.waitForTimeout(500);
  await shot(page, "picking-phone");
  assert.ok(page.url().endsWith(COURSE), "a tap chooses and does not open the lecture");
  const saved = page.waitForResponse("**/lectures/finished");
  await page.locator(".pick-bar .btn").last().click();
  await saved;
  await page.locator(".pick-bar:not([data-on])").waitFor({ state: "attached" });
  assert.equal(await page.locator('.lesson[data-done="true"]').count(), 2);
  assert.equal(await db.collection("lectureprogresses").countDocuments({ userId: person("student"), doneAt: { $exists: true } }), 2);
  await page.reload();
  assert.equal(await page.locator('.lesson[data-done="true"]').count(), 2);
  // All of them, and back again.
  await page.waitForLoadState("networkidle");
  await page.locator(".pick-head button[aria-expanded]").click();
  await page.locator(".pick-bar .btn").first().click();
  const undone = page.waitForResponse("**/lectures/finished");
  await page.locator(".pick-bar .btn").nth(1).click();
  assert.equal((await undone).status(), 200);
  await eventually("nothing is finished", async () => !(await page.locator('.lesson[data-done="true"]').count()));
  // Only one's own courses, only real lectures.
  const other = { courseId: idOf("course-anatomy"), lectures: [idOf("lecture-anatomy-0-0")], done: true };
  assert.equal((await post(page, "/lectures/finished", other)).status, 403);
  assert.equal((await post(page, "/lectures/finished", { ...other, courseId: COURSE })).status, 404);
  assert.equal((await post(page, "/lectures/finished", { courseId: COURSE, lectures: ["x"], done: true })).status, 400);
  assert.equal(await db.collection("lectureprogresses").countDocuments({ userId: person("student"), lectureId: idOf("lecture-anatomy-0-0") }), 0);
  const guest = await open(null);
  await guest.goto(`${base}/courses`);
  assert.equal((await post(guest, "/lectures/finished", { courseId: COURSE, lectures: [FIRST], done: true })).status, 401);
  await Promise.all([page, guest].map((p) => p.context().close()));
});

test("the super admin changes the site's icon everywhere and brings the original back", async () => {
  const page = await open("super");
  await page.goto(`${base}/admin/settings`);
  await page.waitForLoadState("networkidle");
  const input = page.locator("#icon input[type=file]");
  await input.setInputFiles({ name: "small.png", mimeType: "image/png", buffer: await PICTURE("green", 64, 64)(page) });
  await page.locator("#icon .notice-error, #icon [class*=error]").first().waitFor();
  await input.setInputFiles({ name: "icon.png", mimeType: "image/png", buffer: await PICTURE("green")(page) });
  await page.locator('#icon img[src^="/site-icon/"]').first().waitFor();
  await settled();
  await page.reload();
  await shot(page, "settings");
  const href = await page.locator('link[rel="icon"]').first().getAttribute("href");
  assert.match(href, /\/site-icon\/[a-f0-9]{32}-96\.png$/);
  assert.match(await page.locator(".brand img").first().getAttribute("src"), /^\/site-icon\//);
  const guest = await open(null);
  await guest.goto(`${base}/login`);
  assert.match(await guest.locator('link[rel="icon"]').first().getAttribute("href"), /\/site-icon\//);
  const file = await guest.request.get(new URL(href, base).href);
  assert.equal(file.status(), 200);
  assert.equal(file.headers()["content-type"], "image/png");
  assert.match(file.headers()["cache-control"], /immutable/);
  const manifest = await (await guest.request.get(new URL(await guest.locator('link[rel="manifest"]').getAttribute("href"), base).href)).json();
  assert.equal(manifest.id, "/");
  assert.ok(manifest.icons.length === 3 && manifest.icons.every((x) => x.src.startsWith("/site-icon/")));
  assert.equal((await guest.request.get(`${base}/site-icon/${"a".repeat(32)}-96.png`)).status(), 404);
  assert.equal((await guest.request.get(`${base}/site-icon/..%2Ffiles-96.png`)).status(), 404);
  await page.waitForLoadState("networkidle");
  await page.locator("#icon .btn-line").click();
  await page.locator('dialog[open] button[value="yes"]').click();
  await page.locator('#icon img[src^="/icons/"]').first().waitFor();
  await settled();
  await guest.reload();
  assert.match(await guest.locator('link[rel="icon"]').first().getAttribute("href"), /\/icons\/favicon/);
  await Promise.all([page, guest].map((p) => p.context().close()));
});

test("slides: nothing without one, then with picture, words, link and behaviour as chosen", async () => {
  const guest = await open(null);
  await guest.goto(`${base}/`);
  assert.equal(await guest.locator(".slides").count(), 0);
  const page = await open("super");
  await page.goto(`${base}/admin/slides`);
  await page.waitForLoadState("networkidle");
  const input = page.locator(".slides-form input[type=file]");
  const add = async (n, file) => { const [window] = await Promise.all([page.waitForEvent("filechooser"), page.locator(".slides-form > .field > .btn-quiet").click()]); await window.setFiles(file); await page.locator(".slide-edit").nth(n).waitFor(); };
  await add(0, { name: "a.png", mimeType: "image/png", buffer: await PICTURE("teal", 1600, 685)(page) });
  await add(1, { name: "b.gif", mimeType: "image/gif", buffer: GIF });
  assert.equal(await input.count(), 1);
  const [one, two] = [page.locator(".slide-edit").nth(0), page.locator(".slide-edit").nth(1)];
  await one.locator(".switch").nth(1).setChecked(true, { force: true }); // the title
  await one.locator("[id$='-title']").fill("دورة جديدة في المحاسبة");
  await one.locator("[id$='-link']").fill("javascript:alert(1)");
  await one.locator(".switch").nth(3).setChecked(true, { force: true }); // the button
  await one.locator("[id$='-button']").fill("افتح الدورات");
  await two.locator("[id$='-alt']").fill("نص مخفي لا يصل");
  const save = () => page.locator(".slides-form button[type=submit]").click();
  await save();
  await page.locator("#told").waitFor();
  assert.equal(await db.collection("settings").countDocuments({ key: "slides" }), 0, "an unsafe link is not saved");
  await one.locator("[id$='-link']").fill("/courses");
  // What is typed and switched off again stays with the admin.
  await two.locator(".switch").nth(1).setChecked(true, { force: true });
  await two.locator("[id$='-title']").fill("عنوان سري");
  await two.locator(".switch").nth(1).setChecked(false, { force: true });
  await page.locator('[name="seconds"]').fill("3");
  await save();
  await page.locator(".toast").waitFor();
  await page.locator(".slides-form .btn-quiet", { hasText: "Preview" }).click();
  await shot(page, "slides-form");
  await settled();
  await guest.goto(`${base}/`);
  await guest.locator(".slide").first().waitFor();
  assert.equal(await guest.locator(".slide").count(), 2);
  assert.ok(!(await guest.content()).includes("عنوان سري"));
  await shot(guest, "slides-guest");
  assert.equal(await guest.locator(".slide a").first().getAttribute("href"), "/courses");
  // It moves by itself, and rests when told to.
  await guest.mouse.move(5, 800);
  await guest.locator('.slides-dots button:nth-child(2)[aria-current="true"]').waitFor({ timeout: 9000 });
  await guest.locator(".slides-bar > .doc-tool").click();
  await guest.locator(".slides-dots button").first().click();
  await guest.locator('.slides-dots button:nth-child(1)[aria-current="true"]').waitFor();
  await guest.locator(".slide a").first().click();
  await guest.waitForURL("**/courses");
  // Without motion: it stands still, and the moving picture is replaced by its still.
  const calm = await open("student", { ...phone, reducedMotion: "reduce", locale: "ar" });
  await calm.goto(`${base}/`);
  await calm.locator(".slides-bar").waitFor();
  await shot(calm, "slides-phone");
  await calm.locator(".slides-dots button").nth(1).click();
  await calm.locator('.slides-dots button:nth-child(2)[aria-current="true"]').waitFor();
  await calm.waitForFunction(() => /\.webp$/.test(document.querySelectorAll(".slide img")[1].currentSrc));
  await page.goto(`${base}/admin/slides`);
  await page.waitForLoadState("networkidle");
  await page.locator('[name="slidesOn"]').setChecked(false, { force: true });
  await save();
  await page.locator(".toast").waitFor();
  await settled();
  await guest.goto(`${base}/`);
  assert.equal(await guest.locator(".slides").count(), 0);
  await Promise.all([page, guest, calm].map((p) => p.context().close()));
});

test("the app notice goes out as a notification only when the box is ticked, and once for each text", async () => {
  await db.collection("notifications").deleteMany({ kind: "status" });
  const page = await open("super");
  const told = () => db.collection("notifications").countDocuments({ kind: "status", userId: person("student") });
  const publish = async (text, notify) => {
    await page.goto(`${base}/dashboard`);
    await page.waitForLoadState("networkidle");
    await page.fill("#statusMessage", text);
    await page.locator("#app-status [name=notify]").setChecked(notify, { force: true });
    await page.locator('#app-status [value="publish"]').click();
    await page.waitForURL("**/dashboard?status=published*");
  };
  await publish("صيانة الليلة", false);
  await new Promise((r) => setTimeout(r, 1000));
  assert.equal(await told(), 0);
  await publish("صيانة الليلة", true);
  await eventually("the student is told", async () => (await told()) === 1);
  const before_ = (await db.collection("notifications").findOne({ kind: "status", userId: person("student") })).updatedAt;
  await publish("صيانة الليلة", true);
  await new Promise((r) => setTimeout(r, 1000));
  assert.deepEqual((await db.collection("notifications").findOne({ kind: "status", userId: person("student") })).updatedAt, before_);
  await page.locator('#app-status [value="clear"]').click();
  await page.context().close();
});

test("private chat: sending, reading, typing, locking, taking back, and nobody else", async () => {
  const [boss, admin] = await Promise.all([open("super"), open("admin", { ...phone, locale: "ar" })]);
  await boss.goto(`${base}/admin/chat/${person("admin")}`);
  await boss.waitForLoadState("domcontentloaded");
  const say_ = async (page, text) => { await page.fill("#chat-text", text); await page.locator(".chat-send").click(); };
  await boss.locator(".chat-send").waitFor();
  await boss.waitForTimeout(500);
  await say_(boss, "رسالة <b>أولى</b>");
  const last = (page) => page.locator(".msg").last();
  await last(boss).locator(".msg-meta .sr-only").filter({ hasText: "Sent" }).waitFor();
  await eventually("the admin is told, without the text", async () => { const n = await db.collection("notifications").findOne({ kind: "chat", userId: person("admin"), unread: true }); return n && !JSON.stringify(n).includes("أولى"); });
  await admin.goto(`${base}/admin/chat`);
  await admin.locator(".chat-count").first().waitFor();
  await shot(admin, "chat-list-phone");
  await admin.locator(".chat-person").click();
  await admin.locator(".msg-text", { hasText: "رسالة <b>أولى</b>" }).waitFor();
  await last(boss).locator(".is-read").waitFor(); // seen
  await eventually("the notice is cleared", async () => !(await db.collection("notifications").countDocuments({ kind: "chat", userId: person("admin"), unread: true })));
  await admin.locator("#chat-text").pressSequentially("أكتب الآن", { delay: 60 });
  await boss.locator(".chat-head .chat-on", { hasText: "typing" }).waitFor();
  await admin.locator(".chat-send").click();
  await boss.locator(".msg:not([data-mine]) .msg-text", { hasText: "أكتب الآن" }).waitFor();
  await shot(admin, "chat-phone");
  await shot(boss, "chat-desk");
  assert.equal(await db.collection("notifications").countDocuments({ kind: "chat", userId: person("super"), unread: true }), 0, "no notice while the chat is on the screen");

  // The same message sent twice after a lost answer is there once.
  const same = { with: String(person("super")), text: "مرة واحدة", key: "same-key-0123456789" };
  assert.equal((await post(admin, "/admin/chat/send", same)).status, 200);
  assert.equal((await post(admin, "/admin/chat/send", same)).status, 200);
  assert.equal(await db.collection("chatmessages").countDocuments({ key: same.key }), 1);

  // A lost connection keeps the message, and it goes on demand.
  await admin.route("**/admin/chat/send", (route) => route.abort());
  await say_(admin, "بلا اتصال");
  await admin.locator(".msg[data-failed]").waitFor();
  await admin.unroute("**/admin/chat/send");
  await admin.locator(".msg-again .btn-quiet").click();
  await boss.locator(".msg-text", { hasText: "بلا اتصال" }).waitFor();

  // Taken back: gone on both sides and in the database.
  await admin.locator(".msg", { hasText: "بلا اتصال" }).locator(".menu-button").click();
  await admin.locator(".menu:popover-open .is-danger").click();
  await admin.locator('dialog[open] button[value="yes"]').click();
  await boss.locator(".msg-text", { hasText: "بلا اتصال" }).waitFor({ state: "detached" });
  assert.equal(await db.collection("chatmessages").countDocuments({ text: "بلا اتصال" }), 0);

  // Locked: the admin reads only, whatever is sent past the page; the super admin still writes.
  await boss.locator(".chat-head .menu-button").click();
  await boss.locator(".menu:popover-open button").click();
  await boss.locator('dialog[open] button[value="yes"]').click();
  await admin.locator(".chat-lock").waitFor();
  assert.equal(await admin.locator("#chat-text").count(), 0);
  assert.deepEqual((({ status, body }) => [status, body.code])(await post(admin, "/admin/chat/send", { ...same, key: "another-key-0123456789" })), [409, "locked"]);
  assert.equal((await post(admin, "/admin/chat/lock", { with: String(person("super")), locked: false })).status, 403);
  await say_(boss, "ما زلت أكتب");
  await admin.locator(".msg-text", { hasText: "ما زلت أكتب" }).waitFor();
  await boss.locator(".chat-head .menu-button").click();
  await boss.locator(".menu:popover-open button").click();
  await admin.locator("#chat-text").waitFor();

  // One's own messages only, and nobody else gets in.
  const bossMessage = await db.collection("chatmessages").findOne({ side: "super", removed: { $ne: true } });
  await post(admin, "/admin/chat/remove", { with: String(person("super")), id: String(bossMessage._id) });
  assert.ok((await db.collection("chatmessages").findOne({ _id: bossMessage._id })).text);
  const student = await open("student");
  for (const verb of ["sync", "send", "older", "remove", "lock"]) assert.ok([401, 403, 404].includes((await post(student, `/admin/chat/${verb}`, same)).status), verb);
  await student.goto(`${base}/admin/chat/${person("super")}`);
  assert.equal(new URL(student.url()).pathname, "/", "a student is sent home");
  assert.equal((await admin.request.get(`${base}/admin/chat/${person("student")}`)).status(), 404);
  assert.equal((await post(boss, "/admin/chat/sync", { with: String(person("student")) })).status, 404);
  const guest = await open(null);
  await guest.goto(`${base}/courses`);
  assert.equal((await post(guest, "/admin/chat/sync", {})).status, 401);

  // Switched off for everyone, and back with everything in it.
  const total = await db.collection("chatmessages").countDocuments();
  await features(boss, { chatOpen: false });
  assert.deepEqual((({ status, body }) => [status, body.code])(await post(boss, "/admin/chat/sync", {})), [409, "off"]);
  await admin.locator(".chat").waitFor({ state: "detached", timeout: 25_000 });
  await features(boss, { chatOpen: true });
  assert.equal(await db.collection("chatmessages").countDocuments(), total);
  await Promise.all([boss, admin, student, guest].map((p) => p.context().close()));
});

test("each feature can be switched off by the super admin, and is refused by the server then", async () => {
  const [boss, student] = await Promise.all([open("super"), open("student")]);
  await features(boss, { supportOpen: false, paymentsOpen: false, finishOpen: false, pushOpen: false, bulkMailOpen: false });
  await student.goto(`${base}/support`);
  assert.equal(await student.locator("#main form").count(), 0);
  await student.goto(`${base}/payment/${idOf("course-anatomy")}`);
  assert.equal(await student.locator("#main form").count(), 0);
  await student.goto(`${base}/watch/${COURSE}/${FIRST}`);
  assert.equal(await student.locator(".finish").count(), 0);
  assert.equal((await post(student, "/lectures/finished", { courseId: COURSE, lectures: [FIRST], done: true })).status, 409);
  await student.goto(`${base}/course/${COURSE}`);
  assert.equal(await student.locator(".pick-head").count(), 0);
  await boss.goto(`${base}/admin/mail/write/${idOf("letter-draft")}`);
  await boss.waitForLoadState("networkidle");
  await boss.getByRole("button", { name: "Send", exact: true }).click();
  await boss.locator(".window-ask[open] button", { hasText: "Send" }).click();
  await boss.getByText("turned off in the app settings").waitFor();
  assert.equal((await db.collection("mailcampaigns").findOne({ _id: idOf("letter-draft") })).status, "draft");
  // An admin who is not a super admin does not get to the switches.
  const admin = await open("admin");
  for (const address of ["settings", "slides"]) { await admin.goto(`${base}/admin/${address}`); assert.equal(new URL(admin.url()).pathname, "/dashboard"); }
  await features(boss, { supportOpen: true, paymentsOpen: true, finishOpen: true, pushOpen: true, bulkMailOpen: true });
  await student.goto(`${base}/support`);
  assert.ok(await student.locator("#main form").count());
  await Promise.all([boss, student, admin].map((p) => p.context().close()));
});

test("the search sheet follows the finger down and closes, or comes back", async () => {
  const page = await open("student", { ...phone, locale: "ar" });
  await page.goto(`${base}/courses`);
  await page.waitForLoadState("networkidle");
  const show = async () => { await page.locator("a[data-stays]:visible").first().click(); await page.locator(".finder .row-link").first().waitFor(); await page.waitForTimeout(400); };
  const drag = async (far) => { const box = await page.locator(".finder-grip").boundingBox(); const x = box.x + box.width / 2, y = box.y + 20; await page.mouse.move(x, y); await page.mouse.down(); for (let n = 1; n <= 10; n++) { await page.mouse.move(x, y + (far * n) / 10); await page.waitForTimeout(30); } await page.mouse.up(); };
  await show();
  await shot(page, "finder-phone");
  await drag(40);
  await page.waitForTimeout(400);
  assert.equal(await page.locator(".finder:not([data-leaving])").count(), 1);
  await page.fill("#find", "محاسبة");
  await page.locator(".finder mark").first().waitFor();
  await page.waitForTimeout(400);
  await shot(page, "finder-phone-asked");
  await drag(260);
  await page.locator(".finder").waitFor({ state: "detached" });
  // Opened again it stands where it belongs.
  await show();
  assert.equal(Math.round((await page.locator(".finder").boundingBox()).y), 0);
  await page.context().close();
});

test("no page broke along the way", () => assert.deepEqual(problems, []));
