/**
 * How the new app gives out a video: lists and key locked for one player, pieces from the storage, an end to collecting,
 * and the number over the picture as the super admin wants it. The Express app has none of this. See contract.js.
 */
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const zlib = require("zlib");
const { startWorld } = require("../local/world.js");
const { uuidOf, idOf } = require("../local/seed.js");
const { createClient } = require("./client.js");

const APP = process.env.CONTRACT_APP || "express";
const only = { skip: APP === "express" };
let world, base;
const signedIn = async (who, at = base) => { const c = createClient(at); await c.signIn(who); return c; };
before(async () => { if (only.skip) return; world = await startWorld(); base = await world.start(APP); }, { timeout: 90_000 });
after(() => world?.stop());

const keyPair = () => { const pair = crypto.createECDH("prime256v1"); pair.generateKeys(); return { pair, header: { "x-video-key": pair.getPublicKey("base64url") } }; };
const opened = ({ pair }, videoId, bytes, what) => {
  const lock = Buffer.from(crypto.hkdfSync("sha256", pair.computeSecret(bytes.subarray(0, 65)), "", `ohs-video-${what} ${videoId}`, 32));
  const box = crypto.createDecipheriv("aes-256-gcm", lock, bytes.subarray(65, 77)).setAuthTag(bytes.subarray(-16));
  const plain = Buffer.concat([box.update(bytes.subarray(77, -16)), box.final()]);
  return what === "list" ? zlib.gunzipSync(plain).toString() : plain;
};
const mine = uuidOf("video-accounting-0-0");
const other = uuidOf("video-anatomy-0-0");

test("our player gets lists and key locked for it alone, and reads the pieces from the storage", only, async () => {
  const c = await signedIn("student");
  const me = keyPair();
  const take = async (address, what) => {
    const answer = await c.get(address, me.header);
    assert.equal(answer.status, 200, address);
    assert.match(answer.headers.get("cache-control"), /no-store/);
    // Nothing an extension could recognise a video by.
    assert.equal(answer.headers.get("content-type"), "application/octet-stream");
    assert.equal(answer.bytes.includes("EXTM3U"), false);
    assert.throws(() => opened(keyPair(), mine, answer.bytes, what), "nobody else can open it");
    return opened(me, mine, answer.bytes, what);
  };
  assert.match(await take(`/stream/${mine}/list`, "list"), new RegExp(`#EXT-X-STREAM-INF[^\n]*\n/stream/${mine}/480p/playlist\.m3u8`));
  const list = await take(`/stream/${mine}/480p/list`, "list");
  const pieces = list.split("\n").filter((line) => line && !line.startsWith("#"));
  assert.ok(pieces.length > 1);
  for (const piece of pieces) { assert.ok(piece.startsWith(`${world.s3.url}/files/hls/${mine}/480p/`), piece.slice(0, 80)); assert.match(piece, /X-Amz-Expires=21600&.*response-content-type=application%2Foctet-stream&X-Amz-Signature=[0-9a-f]{64}$/); }
  const address = list.match(/URI="([^"]+)"/)[1];
  assert.equal(address, `/stream/${mine}/key`);
  const key = await take(address, "key");
  const iv = list.match(/IV=0x([0-9a-f]+)/i);
  const segment = Buffer.from(await (await fetch(pieces[0])).arrayBuffer());
  const decipher = crypto.createDecipheriv("aes-128-cbc", key, iv ? Buffer.from(iv[1], "hex") : Buffer.alloc(16));
  assert.equal(Buffer.concat([decipher.update(segment), decipher.final()])[0], 0x47);
});
test("without the player there is no list and no key; for another course and for strangers neither", only, async () => {
  const c = await signedIn("student");
  const { header } = keyPair();
  assert.equal((await c.get(`/stream/${mine}/key`)).status, 403);
  assert.equal((await c.get(`/stream/${mine}/key`, { "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 16_7 like Mac OS X)", "sec-ch-ua": '"Chromium";v="143"' })).status, 403, "a Chrome that calls itself an iPhone");
  for (const what of ["key", "list", "480p/list"]) {
    for (const wrong of ["x", `B${"A".repeat(86)}`]) assert.equal((await c.get(`/stream/${mine}/${what}`, { "x-video-key": wrong })).status, 400, what);
    assert.equal((await c.get(`/stream/${other}/${what}`, header)).status, 403, what);
    assert.equal((await createClient(base).get(`/stream/${mine}/${what}`, header)).status, 401, what);
  }
  assert.equal((await c.get(`/stream/${mine}/list`)).status, 400);
  assert.equal((await c.get(`/stream/${mine}/1080p/list`, header)).status, 404);
});
test("a program that collects one lecture after another is stopped; watching the same ones again is not", only, async () => {
  const c = await signedIn("student", await world.start(APP, { VIDEO_PER_HOUR: "2", VIDEO_DIRECT: "off" }));
  const take = async (id) => (await c.get(`/stream/${uuidOf(`video-accounting-${id}`)}/key`, keyPair().header)).status;
  assert.deepEqual([await take("0-0"), await take("1-0"), await take("1-1"), await take("0-0"), await take("1-0")], [200, 200, 429, 200, 200]);
  const me = keyPair();
  assert.match(opened(me, mine, (await c.get(`/stream/${mine}/480p/list`, me.header)).bytes, "list"), /^\/stream\//m, "and the direct way can be switched off");
});

const look = { on: "on", guard: "on", show: "time", text: "OHS", colour: "own", tint: "#12ab9f", opacity: "55", size: "22", weight: "700", angle: "-20", copies: "2", place: "corners", motion: "zoom", speed: "1.5", rhythm: "sometimes", every: "30", stay: "6", uneven: "on" };
test("a super admin decides how the number over the videos looks and moves; nonsense is refused, others may not", only, async () => {
  const boss = await signedIn("super");
  const student = await signedIn("student");
  const lecture = `/watch/${idOf("course-accounting")}/${idOf("lecture-accounting-0-0")}`;
  const seen = async () => (await student.get(lecture)).text.replaceAll("\\", "");
  const save = async (values) => boss.submit("/admin/settings", "opacity", values);
  assert.match(await seen(), /"mark":\{"number":"\d+","look":\{[^}]*"opacity":30/);
  for (const wrong of [{ opacity: "0" }, { size: "9999" }, { size: "x" }, { tint: "red;background:url(//x.test)" }, { stay: "30" }, { show: "text", text: "" }, { text: "x".repeat(41) }]) assert.match((await save({ ...look, ...wrong })).text, /role="alert"/, JSON.stringify(wrong));
  assert.match(await seen(), /"opacity":30/, "nothing of it was kept");
  assert.doesNotMatch((await save(look)).text ?? "", /role="alert"/);
  const now = await seen();
  for (const part of ['"opacity":55', '"tint":"#12ab9f"', '"motion":"zoom"', '"every":30', '"stay":6', '"uneven":true', '"copies":2', '"text":"OHS"']) assert.ok(now.includes(part), part);
  const { on, guard, ...off } = look;
  await save({ ...off, on: [], guard: [] });
  assert.match(await seen(), /"mark":null,"guard":false/);
  await save({ ...look, show: "number", text: "" });
  assert.equal((await (await signedIn("admin")).get("/admin/settings")).location, "/dashboard");
});
