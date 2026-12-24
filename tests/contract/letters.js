/** The mail page and messages to many, from outside, without a webhook or a second way out: as the app is right after a release. */
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { startWorld, until } = require("../local/world.js");
const { USERS, idOf } = require("../local/seed.js");
const { createClient } = require("./client.js");

const APP = process.env.CONTRACT_APP;
const skip = APP === "express" && "only in the new app";
let world, base, db, boss;
const mails = () => db.collection("mails");
const jobs = () => db.collection("mailcampaigns");
before(async () => {
  if (skip) return;
  world = await startWorld({ withVideo: false });
  world.mail.fate = (to) => (/^(turned|unverified)/.test(to) ? { last_event: "bounced", bounce: { type: "Transient", message: "550-5.7.1 very low reputation of the sending domain" } } : { last_event: "delivered" });
  base = await world.start(APP, { SUPER_ADMIN_EMAILS: "super@example.test" });
  db = (await mongoose.createConnection(world.mongoUri).asPromise()).db;
  boss = createClient(base);
  await boss.signIn("super");
}, { timeout: 90_000 });
after(async () => { await db?.client.close(); world?.stop(); });
const DESIGN = { lang: "ar", subject: "مرحباً {name}", teaser: "", theme: "light", colours: {}, blocks: [{ kind: "text", text: "أهلاً **{name}** <script>x</script>", align: "start", size: "normal" }, { kind: "button", label: "ادخل", url: "https://example.test/", align: "start", wide: false }] };
const COLOURS = { back: "#e9eef2", card: "#f8fafc", ink: "#0b1b2b", soft: "#33485c", link: "#0058d0", button: "#006ff8", onButton: "#ffffff" };
const AUDIENCE = { who: "all", people: [], enrolment: "any", courses: [], lang: "any", joinedFrom: "", joinedTo: "", activity: "any", days: 30, waiting: false };
/** What the page's "send" button writes; saving the pace then wakes the sender. */
const begin = async (audience, perDay = 60) => {
  const _id = new mongoose.Types.ObjectId();
  const now = new Date();
  await jobs().insertOne({ _id, design: { ...DESIGN, colours: COLOURS }, audience: { ...AUDIENCE, ...audience }, status: "preparing", by: "test", createdAt: now, updatedAt: now, startedAt: now, checkFrom: now, nextAt: now });
  await boss.submit("/admin/mail/write", "perDay", { perDay: String(perDay) });
  return _id;
};
const pick = (...who) => ({ who: "pick", people: who.map((w) => ({ number: USERS[w].userId, name: "x" })) });
const job = (_id) => jobs().findOne({ _id });

test("only super admins see the mail and messages to many", { skip }, async () => {
  const [admin, student, guest] = [createClient(base), createClient(base), createClient(base)];
  await admin.signIn("admin");
  await student.signIn("student");
  for (const page of ["/admin/mail", "/admin/mail/write", "/admin/mail/write/new"]) {
    assert.equal((await boss.get(page)).status, 200, page);
    for (const c of [admin, student, guest]) { const res = await c.get(page); assert.notEqual(res.status, 200, page); assert.doesNotMatch(res.text, /name="(perDay|subject|q)"/); }
  }
  assert.doesNotMatch((await admin.get("/dashboard")).text, /href="\/admin\/mail/);
  assert.equal((await boss.get(`/admin/mail/write/${idOf("nothing")}`)).status, 404);
});
test("a confirmation that did not arrive is found out, shown, and can be put right by hand on the same page", { skip }, async () => {
  await createClient(base).submit("/signup", "userName", { userName: "ينتظر", email: "turned-away@example.test", password: "river-stone-7731" });
  await until(async () => (await mails().findOne({ to: "turned-away@example.test" }))?.status === "bounced", "the news about it", 45_000); // the app asks after half a minute
  const row = await mails().findOne({ to: "turned-away@example.test" });
  assert.deepEqual([row.kind, row.why], ["verify", "refused"]);
  const page = await boss.get("/admin/mail");
  assert.match(page.text, /turned-away@example\.test/);
  assert.match(page.text, /بسبب سمعة نطاقنا/);
  const { userId } = await db.collection("users").findOne({ email: "turned-away@example.test" });
  const before = world.mail.messages.length;
  await boss.submit("/admin/mail", new RegExp(`name="id" value="${row._id}"`), {});
  await until(async () => world.mail.messages.length === before + 1, "the message sent again");
  await boss.submit("/admin/mail", new RegExp(`name="number" value="${userId}"`), {});
  assert.equal((await db.collection("users").findOne({ userId })).verified, true);
  assert.doesNotMatch((await boss.get("/admin/mail")).text, /turned-away@example\.test/);
});
test("earlier messages are brought in once, and only those to people with an account", { skip }, async () => {
  for (const [n, to] of ["student@example.test", "stranger@example.test"].entries()) world.mail.known.push({ id: `old-${n}`, to: [to], subject: "إعادة تعيين كلمة المرور - OHS Academy", at: "2026-12-01 10:00:00.000000+00" });
  const button = /<form(?![^>]*role="search")[^>]*>(?:(?!<\/form>)[\s\S])*جلب الرسائل/;
  for (let i = 0; i < 2; i++) await boss.submit("/admin/mail", button, {});
  assert.equal(await mails().countDocuments({ providerId: /^old-/ }), 1);
  assert.equal((await mails().findOne({ providerId: "old-0" })).kind, "reset");
});
test("a message to many reaches only confirmed people who want it, each with their own name and way out", { skip }, async () => {
  const before = world.mail.messages.length;
  const id = await begin(pick("student", "unverified", "stopped", "finished"));
  await until(async () => (await mails().countDocuments({ campaignId: id, providerId: { $exists: true } })) === 2, "both messages");
  const got = world.mail.messages.slice(before);
  assert.deepEqual(got.map((m) => m.to[0]).sort(), [USERS.finished.email, USERS.student.email].sort());
  const mine = got.find((m) => m.to[0] === USERS.student.email);
  assert.equal(mine.subject, `مرحباً ${USERS.student.userName}`);
  assert.match(mine.html, new RegExp(`<strong>${USERS.student.userName}</strong>`));
  assert.doesNotMatch(mine.html, /<script/);
  assert.equal(mine.headers["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
  assert.equal(world.mail.batches.at(-1).mode, "permissive");
  // Leaving: by the mail program's own button, and by the page behind the link.
  const oneClick = new URL(/<(.+)>/.exec(mine.headers["List-Unsubscribe"])[1]).pathname;
  const place = oneClick.replace("/mail", "");
  assert.equal((await fetch(base + oneClick.replace(/.$/, (x) => (x === "A" ? "B" : "A")), { method: "POST" })).status, 404);
  assert.equal((await fetch(base + oneClick, { method: "POST", body: "List-Unsubscribe=One-Click", headers: { "content-type": "application/x-www-form-urlencoded" } })).status, 200);
  const person = () => db.collection("users").findOne({ userId: USERS.student.userId });
  assert.equal((await person()).noMail, true);
  const page = await createClient(base).get(place);
  assert.match(page.text, /أُلغي اشتراكك/);
  assert.match(page.headers.get("referrer-policy"), /no-referrer/);
  await createClient(base).submit(place, "off", {});
  assert.notEqual((await person()).noMail, true);
});
test("the daily number holds, more can be allowed, and whoever leaves meanwhile gets nothing", { skip }, async () => {
  const already = await mails().countDocuments({ kind: "bulk", sentAt: { $exists: true } });
  const id = await begin({ who: "filter", enrolment: "in", courses: [String(idOf("course-english"))] }, already);
  await until(async () => (await job(id)).full === true, "the pause until tomorrow");
  assert.equal(await mails().countDocuments({ campaignId: id, status: "queued" }), 1);
  await db.collection("users").updateOne({ userId: USERS.finished.userId }, { $set: { noMail: true } });
  await boss.submit("/admin/mail/write", "perDay", { perDay: "60" });
  await until(async () => (await mails().findOne({ campaignId: id })).status === "skipped", "the one who left");
  await until(async () => (await job(id)).status === "done", "the end");
});
test("a message that is mostly turned away pauses by itself; it can be stopped for good", { skip }, async () => {
  const id = await begin({ who: "filter", enrolment: "in", courses: [String(idOf("course-python"))], joinedTo: new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10) });
  await until(async () => (await mails().countDocuments({ campaignId: id, status: "sent" })) >= 10, "the first group");
  await mails().updateMany({ campaignId: id }, { $set: { status: "bounced", why: "refused", changedAt: new Date() } });
  await jobs().updateOne({ _id: id }, { $set: { nextAt: new Date() } });
  await boss.submit("/admin/mail/write", "perDay", { perDay: "60" });
  await until(async () => (await job(id)).status === "paused", "the pause");
  assert.equal((await job(id)).why, "bounces");
  assert.match((await boss.get(`/admin/mail/write/${id}`)).text, /توقف الإرسال وحده/);
  await boss.submit(`/admin/mail/write/${id}`, /name="action" value="stop"/, {});
  assert.equal((await job(id)).status, "stopped");
});
test("a chosen theme is in the page from the start; without one the device decides", { skip }, async () => {
  const c = createClient(base);
  await c.signIn("student");
  const page = async () => /<html[^>]*>/.exec((await c.get("/profile?tab=settings")).text)[0];
  assert.doesNotMatch(await page(), /data-mode/);
  const choose = (theme) => c.submit("/profile?tab=settings", /name="theme"/, { theme });
  await choose("dark");
  assert.match(await page(), /data-mode="theatre"/);
  await choose("light");
  assert.match(await page(), /data-mode="ward"/);
  await choose("device");
  assert.doesNotMatch(await page(), /data-mode/);
});
