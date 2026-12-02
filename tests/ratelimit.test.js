const { test, before } = require("node:test");
const assert = require("node:assert/strict");
const bcrypt = require("bcrypt");
const { setup, start } = require("./helpers/harness.js");

const env = setup({ RATE_LIMIT_ENABLED: "true" });
const { models, outbox } = env;
let app;
before(() => { app = env.createApp({ config: env.getConfig() }); });

test("login: brute force is throttled per IP (429 + Retry-After), page and JSON aware", async () => {
  const c = await start(app);
  await models.User.create({ userName: "u", email: "u@example.com", userId: 1, verified: true, password: await bcrypt.hash("Some-Long-Passphrase-1", 4) });
  const statuses = [];
  for (let i = 0; i < 12; i++) statuses.push((await c.post("/login", { form: { email: "u@example.com", password: `wrong-${i}` } })).status);
  assert.equal(statuses.filter((s) => s === 429).length >= 2, true, JSON.stringify(statuses));
  assert.equal(statuses.indexOf(429), 10, "the 11th attempt in the window is refused");
  const last = await c.post("/login", { form: { email: "u@example.com", password: "x" } });
  assert.ok(last.headers.get("retry-after"));
  assert.ok(last.headers.get("ratelimit") || last.headers.get("ratelimit-policy"), "standard RateLimit headers");
  await c.close();
});

test("password-reset e-mail bombing: max 3 mails per target address per hour", async () => {
  const c = await start(app);
  await models.User.create({ userName: "v", email: "victim@example.com", userId: 2, verified: true, password: "x" });
  const codes = [];
  for (let i = 0; i < 5; i++) codes.push((await c.post("/forgot-password", { form: { email: "victim@example.com" } })).status);
  assert.deepEqual(codes, [200, 200, 200, 429, 429]);
  await new Promise((r) => setTimeout(r, 80));
  assert.ok(outbox.filter((m) => /إعادة تعيين/.test(m.subject)).length <= 3);
  await c.close();
});

test("signup floods are throttled", async () => {
  const c = await start(app);
  const codes = [];
  for (let i = 0; i < 7; i++) codes.push((await c.post("/signup", { form: { userName: `user${i}`, email: `u${i}@example.com`, password: "Zebra-Quartz-Lantern-42" } })).status);
  assert.equal(codes.filter((x) => x === 429).length, 2);
  await c.close();
});

test("the health check and static files are never rate limited", async () => {
  const c = await start(app);
  for (let i = 0; i < 40; i++) assert.notEqual((await c.get("/healthz")).status, 429);
  for (let i = 0; i < 40; i++) assert.equal((await c.get("/styles/build.css")).status, 200);
  await c.close();
});
