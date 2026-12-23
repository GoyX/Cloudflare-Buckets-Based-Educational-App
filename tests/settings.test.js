// The application settings page: super admins only, and every setting does what it says.
const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const bcrypt = require("bcrypt");
const path = require("path");
const { setup, start } = require("./helpers/harness.js");

const env = setup({ SUPER_ADMIN_EMAILS: "boss@example.com", TELEGRAM_URL: "https://t.me/from_server", DOCUMENT_MAX_MB: "40", DOCUMENT_DISABLED_TYPES: "rtf" });
const { models, app } = env;
const S = (p) => require(path.join(env.src, p));
const PASSWORD = "Correct-Horse-Battery-9";
const open = [];
const client = async () => { const c = await start(app); open.push(c); return c; };
afterEach(() => Promise.all(open.splice(0).map((c) => c.close())));
beforeEach(async () => {
  Object.values(models).forEach((m) => m.reset());
  S("utils/settings.js")._reset();
  S("utils/rateLimit.js")._reset();
  S("utils/sessionManager.js").invalidateAllSessions();
  await makeUser("boss@example.com", { admin: true });
  await makeUser("admin@example.com", { admin: true });
  await makeUser("student@example.com");
});

let number = 400000;
const makeUser = async (email, over = {}) =>
  models.User.create({ userName: email.split("@")[0], email, userId: ++number, verified: true, password: await bcrypt.hash(PASSWORD, 4), ...over });
const login = (c, email, password = PASSWORD) => c.post("/login", { form: { email, password } });
const signedIn = async (email) => {
  const c = await client();
  assert.equal((await login(c, email)).location, "/", `${email} could not sign in`);
  return c;
};

const DEFAULTS = {
  signupsOpen: "on",
  oneDeviceLimit: "on",
  supportTelegramUrl: "https://t.me/from_server",
  maxUploadMb: "40",
  fileTypes: ["pdf", "docx", "zip"],
  loginMaxFailures: "10",
  loginLockMinutes: "15",
};
/** Submits the settings form; a key set to null is left out, as an unticked box is. */
const save = async (c, changes = {}) => {
  const body = new URLSearchParams();
  for (const [key, value] of Object.entries({ ...DEFAULTS, ...changes })) {
    if (value === null) continue;
    for (const v of [].concat(value)) body.append(key, v);
  }
  body.append("_csrf", await c.csrfToken());
  return c.post("/admin/settings", { body: body.toString(), headers: { "content-type": "application/x-www-form-urlencoded" } });
};
const stored = () => models.Settings.docs[0];

test("only super admins can open or change the settings", async () => {
  const admin = await signedIn("admin@example.com");
  assert.equal((await admin.get("/admin/settings")).status, 302);
  await save(admin, { signupsOpen: null });
  assert.equal(stored(), undefined);
  assert.doesNotMatch((await admin.get("/dashboard")).text, /href="\/admin\/settings"/);
  const boss = await signedIn("boss@example.com");
  assert.match((await boss.get("/dashboard")).text, /href="\/admin\/settings"/);
});

test("the page starts from the server's values and shows no secret", async () => {
  const boss = await signedIn("boss@example.com");
  const page = await boss.get("/admin/settings");
  assert.equal(page.status, 200);
  assert.match(page.text, /value="https:\/\/t\.me\/from_server"/);
  assert.match(page.text, /name="maxUploadMb"[^>]*value="40"/);
  for (const secret of [process.env.PRIVATE_KEY, process.env.RESEND_API_KEY, process.env.MONGO_URI]) assert.ok(!page.text.includes(secret));
});

test("saving stores the settings and writes it in the history", async () => {
  const boss = await signedIn("boss@example.com");
  const res = await save(boss, { signupsOpen: null, maxUploadMb: "25" });
  assert.equal(res.location, "/admin/settings?done=saved");
  assert.equal(stored().signupsOpen, false);
  assert.equal(stored().maxUploadMb, 25);
  await S("utils/analytics.js").idle();
  assert.ok(models.AdminAction.docs.some((a) => a.action === "settings_changed"));
});

test("values that make no sense are refused and nothing is saved", async () => {
  const boss = await signedIn("boss@example.com");
  for (const bad of [
    { supportTelegramUrl: "javascript:alert(1)" },
    { supportTelegramUrl: "https://evil.example/t.me" },
    { supportTelegramUrl: "http://t.me/x" },
    { maxUploadMb: "0" },
    { maxUploadMb: "99999" },
    { maxUploadMb: "1.5" },
    { loginMaxFailures: "1" },
    { loginLockMinutes: "0" },
    { loginLockMinutes: "abc" },
  ]) {
    const res = await save(boss, bad);
    assert.equal(res.status, 400, JSON.stringify(bad));
  }
  assert.equal(stored(), undefined);
});

test("closing sign-ups stops new accounts", async () => {
  await save(await signedIn("boss@example.com"), { signupsOpen: null });
  const visitor = await client();
  const page = await visitor.get("/signup");
  assert.match(page.text, /التسجيل مغلق/);
  assert.doesNotMatch(page.text, /id="signupEmail"/);
  const res = await visitor.post("/signup", { form: { userName: "newbie", email: "new@example.com", password: PASSWORD } });
  assert.match(res.text, /التسجيل مغلق/);
  assert.ok(!models.User.docs.some((u) => u.email === "new@example.com"));
});

test("the one-device limit can be switched off for everyone", async () => {
  const phone = await signedIn("student@example.com");
  await signedIn("student@example.com");
  assert.equal((await phone.get("/profile")).status, 302, "limit on: the first device is signed out");

  await save(await signedIn("boss@example.com"), { oneDeviceLimit: null });
  const tablet = await signedIn("student@example.com");
  await signedIn("student@example.com");
  assert.equal((await tablet.get("/profile")).status, 200, "limit off: both stay");
});

test("the support link changes on the student pages", async () => {
  const visitor = await client();
  assert.match((await visitor.get("/support")).text, /https:\/\/t\.me\/from_server/);
  await save(await signedIn("boss@example.com"), { supportTelegramUrl: "https://t.me/new_support" });
  assert.match((await visitor.get("/support")).text, /https:\/\/t\.me\/new_support/);
});

test("upload size and file types follow the settings", async () => {
  const documents = S("utils/documentStore.js");
  await (await client()).get("/offline");
  assert.equal(documents.limits().maxBytes, 40 * 1024 * 1024);
  assert.ok(!documents.limits().extensions.includes("rtf"), "the server's default");

  await save(await signedIn("boss@example.com"), { maxUploadMb: "5", fileTypes: ["pdf", "rtf"] });
  const rules = documents.limits();
  assert.equal(rules.maxBytes, 5 * 1024 * 1024);
  assert.deepEqual(rules.extensions.sort(), ["pdf", "rtf"]);
  assert.equal(rules.zip, false);
});

test("the login lockout follows the settings", async () => {
  await save(await signedIn("boss@example.com"), { loginMaxFailures: "3" });
  const c = await client();
  for (let i = 0; i < 3; i++) await login(c, "student@example.com", "wrong-password");
  const locked = await login(c, "student@example.com");
  assert.match(locked.text, /محاولات دخول خاطئة كثيرة/);
});

test("if the settings cannot be read the site keeps working on the defaults", async () => {
  models.Settings.failWith = new Error("database down");
  const visitor = await client();
  assert.match((await visitor.get("/support")).text, /https:\/\/t\.me\/from_server/);
  assert.match((await visitor.get("/signup")).text, /id="signupEmail"/);
});
