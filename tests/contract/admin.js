/**
 * What an admin can do, checked from outside over HTTP against both apps, like contract.js. Every change is made by
 * filling in the page's own form, without JavaScript, and judged by what is in the database and what a student then sees.
 */
const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { startWorld } = require("../local/world.js");
const { USERS, PASSWORD, idOf } = require("../local/seed.js");
const { pdf } = require("../helpers/files.js");
const { createClient } = require("./client.js");

const APP = process.env.CONTRACT_APP || "express";
const NEXT = APP !== "express";
let world, base, db;
before(async () => {
  world = await startWorld({ withVideo: false });
  base = await world.start(APP);
  db = (await mongoose.createConnection(world.mongoUri).asPromise()).db;
}, { timeout: 90_000 });
after(async () => { await db?.client.close(); world?.stop(); });
beforeEach(() => { world.mail.messages.length = 0; });

const signedIn = async (who, password) => { const c = createClient(base); assert.equal((await c.signIn(who, password)).location, "/"); return c; };
const refused = (res) => assert.ok(res.status < 500 && !(res.location ?? "").startsWith("/login"), `answered ${res.status}`); // the message is in the page, with 200 or 4xx
const user = (who) => db.collection("users").findOne({ _id: idOf(`user-${who}`) });
const has = (who, course) => user(who).then((u) => u.courses.some((id) => String(id) === String(idOf(`course-${course}`))));
const ok = (res) => assert.ok([200, 302, 303].includes(res.status), `answered ${res.status}`);
/** Finds one form among several by what it holds; today's app names things in the address, the new one in hidden fields. */
const form = (express, next) => (NEXT ? next : express);
const api = async (c, path, body) => { const res = await c.request("POST", `/admin/documents/${path}`, { body: JSON.stringify(body ?? {}), headers: { "content-type": "application/json", origin: base, "sec-fetch-site": "same-origin", ...(c.csrf ? { "x-csrf-token": c.csrf } : {}) } }); let answer = null; try { answer = JSON.parse(res.text); } catch {} return { status: res.status, body: answer }; }; // some refusals are plain text

test("a course is given to a student and taken away again; the student sees it at once", async () => {
  const [admin, student] = [await signedIn("admin"), await signedIn("fresh")];
  const watch = `/watch/${idOf("course-python")}`;
  assert.notEqual((await student.get(watch)).status, 200);
  const python = new RegExp(`name="courseId" value="${idOf("course-python")}"`);
  ok(await admin.submit("/admin/manage/1043", python, {}));
  assert.equal(await has("fresh", "python"), true);
  assert.equal((await student.get(watch)).status, 200);
  assert.equal((await db.collection("courses").findOne({ _id: idOf("course-python") })).students, 390);
  ok(await admin.submit("/admin/manage/1043", python, {}));
  assert.equal(await has("fresh", "python"), false);
  assert.notEqual((await student.get(watch)).status, 200);
  assert.equal((await db.collection("courses").findOne({ _id: idOf("course-python") })).students, 389);
  assert.ok((await db.collection("adminactions").countDocuments({ action: { $in: ["enrolled", "unenrolled"] }, target: new RegExp(USERS.fresh.userName) })) >= 2);
});

test("a student's sessions can be ended, and the one-device rule lifted for one student", async () => {
  const [admin, student] = [await signedIn("super"), await signedIn("student")];
  assert.equal((await student.get("/profile")).status, 200);
  ok(await admin.submit("/admin/manage/1042", form(/\/revoke"/, /name="session"/), {}));
  assert.equal((await student.get("/profile")).location, "/login");
  ok(await admin.submit("/admin/manage/1042", form(/session-exempt/, /name="exempt"/), {}));
  assert.equal((await user("student")).sessionLimitExempt, true);
  const [one, two] = [await signedIn("student"), await signedIn("student")];
  for (const c of [one, two]) assert.equal((await c.get("/profile")).status, 200);
  ok(await admin.submit("/admin/manage/1042", form(/session-exempt/, /name="exempt"/), {}));
  assert.equal((await user("student")).sessionLimitExempt, false);
});

test("stopping an account needs the password, signs out everywhere, and can be undone; only a stopped one can be erased", async () => {
  const [boss, student] = [await signedIn("super"), await signedIn("finished")];
  const page = "/admin/manage/1044";
  const stop = form("password", /^(?![\s\S]*إنشاء رابط)[\s\S]*name="password"/);
  refused(await boss.submit(page, stop, { password: "wrong-password" }));
  assert.equal((await user("finished")).deactivatedAt ?? null, null);
  ok(await boss.submit(page, stop, { password: PASSWORD }));
  assert.ok((await user("finished")).deactivatedAt);
  assert.equal((await student.get("/profile")).location, "/login");
  assert.match((await createClient(base).signIn("finished")).text, /هذا الحساب موقوف/);
  const revive = form(/\/reactivate"/, /<form(?:(?!name="password")[\s\S])*name="number"(?:(?!name="password|name="courseId|name="session|name="exempt)[\s\S])*$/);
  ok(await boss.submit(page, revive, {}));
  assert.equal((await user("finished")).deactivatedAt ?? null, null);
  await signedIn("finished");
  ok(await boss.submit(page, stop, { password: PASSWORD }));
  const gone = await boss.submit(page, stop, { password: PASSWORD });
  assert.match(gone.location ?? "", /^\/dashboard/);
  assert.equal(await user("finished"), null);
  assert.equal(await db.collection("lectureprogresses").countDocuments({ userId: idOf("user-finished") }), 0);
});

test("a plain admin cannot stop, erase, or manage another admin, or reach what is for super admins", async () => {
  const admin = await signedIn("admin");
  assert.doesNotMatch((await admin.get("/admin/manage/1042")).text, /name="password"/);
  assert.doesNotMatch((await admin.get("/admin/manage/1001")).text, /name="courseId"|name="session"|name="exempt"|session-exempt"/);
  assert.doesNotMatch((await admin.get(`/manage/${idOf("course-anatomy")}`)).text, /courses\/[0-9a-f]{24}\/delete"|name="password"/);
  for (const page of ["/admin/admins", "/admin/settings", "/admin/security"]) assert.equal((await admin.get(page)).location, "/dashboard");
});

test("a student is made an admin by number and must sign in again; removing one needs the password", async () => {
  const [boss, person] = [await signedIn("super"), await signedIn("fresh")];
  ok(await boss.submit("/admin/admins", "userId", { userId: "1043" }));
  assert.equal((await user("fresh")).admin, true);
  assert.equal((await person.get("/profile")).location, "/login");
  const fresh = await signedIn("fresh");
  assert.equal((await fresh.get("/dashboard")).status, 200);
  const remove = form(/admins\/1043\/remove/, /name="number" value="1043"/);
  refused(await boss.submit("/admin/admins", remove, { password: "wrong-password" }));
  assert.equal((await user("fresh")).admin, true);
  ok(await boss.submit("/admin/admins", remove, { password: PASSWORD }));
  assert.equal((await user("fresh")).admin, false);
  assert.notEqual((await fresh.get("/dashboard")).status, 200);
});

test("the notice for everyone appears on the home page of guests, and goes away", async () => {
  const admin = await signedIn("admin");
  const text = "صيانة قصيرة مساء الجمعة";
  ok(await admin.submit("/dashboard", "message", { level: "maintenance", message: text, action: "publish" }));
  assert.match((await createClient(base).get("/")).text, new RegExp(text));
  ok(await admin.submit("/dashboard", "message", { action: "clear" }));
  assert.doesNotMatch((await createClient(base).get("/")).text.replace(/<script[\s\S]*?<\/script>/g, ""), new RegExp(text));
});

// The new app has a form for each group of settings; the earlier app has one for all of them. Everything is sent, and the first refusal is what counts.
const GROUPS = { loginMaxFailures: ["signupsOpen", "oneDeviceLimit", "loginMaxFailures", "loginLockMinutes"], supportTelegramUrl: ["supportTelegramUrl"], maxUploadMb: ["maxUploadMb", "fileTypes"], coversOn: ["coversOn", "creditUrl", "creditText"] };
const saveSettings = async (boss, values) => {
  if (!NEXT) return boss.submit("/admin/settings", "loginMaxFailures", values);
  let answer;
  for (const [field, names] of Object.entries(GROUPS)) {
    const own = Object.fromEntries(Object.entries(values).filter(([name]) => names.includes(name)));
    if (!Object.keys(own).length) continue;
    answer = await boss.submit("/admin/settings", field, own);
    if (/notice-error/.test(answer.text)) return answer;
  }
  return answer;
};
test("settings are checked and take effect", async () => {
  const boss = await signedIn("super");
  const good = { oneDeviceLimit: "on", loginMaxFailures: "7", loginLockMinutes: "20", supportTelegramUrl: "https://t.me/new_support", maxUploadMb: "40", fileTypes: ["pdf", "docx"] };
  refused(await saveSettings(boss, { ...good, supportTelegramUrl: "https://evil.example/x" }));
  assert.doesNotMatch((await boss.get("/admin/settings")).text, /evil\.example/);
  const page = await boss.get("/admin/settings");
  assert.match(/<input[^>]*name="signupsOpen"[^>]*>/.exec(page.text)[0], /checked/);
  // An unticked box is simply not sent.
  ok(await saveSettings(boss, { ...good, signupsOpen: [] }));
  const after = (await boss.get("/admin/settings")).text;
  assert.match(after, /new_support/);
  assert.doesNotMatch(/<input[^>]*name="signupsOpen"[^>]*>/.exec(after)[0], /checked/);
  assert.match(/<input[^>]*name="loginLockMinutes"[^>]*>/.exec(after)[0], /value="20"/);
  assert.doesNotMatch((await createClient(base).get("/signup")).text, /name="userName"/);
  ok(await saveSettings(boss, { ...good, signupsOpen: "on", fileTypes: ["pdf", "docx", "pptx", "zip"], supportTelegramUrl: "https://t.me/example_support" }));
  assert.match((await createClient(base).get("/signup")).text, /name="userName"/);
});

test("a blocked address is recorded and can be released", async () => {
  const boss = await signedIn("super");
  ok(await boss.submit("/admin/security", "value", { type: "ip", value: "203.0.113.77", reason: "تجربة" }));
  assert.match((await boss.get("/admin/security")).text, /203\.0\.113\.77/);
  ok(await boss.submit("/admin/security", form(/\/unblock\//, /<form(?:(?!name="value")[\s\S])*name="id"(?:(?!name="value")[\s\S])*$/), {}));
  assert.doesNotMatch((await boss.get("/admin/security")).text.replace(/<script[\s\S]*?<\/script>/g, ""), /203\.0\.113\.77/);
});

test("a support message is closed, reopened and deleted", async () => {
  const admin = await signedIn("admin");
  const page = `/admin/support/${idOf("ticket-1")}`;
  const status = () => db.collection("supporttickets").findOne({ _id: idOf("ticket-1") }).then((t) => t?.status);
  ok(await admin.submit(page, form(/\/status"/, /name="action"/), {}));
  assert.equal(await status(), "resolved");
  ok(await admin.submit(page, form(/\/status"/, /name="action"/), {}));
  assert.equal(await status(), "open");
  const res = await admin.submit(page, form(/\/delete"/, /<form(?:(?!name="action")[\s\S])*name="id"(?:(?!name="action")[\s\S])*$/), {});
  assert.match(res.location, /^\/admin\/support/);
  assert.equal(await status(), undefined);
});

test("a chapter's lecture is deleted with its files", async () => {
  const admin = await signedIn("admin");
  const lecture = String(idOf("lecture-accounting-0-0"));
  ok(await admin.submit(`/manage/${idOf("course-accounting")}`, form(new RegExp(`delete-video/[0-9a-f]+/${lecture}"`), new RegExp(`(?=[\\s\\S]*name="lectureId" value="${lecture}")(?![\\s\\S]*name="title")`)), {}));
  const course = await db.collection("courses").findOne({ _id: idOf("course-accounting") });
  assert.ok(!course.chapters[0].videos.some((v) => String(v._id) === lecture));
  assert.equal(await db.collection("coursedocuments").countDocuments({ videoId: idOf("lecture-accounting-0-0") }), 0);
});

test("a file is uploaded, checked, shown, locked, renamed, replaced and deleted", async () => {
  const [admin, student] = [await signedIn("admin"), await signedIn("student")];
  await admin.get("/dashboard");
  const courseId = String(idOf("course-python"));
  const list = async () => JSON.parse((await admin.get(`/admin/documents/course/${courseId}`)).text)[NEXT ? "files" : "documents"];
  const seen = async (text) => (await student.get(`/course/${courseId}`)).text.includes(text);
  const send = async (body, extra = {}) => {
    const reserved = await api(admin, "uploads", { courseId, filename: "دليل البداية.pdf", size: body.length, published: true, ...extra });
    assert.ok([200, 201].includes(reserved.status), JSON.stringify(reserved));
    const { upload } = reserved.body;
    const file = reserved.body[NEXT ? "file" : "document"];
    assert.equal(await seen(file.id), false, "nothing is shown before it was checked");
    assert.equal((await fetch(upload.url, { method: "PUT", headers: upload.headers, body })).status, 200);
    return { id: file.id, done: await api(admin, `${file.id}/complete`) };
  };
  const good = await send(pdf("first"));
  assert.equal(good.done.status, 200, JSON.stringify(good.done));
  let file = (await list()).find((f) => f.id === good.id);
  assert.equal(file.title, "دليل البداية");
  assert.equal(file.status, "ready");
  assert.equal(await seen("دليل البداية"), true);
  assert.deepEqual((await student.get(`/documents/${good.id}/content`)).bytes, pdf("first"));

  assert.equal((await api(admin, `${good.id}/update`, { revision: file.revision, title: "دليل محدث", locked: true })).status, 200);
  assert.equal((await api(admin, `${good.id}/update`, { revision: file.revision, title: "نسخة قديمة" })).status, 409, "someone else changed it first");
  assert.equal(await seen("دليل محدث"), true);
  assert.equal(await seen(good.id), false);
  assert.ok((await student.get(`/documents/${good.id}/content`)).status >= 400);

  const fake = await send(Buffer.from("<html><script>alert(1)</script></html>"));
  assert.ok(fake.done.status >= 400);
  assert.ok(fake.done.body.error);
  const locks = await api(admin, "locks", { courseId, locked: true });
  assert.equal(locks.status, 200);
  const cheat = String(idOf("file-Python cheat sheet"));
  assert.ok((await student.get(`/documents/${cheat}/content`)).status >= 400);
  assert.equal((await api(admin, "locks", { courseId, locked: false })).status, 200);
  assert.equal((await student.get(`/documents/${cheat}/content`)).status, 200);

  const mine = (await list()).filter((f) => !f.chapterId && f.status === "ready").map((f) => f.id);
  assert.equal((await api(admin, "reorder", { courseId, ids: [...mine].reverse() })).status, 200);
  assert.deepEqual((await list()).filter((f) => !f.chapterId && f.status === "ready").map((f) => f.id), [...mine].reverse());

  const replaced = await send(pdf("second"), { replaceId: cheat, filename: "Python cheat sheet v2.pdf" });
  assert.equal(replaced.done.status, 200, JSON.stringify(replaced.done));
  assert.equal((await list()).filter((f) => /cheat/i.test(f.title + f.originalName)).length, 1);
  assert.equal((await api(admin, `${good.id}/delete`)).status, 200);
  assert.ok(!(await list()).some((f) => f.id === good.id));
  for (const path of ["uploads", "locks", "reorder", `${cheat}/delete`]) assert.equal((await api(student, path, { courseId })).status, 403, path);
});

test("the reports show the same numbers for the same data", async () => {
  await world.reseed();
  const admin = await signedIn("admin");
  const plain = async (page) => (await admin.get(page)).text.replace(/<(script|style)[\s\S]*?<\/\1>/g, "").replace(/<!--[\s\S]*?-->/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  const student = await plain("/admin/analytics/users/1042");
  for (const text of [USERS.student.userName, "student@example.test", "أساسيات المحاسبة المالية"]) assert.ok(student.includes(text), text);
  const course = await plain(`/admin/analytics/courses/${idOf("course-accounting")}`);
  for (const text of ["أساسيات المحاسبة المالية", "خطة الدورة", "تمارين المحاضرة 1"]) assert.ok(course.includes(text), text);
  assert.ok((await plain("/admin/analytics/history")).includes("خطة الدورة"));
  assert.ok((await plain("/admin/analytics/users")).includes("extra") || (await plain("/admin/analytics/users")).includes("أحمد كريم"));
  const boss = await signedIn("super");
  const file = await boss.get("/admin/analytics/users/1042/export");
  assert.match(file.headers.get("content-disposition"), /attachment/);
  const data = JSON.parse(file.text);
  assert.ok(JSON.stringify(data).includes("student@example.test"));
  assert.doesNotMatch(file.text, /\$2[aby]\$|keyHex|sessionId/);
});

const only = { skip: !NEXT && "only in the new app" };
const visible = (text) => text.replace(/<script[\s\S]*?<\/script>/g, "");
const settings = { oneDeviceLimit: "on", signupsOpen: "on", loginMaxFailures: "10", loginLockMinutes: "15", supportTelegramUrl: "https://t.me/example_support", maxUploadMb: "100", fileTypes: ["pdf", "docx", "pptx", "zip"] };
test("covers are off until a super admin turns them on; the link under the profile is the super admin's too", only, async () => {
  const [boss, student] = [await signedIn("super"), await signedIn("student")];
  const cover = /class="cover/;
  for (const page of ["/", "/courses", "/profile"]) assert.doesNotMatch(visible((await student.get(page)).text), cover, page);
  ok(await saveSettings(boss, { ...settings, coversOn: "on", creditUrl: "https://example.test/about", creditText: "من نحن" }));
  assert.match(visible((await student.get("/courses")).text), cover);
  const profile = visible((await student.get("/profile")).text);
  assert.match(profile, /href="https:\/\/example\.test\/about"[^>]*><bdi>من نحن</);
  refused(await saveSettings(boss, { ...settings, creditUrl: "javascript:alert(1)", creditText: "x" }));
  assert.doesNotMatch((await student.get("/profile")).text, /javascript:alert/);
  ok(await saveSettings(boss, { ...settings, coversOn: [], creditUrl: "", creditText: "" }));
  assert.doesNotMatch(visible((await student.get("/profile")).text), /example\.test\/about|class="credit/);
  assert.doesNotMatch(visible((await student.get("/courses")).text), cover);
  assert.equal((await (await signedIn("admin")).get("/admin/settings")).location, "/dashboard");
});
test("the privacy notice starts empty and is written by a super admin; its text is shown as text", only, async () => {
  const guest = createClient(base);
  assert.doesNotMatch(visible((await guest.get("/privacy")).text), /class="rich/);
  const boss = await signedIn("super");
  ok(await boss.submit("/admin/settings", "privacyAr", { privacyAr: "مقدمة\n\n# ما نحتفظ به\n- الاسم <img src=x onerror=alert(1)>\n- البريد", privacyEn: "" }));
  const { text } = await guest.get("/privacy");
  assert.match(visible(text), /<h2[^>]*>ما نحتفظ به<\/h2>[\s\S]*<li dir="auto">الاسم &lt;img/);
  assert.doesNotMatch(visible(text), /<img src=x/);
  ok(await boss.submit("/admin/settings", "privacyAr", { privacyAr: "", privacyEn: "" }));
  assert.doesNotMatch(visible((await guest.get("/privacy")).text), /class="rich/);
});
test("a student whom no e-mail reaches: confirmed by an admin, and given a password link by a super admin", only, async () => {
  const [admin, boss] = [await signedIn("admin"), await signedIn("super")];
  const { userId } = await user("unverified");
  ok(await admin.submit(`/admin/manage/${userId}`, new RegExp(`(?=[\\s\\S]*توثيق البريد يدوياً)[\\s\\S]*name="number"`), {}));
  assert.equal((await user("unverified")).verified, true);
  assert.equal((await createClient(base).signIn("unverified")).location, "/");
  assert.doesNotMatch(visible((await admin.get(`/admin/manage/${userId}`)).text), /إنشاء رابط/);
  const making = /(?=[\s\S]*إنشاء رابط)[\s\S]*name="password"/;
  assert.doesNotMatch((await boss.submit(`/admin/manage/${userId}`, making, { password: "wrong-password" })).text, /\/reset-password\//);
  const made = await boss.submit(`/admin/manage/${userId}`, making, { password: PASSWORD });
  const link = /\/reset-password\/[^\s"<\\]+/.exec(visible(made.text))[0];
  const fresh = "quiet-harbour-4410";
  ok(await createClient(base).submit(link, "password", { password: fresh, confirmPassword: fresh }));
  assert.equal((await createClient(base).signIn("unverified", fresh)).location, "/");
  assert.equal(world.mail.messages.some((m) => m.text.includes("/reset-password/")), false);
});
test("what's new: only for those who were here before it, once, and its file only while it is kept", only, async () => {
  const id = "0123456789abcdef";
  const name = `${"b".repeat(32)}.gif`;
  world.s3.put(`files/news/${name}`, Buffer.from("GIF89a-made-up"), { "content-type": "image/gif" });
  await db.collection("settings").updateOne({ key: "news" }, { $set: { id, on: true, at: new Date(), titleAr: "جديد", bodyAr: "- بحث أسرع", titleEn: "", bodyEn: "", media: { name, still: null, width: 4, height: 3 } } }, { upsert: true });
  const student = await signedIn("student");
  await db.collection("users").updateOne({ _id: idOf("user-fresh") }, { $set: { createdAt: new Date(Date.now() + 60_000) } });
  const later = await signedIn("fresh");
  const waiting = async (c) => JSON.parse((await c.get("/notifications/unread-count")).text).news;
  let seen;
  for (let i = 0; i < 90 && !(seen = await waiting(student)); i++) await new Promise((r) => setTimeout(r, 200)); // remembered for some seconds
  assert.equal(seen, id);
  assert.equal(await waiting(later), undefined);
  const item = JSON.parse((await student.get("/news")).text);
  assert.deepEqual([item.title, item.media.name], ["جديد", name]);
  assert.equal((await createClient(base).get("/news")).status, 401);
  const part = await student.get(`/news/${name}`, { range: "bytes=0-5" });
  assert.deepEqual([part.status, part.text, part.headers.get("content-type")], [206, "GIF89a", "image/gif"]);
  assert.equal((await student.get(`/news/${"c".repeat(32)}.gif`)).status, 404);
  const seenPost = (body) => student.request("POST", "/news/seen", { body: JSON.stringify(body), headers: { "content-type": "application/json", origin: base, "sec-fetch-site": "same-origin" } });
  assert.equal((await seenPost({ id: { $ne: 1 } })).status, 400);
  assert.equal((await seenPost({ id })).status, 204);
  assert.equal(await waiting(student), undefined);
  for (const [who, where] of [["admin", "/dashboard"], ["student", "/"], [null, "/login"]]) for (const page of ["news", "news/new", "greetings", "slides"]) assert.ok(((await (who ? await signedIn(who) : createClient(base)).get(`/admin/${page}`)).location ?? "").startsWith(where), `${who} ${page}`);
  assert.equal((await (await signedIn("super")).get("/admin/news/none-such")).status, 404);
});
