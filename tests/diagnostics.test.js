const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const bcrypt = require("bcrypt");
const path = require("path");
const { setup, start } = require("./helpers/harness.js");

// The admin used here is a super admin: diagnostics and course deletion are theirs alone.
const env = setup({ SUPER_ADMIN_EMAILS: "root@example.com" });
const { models, app } = env;
const S = (p) => require(path.join(env.src, p));
const PASSWORD = "Correct-Horse-Battery-9";
const client = () => start(app);

beforeEach(() => {
  Object.values(models).forEach((m) => m.reset());
  S("utils/rateLimit.js")._reset && S("utils/rateLimit.js")._reset();
  S("utils/sessionManager.js").invalidateAllSessions();
});

const makeUser = async (over = {}) =>
  models.User.create({ userName: "alice", email: "alice@example.com", userId: 100001, verified: true, password: await bcrypt.hash(PASSWORD, 4), ...over });
const login = (c, email = "alice@example.com") => c.post("/login", { form: { email, password: PASSWORD } });

test("diagnostics: super admin only; output is escaped and carries no secrets", async () => {
  const diag = S("utils/r2Diagnostics.js");
  const original = diag.run;
  diag.run = async () => ({
    generatedAt: "2026-01-01T00:00:00.000Z",
    runtime: { node: "v20", uptimeSec: 5, rssMb: 100 },
    dns: { host: "x.r2.cloudflarestorage.com", ms: 12, addresses: ["1.2.3.4"], error: null },
    connects: [{ ms: 40, error: null }, { ms: null, error: "<script>alert(1)</script>" }],
    r2: [{ op: "list", ms: 90, error: null }],
    cdn: null,
  });

  const user = await client(), admin = await client(), anon = await client();
  await makeUser();
  await makeUser({ email: "root@example.com", userName: "root", userId: 100002, admin: true });
  await login(user);
  await login(admin, "root@example.com");

  assert.equal((await anon.get("/admin/diagnostics")).status, 302);
  assert.equal((await user.get("/admin/diagnostics")).status, 302);
  const ok = await admin.get("/admin/diagnostics");
  assert.equal(ok.status, 200);
  assert.match(ok.text, /R2 diagnostics/);
  assert.match(ok.text, /x\.r2\.cloudflarestorage\.com/);
  assert.doesNotMatch(ok.text, /<script>alert/);
  assert.match(ok.text, /&lt;script&gt;/);
  assert.match(ok.headers.get("cache-control"), /no-store/);

  diag.run = original;
  await Promise.all([user.close(), admin.close(), anon.close()]);
});

test("diagnostics: summarise() flags slow or failing connects in plain words", () => {
  const { summarise } = S("utils/r2Diagnostics.js");
  const bad = summarise({ dns: { ms: 5, error: null }, connects: [{ ms: null, error: "timeout" }, { ms: 3500, error: null }, { ms: 30, error: null }], r2: [], cdn: null });
  assert.ok(bad.some((l) => /connect/i.test(l)));
  const good = summarise({ dns: { ms: 5, error: null }, connects: [{ ms: 30, error: null }, { ms: 35, error: null }], r2: [{ op: "list", ms: 80, error: null }], cdn: null });
  assert.ok(good.some((l) => /healthy/i.test(l)));
});

test("diagnostics: only real timeouts/resets are blamed on the network; config errors say so", () => {
  const { summarise } = S("utils/r2Diagnostics.js");
  const net = summarise({ dns: { ms: 5, error: null }, connects: [{ ms: null, error: "no connection within 8000ms" }], r2: [], cdn: null });
  assert.ok(net.some((l) => /network path/i.test(l)));
  const cfg = summarise({ dns: { ms: 5, error: null }, connects: [{ ms: null, error: "SSL alert number 40 handshake failure" }], r2: [], cdn: null });
  assert.ok(!cfg.some((l) => /network path/i.test(l)), "a TLS handshake failure is not a flaky network");
  assert.ok(cfg.some((l) => /R2_ACCOUNT_ID|endpoint/i.test(l)));
});
