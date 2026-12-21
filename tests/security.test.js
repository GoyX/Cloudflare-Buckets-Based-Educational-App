const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const bcrypt = require("bcrypt");
const path = require("path");
const { setup, start } = require("./helpers/harness.js");

const env = setup();
const { models, outbox, app } = env;
const S = (p) => require(path.join(env.src, p));
const PASSWORD = "Correct-Horse-Battery-9";
const client = () => start(app);
const wait = (ms = 60) => new Promise((r) => setTimeout(r, ms));

beforeEach(() => {
  Object.values(models).forEach((m) => m.reset());
  outbox.length = 0;
  S("utils/rateLimit.js")._reset && S("utils/rateLimit.js")._reset();
  S("utils/sessionManager.js").invalidateAllSessions();
});

const makeUser = async (over = {}) =>
  models.User.create({ userName: "alice", email: "alice@example.com", userId: 100001, verified: true, password: await bcrypt.hash(PASSWORD, 4), ...over });
const login = (c, email = "alice@example.com", password = PASSWORD) => c.post("/login", { form: { email, password } });
const resetLink = (mail) => (String(mail.html) + String(mail.text)).match(/\/reset-password\/([^/"\s]+)\/([A-Za-z0-9_-]{43})/);
const verifyLink = (mail) => (String(mail.html) + String(mail.text)).match(/\/verify\/([0-9a-f]{24})\/([A-Za-z0-9_-]{43})/);
const stored = async (email) => (await models.User.findOne({ email }).select("+password"));

// ---------------------------------------------------------------- reset & verification tokens
test("reset: the emailed token is required, single-use, hashed at rest; sessions are revoked; owner is notified", async () => {
  const c = await client(), victimSession = await client();
  await makeUser();
  assert.equal((await login(victimSession)).status, 302);
  assert.equal((await victimSession.get("/profile")).status, 200);

  await c.post("/forgot-password", { form: { email: "alice@example.com" } });
  await wait();
  const m = resetLink(outbox[0]);
  assert.ok(m, "reset link delivered");
  const [, email, token] = m;
  const urlEmail = decodeURIComponent(email);

  // stored value is a hash, never the link token
  assert.notEqual(models.Otp.docs[0].otp, token);
  assert.match(models.Otp.docs[0].otp, /^[0-9a-f]{64}$/);

  // forged tokens do nothing
  for (const fake of ["garbage", "A".repeat(43), "x".repeat(60)]) {
    await c.post(`/reset-password/${email}/${fake}`, { form: { password: "Attacker-Chosen-Pass-1" } });
  }
  assert.ok(await bcrypt.compare(PASSWORD, (await stored(urlEmail)).password), "victim password unchanged");

  // policy rejection does not burn the link
  await c.post(`/reset-password/${email}/${token}`, { form: { password: "password1" } });
  await c.post(`/reset-password/${email}/${token}`, { form: { password: "alice-example-99" } });
  assert.equal(models.Otp.docs.length, 1, "token still available after rejected passwords");

  await c.post(`/reset-password/${email}/${token}`, { form: { password: "A-Brand-New-Passphrase-7" } });
  assert.ok(await bcrypt.compare("A-Brand-New-Passphrase-7", (await stored(urlEmail)).password));
  assert.equal(models.Otp.docs.length, 0, "token consumed");

  await c.post(`/reset-password/${email}/${token}`, { form: { password: "Another-Passphrase-8" } });
  assert.ok(await bcrypt.compare("A-Brand-New-Passphrase-7", (await stored(urlEmail)).password), "second use refused");

  S("utils/sessionManager.js").invalidateAllSessions();
  assert.equal((await victimSession.get("/profile")).status, 302, "pre-existing session revoked");
  await wait();
  assert.ok(outbox.some((x) => /تم تغيير كلمة المرور/.test(x.subject)), "password-changed notice sent");
  await Promise.all([c.close(), victimSession.close()]);
});

test("reset page is never cached and never leaks the URL through Referer", async () => {
  const c = await client();
  await makeUser();
  await c.post("/forgot-password", { form: { email: "alice@example.com" } });
  await wait();
  const [, email, token] = resetLink(outbox[0]);
  const page = await c.get(`/reset-password/${email}/${token}`);
  assert.equal(page.headers.get("cache-control"), "no-store");
  assert.equal(page.headers.get("referrer-policy"), "no-referrer");
  assert.match(page.text, new RegExp(`action="/reset-password/${email.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/${token}"`));
  await c.close();
});

test("verification: a forged code is rejected, the real one works once", async () => {
  const c = await client();
  await c.post("/signup", { form: { userName: "carol", email: "carol@example.com", password: "Zebra-Quartz-Lantern-42" } });
  await wait();
  const [, id, token] = verifyLink(outbox[0]);
  await c.get(`/verify/${id}/${"B".repeat(43)}`);
  assert.equal((await models.User.findOne({ email: "carol@example.com" })).verified, false);
  await c.get(`/verify/${id}/${token}`);
  assert.equal((await models.User.findOne({ email: "carol@example.com" })).verified, true);
  assert.equal(models.Otp.docs.length, 0);
  await c.close();
});

test("signup: weak and personal-data passwords are refused; user ids come from a CSPRNG with collision retry", async () => {
  const c = await client();
  const weak = await c.post("/signup", { form: { userName: "dave", email: "dave@example.com", password: "password1" } });
  assert.match(weak.text, /شائعة جداً/);
  const personal = await c.post("/signup", { form: { userName: "dave", email: "dave@example.com", password: "my-dave-secret-77" } });
  assert.match(personal.text, /اسم المستخدم أو جزء من بريدك/);
  assert.equal(models.User.docs.length, 0);
  // force collisions on the first attempts
  const real = models.User.create.bind(models.User);
  let tries = 0;
  models.User.create = async (d) => { if (tries++ < 3) throw Object.assign(new Error("E11000"), { code: 11000, keyPattern: { userId: 1 } }); return real(d); };
  await c.post("/signup", { form: { userName: "dave", email: "dave@example.com", password: "Zebra-Quartz-Lantern-42" } });
  assert.equal(models.User.docs.length, 1);
  assert.equal(tries, 4);
  assert.match(String(models.User.docs[0].userId), /^\d{6}$/);
  models.User.create = real;
  await c.close();
});

// ---------------------------------------------------------------- login
test("login: unknown/wrong/unverified answer identically until the password is right", async () => {
  const c = await client();
  await makeUser({ verified: false });
  const err = (r) => (r.text.match(/(البريد الالكتروني أو كلمة المرور خاطئة|يجب تأكيد البريد)/) || [])[1];
  const unknown = await login(c, "ghost@example.com", "Whatever-Password-1");
  const wrong = await login(c, "alice@example.com", "Wrong-Password-123");
  assert.equal(err(unknown), err(wrong));
  assert.match(err(wrong), /خاطئة/, "unverified state not revealed on a wrong password");
  assert.match(err(await login(c)), /تأكيد البريد/, "revealed after the correct password");
  await c.close();
});

test("login: unknown accounts burn the same bcrypt time (no timing oracle)", async () => {
  const c = await client();
  await makeUser();
  const time = async (email, pw) => { const t = process.hrtime.bigint(); await login(c, email, pw); return Number(process.hrtime.bigint() - t) / 1e6; };
  await time("ghost@example.com", "x-x-x-x-x-x-x-1"); // warm dummy hash
  const unknown = await time("ghost2@example.com", "Whatever-Password-1");
  const wrong = await time("alice@example.com", "Wrong-Password-123");
  assert.ok(unknown > wrong * 0.4, `unknown ${unknown.toFixed(1)}ms vs wrong ${wrong.toFixed(1)}ms`);
  await c.close();
});

test("login: legacy trimmed passwords still work; brute force is throttled", async () => {
  const c = await client();
  await makeUser({ password: await bcrypt.hash("Padded-Passphrase-5", 4) });
  assert.equal((await login(c, "alice@example.com", "  Padded-Passphrase-5 ")).status, 302);
  const d = await client();
  let blocked = false;
  for (let i = 0; i < 14; i++) { const r = await login(d, "alice@example.com", `wrong-${i}`); if (r.status === 429 || /محاولات/.test(r.text)) blocked = true; }
  assert.ok(blocked, "repeated failures are throttled");
  await Promise.all([c.close(), d.close()]);
});

// ---------------------------------------------------------------- CSRF / methods
test("CSRF: unsafe requests need a valid token and a same-site origin", async () => {
  const c = await client();
  await makeUser();
  assert.equal((await c.post("/login", { form: { email: "alice@example.com", password: PASSWORD }, csrf: false })).status, 403);
  assert.equal((await c.post("/login", { form: { email: "alice@example.com", password: PASSWORD, _csrf: "forged" }, csrf: false })).status, 403);
  assert.equal((await c.post("/login", { form: { email: "alice@example.com", password: PASSWORD }, headers: { "sec-fetch-site": "cross-site" } })).status, 403);
  assert.equal((await c.post("/login", { form: { email: "alice@example.com", password: PASSWORD }, headers: { origin: "https://evil.example" } })).status, 403);
  assert.equal((await login(c)).status, 302);
  await c.close();
});

test("logout is POST-only; GET /logout changes nothing", async () => {
  const c = await client();
  await makeUser();
  await login(c);
  assert.equal((await c.get("/logout")).status, 302);
  assert.equal((await c.get("/profile")).status, 200);
  assert.equal((await c.post("/logout", { form: {}, csrf: false })).status, 403);
  assert.equal((await c.post("/logout", { form: {} })).status, 302);
  S("utils/sessionManager.js").invalidateAllSessions();
  assert.equal((await c.get("/profile")).status, 302);
  await c.close();
});

// ---------------------------------------------------------------- headers / exposure
test("security headers on pages and static assets", async () => {
  const c = await client();
  for (const url of ["/", "/login", "/css/ohs.css", "/nope"]) {
    const h = (await c.get(url)).headers;
    const csp = h.get("content-security-policy");
    assert.ok(csp, `CSP on ${url}`);
    assert.doesNotMatch(csp.match(/script-src[^;]*/)[0], /unsafe-inline|unsafe-eval|https?:/);
    assert.match(csp, /script-src-attr 'none'/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.match(csp, /font-src 'self' data:(;|$)/, "no third-party font origin");
    assert.doesNotMatch(csp, /googleapis|gstatic|jsdelivr|jquery/);
    assert.equal(h.get("x-content-type-options"), "nosniff");
    assert.equal(h.get("x-powered-by"), null);
    assert.ok(h.get("referrer-policy") && h.get("permissions-policy") && h.get("x-request-id"));
  }
  await c.close();
});

test("templates are not downloadable; the SMTP diagnostic route is gone", async () => {
  const c = await client();
  for (const p of ["/views/login.ejs", "/views/partials/header.ejs", "/smtp-test", "/.env", "/package.json", "/src/app.js"]) {
    assert.equal((await c.get(p)).status, 404, p);
  }
  await c.close();
});

test("templates: no inline script/handler, no third-party host, every POST form has a CSRF token", async () => {
  const fs = require("fs"), dir = path.join(env.src, "views");
  for (const f of fs.readdirSync(dir, { recursive: true }).filter((x) => x.endsWith(".ejs"))) {
    const t = fs.readFileSync(path.join(dir, f), "utf8");
    assert.doesNotMatch(t, /<script(?![^>]*\b(src=|type="application\/json")[^>]*)[^>]*>/i, `${f}: inline <script>`);
    assert.doesNotMatch(t, /\son[a-z]+\s*=\s*"/i, `${f}: inline handler`);
    assert.doesNotMatch(t, /<(script|link|img|iframe|source|video|audio)\b[^>]*\b(src|href)="https?:\/\//i, `${f}: external resource`);
    const forms = (t.match(/<form\b(?:<%.*?%>|[^>])*>/gs) || []).filter((tag) => /method="POST"/i.test(tag)).length;
    assert.equal((t.match(/name="_csrf"/g) || []).length, forms, `${f}: CSRF token per POST form`);
  }
});

// ---------------------------------------------------------------- fail closed / authz
test("auth fails CLOSED when the session store is down (old code logged 'failing open')", async () => {
  const c = await client();
  await makeUser();
  await login(c);
  assert.equal((await c.get("/profile")).status, 200);
  S("utils/sessionManager.js").invalidateAllSessions();
  models.SessionGroup.failWith = new Error("mongo down");
  assert.equal((await c.get("/profile")).status, 503);
  assert.equal((await c.get("/stream/11111111-1111-4111-8111-111111111111/key")).status, 503);
  const home = await c.get("/");
  assert.equal(home.status, 200);
  assert.doesNotMatch(home.text, /href="\/profile"/, "degrades to anonymous, never to authenticated");
  await c.close();
});

test("admin: non-admin bounced, admin allowed, admin POST needs CSRF", async () => {
  const user = await client(), admin = await client();
  await makeUser();
  await makeUser({ email: "root@example.com", userName: "root", userId: 100002, admin: true });
  await login(user);
  assert.equal((await user.get("/dashboard")).status, 302);
  assert.equal((await user.get("/admin/support")).status, 302);
  assert.equal((await user.post("/admin/app-status", { form: { level: "info", message: "x" } })).status, 302);
  await login(admin, "root@example.com");
  assert.equal((await admin.get("/dashboard")).status, 200);
  assert.equal((await admin.get("/admin/support")).status, 200);
  assert.equal((await admin.post("/dashboard", { form: { userId: "100001" }, csrf: false })).status, 403);
  await Promise.all([user.close(), admin.close()]);
});

test("admin: session revocation is scoped to the URL's user; enrolment counter never drifts", async () => {
  const admin = await client(), victim = await client();
  await makeUser();
  await makeUser({ email: "root@example.com", userName: "root", userId: 100002, admin: true });
  const course = await models.Course.create({ title: "Course", students: 0 });
  await login(victim); await login(admin, "root@example.com");
  const sid = models.SessionGroup.docs.find((g) => String(g.userId) === String(models.User.docs[0]._id)).sessions[0].sessionId;
  assert.equal((await admin.post(`/admin/manage/100002/sessions/${sid}/revoke`, { form: {} })).status, 404);
  assert.equal((await victim.get("/profile")).status, 200);
  assert.equal((await admin.post(`/admin/manage/100001/sessions/${sid}/revoke`, { form: {} })).status, 302);

  const act = (action) => admin.post("/admin/manage/100001", { form: { courseId: String(course._id), action } });
  await act("add"); await act("add"); await act("add");
  assert.equal(models.Course.docs[0].students, 1);
  await act("remove"); await act("remove");
  assert.equal(models.Course.docs[0].students, 0, "never negative");
  await Promise.all([admin.close(), victim.close()]);
});

test("stream: owner gets the key, others/anonymous do not; ids are validated", async () => {
  const owner = await client(), other = await client(), anon = await client();
  const vid = "22222222-2222-4222-8222-222222222222";
  const course = await models.Course.create({ title: "C", chapters: [{ videos: [{ videoId: vid, keyHex: "00112233445566778899aabbccddeeff", qualities: [{ label: "720p" }] }] }] });
  await makeUser({ courses: [course._id] });
  await makeUser({ email: "bob@example.com", userName: "bob", userId: 100003 });
  await login(owner); await login(other, "bob@example.com");
  const key = await owner.get(`/stream/${vid}/key`);
  assert.equal(key.status, 200);
  assert.match(key.headers.get("cache-control"), /no-store/);
  assert.equal((await other.get(`/stream/${vid}/key`)).status, 403);
  assert.equal((await anon.get(`/stream/${vid}/key`)).status, 401);
  assert.ok([400, 404, 403].includes((await owner.get(`/stream/not-a-uuid/key`)).status));
  await Promise.all([owner.close(), other.close(), anon.close()]);
});

test("operator/prototype keys in JSON bodies are rejected; error pages are generic and don't reflect Referer", async () => {
  const c = await client();
  for (const body of ['{"name":"LCP","value":1,"$ne":1}', '{"__proto__":{"x":1}}']) {
    assert.equal((await c.request("POST", "/api/vitals", { body, headers: { "content-type": "application/json" } })).status, 400);
  }
  const evil = await c.post("/login", { form: { email: "a@b.co", password: "x" }, csrf: false, headers: { referer: "https://evil.example/phish" } });
  assert.equal(evil.status, 403);
  assert.doesNotMatch(evil.text, /evil\.example/);
  models.Course.failWith = new Error("SECRET mongodb://user:pw@host");
  const r = await c.get("/courses");
  assert.ok(r.status >= 500 || !/SECRET|pw@host/.test(r.text));
  assert.doesNotMatch(r.text, /SECRET|pw@host/);
  await c.close();
});

test("forgot-password: registered and unknown e-mails get identical answers, even when throttled", async () => {
  const c = await client();
  await makeUser();
  const answer = async (email) => (await c.post("/forgot-password", { form: { email } })).text.match(/<(?:p|div|span)[^>]*class="[^"]*(?:notice|alert)[^"]*"[^>]*>[\s\S]*?<span>([^<]+)<\/span>/)?.[1]?.trim();
  const real = [], unknown = [];
  for (let i = 0; i < 6; i++) { real.push(await answer("alice@example.com")); unknown.push(await answer("ghost@example.com")); }
  assert.deepEqual(real, unknown);
  assert.ok(real[0], "answer text captured");
  await wait();
  assert.ok(outbox.filter((m) => /إعادة تعيين/.test(m.subject)).length <= 3, "mail volume still capped for the real account");
  await c.close();
});
