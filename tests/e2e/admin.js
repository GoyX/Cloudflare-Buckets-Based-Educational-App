/**
 * The new app's admin area in a real browser: everything that needs its scripts. Run: npm run test:e2e
 * Needs mongod (or MONGOD=/path), ffmpeg and Playwright's Chromium, and the app built.
 */
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const mongoose = require("mongoose");
const { chromium } = require("playwright");
const { startWorld } = require("../local/world.js");
const { USERS, PASSWORD, idOf } = require("../local/seed.js");
const { pdf, docx, makeZip } = require("../helpers/files.js");

let world, base, db, browser, folder;
const problems = [];
before(async () => {
  world = await startWorld();
  [base, browser] = await Promise.all([world.start(process.env.E2E_APP || "next"), chromium.launch()]);
  db = (await mongoose.createConnection(world.mongoUri).asPromise()).db;
  // The encoder's own output under a new video id, as an admin would have it on disk.
  folder = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "ohs-e2e-")), "lecture");
  fs.cpSync(path.join(os.tmpdir(), "ohs-local", "lecture"), folder, { recursive: true });
  const file = path.join(folder, "manifest.json");
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf8")), videoId: crypto.randomUUID() }));
}, { timeout: 90_000 });
after(async () => { await browser?.close(); await db?.client.close(); world?.stop(); if (folder) fs.rmSync(path.dirname(folder), { recursive: true, force: true }); });

const open = async (who) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "ar" });
  context.setDefaultTimeout(12_000);
  const page = await context.newPage();
  page.on("pageerror", (error) => problems.push(`${page.url()}: ${error.message}`));
  page.on("console", (message) => { if (message.type() === "error" && !/Failed to load resource/.test(message.text())) problems.push(`${page.url()}: ${message.text()}`); });
  if (who) await signIn(page, who);
  return page;
};
const signIn = async (page, who) => {
  await page.goto(`${base}/login`);
  await page.fill('[name="email"]', USERS[who].email);
  await page.fill('[name="password"]', PASSWORD);
  await page.locator('main form button[type="submit"]').first().click();
};
const at = (page, where) => page.waitForURL((url) => url.pathname === where || (where instanceof RegExp && where.test(url.pathname)));
const eventually = async (check, ms = 12_000) => { for (const end = Date.now() + ms; ; await new Promise((r) => setTimeout(r, 80))) { const value = await check(); if (value || Date.now() > end) return value; } };
const attach = (name, buffer, mimeType = "application/pdf") => ({ name, mimeType, buffer });

test("a course with a chapter, an encoded lecture and files is made in one go, and plays", async () => {
  const page = await open("admin");
  await at(page, "/");
  await page.goto(`${base}/admin/add-course`);
  await page.fill("#courseTitle", "دورة تجريبية كاملة");
  await page.fill("#courseDescription", "وصف قصير لدورة أُنشئت في الاختبار");
  await page.fill("#courseLang", "العربية");
  await page.fill("#courseHours", "2.5");
  await page.fill("#coursePrice", "10");
  await page.locator('[name="learnPoint"]').first().fill("نقطة أولى");
  await page.setInputFiles("#courseDocs", attach("منهج الدورة.pdf", pdf("course")));
  await page.locator("#chapters-title + button").click();
  const chapter = page.locator("section[aria-labelledby=chapters-title] > .sub");
  await chapter.locator('input:not([type="file"])').fill("الفصل التجريبي");
  await chapter.locator('input[type="file"]').setInputFiles(attach("ملف الفصل.pdf", pdf("chapter")));
  await chapter.locator("> div:last-child > button").click();
  const lecture = chapter.locator(".sub");
  await lecture.locator('input[type="file"]').first().setInputFiles(folder);
  await lecture.locator('input[type="file"]').last().setInputFiles(attach("ملف المحاضرة.pdf", pdf("lecture")));
  await lecture.locator(".upload-status.is-ok").waitFor();
  await lecture.locator('input:not([type="file"])').fill("محاضرة مرفوعة");
  await page.locator(".form-actions button").click();
  await at(page, /^\/manage\/[0-9a-f]{24}$/);
  const id = new URL(page.url()).pathname.split("/").pop();
  const courseId = new mongoose.Types.ObjectId(id);
  assert.ok(await eventually(async () => (await db.collection("coursedocuments").countDocuments({ courseId, status: "ready" })) === 3), "the three files follow");
  const course = await db.collection("courses").findOne({ _id: courseId });
  assert.equal(course.lecturesNumber, 1);
  assert.equal(course.price, 10);
  const video = course.chapters[0].videos[0];
  assert.equal(video.title, "محاضرة مرفوعة");
  const stored = [...world.s3.objects.keys()].filter((key) => key.includes(video.videoId));
  assert.ok(stored.length > 5);
  assert.ok(!stored.some((key) => /enc\.key|manifest\.json|keyinfo/.test(key)), "the key never goes to the storage");
  await db.collection("users").updateOne({ _id: idOf("user-fresh") }, { $push: { courses: courseId } });
  const student = await open("fresh");
  await at(student, "/");
  const got = await student.evaluate(async (address) => { const list = await (await fetch(address)).text(); return list.includes("#EXTM3U"); }, `/stream/${video.videoId}/master.m3u8`);
  assert.ok(got);
  await student.goto(`${base}/watch/${id}`);
  await student.locator("video").waitFor({ state: "attached" });
  assert.ok(await student.evaluate(async () => { const v = document.querySelector("hlsjs-video"); v.muted = true; await v.play().catch(() => {}); for (let i = 0; i < 80 && v.currentTime < 0.5; i++) await new Promise((r) => setTimeout(r, 100)); return v.currentTime > 0.5; }), "the lecture plays");
  await student.context().close();
  await page.context().close();
});

test("on the course page: chapter, lecture, titles, details; a double click adds one", async () => {
  const page = await open("admin");
  await at(page, "/");
  const course = () => db.collection("courses").findOne({ _id: idOf("course-empty") });
  await page.goto(`${base}/manage/${idOf("course-empty")}`);
  await page.fill("#chapTitle", "فصل جديد");
  await page.setInputFiles("#chapterDocs", attach("مرجع.docx", docx(), "application/vnd.openxmlformats-officedocument.wordprocessingml.document"));
  await page.locator("#ch button[type=submit]").dblclick();
  await page.locator("#content .sub h3", { hasText: "فصل جديد" }).waitFor();
  assert.equal((await course()).chapters.length, 1);
  await page.locator("#content .sub > .docman .doc-title", { hasText: /^مرجع$/ }).waitFor(); // the finished file; its upload, "مرجع.docx", may still be shown beside it
  assert.equal(await page.inputValue("#chapTitle"), "");

  await page.locator("#vid .fold > summary").click();
  await page.setInputFiles("#videoFolder", folder);
  await page.locator("#vid .upload-status.is-ok").waitFor();
  await page.fill("#videoTitle", "أول محاضرة");
  await page.locator("#vid .fold form > button[type=submit]").click();
  await page.locator("#content .lecture-row", { hasText: "أول محاضرة" }).waitFor();
  assert.equal((await course()).lecturesNumber, 1);

  const inMenu = async (words) => { await page.locator("#content .lecture-row .menu-button").first().click(); await page.locator(".menu:popover-open .menu-item", { hasText: words }).click(); };
  await inMenu("تغيير");
  await page.locator(".window[open] input[name=title]").fill("محاضرة باسم آخر");
  await page.locator(".window[open] button[type=submit]").click();
  await page.locator("#content .lecture-row", { hasText: "محاضرة باسم آخر" }).waitFor();
  await page.locator("#details summary").click();
  await page.fill("#coursePrice", "25");
  await page.locator("#details button[type=submit]").click();
  await page.locator(".page-head .price", { hasText: "25" }).waitFor();
  await inMenu("حذف");
  await page.locator(".window-ask button[value='']").click(); // "cancel" keeps it
  await page.waitForTimeout(400);
  assert.equal((await course()).lecturesNumber, 1);
  await inMenu("حذف");
  await page.locator(".window-ask button[value=yes]").click();
  await page.locator("#content .lecture-row").waitFor({ state: "detached" });
  assert.equal((await course()).lecturesNumber, 0);
  await page.context().close();
});

test("files: a ZIP is unpacked, a disguised file is refused with a reason, and uploads survive moving around", async () => {
  const page = await open("admin");
  await at(page, "/");
  await page.goto(`${base}/manage/${idOf("course-anatomy")}`);
  const place = page.locator("#content > .docman");
  await place.locator(".doc-title", { hasText: "أطلس العظام" }).waitFor();
  const zip = makeZip([{ name: "دروس/", data: "" }, { name: "دروس/الأول.pdf", data: pdf("one") }, { name: "الثاني.pdf", data: pdf("two") }, { name: "run.exe", data: "MZ" }, { name: "__MACOSX/._x", data: "x" }]);
  await place.locator('input[type="file"]').setInputFiles([attach("رزمة.zip", zip, "application/zip"), attach("صورة.pdf", Buffer.from("not a pdf at all, really"))]);
  await place.locator(".doc-title", { hasText: "الأول" }).waitFor();
  await place.locator(".doc-title", { hasText: "الثاني" }).waitFor();
  assert.match(await place.locator(".doc-error").first().innerText(), /run\.exe/);
  const bad = place.locator('.doc-upload[data-failed]');
  await bad.waitFor();
  assert.ok((await bad.locator(".doc-meta").innerText()).length > 5);
  await bad.locator(".doc-tool.is-danger, .doc-tool").last().click();
  await bad.waitFor({ state: "detached" });
  assert.equal(await db.collection("coursedocuments").countDocuments({ courseId: idOf("course-anatomy"), originalName: "صورة.pdf", status: { $nin: ["deleting", "deleted"] } }), 0);

  // Slow storage: leave the page inside the app while the file is on its way.
  await page.route((url) => url.href.startsWith(world.s3.url), async (route) => { await new Promise((r) => setTimeout(r, 1500)); await route.continue(); });
  await place.locator('input[type="file"]').setInputFiles(attach("أثناء التنقل.pdf", pdf("moving")));
  await place.locator(".doc-upload").waitFor();
  await page.locator('.page-head a[href="/admin/courses"]').click();
  await at(page, "/admin/courses");
  assert.ok(await eventually(() => db.collection("coursedocuments").findOne({ originalName: "أثناء التنقل.pdf", status: "ready" })));

  // Rename, lock and order from the list behind the row's three dots.
  await page.goto(`${base}/manage/${idOf("course-anatomy")}`);
  const row = place.locator(".doc-admin", { hasText: "الأول" });
  await row.locator('[id$="-menu"]').click();
  await page.locator('.menu:popover-open [id$="-edit"]').click();
  await row.locator("input[name=title]").fill("الدرس الأول");
  // The new title is shown at once, while its answer is still on the way: what is pressed next must count all the same.
  await page.route(/\/admin\/documents\/[0-9a-f]+\/update$/, async (route) => { await new Promise((r) => setTimeout(r, 900)); await route.continue(); }, { times: 1 });
  await row.locator("form button[type=submit]").click();
  const renamed = place.locator(".doc-admin", { hasText: "الدرس الأول" });
  await renamed.waitFor();
  await renamed.locator('[id$="-menu"]').click();
  await page.locator('.menu:popover-open [id$="-lock"]').click();
  await renamed.locator(".badge").waitFor();
  assert.equal((await db.collection("coursedocuments").findOne({ title: "الدرس الأول" })).locked, true);
  await page.context().close();
});

test("a student says they have paid; the admin activates; the student can watch", async () => {
  const student = await open("fresh");
  await at(student, "/");
  await student.goto(`${base}/payment/${idOf("course-python")}`);
  await student.locator('form:has([name="course"]) button').click();
  assert.ok(await eventually(() => db.collection("paymentrequests").findOne({ userId: idOf("user-fresh"), status: "waiting" })));
  const page = await open("admin");
  await at(page, "/");
  await page.goto(`${base}/dashboard`);
  await page.locator('.tile[href="/admin/payments"] .badge').waitFor();
  await page.locator('.tile[href="/admin/payments"]').click();
  await at(page, "/admin/payments");
  await page.locator("li.panel", { hasText: USERS.fresh.userName }).locator("button").first().click();
  await page.locator("li.panel", { hasText: USERS.fresh.userName }).waitFor({ state: "detached" });
  await page.locator(".toast").waitFor();
  assert.equal((await student.goto(`${base}/watch/${idOf("course-python")}`)).status(), 200);
  await student.context().close();
  await page.context().close();
});

test("words an admin joins together are found by a student's search", async () => {
  const page = await open("admin");
  await at(page, "/");
  await page.goto(`${base}/admin/words`);
  await page.fill("#words", "محاسبة، دفاتر الحسابات، bookkeeping");
  await page.locator("#new button[type=submit]").click();
  await page.locator("#groups li", { hasText: "bookkeeping" }).waitFor();
  // The ready medical list: added with one press, and only once.
  const groups = async () => Number(await page.locator("#groups .badge").innerText());
  for (let press = 0; press < 2; press++) { await page.locator("#medical button[type=submit]").click(); await page.locator('[role=status]', { hasText: /./ }).first().waitFor(); await page.waitForTimeout(800); }
  const kept = await db.collection("searchideas").countDocuments();
  const different = new Set((await db.collection("searchideas").find().toArray()).map((g) => g.words[0])).size;
  assert.ok(kept > 200 && kept === different && (await groups()) === kept, `${kept} groups, ${different} different`);
  const guest = await open();
  await guest.goto(`${base}/search?q=bookkeeping`);
  await guest.locator('.finder a[href*="/course/"], main a[href*="/course/"]', { hasText: "المحاسبة" }).first().waitFor();
  await guest.context().close();
  await page.context().close();
});

test("a cover is put on a course once a super admin allows covers", async () => {
  const page = await open("super");
  await at(page, "/");
  await page.goto(`${base}/manage/${idOf("course-empty")}`);
  assert.equal(await page.locator("#cover").count(), 0);
  await page.goto(`${base}/admin/settings#look`);
  await page.locator("label:has([name=coversOn])").click();
  await page.locator("form:has([name=coversOn]) button[type=submit]").click();
  await page.locator(".toast").waitFor();
  await page.goto(`${base}/manage/${idOf("course-empty")}`, { waitUntil: "networkidle" });
  await page.setInputFiles("#cover input[type=file]", path.join(__dirname, "../../web/public/icons/512.png"));
  await page.locator("#cover .btn-danger").waitFor();
  const { thumbnail } = await db.collection("courses").findOne({ _id: idOf("course-empty") });
  assert.match(thumbnail, /^[0-9a-f]{32}\.(webp|jpg)$/);
  for (const name of [thumbnail, thumbnail.replace(".", "-480.")]) assert.ok(world.s3.objects.has(`files/thumbs/${name}`), name);
  await page.locator("#cover img").evaluate((img) => img.decode());
  await page.locator("#cover .btn-danger").click();
  await page.locator(".window-ask button[value=yes]").click();
  await page.locator("#cover .btn-danger").waitFor({ state: "detached" });
  await page.context().close();
});

test("the window about what is new: published with a picture, shown once, and closed for good in either way", async () => {
  const page = await open("super");
  await at(page, "/");
  await page.goto(`${base}/admin/news/new`, { waitUntil: "networkidle" });
  const publish = async (title) => {
    await page.fill("#titleAr", title);
    await page.fill("#bodyAr", "أضفنا:\n- بحث أسرع\n- نوافذ أوضح");
    await page.locator('main form button[type="submit"]').click();
    await page.locator(".window-ask button[value=yes]").click();
    return eventually(() => db.collection("announcements").findOne({ titleAr: title, on: true }));
  };
  await page.setInputFiles("main input[type=file]", path.join(__dirname, "../../web/public/icons/512.png"));
  await page.locator("main .news-film").waitFor();
  const kept = await publish("تحديث الشتاء");
  assert.ok(kept && world.s3.objects.has(`files/news/${kept.media.name}`));
  for (const [who, close] of [["student", (p) => p.locator(".news-x").click()], ["finished", (p) => p.keyboard.press("Escape")]]) {
    const reader = await open(who);
    const shown = reader.locator(".window-news[open]", { hasText: "تحديث الشتاء" });
    await shown.waitFor({ timeout: 25_000 });
    assert.equal(await shown.locator("li").count(), 2);
    await close(reader);
    await shown.waitFor({ state: "hidden" });
    assert.ok(await eventually(() => db.collection("users").findOne({ _id: idOf(`user-${who}`), newsSeen: kept.id })), who);
    await reader.reload({ waitUntil: "networkidle" });
    await reader.waitForTimeout(1200);
    assert.equal(await reader.locator(".window-news[open]").count(), 0, who);
    await reader.context().close();
  }
  await db.collection("announcements").deleteMany({});
  await page.context().close();
});

test("what is new reaches only those it is for, as a window, a notification and an e-mail, each of them once", async () => {
  const page = await open("super");
  await at(page, "/");
  let place = "new";
  const go = () => page.goto(`${base}/admin/news/${place}`, { waitUntil: "networkidle" });
  const way = async (name, on) => { const it = page.locator(`#news-to [name=${name}]`); await it.waitFor(); await it.setChecked(on, { force: true }); }; // the switch is drawn by its label
  const press = async (ask = true) => { await page.locator('main form button[type="submit"]').click(); if (ask) await page.locator(".window-ask button[value=yes]").click(); };
  const saved = (match) => eventually(() => db.collection("announcements").findOne(match));
  const lines = (who) => db.collection("notifications").countDocuments({ kind: "news", userId: idOf(`user-${who}`) });
  const mails = () => world.mail.messages.filter((m) => m.subject === "للمشرفين فقط").map((m) => String(m.to));
  await go();
  await page.fill("#titleAr", "للمشرفين فقط");
  await page.fill("#bodyAr", "أضفنا:\n- خيار جديد");
  await way("studentsOn", false);
  await way("adminsOn", false);
  assert.ok(await page.locator("#news-to [name=adminsMail]").isDisabled());
  await press(false);
  await page.locator("main #told", { hasText: "اختر الطلاب" }).waitFor();
  for (const name of ["adminsOn", "adminsNotify", "adminsMail"]) await way(name, true);
  await press();
  const now = await saved({ titleAr: "للمشرفين فقط", on: true, sent: { $all: ["admins.notify", "admins.mail"] } });
  place = String(now._id);
  assert.deepEqual(now.to, { students: { on: false, notify: false, mail: false }, admins: { on: true, notify: true, mail: true } });
  assert.ok(await eventually(() => mails().length === 2, 40_000), "both admins");
  assert.deepEqual(mails().sort(), ["admin@example.test", "super@example.test"]);
  assert.deepEqual([await lines("admin"), await lines("student"), await lines("super")], [1, 0, 0]);

  const student = await open("student");
  const admin = await open("admin");
  await Promise.all([at(student, "/"), at(admin, "/")]);
  const shown = admin.locator(".window-news[open]", { hasText: "للمشرفين فقط" });
  await shown.waitFor({ timeout: 25_000 });
  await admin.keyboard.press("Escape");
  await shown.waitFor({ state: "hidden" });
  assert.deepEqual(await student.evaluate(async () => [(await fetch("/news")).status === 200, (await (await fetch("/notifications/unread-count")).json()).news ?? null]), [false, null]);
  // Closed once, and still there for whoever opens the notification.
  await admin.goto(`${base}/notifications`);
  await admin.locator(".notif", { hasText: "للمشرفين فقط" }).click();
  await shown.waitFor();
  assert.equal(new URL(admin.url()).search, "");

  // A change of the text sends nothing again; students added later are told, admins not twice.
  await go();
  await page.fill("#bodyAr", "نص آخر");
  await press(false);
  assert.ok(await saved({ bodyAr: "نص آخر" }));
  await way("studentsOn", true);
  await way("studentsNotify", true);
  await press();
  assert.ok(await saved({ sent: "students.notify" }));
  assert.ok(await eventually(async () => (await lines("student")) === 1));
  assert.deepEqual([await lines("admin"), mails().length], [1, 2]);
  await page.locator("main form button.btn-danger").click();
  assert.ok(await saved({ on: false }));
  assert.ok(await eventually(async () => !(await db.collection("notifications").countDocuments({ kind: "news" }))), "taken back");
  // The next test counts its own messages.
  const gone = (await db.collection("mailcampaigns").find({ news: { $exists: true } }).toArray()).map((x) => x._id);
  await db.collection("mails").deleteMany({ campaignId: { $in: gone } });
  await db.collection("mailcampaigns").deleteMany({ _id: { $in: gone } });
  await Promise.all([page, student, admin].map((p) => p.context().close()));
});

test("a message to many: written from parts, with a picture, in its own colours, tried out, and sent to one person", async () => {
  const page = await open("super");
  await at(page, "/");
  await page.goto(`${base}/admin/mail/write/new`, { waitUntil: "networkidle" });
  const add = (kind) => page.getByRole("group", { name: "إضافة", exact: true }).getByRole("button", { name: kind, exact: true }).click();
  const part = (n) => page.locator(".mail-part").nth(n);
  await page.fill('[name="subject"]', "خبر للطالب {name}");
  await add("عنوان");
  await part(0).locator("input.input").fill("دورة جديدة");
  await add("نص");
  await part(1).locator("textarea").fill("أهلاً **{name}**\nانظر [الدورات](https://example.test/courses)");
  await add("صورة أو GIF");
  const gif = Buffer.from("R0lGODlhAQABAIAAAP///wAAACwAAAAAAQABAAACAkQBADs=", "base64");
  await part(2).locator('input[type="file"]').setInputFiles(attach("متحركة.gif", gif, "image/gif"));
  await part(2).locator("img").waitFor();
  await add("زر");
  await part(3).locator("input.input").first().fill("افتح الدورات");
  await page.getByRole("button", { name: "تجربة على بريدي" }).click();
  await page.locator(".form [role=alert]", { hasText: "رابط" }).waitFor(); // the button leads nowhere yet
  await part(3).locator("input.input").nth(1).fill("https://example.test/courses");
  await part(3).getByRole("button", { name: "نقل إلى الأعلى" }).click();
  const look = page.frameLocator("iframe.mail-look");
  await look.locator("a", { hasText: "افتح الدورات" }).waitFor();
  assert.equal(await look.locator("strong", { hasText: "أحمد" }).count(), 1);
  assert.equal(await look.locator("img").evaluate((img) => img.complete && img.naturalWidth), 1);
  await page.locator("label", { hasText: /^داكن$/ }).click();
  await page.locator('input[type="color"]').nth(5).fill("#aa3300");
  await eventually(() => look.locator("a", { hasText: "افتح الدورات" }).evaluate((a) => a.style.background.includes("170, 51, 0")));
  await page.getByRole("button", { name: "تجربة على بريدي" }).click();
  const test1 = await eventually(() => world.mail.messages.find((m) => m.to[0] === USERS.super.email && m.html?.includes("#aa3300")));
  assert.ok(test1, "the test message");
  const picture = /src="([^"]+\/mail\/[0-9a-f]{32}\.gif)"/.exec(test1.html)[1];
  const served = await fetch(picture);
  assert.equal(served.headers.get("content-type"), "image/gif");
  assert.deepEqual(Buffer.from(await served.arrayBuffer()), gif); // a GIF goes on moving: it is not drawn anew
  await page.getByRole("button", { name: "حفظ المسودة" }).click();
  await at(page, /^\/admin\/mail\/write\/[0-9a-f]{24}$/);
  await page.locator("label", { hasText: "أشخاص محددون" }).click();
  await page.locator('input[type="search"]').fill(USERS.student.email);
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: `إضافة ${USERS.student.userName}` }).click();
  await page.getByRole("button", { name: "كم شخصاً؟" }).click();
  await page.getByText("تصل إلى 1.").waitFor();
  await page.getByRole("button", { name: "إرسال", exact: true }).click();
  await page.locator(".window-ask[open] button", { hasText: "إرسال" }).click();
  const got = await eventually(() => world.mail.messages.find((m) => m.to[0] === USERS.student.email && m.subject.startsWith("خبر")));
  assert.equal(got?.subject, `خبر للطالب ${USERS.student.userName}`);
  await page.locator("#progress").waitFor();
  assert.equal(await db.collection("mails").countDocuments({ kind: "bulk", providerId: { $exists: true } }), 1);
  await page.context().close();
});
test("the dashboard is one step away: under the profile tab for admins, and only for them", async () => {
  const page = await open("admin");
  await at(page, "/");
  await page.locator(".topnav .nav-arrow").click();
  assert.deepEqual(await page.locator(".menu:popover-open a").evaluateAll((all) => all.map((a) => a.getAttribute("href"))), ["/dashboard", "/admin/chat"]);
  await page.locator('.menu:popover-open a[href="/dashboard"]').click();
  await at(page, "/dashboard");
  // On a phone: big enough for a finger, inside the screen, and closed again by a touch elsewhere.
  await page.setViewportSize({ width: 360, height: 740 });
  await page.locator(".tabbar .nav-arrow").click();
  const menu = page.locator(".menu:popover-open");
  await menu.waitFor();
  await page.waitForTimeout(300);
  const box = await menu.boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= 360 && box.y >= 0 && box.y + box.height <= 740, JSON.stringify(box));
  const rows = await menu.locator("a").evaluateAll((all) => all.map((a) => a.getBoundingClientRect()).map((r) => ({ top: r.top, bottom: r.bottom, height: r.height })));
  assert.ok(rows.every((r) => r.height >= 48) && rows[1].top - rows[0].bottom >= 4, JSON.stringify(rows));
  await page.mouse.click(180, 60);
  await menu.waitFor({ state: "hidden" });
  const student = await open("student");
  await at(student, "/");
  assert.equal(await student.locator('.nav-arrow, a[href="/dashboard"]').count(), 0);
  await student.context().close();
  await page.context().close();
});

const totp = (key, now = Date.now()) => {
  const bits = [...key.replace(/\s/g, "")].map((ch) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(ch).toString(2).padStart(5, "0")).join("");
  const secret = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(now / 30_000)));
  const mac = crypto.createHmac("sha1", secret).update(counter).digest();
  return String((mac.readUInt32BE(mac[19] & 15) & 0x7fffffff) % 1e6).padStart(6, "0");
};
test("two-step sign-in: turned on with a first code, asked at the next sign-in, an emergency code works once", async () => {
  const page = await open("super");
  await at(page, "/");
  await page.goto(`${base}/admin/two-step`);
  await page.locator(".qr svg").waitFor();
  const key = (await page.locator("section.panel bdi.mono").innerText()).replace(/\s/g, "");
  await page.fill("#code", "000000");
  await page.locator("section.panel form button").click();
  await page.locator("section.panel .notice-error").waitFor();
  await page.fill("#code", totp(key));
  await page.locator("section.panel form button").click();
  await page.locator(".codes li").first().waitFor();
  const codes = await page.locator(".codes li").allInnerTexts();
  assert.ok(codes.length >= 8);
  const kept = JSON.stringify((await db.collection("users").findOne({ _id: idOf("user-super") })).mfa);
  assert.ok(!kept.includes(codes[0]) && !kept.includes(key), "neither the key nor the codes are stored readable");
  for (const [code, works] of [[codes[0], true], [codes[0], false]]) {
    const next = await open("super");
    await next.locator('[name="code"]').waitFor();
    assert.equal((await next.goto(`${base}/dashboard`)) && new URL(next.url()).pathname, "/login", "the password alone opens nothing");
    await signIn(next, "super");
    await next.fill('[name="code"]', code);
    await next.locator('main form button[type="submit"]').first().click();
    if (works) await at(next, "/");
    else { await next.locator(".notice-error").waitFor(); assert.equal(new URL(next.url()).pathname, "/login"); }
    await next.context().close();
  }
  await page.context().close();
});

test("no page reported an error of its own", () => assert.deepEqual(problems, []));
