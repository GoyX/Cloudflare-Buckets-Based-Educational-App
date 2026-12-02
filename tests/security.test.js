const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const bcrypt = require("bcrypt");
const { setup, start } = require("./helpers/harness.js");

const env = setup();
const { models, outbox } = env;
let server;
let app;

const PASSWORD = "Correct-Horse-Battery-9";
const makeUser = async (over = {}) =>
  models.User.create({
    userName: "alice", email: "alice@example.com", userId: 100001, verified: true,
    password: await bcrypt.hash(PASSWORD, 4), ...over,
  });
const tokenFromMail = (mail) => (mail.text.match(/\/(?:reset-password|verify)\/([A-Za-z0-9_-]{43})/) || [])[1];
const login = (c, email = "alice@example.com", password = PASSWORD) => c.post("/login", { form: { email, password } });

before(async () => { app = env.createApp({ config: env.getConfig() }); server = app; });
beforeEach(() => { Object.values(models).forEach((m) => m.reset()); outbox.length = 0; });

async function client() { return start(app); }

// ------------------------------------------------------------------------------------
test("CRITICAL: password reset requires the emailed token (old flow accepted any value)", async () => {
  const c = await client();
  const victim = await makeUser();

  // Attacker knows only the victim's e-mail. Step 1: trigger a reset so an OTP record exists.
  await c.post("/forgot-password", { form: { email: "alice@example.com" } });
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(outbox.length, 1);

  // Step 2 (the old exploit): POST a new password with a made-up token.
  for (const fake of ["garbage", "A".repeat(43), "x/y", encodeURIComponent("' || '1'=='1")]) {
    const r = await c.post(`/reset-password/${fake}`, { form: { password: "Attacker-Chosen-Pass-1" } });
    assert.ok([400, 404].includes(r.status), `fake token ${fake} -> ${r.status}`);
  }
  const stored = await models.User.findOne({ email: "alice@example.com" }).select("+password");
  assert.ok(await bcrypt.compare(PASSWORD, stored.password), "victim password must be unchanged");
  await c.close();
});

test("reset: valid token works exactly once, kills sessions, notifies the owner", async () => {
  const c = await client();
  await makeUser();
  const victimSession = await client();
  assert.equal((await login(victimSession)).status, 302);
  assert.equal((await victimSession.get("/profile")).status, 200);

  await c.post("/forgot-password", { form: { email: "alice@example.com" } });
  await new Promise((r) => setTimeout(r, 50));
  const token = tokenFromMail(outbox[0]);
  assert.ok(token, "token delivered by e-mail");

  // GET must not consume the token and must not cache/leak it.
  const page = await c.get(`/reset-password/${token}`);
  assert.equal(page.status, 200);
  assert.equal(page.headers.get("cache-control"), "no-store");
  assert.equal(page.headers.get("referrer-policy"), "no-referrer");
  assert.equal((await c.get(`/reset-password/${token}`)).status, 200);

  // Weak / context passwords are rejected and do NOT burn the token.
  assert.equal((await c.post(`/reset-password/${token}`, { form: { password: "password1" } })).status, 400);
  assert.equal((await c.post(`/reset-password/${token}`, { form: { password: "alice-example-99" } })).status, 400);

  const ok = await c.post(`/reset-password/${token}`, { form: { password: "A-Brand-New-Passphrase-7" } });
  assert.equal(ok.status, 200);
  assert.match(ok.text, /تم إعادة تعيين/);

  assert.equal((await c.post(`/reset-password/${token}`, { form: { password: "Another-Passphrase-8" } })).status, 400, "single use");
  assert.equal((await victimSession.get("/profile")).status, 302, "pre-existing session revoked (ASVS 7.4.3)");
  await new Promise((r) => setTimeout(r, 50));
  assert.ok(outbox.some((m) => /تم تغيير كلمة المرور/.test(m.subject)), "password-changed notice");

  const fresh = await client();
  assert.equal((await login(fresh, "alice@example.com", PASSWORD)).status, 401, "old password dead");
  assert.equal((await login(fresh, "alice@example.com", "A-Brand-New-Passphrase-7")).status, 302);
  await Promise.all([c.close(), victimSession.close(), fresh.close()]);
});

test("reset tokens are stored hashed and expire", async () => {
  const c = await client();
  await makeUser();
  await c.post("/forgot-password", { form: { email: "alice@example.com" } });
  await new Promise((r) => setTimeout(r, 50));
  const token = tokenFromMail(outbox[0]);
  const stored = models.Token.docs[0];
  assert.notEqual(stored.tokenHash, token);
  assert.match(stored.tokenHash, /^[0-9a-f]{64}$/);
  stored.expiresAt = new Date(Date.now() - 1000);
  assert.equal((await c.get(`/reset-password/${token}`)).status, 400, "expired");
  await c.close();
});

test("account enumeration: signup, login and forgot-password answer identically", async () => {
  const c = await client();
  await makeUser();
  const a = await c.post("/signup", { form: { userName: "bob", email: "alice@example.com", password: "Zebra-Quartz-Lantern-42" } });
  const b = await c.post("/signup", { form: { userName: "bob", email: "new@example.com", password: "Zebra-Quartz-Lantern-42" } });
  assert.equal(a.status, b.status);
  assert.equal(a.text.match(/alert-success[^>]*>([^<]+)/)[1].trim(), b.text.match(/alert-success[^>]*>([^<]+)/)[1].trim());

  const unknown = await login(c, "ghost@example.com", "Whatever-Password-1");
  const wrong = await login(c, "alice@example.com", "Wrong-Password-123");
  assert.equal(unknown.status, wrong.status);
  assert.equal(unknown.text.match(/alert-error[^>]*>([^<]+)/)[1].trim(), wrong.text.match(/alert-error[^>]*>([^<]+)/)[1].trim());

  const f1 = await c.post("/forgot-password", { form: { email: "alice@example.com" } });
  const f2 = await c.post("/forgot-password", { form: { email: "ghost@example.com" } });
  assert.equal(f1.status, f2.status);
  await c.close();
});

test("unverified user: verification state is only revealed after the correct password", async () => {
  const c = await client();
  await makeUser({ verified: false });
  const wrong = await login(c, "alice@example.com", "Wrong-Password-123");
  assert.equal(wrong.status, 401);
  assert.doesNotMatch(wrong.text, /تأكيد البريد/);
  const right = await login(c);
  assert.equal(right.status, 403);
  assert.match(right.text, /تأكيد البريد/);
  await c.close();
});

test("verification: GET never verifies; POST with the token does, once", async () => {
  const c = await client();
  await c.post("/signup", { form: { userName: "carol", email: "carol@example.com", password: "Zebra-Quartz-Lantern-42" } });
  await new Promise((r) => setTimeout(r, 50));
  const token = tokenFromMail(outbox[0]);
  assert.equal((await c.get(`/verify/${token}`)).status, 200);
  assert.equal((await models.User.findOne({ email: "carol@example.com" })).verified, false, "GET must not change state");
  assert.equal((await c.post(`/verify/${token}`, { form: {} })).status, 200);
  assert.equal((await models.User.findOne({ email: "carol@example.com" })).verified, true);
  assert.equal((await c.post(`/verify/${token}`, { form: {} })).status, 400);
  await c.close();
});

test("account lockout after repeated failures, then generic failure even with the right password", async () => {
  const c = await client();
  await makeUser();
  for (let i = 0; i < 5; i++) assert.equal((await login(c, "alice@example.com", `Wrong-${i}-Password-1`)).status, 401);
  const locked = await login(c);
  assert.equal(locked.status, 401, "correct password refused while locked");
  assert.ok((await models.User.findOne({ email: "alice@example.com" })).lockUntil > new Date());
  await c.close();
});

test("legacy users whose password was trimmed before hashing can still log in", async () => {
  const c = await client();
  await makeUser({ password: await bcrypt.hash("Padded-Passphrase-5", 4) });
  assert.equal((await login(c, "alice@example.com", "  Padded-Passphrase-5 ")).status, 302);
  await c.close();
});

// ------------------------------------------------------------------------------------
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
  assert.equal((await c.get("/profile")).status, 200, "still signed in after GET /logout");
  assert.equal((await c.post("/logout", { form: {}, csrf: false })).status, 403);
  assert.equal((await c.post("/logout", { form: {} })).status, 302);
  assert.equal((await c.get("/profile")).status, 302, "signed out");
  await c.close();
});

// ------------------------------------------------------------------------------------
test("security headers on pages and static assets", async () => {
  const c = await client();
  for (const url of ["/", "/login", "/styles/build.css", "/nope"]) {
    const h = (await c.get(url)).headers;
    const csp = h.get("content-security-policy");
    assert.ok(csp, `CSP on ${url}`);
    assert.match(csp, /script-src 'self'(;|$)/);
    assert.doesNotMatch(csp.match(/script-src[^;]*/)[0], /unsafe-inline|unsafe-eval|https?:/);
    assert.match(csp, /script-src-attr 'none'/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.match(csp, /object-src 'none'/);
    assert.match(csp, /base-uri 'none'/);
    assert.match(csp, /form-action 'self'/);
    assert.equal(h.get("x-content-type-options"), "nosniff");
    assert.equal(h.get("x-powered-by"), null);
    assert.ok(h.get("referrer-policy"));
    assert.match(h.get("permissions-policy"), /camera=\(\)/);
    assert.equal(h.get("cross-origin-opener-policy"), "same-origin");
    assert.ok(h.get("x-request-id"));
  }
  await c.close();
});

test("templates are not downloadable and the SMTP diagnostic endpoint is gone", async () => {
  const c = await client();
  for (const p of ["/views/login.ejs", "/views/partials/header.ejs", "/smtp-test", "/.env", "/package.json", "/src/app.js"]) {
    assert.equal((await c.get(p)).status, 404, p);
  }
  await c.close();
});

test("templates contain no inline script, inline handler, or third-party script host", async () => {
  const fs = require("fs"), path = require("path");
  const dir = path.join(env.src, "views");
  const files = fs.readdirSync(dir, { recursive: true }).filter((f) => f.endsWith(".ejs"));
  for (const f of files) {
    const t = fs.readFileSync(path.join(dir, f), "utf8");
    assert.doesNotMatch(t, /<script(?![^>]*\bsrc=)[^>]*>/i, `${f}: inline <script>`);
    assert.doesNotMatch(t, /\son[a-z]+\s*=/i, `${f}: inline handler`);
    assert.doesNotMatch(t, /<script[^>]*src="https?:/i, `${f}: external script`);
    assert.doesNotMatch(t, /style="/i, `${f}: inline style attribute`);
  }
});

// ------------------------------------------------------------------------------------
test("auth fails CLOSED when the session store is down (old code failed open)", async () => {
  const c = await client();
  await makeUser();
  await login(c);
  assert.equal((await c.get("/profile")).status, 200);
  require(`${env.src}/utils/sessionManager.js`).resetForTests();   // drop cached validation
  models.SessionGroup.failWith = new Error("mongo down");
  assert.equal((await c.get("/profile")).status, 503);
  const vid = "11111111-1111-4111-8111-111111111111";
  assert.equal((await c.get(`/stream/${vid}/key`)).status, 503);
  const home = await c.get("/");
  assert.equal(home.status, 200);
  assert.doesNotMatch(home.text, /href="\/profile"/, "degraded to anonymous, never to authenticated");
  await c.close();
});

test("admin pages: non-admin bounced, admin allowed, admin POST needs CSRF", async () => {
  const user = await client(), admin = await client();
  await makeUser();
  await makeUser({ email: "root@example.com", userName: "root", userId: 100002, admin: true });
  await login(user);
  assert.equal((await user.get("/dashboard")).status, 302);
  assert.equal((await user.post("/dashboard", { form: { userId: "100001" } })).status, 302);
  assert.equal((await user.post("/admin/videos/upload-urls", { json: { videoId: "x", files: [] } })).status, 403);
  await login(admin, "root@example.com");
  assert.equal((await admin.get("/dashboard")).status, 200);
  assert.equal((await admin.post("/dashboard", { form: { userId: "100001" }, csrf: false })).status, 403);
  assert.equal((await admin.post("/dashboard", { form: { userId: "100001" } })).status, 200);
  assert.equal((await admin.post("/dashboard", { form: { userId: "abc" } })).status, 400);
  await Promise.all([user.close(), admin.close()]);
});

test("admin session revocation is scoped to the user in the URL", async () => {
  const admin = await client(), victim = await client();
  await makeUser();
  await makeUser({ email: "root@example.com", userName: "root", userId: 100002, admin: true });
  await login(victim);
  await login(admin, "root@example.com");
  const sid = models.SessionGroup.docs.find((g) => g.sessions.length && String(g.userId) === String(models.User.docs[0]._id)).sessions[0].sessionId;
  // sessionId belongs to user 100001 but the URL names admin 100002 -> must be refused
  assert.equal((await admin.post(`/admin/manage/100002/sessions/${sid}/revoke`, { form: {} })).status, 404);
  assert.equal((await victim.get("/profile")).status, 200);
  assert.equal((await admin.post(`/admin/manage/100001/sessions/${sid}/revoke`, { form: {} })).status, 302);
  require(`${env.src}/utils/sessionManager.js`).resetForTests();
  assert.equal((await victim.get("/profile")).status, 302);
  await Promise.all([admin.close(), victim.close()]);
});

test("enrolment counter only moves when enrolment actually changes", async () => {
  const admin = await client();
  await makeUser({ email: "root@example.com", userName: "root", userId: 100002, admin: true });
  await makeUser();
  const course = await models.Course.create({ title: "Course", students: 0 });
  await login(admin, "root@example.com");
  const act = (action) => admin.post("/admin/manage/100001", { form: { courseId: String(course._id), action } });
  await act("add"); await act("add"); await act("add");
  assert.equal(models.Course.docs[0].students, 1);
  await act("remove"); await act("remove");
  assert.equal(models.Course.docs[0].students, 0, "never negative");
  await admin.close();
});

// ------------------------------------------------------------------------------------
test("stream: owner gets the key, others and anonymous do not; ids are validated", async () => {
  const owner = await client(), other = await client(), anon = await client();
  const vid = "22222222-2222-4222-8222-222222222222";
  const course = await models.Course.create({
    title: "C", chapters: [{ videos: [{ videoId: vid, keyHex: "00112233445566778899aabbccddeeff", qualities: [{ label: "720p" }] }] }],
  });
  await makeUser({ courses: [course._id] });
  await makeUser({ email: "bob@example.com", userName: "bob", userId: 100003 });
  await login(owner);
  await login(other, "bob@example.com");

  const key = await owner.get(`/stream/${vid}/key`);
  assert.equal(key.status, 200);
  assert.equal(key.headers.get("cache-control"), "no-store, private");
  assert.equal((await other.get(`/stream/${vid}/key`)).status, 403);
  assert.equal((await anon.get(`/stream/${vid}/key`)).status, 401);
  assert.equal((await owner.get(`/stream/not-a-uuid/key`)).status, 400);
  assert.equal((await owner.get(`/stream/${vid}/720p/..%2f..%2fx.ts`)).status, 400);
  await Promise.all([owner.close(), other.close(), anon.close()]);
});

test("NoSQL operator / prototype keys in JSON bodies are rejected", async () => {
  const c = await client();
  for (const body of ['{"name":"LCP","value":1,"$ne":1}', '{"__proto__":{"x":1}}', '{"a":{"$gt":""}}']) {
    const r = await c.request("POST", "/api/vitals", { body, headers: { "content-type": "application/json" } });
    assert.equal(r.status, 400, body);
  }
  await c.close();
});

test("error page never reflects an attacker-controlled Referer into the back link", async () => {
  const c = await client();
  // A CSRF rejection renders the error page with a "back" link derived from Referer.
  const evil = await c.post("/login", { form: { email: "a@b.co", password: "x" }, csrf: false, headers: { referer: "https://evil.example/phish" } });
  assert.equal(evil.status, 403);
  assert.doesNotMatch(evil.text, /evil\.example/);
  const local = await c.post("/login", { form: { email: "a@b.co", password: "x" }, csrf: false, headers: { referer: "http://localhost/courses?x=1" } });
  assert.match(local.text, /href="\/courses\?x=1"/);
  await c.close();
});

test("500 responses are generic and never leak internals", async () => {
  const c = await client();
  models.Course.failWith = new Error("SECRET connection string mongodb://user:pw@host");
  const r = await c.get("/courses");
  assert.equal(r.status, 500);
  assert.doesNotMatch(r.text, /SECRET|mongodb:|pw@host/);
  await c.close();
});
