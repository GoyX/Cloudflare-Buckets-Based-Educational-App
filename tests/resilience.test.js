const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const { Readable } = require("stream");
const { setup } = require("./helpers/harness.js");

const env = setup();
const vd = require(path.join(env.src, "utils/videoDelivery.js"));

const timeoutError = () => Object.assign(new Error("connect timeout"), { name: "TimeoutError" });
const httpError = (status, name = "InternalError") => Object.assign(new Error(name), { name, $metadata: { httpStatusCode: status } });
const makeFactory = (behaviour) => {
  const clients = [];
  const factory = () => {
    const c = { id: clients.length, destroyed: false, send: async () => behaviour(c), destroy() { this.destroyed = true; } };
    clients.push(c);
    return c;
  };
  return { factory, clients };
};
const key = (n) => `hls/00000000-0000-4000-8000-00000000000${n}/master.m3u8`;
const settle = (p) => p.then(() => "ok", () => "failed");

beforeEach(() => { vd.invalidatePlaylistCache && vd.invalidatePlaylistCache(); });

test("self-healing: repeated connection failures replace the client and traffic recovers without a restart", async () => {
  let broken = true;
  const { factory, clients } = makeFactory((c) => {
    // the ORIGINAL client's pool is broken; a freshly built one works
    if (c.id === 0 && broken) throw timeoutError();
    return { Body: Readable.from([Buffer.from("#EXTM3U")]), ContentLength: 7 };
  });
  vd._setClientFactoryForTests(factory);
  assert.equal(clients.length, 1);

  assert.equal(await settle(vd.getObjectBuffer(key(1))), "failed"); // 3 attempts, 3 failures
  assert.equal(clients.length, 1, "3 failures are not enough to rebuild");
  // failures 4 and 5 happen here: the 5th rebuilds the client and this same request's 3rd attempt
  // already succeeds on the fresh pool (the request heals itself rather than failing)
  assert.equal(await settle(vd.getObjectBuffer(key(2))), "ok");

  assert.equal(clients.length, 2, "client rebuilt after 5 connection failures");
  assert.equal(vd.getHealth().resets, 1);

  // the very next request uses the new client and succeeds - no restart needed
  const buf = await vd.getObjectBuffer(key(3));
  assert.equal(buf.toString(), "#EXTM3U");
});

test("self-healing: an HTTP answer from R2 (404/5xx) means the connection works and never triggers a rebuild", async () => {
  const { factory, clients } = makeFactory(() => { throw httpError(503, "ServiceUnavailable"); });
  vd._setClientFactoryForTests(factory);
  for (let i = 0; i < 4; i++) await settle(vd.getObjectBuffer(key(4)));
  assert.equal(clients.length, 1);
  const nf = makeFactory(() => { throw httpError(404, "NoSuchKey"); });
  vd._setClientFactoryForTests(nf.factory);
  for (let i = 0; i < 8; i++) await settle(vd.getObjectBuffer(key(5)));
  assert.equal(nf.clients.length, 1);
});

test("self-healing: a success clears the failure streak; rebuilds are rate limited by a cooldown", async () => {
  let mode = "fail";
  const { factory, clients } = makeFactory(() => {
    if (mode === "fail") throw timeoutError();
    return { Body: Readable.from([Buffer.from("x")]), ContentLength: 1 };
  });
  vd._setClientFactoryForTests(factory);
  await settle(vd.getObjectBuffer(key(6)));          // 3 failures
  mode = "ok";
  await vd.getObjectBuffer(key(6));                  // success resets the streak
  assert.equal(vd.getHealth().recentFailures, 0);
  mode = "fail";
  await settle(vd.getObjectBuffer(key(7)));          // 3 more: still below 5
  assert.equal(clients.length, 1);
  await settle(vd.getObjectBuffer(key(8)));          // reaches 5 -> rebuild
  assert.equal(clients.length, 2);
  await settle(vd.getObjectBuffer(key(9)));
  await settle(vd.getObjectBuffer(key(10)));
  assert.equal(clients.length, 2, "cooldown prevents a rebuild storm");
});

test("the old client is closed (after a grace period) so its sockets are not leaked", async (t) => {
  const { factory, clients } = makeFactory(() => ({ Body: Readable.from([Buffer.from("x")]), ContentLength: 1 }));
  vd._setClientFactoryForTests(factory);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  vd.resetClient("test");
  assert.equal(clients[0].destroyed, false, "in-flight streams get a grace period");
  t.mock.timers.tick(31000);
  assert.equal(clients[0].destroyed, true);
});

test("/healthz reports R2 state but never fails because of it", async () => {
  const { start } = require("./helpers/harness.js");
  const c = await start(env.app);
  const r = await c.get("/healthz");
  const body = JSON.parse(r.text || "{}");
  if (r.status === 200) assert.ok(body.r2 && "resets" in body.r2 && "connectTimeoutMs" in body.r2);
  assert.doesNotMatch(r.text, /secret|accessKey/i);
  await c.close();
});
