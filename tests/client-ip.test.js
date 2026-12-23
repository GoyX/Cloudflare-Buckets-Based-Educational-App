// The visitor's address feeds IP blocks, per-IP limits and the sign-in history. In production every
// visitor used to be recorded as one of the host's internal addresses (10.x), so blocking "one" IP
// could block everybody.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const { loadConfig } = require("../src/config");

const base = {
  NODE_ENV: "test", BASE_URL: "http://localhost", MONGO_URI: "mongodb://fake/test",
  PRIVATE_KEY: "test-private-key-test-private-key-test-private-key-0123456789",
  R2_ACCOUNT_ID: "a", R2_ACCESS_KEY_ID: "k", R2_SECRET_ACCESS_KEY: "s", R2_BUCKET: "b", RESEND_API_KEY: "re_test",
};
const ipSeen = async (forwarded, TRUST_PROXY) => {
  const app = express();
  app.set("trust proxy", loadConfig({ ...base, ...(TRUST_PROXY ? { TRUST_PROXY } : {}) }).trustProxy);
  app.get("/", (req, res) => res.send(req.ip));
  const server = await new Promise((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
  try {
    return await (await fetch(`http://127.0.0.1:${server.address().port}/`, { headers: forwarded ? { "x-forwarded-for": forwarded } : {} })).text();
  } finally { server.closeAllConnections(); server.close(); }
};

test("visitor address: found behind Cloudflare and the host's internal proxies", async () => {
  assert.equal(await ipSeen("203.0.113.9, 172.71.10.5, 10.29.118.224"), "203.0.113.9");
  assert.equal(await ipSeen("2001:db8::7, 2606:4700:10::1, 10.29.14.56"), "2001:db8::7");
  assert.equal(await ipSeen("203.0.113.9, 10.29.118.224"), "203.0.113.9", "also without Cloudflare in between");
});

test("visitor address: a made-up entry sent by the visitor is not believed", async () => {
  assert.equal(await ipSeen("1.2.3.4, 203.0.113.9, 172.71.10.5, 10.29.118.224"), "203.0.113.9");
});

test("visitor address: TRUST_PROXY still accepts an explicit number of hops", async () => {
  assert.equal(await ipSeen("203.0.113.9, 198.51.100.4", "1"), "198.51.100.4");
  assert.equal(await ipSeen("203.0.113.9, 172.71.10.5, 10.29.118.224", "auto"), "203.0.113.9");
});
