/** The nightly copy: made by the running app, unreadable without the key, and really put back into an empty database. */
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const path = require("node:path");
const { startWorld, envFor } = require("../local/world.js");
const { USERS } = require("../local/seed.js");
const { MongoClient } = require("../../web/node_modules/mongodb");

const which = process.env.CONTRACT_APP;
const skip = which === "express" && "only in the new app";
const OLD = "an old closed ticket";
let world, target, base;
// Not waited for in a blocking way: the storage it reads from is served by this very process.
const restore = (args, extra = {}) => new Promise((resolve) => {
  const child = spawn("npm", ["run", "--silent", "restore", "--", ...args], { cwd: path.join(__dirname, "../../web"), env: { ...process.env, ...envFor(world, 1), RESTORE_TO: target, ...extra } });
  const said = { stdout: "", stderr: "" };
  for (const name of ["stdout", "stderr"]) child[name].on("data", (text) => (said[name] += text));
  child.on("close", (status) => resolve({ status, ...said }));
});
before(async () => {
  if (skip) return;
  world = await startWorld({ withVideo: false });
  target = world.mongoUri.replace("/ohs-local", "/ohs-restored");
  const client = await new MongoClient(world.mongoUri).connect();
  await client.db().collection("supporttickets").insertOne({ _id: OLD, status: "resolved", resolvedAt: new Date(Date.now() - 200 * 86_400_000), createdAt: new Date(0) });
  await client.close();
  await world.start(which);
  for (let i = 0; i < 300 && !base; i++) {
    base = [...world.s3.objects.keys()].find((key) => /^files\/backups\/.*\/done$/.test(key))?.slice("files/".length, -"/done".length);
    await new Promise((r) => setTimeout(r, 100));
  }
}, { timeout: 90_000 });
after(() => world?.stop());

test("a copy is made by itself, and nothing in it can be read without the key", { skip }, async () => {
  assert.ok(base, "no copy was made");
  const part = world.s3.objects.get(`files/${base}/0`).body;
  for (const word of [USERS.student.email, "sessiongroups", "chapters"]) assert.equal(part.includes(word), false);
  const wrong = await restore(["latest"], { PRIVATE_KEY: "another-key-another-key-another-key-0123456789" });
  assert.notEqual(wrong.status, 0);
});
test("it is put back exactly, and only into an empty database", { skip }, async () => {
  const checked = await restore(["latest"]);
  assert.match(checked.stdout, /checked, nothing written/, checked.stderr);
  const client = await new MongoClient(world.mongoUri).connect();
  try {
    assert.equal((await client.db("ohs-restored").listCollections().toArray()).length, 0);
    const done = await restore(["latest", "--write"]);
    assert.match(done.stdout, /restored/, done.stderr);
    let documents = 0;
    for (const { name } of await client.db("ohs-restored").listCollections().toArray()) {
      if (["ratelimits", "sessiongroups", "supporttickets"].includes(name)) continue; // these go on changing in the running app
      const all = async (db) => (await client.db(db).collection(name).find({}, { raw: true }).sort({ _id: 1 }).toArray()).map((row) => Buffer.from(row).toString("base64"));
      const [then, now] = [await all("ohs-restored"), await all("ohs-local")];
      assert.deepEqual(then, now, name);
      documents += then.length;
    }
    assert.ok(documents > 100, `${documents} documents`);
    const rules = async (db) => (await client.db(db).collection("users").indexes()).map(({ key, name, unique }) => ({ key, name, unique })).sort((a, b) => a.name.localeCompare(b.name));
    assert.ok((await rules("ohs-restored")).some((index) => index.unique && index.key.email), "one account per address");
    assert.deepEqual(await rules("ohs-restored"), await rules("ohs-local"));
    // What housekeeping deletes is in the copy: it was made first.
    assert.ok(await client.db("ohs-restored").collection("supporttickets").findOne({ _id: OLD }));
    for (let i = 0; i < 100 && await client.db().collection("supporttickets").findOne({ _id: OLD }); i++) await new Promise((r) => setTimeout(r, 100));
    assert.equal(await client.db().collection("supporttickets").findOne({ _id: OLD }), null);
    const again = await restore(["latest", "--write"]);
    assert.notEqual(again.status, 0);
    assert.match(again.stderr, /empty database/);
  } finally {
    await client.close();
  }
});
