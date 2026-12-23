// Super admins: who they are, what only they may do, and what admins may not do to them.
const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const bcrypt = require("bcrypt");
const path = require("path");
const { setup, start } = require("./helpers/harness.js");

const env = setup({ SUPER_ADMIN_EMAILS: " Boss@Example.com , second@example.com" });
const { models, app } = env;
const S = (p) => require(path.join(env.src, p));
const PASSWORD = "Correct-Horse-Battery-9";
const open = [];
const client = async () => { const c = await start(app); open.push(c); return c; };
// A failed assertion must not leave a server open (the run would never end).
afterEach(() => Promise.all(open.splice(0).map((c) => c.close())));

beforeEach(() => {
  Object.values(models).forEach((m) => m.reset());
  S("utils/rateLimit.js")._reset();
  S("utils/sessionManager.js").invalidateAllSessions();
});

let number = 200000;
const makeUser = async (email, over = {}) =>
  models.User.create({ userName: email.split("@")[0], email, userId: ++number, verified: true, password: await bcrypt.hash(PASSWORD, 4), ...over });
const signedIn = async (email) => {
  const c = await client();
  const res = await c.post("/login", { form: { email, password: PASSWORD } });
  assert.equal(res.location, "/", `${email} could not sign in: ${res.status}`);
  return c;
};
const world = async () => {
  const boss = await makeUser("boss@example.com", { admin: true });
  const admin = await makeUser("admin@example.com", { admin: true });
  const other = await makeUser("other@example.com", { admin: true });
  const student = await makeUser("student@example.com");
  const course = await models.Course.create({ title: "Anatomy course one", students: 0, chapters: [] });
  return { boss, admin, other, student, course };
};

test("a listed, verified account is a super admin even without the admin flag", async () => {
  await makeUser("boss@example.com");
  const boss = await signedIn("boss@example.com");
  assert.equal((await boss.get("/admin/security")).status, 200);
  assert.equal((await boss.get("/dashboard")).status, 200);
  assert.equal(models.User.docs[0].admin, true, "kept out of student numbers from now on");
});

test("super admin pages and actions are refused to ordinary admins and students", async () => {
  const { student, course } = await world();
  const block = await models.Block.create({ type: "ip", value: "10.0.0.1" });
  for (const email of ["admin@example.com", "student@example.com"]) {
    const c = await signedIn(email);
    for (const url of ["/admin/security", "/admin/diagnostics", `/admin/analytics/users/${student.userId}/export`]) {
      const res = await c.get(url);
      assert.equal(res.status, 302, `${email} GET ${url}`);
    }
    await c.post(`/admin/courses/${course._id}/delete`, { form: {} });
    await c.post("/admin/security/block", { form: { type: "ip", value: "10.9.9.9" } });
    await c.post(`/admin/security/unblock/${block._id}`, { form: {} });
  }
  assert.equal(models.Course.docs.length, 1, "course not deleted");
  assert.equal(models.Block.docs.length, 1, "nothing blocked or unblocked");
});

test("a super admin can delete a course and manage blocks", async () => {
  const { course } = await world();
  const boss = await signedIn("boss@example.com");
  await boss.post("/admin/security/block", { form: { type: "ip", value: "10.9.9.9" } });
  assert.equal(models.Block.docs.length, 1);
  await boss.post(`/admin/courses/${course._id}/delete`, { form: {} });
  assert.equal(models.Course.docs.length, 0);
});

test("only super admins are shown the super admin buttons", async () => {
  const { student, course } = await world();
  const admin = await signedIn("admin@example.com");
  const boss = await signedIn("boss@example.com");
  const pages = [
    ["/dashboard", /href="\/admin\/security"/],
    [`/manage/${course._id}`, new RegExp(`/admin/courses/${course._id}/delete`)],
    [`/admin/analytics/users/${student.userId}`, new RegExp(`/admin/analytics/users/${student.userId}/export`)],
  ];
  for (const [url, button] of pages) {
    const mine = await boss.get(url);
    assert.equal(mine.status, 200, url);
    assert.match(mine.text, button, `super admin sees the button on ${url}`);
    const theirs = await admin.get(url);
    assert.equal(theirs.status, 200, url);
    assert.doesNotMatch(theirs.text, button, `admin does not on ${url}`);
  }
});

test("an admin cannot act on a super admin or another admin", async () => {
  const { boss, other, course } = await world();
  const targets = [await signedIn("boss@example.com"), await signedIn("other@example.com")];
  const admin = await signedIn("admin@example.com");
  for (const target of [boss, other]) {
    const session = models.SessionGroup.docs.find((g) => String(g.userId) === String(target._id)).sessions[0];
    const base = `/admin/manage/${target.userId}`;
    assert.equal((await admin.post(`${base}/sessions/${session.sessionId}/revoke`, { form: {} })).status, 403);
    assert.equal((await admin.post(`${base}/session-exempt`, { form: {} })).status, 403);
    assert.equal((await admin.post(base, { form: { action: "add", courseId: String(course._id) } })).status, 403);
    const page = await admin.get(base);
    assert.equal(page.status, 200, "can still look");
    assert.doesNotMatch(page.text, /\/revoke"/);
  }
  for (const c of targets) assert.equal((await c.get("/profile")).status, 200, "still signed in");
  for (const u of models.User.docs) assert.equal(u.courses.length, 0);
});

test("an admin still manages students and themselves; a super admin manages admins", async () => {
  const { admin: adminDoc, student, course } = await world();
  const admin = await signedIn("admin@example.com");
  const boss = await signedIn("boss@example.com");
  for (const [who, target] of [[admin, student], [admin, adminDoc], [boss, adminDoc]]) {
    const res = await who.post(`/admin/manage/${target.userId}`, { form: { action: "add", courseId: String(course._id) } });
    assert.equal(res.status, 302);
  }
  assert.equal(models.User.docs.find((u) => u.email === "student@example.com").courses.length, 1);
  assert.equal(models.User.docs.find((u) => u.email === "admin@example.com").courses.length, 1);
});

test("a block never locks out a super admin, but does lock out an admin", async () => {
  await world();
  const boss = await signedIn("boss@example.com");
  const admin = await signedIn("admin@example.com");
  await models.Block.create({ type: "ip", value: "127.0.0.1" });
  S("utils/sessionManager.js").invalidateAllSessions();
  assert.equal((await boss.get("/admin/security")).status, 200, "existing session survives");
  assert.equal((await admin.get("/profile")).status, 302, "admin is signed out");
  const again = await signedIn("boss@example.com");
  const refused = await (await client()).post("/login", { form: { email: "admin@example.com", password: PASSWORD } });
  assert.match(refused.text, /تم حظر/);
});
