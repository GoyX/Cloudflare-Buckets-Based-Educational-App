/**
 * In a real browser: the greeting by the hour, "finished" set by the student, the site's icon, the slides, the app notice
 * with or without a notification, and the search sheet.
 * Run: npm run test:e2e   (see admin.js for what it needs)
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { USERS, idOf } = require("../local/seed.js");
const { at, problems, open, phone, shot, post, eventually, settled, PICTURE, GIF, COURSE, FIRST, person } = require("../local/visitors.js");

test("the greeting follows the clock of the reader, and says what the super admin wrote for that hour", async () => {
  const boss = await open("super");
  const write = async (part, values) => {
    await boss.goto("about:blank");
    await boss.goto(`${at.base}/admin/greetings#${part}`);
    for (const [lang, text] of Object.entries(values)) await boss.locator(`#${part}[open] [name=${lang}-${part}]`).fill(text);
    await boss.locator("main form button[type=submit]").click();
    await boss.locator(".toast").waitFor();
    await settled();
  };
  const greeting = async (moment, options) => {
    const page = await open("student", options);
    await page.clock.setFixedTime(new Date(moment));
    await page.goto(`${at.base}/`);
    await page.locator(".desk-head h1").waitFor();
    await page.waitForTimeout(500);
    const said = await page.locator(".desk-head h1").textContent();
    assert.ok(said.includes(USERS.student.userName), said);
    await page.context().close();
    return said;
  };
  const baghdad = { timezoneId: "Asia/Baghdad" };
  // Nothing written: the plain words.
  assert.match(await greeting("2026-12-20T05:30:00Z", baghdad), /Good morning/);
  assert.match(await greeting("2026-12-20T16:30:00Z", baghdad), /Good evening/);
  // Written, as text only, for one part of the day; the others stay plain.
  await write("morning", { en: "<b>Bonjour</b> {name}", ar: "صباح النور يا {name}" });
  assert.match(await greeting("2026-12-20T05:30:00Z", baghdad), /<b>Bonjour<\/b>/);
  assert.match(await greeting("2026-12-20T16:30:00Z", baghdad), /Good evening/);
  // The same moment is morning elsewhere, and it is said in Arabic.
  assert.match(await greeting("2026-12-20T16:30:00Z", { timezoneId: "America/Los_Angeles", locale: "ar" }), /صباح النور/);
  await write("morning", { en: "", ar: "" });
  assert.match(await greeting("2026-12-20T05:30:00Z", baghdad), /Good morning/);
  const admin = await open("admin");
  await admin.goto(`${at.base}/admin/greetings`);
  assert.equal(new URL(admin.url()).pathname, "/dashboard", "only for super admins");
  await Promise.all([boss, admin].map((p) => p.context().close()));
});

test("the line in the search button stands between the word and the key, in both directions", async () => {
  for (const locale of ["ar", "en"]) {
    const page = await open(null, { locale });
    await page.goto(`${at.base}/`);
    const { word, key, side } = await page.locator(".top-search").evaluate((el) => { const grow = el.querySelector(".grow"); const style = getComputedStyle(grow); return { word: grow.getBoundingClientRect(), key: el.querySelector("kbd").getBoundingClientRect(), side: { left: parseFloat(style.borderLeftWidth), right: parseFloat(style.borderRightWidth) } }; });
    if (locale === "ar") { assert.ok(key.right <= word.left); assert.ok(side.left > 0 && !side.right); } else { assert.ok(key.left >= word.right); assert.ok(side.right > 0 && !side.left); }
    await page.context().close();
  }
});

test("a student marks a lecture as finished beside the video, and takes it back", async () => {
  await at.db.collection("lectureprogresses").deleteMany({ userId: person("student") });
  const page = await open("student");
  await page.goto(`${at.base}/watch/${COURSE}/${FIRST}`);
  await page.waitForLoadState("networkidle");
  const button = page.locator(".finish");
  assert.equal(await button.getAttribute("aria-pressed"), "false");
  const saved = page.waitForResponse("**/lectures/finished");
  await button.click();
  await page.locator('.finish[aria-pressed="true"]').waitFor();
  assert.equal((await saved).status(), 200);
  const row = () => at.db.collection("lectureprogresses").findOne({ userId: person("student"), lectureId: FIRST });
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
  await at.db.collection("lectureprogresses").deleteMany({ userId: person("student") });
  const page = await open("student", phone);
  await page.goto(`${at.base}/course/${COURSE}`);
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
  assert.equal(await at.db.collection("lectureprogresses").countDocuments({ userId: person("student"), doneAt: { $exists: true } }), 2);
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
  assert.equal(await at.db.collection("lectureprogresses").countDocuments({ userId: person("student"), lectureId: idOf("lecture-anatomy-0-0") }), 0);
  const guest = await open(null);
  await guest.goto(`${at.base}/courses`);
  assert.equal((await post(guest, "/lectures/finished", { courseId: COURSE, lectures: [FIRST], done: true })).status, 401);
  await Promise.all([page, guest].map((p) => p.context().close()));
});

test("the super admin changes the site's icon everywhere and brings the original back", async () => {
  const page = await open("super");
  await page.goto(`${at.base}/admin/settings#icon`);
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
  await guest.goto(`${at.base}/login`);
  assert.match(await guest.locator('link[rel="icon"]').first().getAttribute("href"), /\/site-icon\//);
  const file = await guest.request.get(new URL(href, at.base).href);
  assert.equal(file.status(), 200);
  assert.equal(file.headers()["content-type"], "image/png");
  assert.match(file.headers()["cache-control"], /immutable/);
  const manifest = await (await guest.request.get(new URL(await guest.locator('link[rel="manifest"]').getAttribute("href"), at.base).href)).json();
  assert.equal(manifest.id, "/");
  assert.ok(manifest.icons.length === 3 && manifest.icons.every((x) => x.src.startsWith("/site-icon/")));
  assert.equal((await guest.request.get(`${at.base}/site-icon/${"a".repeat(32)}-96.png`)).status(), 404);
  assert.equal((await guest.request.get(`${at.base}/site-icon/..%2Ffiles-96.png`)).status(), 404);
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
  await guest.goto(`${at.base}/`);
  assert.equal(await guest.locator(".slides").count(), 0);
  const page = await open("super");
  await page.goto(`${at.base}/admin/slides`);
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
  assert.equal(await at.db.collection("settings").countDocuments({ key: "slides" }), 0, "an unsafe link is not saved");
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
  await guest.goto(`${at.base}/`);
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
  await calm.goto(`${at.base}/`);
  await calm.locator(".slides-bar").waitFor();
  await shot(calm, "slides-phone");
  await calm.locator(".slides-dots button").nth(1).click();
  await calm.locator('.slides-dots button:nth-child(2)[aria-current="true"]').waitFor();
  await calm.waitForFunction(() => /\.webp$/.test(document.querySelectorAll(".slide img")[1].currentSrc));
  await page.goto(`${at.base}/admin/slides`);
  await page.waitForLoadState("networkidle");
  await page.locator('[name="slidesOn"]').setChecked(false, { force: true });
  await save();
  await page.locator(".toast").waitFor();
  await settled();
  await guest.goto(`${at.base}/`);
  assert.equal(await guest.locator(".slides").count(), 0);
  await Promise.all([page, guest, calm].map((p) => p.context().close()));
});

test("the app notice goes out as a notification only when the box is ticked, and once for each text", async () => {
  await at.db.collection("notifications").deleteMany({ kind: "status" });
  const page = await open("super");
  const told = () => at.db.collection("notifications").countDocuments({ kind: "status", userId: person("student") });
  const publish = async (text, notify) => {
    await page.goto("about:blank");
    await page.goto(`${at.base}/dashboard#app-status`);
    await page.waitForLoadState("networkidle");
    await page.fill("#statusMessage", text);
    await page.locator("#app-status [name=notify]").setChecked(notify, { force: true });
    await page.locator('#app-status [value="publish"]').click();
    await page.locator(".toast").waitFor(); // said in place, on the same page
    assert.equal(new URL(page.url()).search, "");
  };
  await publish("صيانة الليلة", false);
  await new Promise((r) => setTimeout(r, 1000));
  assert.equal(await told(), 0);
  await publish("صيانة الليلة", true);
  await eventually("the student is told", async () => (await told()) === 1);
  const before_ = (await at.db.collection("notifications").findOne({ kind: "status", userId: person("student") })).updatedAt;
  await publish("صيانة الليلة", true);
  await new Promise((r) => setTimeout(r, 1000));
  assert.deepEqual((await at.db.collection("notifications").findOne({ kind: "status", userId: person("student") })).updatedAt, before_);
  await page.locator('#app-status [value="clear"]').click();
  await page.context().close();
});

test("the search sheet follows the finger down and closes, or comes back", async () => {
  const page = await open("student", { ...phone, locale: "ar" });
  await page.goto(`${at.base}/courses`);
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
