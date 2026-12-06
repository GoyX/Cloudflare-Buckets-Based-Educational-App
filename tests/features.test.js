const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const bcrypt = require("bcrypt");
const path = require("path");
const { setup, start } = require("./helpers/harness.js");

const env = setup();
const { models, outbox, app } = env;
const S = (p) => require(path.join(env.src, p));
const PASSWORD = "Correct-Horse-Battery-9";
const wait = (ms = 60) => new Promise((r) => setTimeout(r, ms));
const client = () => start(app);
const PAGE = S("utils/supportCatalog.js").PAGES[0];

beforeEach(() => {
  Object.values(models).forEach((m) => m.reset());
  outbox.length = 0;
  S("utils/rateLimit.js")._reset();
  S("utils/sessionManager.js").invalidateAllSessions();
});
const makeUser = async (over = {}) => models.User.create({ userName: "alice", email: "alice@example.com", userId: 100001, verified: true, password: await bcrypt.hash(PASSWORD, 4), ...over });
const login = (c, email = "alice@example.com", password = PASSWORD) => c.post("/login", { form: { email, password } });
const ticketForm = (over = {}) => ({ page: PAGE.key, issue: PAGE.issues[0].key, message: "الفيديو لا يعمل على جهازي منذ أمس ولا أعرف السبب", guestName: "Guest", guestContact: "guest@example.com", ...over });

// ---------------------------------------------------------------- support center
test("support: guests and members can file tickets; invalid input is rejected without storing", async () => {
  const guest = await client();
  const ok = await guest.post("/support", { form: ticketForm() });
  assert.equal(ok.status, 302, "post/redirect/get after a successful submit");
  assert.equal(models.SupportTicket.docs.length, 1);
  const bad = await guest.post("/support", { form: ticketForm({ message: "x" }) });
  assert.equal(models.SupportTicket.docs.length, 1, "too-short message not stored");
  assert.match(bad.text, /أحرف على الأقل/);
  await guest.post("/support", { form: ticketForm({ page: "../../etc", issue: "x" }) });
  await guest.post("/support", { form: ticketForm({ page: { $ne: 1 } }) });
  assert.equal(models.SupportTicket.docs.length, 1, "unknown/injected page keys rejected");
  await guest.close();
});

test("support: tickets are rate limited per sender", async () => {
  const c = await client();
  for (let i = 0; i < 12; i++) await c.post("/support", { form: ticketForm({ message: `مشكلة رقم ${i} في تشغيل الفيديو على جهازي` }) });
  assert.ok(models.SupportTicket.docs.length > 0 && models.SupportTicket.docs.length < 12, `stored ${models.SupportTicket.docs.length} of 12`);
  await c.close();
});

test("support: hostile ticket text is HTML-escaped in the admin inbox and detail views", async () => {
  const guest = await client(), admin = await client();
  await makeUser({ email: "root@example.com", userName: "root", userId: 100002, admin: true });
  const xss = `<img src=x onerror=alert(1)><script>alert(2)</script>`;
  await guest.post("/support", { form: ticketForm({ message: `${xss} مشكلة حقيقية في الفيديو`, guestName: xss, guestContact: xss }) });
  assert.equal(models.SupportTicket.docs.length, 1);
  await login(admin, "root@example.com");
  const list = await admin.get("/admin/support");
  const detail = await admin.get(`/admin/support/${models.SupportTicket.docs[0]._id}`);
  for (const r of [list, detail]) {
    assert.equal(r.status, 200);
    assert.doesNotMatch(r.text, /<img src=x onerror/);
    assert.doesNotMatch(r.text, /<script>alert/);
  }
  assert.ok(/&lt;script/.test(detail.text) || !/alert\(2\)/.test(detail.text), "escaped or stripped, never raw");
  await Promise.all([guest.close(), admin.close()]);
});

test("support admin: members cannot read, change or delete tickets; admin changes need CSRF", async () => {
  const user = await client(), admin = await client();
  await makeUser();
  await makeUser({ email: "root@example.com", userName: "root", userId: 100002, admin: true });
  const t = await models.SupportTicket.create({ page: PAGE.key, message: "m", status: "open" });
  await login(user);
  assert.equal((await user.get(`/admin/support/${t._id}`)).status, 302);
  assert.equal((await user.post(`/admin/support/${t._id}/delete`, { form: {} })).status, 302);
  assert.equal(models.SupportTicket.docs.length, 1);
  await login(admin, "root@example.com");
  assert.equal((await admin.post(`/admin/support/${t._id}/delete`, { form: {}, csrf: false })).status, 403);
  assert.equal(models.SupportTicket.docs.length, 1);
  await admin.post(`/admin/support/${t._id}/delete`, { form: {} });
  assert.equal(models.SupportTicket.docs.length, 0);
  await Promise.all([user.close(), admin.close()]);
});

test("support server-log: reset/verify secrets never reach ticket diagnostics", async () => {
  const { record, snapshot } = S("utils/serverLog.js");
  const token = "A".repeat(43);
  record("error", `POST /reset-password/victim@example.com/${token} -> 400 (3ms)`, { email: "x@y.co", ip: "9.9.9.9" });
  record("error", `GET /verify/64b7f0c2a1b2c3d4e5f60718/${token} -> 400`, { email: "x@y.co", ip: "9.9.9.9" });
  const dump = JSON.stringify(snapshot({ email: "x@y.co", ip: "9.9.9.9" }));
  assert.doesNotMatch(dump, new RegExp(token));
  assert.doesNotMatch(dump, /victim@example\.com/);
});

// ---------------------------------------------------------------- app status banner
test("app status: admin-only, validated, rendered escaped", async () => {
  const user = await client(), admin = await client();
  await makeUser();
  await makeUser({ email: "root@example.com", userName: "root", userId: 100002, admin: true });
  await login(user); await login(admin, "root@example.com");
  await user.post("/admin/app-status", { form: { level: "info", message: "hacked" } });
  assert.equal(models.AppStatus.docs.length, 0, "members cannot set the banner");
  await admin.post("/admin/app-status", { form: { level: "bogus", message: "x" } });
  assert.equal(models.AppStatus.docs.length, 0, "unknown level rejected");
  await admin.post("/admin/app-status", { form: { level: "warning", message: "<script>alert(1)</script> صيانة" } });
  S("utils/appStatus.js").invalidate && S("utils/appStatus.js").invalidate();
  const home = await user.get("/");
  assert.doesNotMatch(home.text, /<script>alert\(1\)<\/script>/);
  await Promise.all([user.close(), admin.close()]);
});

// ---------------------------------------------------------------- change password
test("change password: needs the current password, enforces policy, ends other sessions, notifies", async () => {
  const a = await client(), b = await client();
  await makeUser({ sessionLimitExempt: true }); // single-session policy would otherwise sign `a` out when `b` logs in
  await login(a); await login(b);
  S("utils/sessionManager.js").invalidateAllSessions();
  const change = (c, oldPassword, newPassword) => c.post("/change-password", { form: { oldPassword, newPassword } });
  const reset = () => S("utils/rateLimit.js")._reset(); // the per-account throttle is exercised separately
  await change(a, "Wrong-Current-Password-1", "A-Brand-New-Passphrase-7");
  const hash = async () => (await models.User.findOne({ email: "alice@example.com" }).select("+password")).password;
  assert.ok(await bcrypt.compare(PASSWORD, await hash()), "wrong current password: unchanged");
  reset();
  await change(a, PASSWORD, "password1");
  assert.ok(await bcrypt.compare(PASSWORD, await hash()), "common password refused");
  reset();
  await change(a, PASSWORD, "alice-example-123");
  assert.ok(await bcrypt.compare(PASSWORD, await hash()), "personal-data password refused");
  reset();
  await change(a, PASSWORD, "A-Brand-New-Passphrase-7");
  assert.ok(await bcrypt.compare("A-Brand-New-Passphrase-7", await hash()));
  await wait();
  assert.ok(outbox.some((m) => /تم تغيير كلمة المرور/.test(m.subject)), "owner notified");
  S("utils/sessionManager.js").invalidateAllSessions();
  assert.equal((await b.get("/profile")).status, 302, "the other device was signed out");
  assert.equal((await a.get("/profile")).status, 200, "the current device stays signed in");
  await Promise.all([a.close(), b.close()]);
});
