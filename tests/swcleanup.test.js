const { test } = require("node:test");
const assert = require("node:assert/strict");
const { setup, start } = require("./helpers/harness.js");
const env = setup();

test("/sw.js is a self-removing worker (cleans up leftovers from earlier test builds) and is never cached", async () => {
  const c = await start(env.app);
  const r = await c.get("/sw.js");
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("cache-control"), "no-store");
  assert.match(r.headers.get("content-type"), /javascript/);
  assert.match(r.text, /registration\.unregister\(\)/);
  assert.match(r.text, /caches\.delete/);
  assert.doesNotMatch(r.text, /addEventListener\("fetch"/, "must never intercept requests");
  await c.close();
});

test("template source and the SMTP probe are not reachable (regression: stale src/public/views copy)", async () => {
  const fs = require("fs"), path = require("path");
  assert.equal(fs.existsSync(path.join(env.src, "public", "views")), false, "no templates inside the static root");
  assert.equal(fs.existsSync(path.join(env.src, "routes", "smtp-test.route.js")), false);
  const c = await start(env.app);
  for (const p of ["/views/login.ejs", "/views/addCourse.ejs", "/views/partials/header.ejs", "/smtp-test"]) {
    assert.equal((await c.get(p)).status, 404, p);
  }
  await c.close();
});
