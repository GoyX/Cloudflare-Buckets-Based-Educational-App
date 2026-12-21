const { test, before } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const sharp = require("sharp");
const bcrypt = require("bcrypt");
const { setup, start } = require("./helpers/harness.js");

const env = setup();
const { models, uploadDir } = env;
let app;
before(() => { app = env.app; });
const png = (w = 2000, h = 1200) => sharp({ create: { width: w, height: h, channels: 3, background: { r: 200, g: 30, b: 30 } } }).png().toBuffer();
const files = () => fs.readdirSync(uploadDir);

test("thumbnail pipeline: real images become small WebP variants; fakes are rejected", async () => {
  const { saveThumbnail, deleteThumbnail } = require(path.join(env.src, "utils/storageEngine.js"));
  const original = await png();
  const name = await saveThumbnail({ buffer: original }, "t");
  assert.match(name, /^[a-f0-9]{32}\.webp$/);
  const full = await sharp(path.join(uploadDir, name)).metadata();
  const small = await sharp(path.join(uploadDir, name.replace(".webp", "-480.webp"))).metadata();
  assert.equal(full.format, "webp"); assert.equal(full.width, 1280); assert.equal(small.width, 480);
  assert.ok(fs.statSync(path.join(uploadDir, name)).size < original.length, "smaller than the upload");
  await assert.rejects(saveThumbnail({ buffer: Buffer.from("<script>alert(1)</script>") }, "t"), /ليس صورة/);
  await assert.rejects(saveThumbnail({ buffer: Buffer.from("GIF89a-not-really") }, "t"));
  await deleteThumbnail(name);
  assert.deepEqual(files(), []);
  await deleteThumbnail("../../etc/passwd"); // ignored: not a generated name
});

test("EXIF/GPS metadata is stripped from stored thumbnails", async () => {
  const { saveThumbnail } = require(path.join(env.src, "utils/storageEngine.js"));
  const withExif = await sharp({ create: { width: 800, height: 600, channels: 3, background: "#123" } }).withExif({ IFD0: { Copyright: "SECRET-OWNER" } }).jpeg().toBuffer();
  assert.ok((await sharp(withExif).metadata()).exif, "fixture has EXIF");
  const name = await saveThumbnail({ buffer: withExif }, "t");
  assert.equal((await sharp(path.join(uploadDir, name)).metadata()).exif, undefined);
  assert.doesNotMatch(fs.readFileSync(path.join(uploadDir, name)).toString("latin1"), /SECRET-OWNER/);
});

test("decompression bomb (pixel flood) is rejected before decoding", async () => {
  const { saveThumbnail } = require(path.join(env.src, "utils/storageEngine.js"));
  const huge = await sharp({ create: { width: 6000, height: 6000, channels: 3, background: "#000" } }).png({ compressionLevel: 9 }).toBuffer();
  await assert.rejects(saveThumbnail({ buffer: huge }, "t"));
});

async function adminClient() {
  const c = await start(app);
  models.User.docs = []; models.SessionGroup.docs = [];
  await models.User.create({ userName: "root", email: "root@example.com", userId: 1, verified: true, admin: true, password: await bcrypt.hash("Some-Long-Passphrase-1", 4) });
  await c.post("/login", { form: { email: "root@example.com", password: "Some-Long-Passphrase-1" } });
  return c;
}
const courseForm = async (c, { thumb, csrf = true, mime = "image/png" } = {}) => {
  const fd = new FormData();
  if (csrf) fd.append("_csrf", await c.csrfToken());
  for (const [k, v] of Object.entries({ title: "Anatomy basics", description: "A long enough description", price: "12", lang: "AR", hours: "3", chapterTitle: "Chapter 1", learnPoint: "one", videoTitle: "V1", videoId: "55555555-5555-4555-8555-555555555555", keyHex: "00112233445566778899aabbccddeeff", durationSeconds: "60", videoChapter: "0", qualitiesJson: JSON.stringify([{ label: "720p", bandwidth: 1000, playlist: "720p/playlist.m3u8" }]) })) fd.append(k, v);
  if (thumb) fd.append("thumbnail", new Blob([thumb], { type: mime }), "t.png");
  return fetch(c.base + "/admin/add-course", { method: "POST", body: fd, headers: { cookie: c.cookieHeader() }, redirect: "manual" });
};

test("add-course end to end: valid upload creates course + optimized files", async () => {
  const c = await adminClient();
  const res = await courseForm(c, { thumb: await png() });
  assert.equal(res.status, 302);
  assert.equal(models.Course.docs.length, 1);
  assert.match(models.Course.docs[0].thumbnail, /\.webp$/);
  assert.equal(files().length >= 2, true);
  assert.equal(models.Course.docs[0].chapters[0].videos[0].videoId, "55555555-5555-4555-8555-555555555555");
  await c.close();
});

test("add-course rejects: missing CSRF, non-image bytes, wrong MIME - and leaves no files behind", async () => {
  const before = files().length;
  const c = await adminClient();
  const count = models.Course.docs.length;
  assert.equal((await courseForm(c, { thumb: await png(), csrf: false })).status, 403);
  assert.ok([200, 400].includes((await courseForm(c, { thumb: Buffer.from("not an image"), mime: "image/png" })).status), "form re-rendered with an error");
  assert.ok([200, 400].includes((await courseForm(c, { thumb: Buffer.from("x"), mime: "text/html" })).status));
  assert.ok([200, 400].includes((await courseForm(c, {})).status), "thumbnail required");
  assert.equal(models.Course.docs.length, count);
  assert.equal(files().length, before, "validation failures write nothing to disk");
  await c.close();
});

test("oversized upload is refused with 413", async () => {
  const c = await adminClient();
  const res = await courseForm(c, { thumb: Buffer.alloc(5 * 1024 * 1024 + 10, 1) });
  assert.equal(res.status, 413);
  await c.close();
});

test("deleting a course removes its generated thumbnails", async () => {
  const c = await adminClient();
  const res = await courseForm(c, { thumb: await png(400, 300) });
  assert.equal(res.status, 302);
  const doc = models.Course.docs[models.Course.docs.length - 1];
  assert.ok(files().includes(doc.thumbnail));
  const del = await c.post(`/admin/courses/${doc._id}/delete`, { form: {} });
  assert.equal(del.status, 302);
  assert.ok(!files().includes(doc.thumbnail));
  await c.close();
});

test("video upload: presign needs the CSRF header, and the browser script sends it", async () => {
  const c = await adminClient();
  const json = { videoId: "55555555-5555-4555-8555-555555555555", files: ["720p/seg0.ts"] };
  const without = await c.post("/admin/videos/upload-urls", { json, csrf: false });
  assert.equal(without.status, 403);
  const withToken = await c.post("/admin/videos/upload-urls", { json, csrf: false, headers: { "x-csrf-token": await c.csrfToken() } });
  assert.equal(withToken.status, 200);

  // Run the real client helper against a stubbed page, not a copy of it.
  const source = fs.readFileSync(path.join(env.src, "public/js/videoUpload.js"), "utf8");
  const document = { querySelector: () => ({ content: "tok" }) };
  const headers = new Function("document", `${source}; return presignHeaders();`)(document);
  assert.equal(headers["X-CSRF-Token"], "tok");
  assert.equal((source.match(/headers: presignHeaders\(\)/g) || []).length, 2);
  await c.close();
});
