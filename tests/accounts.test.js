// Super admin only: adding and removing admins; deactivating and erasing students.
const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const bcrypt = require("bcrypt");
const path = require("path");
const { setup, start } = require("./helpers/harness.js");

const env = setup({ SUPER_ADMIN_EMAILS: "boss@example.com" });
const { models, app } = env;
const S = (p) => require(path.join(env.src, p));
const PASSWORD = "Correct-Horse-Battery-9";
const open = [];
const client = async () => { const c = await start(app); open.push(c); return c; };
afterEach(() => Promise.all(open.splice(0).map((c) => c.close())));
beforeEach(() => {
  Object.values(models).forEach((m) => m.reset());
  S("utils/rateLimit.js")._reset();
  S("utils/sessionManager.js").invalidateAllSessions();
});

let number = 300000;
const makeUser = async (email, over = {}) =>
  models.User.create({ userName: email.split("@")[0], email, userId: ++number, verified: true, password: await bcrypt.hash(PASSWORD, 4), ...over });
const login = (c, email) => c.post("/login", { form: { email, password: PASSWORD } });
const signedIn = async (email) => {
  const c = await client();
  assert.equal((await login(c, email)).location, "/", `${email} could not sign in`);
  return c;
};
const byEmail = (email) => models.User.docs.find((u) => u.email === email);
const history = async () => {
  await S("utils/analytics.js").idle();
  return models.AdminAction.docs;
};
const world = async () => {
  await makeUser("boss@example.com", { admin: true });
  const admin = await makeUser("admin@example.com", { admin: true });
  const student = await makeUser("student@example.com");
  return { admin, student };
};
const confirm = { password: PASSWORD };

// ---------------------------------------------------------------- admins
test("the admins page lists super admins and admins, for super admins only", async () => {
  await world();
  const boss = await signedIn("boss@example.com");
  const page = await boss.get("/admin/admins");
  assert.equal(page.status, 200);
  assert.match(page.text, /boss@example\.com/);
  assert.match(page.text, /admin@example\.com/);
  assert.doesNotMatch(page.text, /student@example\.com/);
  const admin = await signedIn("admin@example.com");
  assert.equal((await admin.get("/admin/admins")).status, 302);
});

test("a super admin adds an admin by student number; the person signs in again as one", async () => {
  const { student } = await world();
  const them = await signedIn("student@example.com");
  const boss = await signedIn("boss@example.com");
  await boss.post("/admin/admins", { form: { userId: String(student.userId) } });
  assert.equal(byEmail("student@example.com").admin, true);
  assert.equal((await them.get("/profile")).status, 302, "old sign-in ended");
  assert.equal((await (await signedIn("student@example.com")).get("/dashboard")).status, 200);
  assert.ok((await history()).some((a) => a.action === "admin_added" && a.target === "student"));
});

test("only a verified, active account can be made an admin", async () => {
  await world();
  const unverified = await makeUser("new@example.com", { verified: false });
  const off = await makeUser("off@example.com", { deactivatedAt: new Date() });
  const boss = await signedIn("boss@example.com");
  for (const userId of [unverified.userId, off.userId, 999999]) await boss.post("/admin/admins", { form: { userId: String(userId) } });
  assert.equal(byEmail("new@example.com").admin, false);
  assert.equal(byEmail("off@example.com").admin, false);
});

test("an admin cannot add or remove admins", async () => {
  const { admin, student } = await world();
  const other = await makeUser("other@example.com", { admin: true });
  const c = await signedIn("admin@example.com");
  await c.post("/admin/admins", { form: { userId: String(student.userId) } });
  await c.post(`/admin/admins/${other.userId}/remove`, { form: confirm });
  await c.post(`/admin/admins/${admin.userId}/remove`, { form: confirm });
  assert.deepEqual(models.User.docs.filter((u) => u.admin).map((u) => u.userName).sort(), ["admin", "boss", "other"]);
});

test("removing an admin needs the super admin's password", async () => {
  const { admin } = await world();
  const boss = await signedIn("boss@example.com");
  for (const form of [{}, { password: "wrong-password" }]) {
    const res = await boss.post(`/admin/admins/${admin.userId}/remove`, { form });
    assert.equal(res.status, 403);
    assert.match(res.text, /كلمة المرور/);
  }
  assert.equal(byEmail("admin@example.com").admin, true);
});

test("repeated wrong confirmation passwords are stopped", async () => {
  const { admin } = await world();
  const boss = await signedIn("boss@example.com");
  for (let i = 0; i < 5; i++) await boss.post(`/admin/admins/${admin.userId}/remove`, { form: { password: "wrong-password" } });
  const res = await boss.post(`/admin/admins/${admin.userId}/remove`, { form: confirm });
  assert.equal(res.status, 429);
  assert.equal(byEmail("admin@example.com").admin, true);
});

test("a removed admin is a normal account again and is signed out at once", async () => {
  const { admin } = await world();
  byEmail("admin@example.com").sessionLimitExempt = true;
  const them = await signedIn("admin@example.com");
  const boss = await signedIn("boss@example.com");
  await boss.post(`/admin/admins/${admin.userId}/remove`, { form: confirm });
  assert.equal(byEmail("admin@example.com").admin, false);
  assert.equal(byEmail("admin@example.com").sessionLimitExempt, false);
  assert.equal((await them.get("/dashboard")).status, 302);
  assert.equal((await them.get("/profile")).status, 302);
  assert.ok((await history()).some((a) => a.action === "admin_removed"));
});

test("a super admin cannot be removed", async () => {
  await world();
  const boss = await signedIn("boss@example.com");
  const res = await boss.post(`/admin/admins/${byEmail("boss@example.com").userId}/remove`, { form: confirm });
  assert.equal(res.status, 400);
  assert.equal(byEmail("boss@example.com").admin, true);
});

// ---------------------------------------------------------------- students
test("deactivating needs the password, ends sessions and blocks sign-in; it can be undone", async () => {
  const { student } = await world();
  const them = await signedIn("student@example.com");
  const boss = await signedIn("boss@example.com");
  const url = `/admin/manage/${student.userId}`;
  assert.equal((await boss.post(`${url}/deactivate`, { form: {} })).status, 403);
  assert.equal(byEmail("student@example.com").deactivatedAt, undefined);

  await boss.post(`${url}/deactivate`, { form: confirm });
  assert.ok(byEmail("student@example.com").deactivatedAt);
  assert.equal((await them.get("/profile")).status, 302);
  const refused = await login(await client(), "student@example.com");
  assert.equal(refused.status, 200);
  assert.match(refused.text, /الحساب موقوف/);
  const guess = await (await client()).post("/login", { form: { email: "student@example.com", password: "wrong-password" } });
  assert.doesNotMatch(guess.text, /الحساب موقوف/, "not revealed without the password");

  await boss.post(`${url}/reactivate`, { form: {} });
  await signedIn("student@example.com");
  const actions = (await history()).map((a) => a.action);
  assert.ok(actions.includes("student_deactivated") && actions.includes("student_reactivated"));
});

test("admins cannot deactivate or erase; admins and super admins cannot be deactivated", async () => {
  const { admin, student } = await world();
  const c = await signedIn("admin@example.com");
  await c.post(`/admin/manage/${student.userId}/deactivate`, { form: confirm });
  assert.equal(byEmail("student@example.com").deactivatedAt, undefined);
  byEmail("student@example.com").deactivatedAt = new Date();
  await c.post(`/admin/manage/${student.userId}/erase`, { form: confirm });
  await c.post(`/admin/manage/${student.userId}/reactivate`, { form: {} });
  assert.ok(byEmail("student@example.com").deactivatedAt);

  const boss = await signedIn("boss@example.com");
  for (const target of [admin, byEmail("boss@example.com")]) {
    assert.equal((await boss.post(`/admin/manage/${target.userId}/deactivate`, { form: confirm })).status, 400);
  }
  assert.ok(!byEmail("admin@example.com").deactivatedAt && !byEmail("boss@example.com").deactivatedAt);
});

test("erase works only on a deactivated account, with the password", async () => {
  const { student } = await world();
  const boss = await signedIn("boss@example.com");
  const url = `/admin/manage/${student.userId}`;
  assert.equal((await boss.post(`${url}/erase`, { form: confirm })).status, 400, "still active");
  await boss.post(`${url}/deactivate`, { form: confirm });
  assert.equal((await boss.post(`${url}/erase`, { form: {} })).status, 403);
  assert.ok(byEmail("student@example.com"));
});

test("erase removes the account and everything held about the student", async () => {
  const course = await models.Course.create({ title: "Anatomy course one", students: 5, chapters: [] });
  const { student } = await world();
  byEmail("student@example.com").courses = [course._id];
  const keep = await makeUser("keep@example.com", { courses: [course._id] });
  const them = await signedIn("student@example.com");
  for (const id of [student._id, keep._id]) {
    await models.SignIn.create({ userId: id });
    await models.ActivityDay.create({ userId: id });
    await models.LectureProgress.create({ userId: id });
    await models.FileDownload.create({ userId: id });
    await models.Notification.create({ userId: id });
    await models.PushSubscription.create({ userId: id, endpoint: `https://push/${id}` });
    await models.Otp.create({ otpUser: id });
  }
  await models.SupportTicket.create({ sender: student._id, email: "student@example.com", message: "mine" });
  await models.SupportTicket.create({ guestContact: "student@example.com", message: "as a guest" });
  await models.SupportTicket.create({ sender: keep._id, email: "keep@example.com", message: "theirs" });
  const boss = await signedIn("boss@example.com");
  const url = `/admin/manage/${student.userId}`;
  await boss.post(url, { form: { action: "add", courseId: String(course._id) } });
  await models.AdminAction.create({ adminName: "admin", action: "session_ended", target: "student" }); // recorded before ids were kept
  await boss.post(`${url}/deactivate`, { form: confirm });
  await S("utils/analytics.js").idle();

  const res = await boss.post(`${url}/erase`, { form: confirm });
  assert.equal(res.status, 302);
  assert.equal(byEmail("student@example.com"), undefined);
  assert.equal(course && models.Course.docs[0].students, 4);
  for (const name of ["SignIn", "ActivityDay", "LectureProgress", "FileDownload", "Notification", "PushSubscription", "Otp"]) {
    const owners = models[name].docs.map((d) => String(d.userId || d.otpUser));
    assert.ok(!owners.includes(String(student._id)), `${name} still holds the student`);
    assert.ok(owners.includes(String(keep._id)), `${name} lost someone else's data`);
  }
  assert.ok(!models.SessionGroup.docs.some((g) => String(g.userId) === String(student._id)));
  assert.deepEqual(models.SupportTicket.docs.map((t) => t.message), ["theirs"]);

  const lines = await history();
  assert.ok(!lines.some((a) => a.target === "student"), "the name is gone from the history");
  assert.ok(lines.some((a) => a.action === "student_erased" && a.target.includes(String(student.userId))), "but the history says it happened");
  assert.ok(lines.filter((a) => String(a.target).includes("محذوف")).length >= 2, "earlier lines are kept, without the name");
  assert.equal((await them.get("/profile")).status, 302);
});

test("after an erase the same e-mail can be used for a new account", async () => {
  const { student } = await world();
  const boss = await signedIn("boss@example.com");
  const url = `/admin/manage/${student.userId}`;
  await boss.post(`${url}/deactivate`, { form: confirm });
  await boss.post(`${url}/erase`, { form: confirm });
  const res = await (await client()).post("/signup", { form: { userName: "again", email: "student@example.com", password: PASSWORD } });
  assert.match(res.text, /تم تسجيل الحساب/);
});

test("student account controls are shown to super admins only", async () => {
  const { student } = await world();
  const url = `/admin/manage/${student.userId}`;
  const admin = await signedIn("admin@example.com");
  const boss = await signedIn("boss@example.com");
  assert.match((await boss.get(url)).text, /\/deactivate"/);
  assert.doesNotMatch((await admin.get(url)).text, /\/deactivate"/);
  await boss.post(`${url}/deactivate`, { form: confirm });
  const after = (await boss.get(url)).text;
  assert.match(after, /\/erase"/);
  assert.match(after, /\/reactivate"/);
});

test("a student data export is written in the history", async () => {
  const { student } = await world();
  const boss = await signedIn("boss@example.com");
  assert.equal((await boss.get(`/admin/analytics/users/${student.userId}/export`)).status, 200);
  assert.ok((await history()).some((a) => a.action === "data_exported" && a.target === "student"));
});
