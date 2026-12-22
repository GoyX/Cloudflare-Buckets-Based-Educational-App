const { test, before } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { Readable } = require("stream");
const sharp = require("sharp");
const { setup, start } = require("./helpers/harness.js");

const env = setup({ THUMBNAIL_STORAGE: "r2" });
const S = (p) => require(path.join(env.src, p));

// In-memory stand-in for the R2 bucket.
const bucket = new Map();
const sent = [];
before(() => {
  S("utils/videoDelivery.js").__setSend(async (cmd) => {
    const kind = cmd.constructor.name;
    const { Key, Body, ContentType, CacheControl } = cmd.input;
    sent.push({ kind, Key, ContentType, CacheControl });
    if (kind === "PutObjectCommand") {
      bucket.set(Key, { body: Buffer.from(Body), type: ContentType });
      return {};
    }
    if (kind === "DeleteObjectCommand") {
      bucket.delete(Key);
      return {};
    }
    if (kind === "GetObjectCommand") {
      const hit = bucket.get(Key);
      if (!hit) {
        const e = new Error("nope");
        e.name = "NoSuchKey";
        e.$metadata = { httpStatusCode: 404 };
        throw e;
      }
      return { Body: Readable.from(hit.body), ContentLength: hit.body.length, ContentType: hit.type };
    }
    throw new Error(`unexpected command ${kind}`);
  });
});

const png = () => sharp({ create: { width: 1600, height: 900, channels: 3, background: "#c33" } }).png().toBuffer();

test("thumbnails (r2 mode): saved to the bucket, never to the local disk", async () => {
  const { saveThumbnail } = S("utils/storageEngine.js");
  const name = await saveThumbnail({ buffer: await png() }, "t");
  assert.match(name, /^[a-f0-9]{32}\.webp$/);
  const small = name.replace(".webp", "-480.webp");
  assert.ok(bucket.has(`thumbs/${name}`) && bucket.has(`thumbs/${small}`));
  const put = sent.find((s) => s.kind === "PutObjectCommand");
  assert.equal(put.ContentType, "image/webp");
  assert.match(put.CacheControl, /immutable/);
  assert.deepEqual(fs.readdirSync(env.uploadDir), [], "nothing written to the ephemeral disk");
});

test("thumbnails (r2 mode): /uploads/<name> streams from R2 to anyone, with long cache headers", async () => {
  const { saveThumbnail } = S("utils/storageEngine.js");
  const name = await saveThumbnail({ buffer: await png() }, "t");
  const c = await start(env.app);
  const res = await c.get(`/uploads/${name}`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "image/webp");
  assert.match(res.headers.get("cache-control"), /public.*immutable/);
  assert.equal((await c.get(`/uploads/${name.replace(".webp", "-480.webp")}`)).status, 200);
  await c.close();
});

test("thumbnails (r2 mode): malformed names are 404 and never reach R2", async () => {
  const c = await start(env.app);
  const before = sent.length;
  assert.equal((await c.get("/uploads/..%2F..%2Fetc%2Fpasswd")).status, 404);
  assert.equal((await c.get("/uploads/x.webp")).status, 404);
  assert.equal((await c.get("/uploads/x.jpg")).status, 404);
  assert.equal(sent.length, before);
  await c.close();
});

test("a cover that no longer exists shows the built-in one, including the old jpg names", async () => {
  const c = await start(env.app);
  const before = sent.length;
  for (const name of [`${"a".repeat(32)}.webp`, `${"b".repeat(32)}-480.webp`, "86668193b3c428b0497a242e579d3664.jpg", "c60ded0026abac705df3950b8c48fbcd.png"]) {
    const res = await c.get(`/uploads/${name}`);
    assert.equal(res.status, 200, name);
    assert.match(res.headers.get("content-type"), /image\/svg\+xml/, name);
    assert.doesNotMatch(res.headers.get("cache-control"), /immutable/, name);
  }
  assert.equal(sent.length - before, 2, "only webp names can be in R2");
  assert.equal((await c.get("/images/course-cover.svg")).status, 200);
  const { coverSrc } = S("utils/storageEngine.js");
  assert.equal(coverSrc(undefined), "/images/course-cover.svg");
  assert.equal(coverSrc("abc.webp"), "/uploads/abc.webp");
  await c.close();
});

test("thumbnails (r2 mode): deleting a course removes both variants from the bucket", async () => {
  const { saveThumbnail, deleteThumbnail } = S("utils/storageEngine.js");
  const name = await saveThumbnail({ buffer: await png() }, "t");
  await deleteThumbnail(name);
  assert.ok(!bucket.has(`thumbs/${name}`) && !bucket.has(`thumbs/${name.replace(".webp", "-480.webp")}`));
  await deleteThumbnail("../../etc/passwd"); // ignored: not a generated name
});
