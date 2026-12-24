/**
 * What the app must keep doing, checked from outside over HTTP. The same file runs against today's Express
 * app and the new one:   npm run test:contract            (Express)
 *                        npm run test:contract -- next    (the new app on Node, once built)
 *                        npm run test:contract -- worker  (the new app on Cloudflare Workers, once built)
 * Needs mongod (or MONGOD=/path) and ffmpeg.
 */
const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const mongoose = require("mongoose");
const { startWorld } = require("../local/world.js");
const { USERS, PASSWORD, idOf, uuidOf } = require("../local/seed.js");
const { createClient } = require("./client.js");
const { survey } = require("./record.js");
const expected = require("./access.json");
const changes = require("./access-changes.json");

const APP = process.env.CONTRACT_APP || "express";
const NEW = APP !== "express"; // the new app, on Node ("next") or on Cloudflare Workers ("worker")
let world, base, db;
const client = () => createClient(base);
const signedIn = async (who, password) => { const c = client(); await c.signIn(who, password); return c; };
const visible = (html) => html.replace(/<script[\s\S]*?<\/script>/g, "");
const eventually = async (check, ms = 4000) => {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value || Date.now() > end) return value;
    await new Promise((r) => setTimeout(r, 50));
  }
};

before(async () => {
  world = await startWorld();
  base = await world.start(APP);
  db = (await mongoose.createConnection(world.mongoUri).asPromise()).db;
}, { timeout: 90_000 });
after(async () => { await db?.client.close(); world?.stop(); });
beforeEach(() => { world.mail.messages.length = 0; });

/** The new app may say "go there" with 307 instead of 302, and send an error without a text. For a browser both are the same. */
const alike = (answer) => (NEW ? answer?.replace(/^30[27] /, "302 ").replace(/^(4\d\d) (-|text\/plain)$/, "$1 -") : answer);

test("every address gives every kind of account the answer it gives today", async () => {
  const got = await survey(base);
  const wrong = [];
  for (const [name, groups] of Object.entries(expected)) {
    const rules = NEW && changes[name] ? changes[name].now : groups;
    for (const [who, answer] of Object.entries(rules)) {
      for (const account of who === "everyone" ? Object.keys(got[name]) : who.split(" ")) if (alike(got[name][account]) !== alike(answer)) wrong.push(`${name} as ${account}: expected ${answer}, got ${got[name][account]}`);
    }
  }
  assert.deepEqual(wrong, []);
});

test("signing in: same answer for a wrong password and an unknown address, and the cookie is safe", async () => {
  const wrong = await client().signIn("student", "not-the-password");
  const unknown = await client().signIn("nobody@example.test", "not-the-password");
  for (const res of [wrong, unknown]) assert.match(res.text, /البريد الالكتروني أو كلمة المرور خاطئة/);
  const c = client();
  const res = await c.signIn("student");
  assert.equal(res.location, "/");
  const cookie = res.headers.getSetCookie().find((line) => line.startsWith("toJtkn="));
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /SameSite=lax/i);
  const [head, body] = c.jar.get("toJtkn").split(".").map((part) => { try { return JSON.parse(Buffer.from(part, "base64url")); } catch { return null; } });
  assert.equal(head.alg, "HS256");
  assert.deepEqual(Object.keys(body).sort(), ["admin", "data", "exp", "iat", "sessionId"]);
  assert.equal(body.exp - body.iat, 7 * 24 * 3600);
});

test("unverified and stopped accounts are told why, but only with the right password", async () => {
  assert.match((await client().signIn("unverified")).text, /يجب تأكيد البريد/);
  assert.match((await client().signIn("stopped")).text, /هذا الحساب موقوف/);
  assert.match((await client().signIn("stopped", "wrong-password")).text, /خاطئة/);
});

test("one device: a second sign-in ends the first, except for admins", async () => {
  const first = await signedIn("student");
  await signedIn("student");
  assert.equal((await first.get("/profile")).location, "/login");
  const admin = await signedIn("admin");
  await signedIn("admin");
  assert.equal((await admin.get("/profile")).status, 200);
});

test("a cookie made with another key, or for an ended session, opens nothing", async () => {
  const c = await signedIn("student");
  const [head, body] = c.jar.get("toJtkn").split(".");
  const forged = client();
  forged.jar.set("toJtkn", `${head}.${body}.${crypto.createHmac("sha256", "another-key").update(`${head}.${body}`).digest("base64url")}`);
  assert.equal((await forged.get("/profile")).location, "/login");
  const copy = client();
  copy.jar.set("toJtkn", c.jar.get("toJtkn"));
  assert.equal((await copy.get("/profile")).status, 200);
  await c.submit("/profile", NEW ? "logout" : "_csrf", {});
  assert.equal((await copy.get("/profile")).location, "/login");
});

test("new account: sign up, follow the e-mailed link once, sign in", async () => {
  const email = "brand-new@example.test";
  const password = "river-stone-7731";
  const res = await client().submit("/signup", "userName", { userName: "حساب جديد", email, password });
  assert.match(res.text, /تم تسجيل الحساب/);
  const link = await eventually(() => world.mail.messages.flatMap((m) => m.text.match(/\/verify\/\S+/) || [])[0]);
  assert.match((await client().signIn(email, password)).text, /يجب تأكيد البريد/);
  assert.match((await client().get(link)).text, /تم توثيق الحساب بنجاح/);
  assert.match((await client().get(link)).text, /موثق بالفعل/);
  assert.equal((await client().signIn(email, password)).location, "/");
  const user = await db.collection("users").findOne({ email });
  assert.match(user.password, /^\$2[aby]\$12\$/);
  assert.ok(user.userId >= 100000 && user.userId <= 999999);
  assert.match((await client().submit("/signup", "userName", { userName: "آخر", email, password })).text, /مسجل بالفعل/);
});

test("forgotten password: same answer for everyone; the link works once and signs out every device", async () => {
  const known = await client().submit("/forgot-password", "email", { email: USERS.finished.email });
  const unknown = await client().submit("/forgot-password", "email", { email: "nobody@example.test" });
  for (const res of [known, unknown]) assert.match(res.text, /إذا كان البريد مسجلاً/);
  const link = await eventually(() => world.mail.messages.flatMap((m) => m.text.match(/\/reset-password\/\S+/) || [])[0]);
  const old = await signedIn("finished");
  assert.match((await client().submit(link, "password", { password: "short" })).text, /8 أحرف/);
  const fresh = "green-mountain-2210";
  assert.match((await client().submit(link, "password", { password: fresh, confirmPassword: fresh })).text, /تم إعادة تعيين كلمة المرور/);
  assert.equal((await old.get("/profile")).location, "/login");
  assert.match((await client().get(link)).text, /انتهت صلاحية الجلسة/);
  assert.equal((await client().signIn("finished", fresh)).location, "/");
});

test("changing the password needs the old one and keeps this device signed in", async () => {
  const c = await signedIn("fresh");
  assert.match((await c.submit("/change-password", "oldPassword", { oldPassword: "wrong-password", newPassword: "blue-window-5512" })).text, /كلمة المرور الحالية غير صحيحة/);
  assert.match((await c.submit("/change-password", "oldPassword", { oldPassword: PASSWORD, newPassword: "blue-window-5512" })).text, /تم تغيير كلمة المرور بنجاح/);
  assert.equal((await c.get("/profile")).status, 200);
  assert.match((await client().signIn("fresh")).text, /خاطئة/);
});

test("forms sent by another site are refused", async () => {
  const c = await signedIn("student");
  const headers = { origin: "https://evil.example", "sec-fetch-site": "cross-site", "content-type": "application/x-www-form-urlencoded" };
  for (const url of ["/logout", "/notifications/read-all"]) assert.ok((await c.request("POST", url, { headers, body: "a=1" })).status >= 400, url);
  assert.equal((await c.get("/profile")).status, 200);
});

test("files: locked ones are shown without an address, hidden ones not at all, and others never see any", async () => {
  const student = await signedIn("student");
  const lecture = `/watch/${idOf("course-accounting")}/${idOf("lecture-accounting-0-0")}`;
  const html = visible((await student.get(lecture)).text);
  const id = (name) => String(idOf(`file-${name}`));
  assert.ok(html.includes(id("خطة الدورة")) && html.includes(id("تمارين المحاضرة 1")));
  assert.ok(html.includes("حلول التمارين"));
  const all = (await student.get(lecture)).text;
  for (const hidden of [id("حلول التمارين"), id("مسودة غير منشورة"), "مسودة غير منشورة"]) assert.ok(!all.includes(hidden), hidden);
  for (const c of [client(), student]) {
    const other = (await c.get(`/course/${idOf("course-anatomy")}`)).text;
    assert.ok(!other.includes("أطلس العظام") && !other.includes(id("أطلس العظام")));
  }
});

test("files download whole or in pieces, with a safe name and no shared caching", async () => {
  const c = await signedIn("student");
  const url = `/documents/${idOf("file-خطة الدورة")}/content`;
  const whole = await c.get(url);
  assert.equal(Number(whole.headers.get("content-length")), whole.bytes.length);
  assert.match(whole.headers.get("content-disposition"), /filename\*=UTF-8''/);
  assert.match(whole.headers.get("cache-control"), /private|no-store/);
  assert.equal(whole.headers.get("x-content-type-options"), "nosniff");
  const piece = await c.get(url, { range: "bytes=5-9" });
  assert.equal(piece.status, 206);
  assert.equal(piece.headers.get("content-range"), `bytes 5-9/${whole.bytes.length}`);
  assert.deepEqual(piece.bytes, whole.bytes.subarray(5, 10));
  assert.equal((await c.get(url, { range: "bytes=999999-" })).status, 416);
});

/** Plays video by itself, without our player, so it is the one kind of device that gets a plain key. */
const OLD_IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 16_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1";
test("video: the playlist leads to a key and pieces that decrypt to real video", async () => {
  const c = await signedIn("student");
  const master = await c.get(`/stream/${uuidOf("video-accounting-0-0")}/master.m3u8`);
  assert.match(master.text, /#EXT-X-STREAM-INF/);
  const listUrl = new URL(master.text.split("\n").find((line) => line.includes("480p/")), `${base}/stream/${uuidOf("video-accounting-0-0")}/master.m3u8`);
  const list = await c.get(listUrl.href);
  const key = await c.get(new URL(list.text.match(/URI="([^"]+)"/)[1], listUrl).href, NEW ? { "user-agent": OLD_IPHONE } : {});
  assert.equal(key.bytes.length, 16);
  assert.match(key.headers.get("cache-control"), /no-store/);
  const segment = await c.get(new URL(list.text.split("\n").find((line) => line && !line.startsWith("#")), listUrl).href);
  const iv = list.text.match(/IV=0x([0-9a-f]+)/i);
  const decipher = crypto.createDecipheriv("aes-128-cbc", key.bytes, iv ? Buffer.from(iv[1], "hex") : Buffer.alloc(16));
  const plain = Buffer.concat([decipher.update(segment.bytes), decipher.final()]);
  assert.equal(plain[0], 0x47);
  assert.equal(plain[188], 0x47);
  assert.match(segment.headers.get("cache-control"), /private/);
});

const keyPair = () => { const pair = crypto.createECDH("prime256v1"); pair.generateKeys(); return pair; };
const unlocked = (pair, videoId, bytes) => {
  const lock = Buffer.from(crypto.hkdfSync("sha256", pair.computeSecret(bytes.subarray(0, 65)), "", `ohs-video-key ${videoId}`, 32));
  const box = crypto.createDecipheriv("aes-256-gcm", lock, bytes.subarray(65, 77)).setAuthTag(bytes.subarray(-16));
  return Buffer.concat([box.update(bytes.subarray(77, -16)), box.final()]);
};
test("video: our player reads the pieces from the storage, with a key locked for it alone", { skip: !NEW }, async () => {
  const c = await signedIn("student");
  const videoId = uuidOf("video-accounting-0-0");
  const list = await c.get(`/stream/${videoId}/480p/playlist.m3u8`, { "x-video": "direct" });
  assert.match(list.headers.get("cache-control"), /no-store/);
  const pieces = list.text.split("\n").filter((line) => line && !line.startsWith("#"));
  assert.ok(pieces.length > 1);
  for (const piece of pieces) { assert.ok(piece.startsWith(`${world.s3.url}/files/hls/${videoId}/480p/`), piece.slice(0, 80)); assert.match(piece, /X-Amz-Expires=21600&.*X-Amz-Signature=[0-9a-f]{64}$/); }
  const address = list.text.match(/URI="([^"]+)"/)[1];
  assert.equal(address, `/stream/${videoId}/key`);

  const mine = keyPair();
  const key = await c.get(address, { "x-video-key": mine.getPublicKey("base64url") });
  assert.equal(key.status, 200);
  assert.match(key.headers.get("cache-control"), /no-store/);
  const plain = unlocked(mine, videoId, key.bytes);
  assert.throws(() => unlocked(keyPair(), videoId, key.bytes), "nobody else can open it");
  const iv = list.text.match(/IV=0x([0-9a-f]+)/i);
  const segment = Buffer.from(await (await fetch(pieces[0])).arrayBuffer());
  const decipher = crypto.createDecipheriv("aes-128-cbc", plain, iv ? Buffer.from(iv[1], "hex") : Buffer.alloc(16));
  assert.equal(Buffer.concat([decipher.update(segment), decipher.final()])[0], 0x47);

  // Without the player: no key. With nonsense, or for a video of another course: neither.
  assert.equal((await c.get(address)).status, 403);
  assert.equal((await c.get(address, { "x-video-key": "x" })).status, 400);
  assert.equal((await c.get(address, { "x-video-key": `B${"A".repeat(86)}` })).status, 400);
  const other = uuidOf("video-anatomy-0-0");
  assert.equal((await c.get(`/stream/${other}/key`, { "x-video-key": mine.getPublicKey("base64url") })).status, 403);
  assert.equal((await c.get(`/stream/${other}/480p/playlist.m3u8`, { "x-video": "direct" })).status, 403);
  assert.equal((await client().get(`/stream/${videoId}/480p/playlist.m3u8`, { "x-video": "direct" })).status, 401);
});

test("video: a program that collects one lecture after another is stopped; watching the same ones again is not", { skip: !NEW }, async () => {
  const c = createClient(await world.start(APP, { VIDEO_PER_HOUR: "2", VIDEO_DIRECT: "off" }));
  await c.signIn("student");
  const take = async (id) => (await c.get(`/stream/${uuidOf(`video-accounting-${id}`)}/key`, { "x-video-key": keyPair().getPublicKey("base64url") })).status;
  assert.deepEqual([await take("0-0"), await take("1-0"), await take("1-1"), await take("0-0"), await take("1-0")], [200, 200, 429, 200, 200]);
  const list = await c.get(`/stream/${uuidOf("video-accounting-0-0")}/480p/playlist.m3u8`, { "x-video": "direct" });
  assert.match(list.text, /^\/stream\//m, "and the direct way can be switched off");
});

test("watching is recorded: a visit, the seconds, and completion", async () => {
  const c = await signedIn("student");
  const courseId = String(idOf("course-accounting"));
  const lectureId = String(idOf("lecture-accounting-1-0"));
  await c.get(`/watch/${courseId}/${lectureId}`);
  const report = (body) => c.request("POST", "/analytics/watch", { body: JSON.stringify({ courseId, lectureId, duration: 20, ...body }), headers: { "content-type": "application/json", origin: base, "sec-fetch-site": "same-origin", ...(c.csrf ? { "x-csrf-token": c.csrf } : {}) } });
  assert.equal((await report({ start: true, ranges: [[0, 8]] })).status, 204);
  assert.equal((await report({ ranges: [[8, 20]] })).status, 204);
  const row = await eventually(() => db.collection("lectureprogresses").findOne({ userId: idOf("user-student"), lectureId: idOf("lecture-accounting-1-0"), completedAt: { $exists: true } }));
  assert.equal(row.views, 1);
  assert.equal(row.watchSeconds, 20);
});

test("notices: opening one goes to its page, all can be marked read, the count follows", async () => {
  const c = await signedIn("student");
  assert.equal(JSON.parse((await c.get("/notifications/unread-count")).text).count, 2);
  assert.equal((await c.get(`/notifications/${idOf("notice-1")}/open`)).location, `/watch/${idOf("course-accounting")}`);
  assert.equal(await eventually(async () => JSON.parse((await c.get("/notifications/unread-count")).text).count), 1);
  await c.submit("/notifications", NEW ? "readAll" : "_csrf", {});
  assert.equal(JSON.parse((await c.get("/notifications/unread-count")).text).count, 0);
});

test("support: a visitor's message reaches the admins", async () => {
  const res = await client().submit("/support", "message", { page: "login", issue: "cant-login", message: "لا أستطيع الدخول إلى حسابي منذ أمس", guestName: "زائر", guestContact: "@someone" });
  assert.ok([200, 302, 303].includes(res.status));
  const ticket = await eventually(() => db.collection("supporttickets").findOne({ message: /منذ أمس/ }));
  assert.equal(ticket.status, "open");
  assert.equal(ticket.guestContact, "@someone");
  assert.match((await (await signedIn("admin")).get(`/admin/support/${ticket._id}`)).text, /منذ أمس/);
});

test("pages send the protective headers and are never stored by shared caches", async () => {
  const c = await signedIn("student");
  for (const url of ["/", "/profile", `/watch/${idOf("course-accounting")}`]) {
    const { headers } = await c.get(url);
    const csp = headers.get("content-security-policy");
    assert.match(csp, /default-src|script-src/);
    assert.ok(!/script-src[^;]*'unsafe-inline'/.test(csp), "inline scripts must stay refused");
    assert.match(csp, /frame-ancestors 'none'/);
    assert.match(csp, /object-src 'none'/);
    assert.equal(headers.get("x-content-type-options"), "nosniff");
    assert.match(headers.get("cache-control"), /private|no-store/);
    assert.equal(headers.get("x-powered-by"), null);
  }
});

test("a seventh download at the same time has to wait; one that ends makes room", async () => {
  const c = await signedIn("student");
  const like = await db.collection("coursedocuments").findOne({ courseId: idOf("course-accounting"), status: "ready", published: true, locked: false, chapterId: null });
  const body = Buffer.alloc(24 * 1024 * 1024, "slow ");
  world.s3.put("files/documents/large.pdf", body);
  const id = idOf("file-large");
  await db.collection("coursedocuments").insertOne({ ...like, _id: id, title: "large", originalName: "large.pdf", objectKey: "documents/large.pdf", size: body.length, checksum: crypto.createHash("sha256").update(body).digest("hex"), sortOrder: 99 });
  const open = async () => { const stop = new AbortController(); const res = await fetch(`${base}/documents/${id}/content`, { headers: { cookie: [...c.jar].map(([k, v]) => `${k}=${v}`).join("; ") }, signal: stop.signal }); return { status: res.status, stop, res }; }; // `res` is kept: a forgotten answer would be closed by the garbage collector
  try {
    const six = await Promise.all(Array.from({ length: 6 }, open));
    assert.deepEqual(six.map((d) => d.status), [200, 200, 200, 200, 200, 200]);
    assert.equal((await open()).status, 429);
    six[0].stop.abort();
    const next = await eventually(async () => { const d = await open(); if (d.status === 200) return d; d.stop.abort(); return null; });
    assert.ok(next, "room again");
    for (const d of [...six.slice(1), next]) d.stop.abort();
  } finally {
    await db.collection("coursedocuments").deleteOne({ _id: id });
  }
});

test("a finished download frees its place: many small files one after the other", { skip: !NEW }, async () => {
  const c = await signedIn("student");
  const got = {};
  for (let i = 0; i < 40; i++) { const { status } = await c.get(require("./addresses.js")["file: open"]); got[status] = (got[status] ?? 0) + 1; }
  assert.deepEqual(got, { 200: 40 });
});

test("search knows only what its owner may see", { skip: !NEW }, async () => {
  const index = async (c) => { const { text } = await c.get("/search/index"); return { text, ...JSON.parse(text) }; };
  const all = await db.collection("coursedocuments").find().toArray();
  const [guest, fresh, student] = [await index(client()), await index(await signedIn("fresh")), await index(await signedIn("student"))];
  const owned = (await db.collection("users").findOne({ _id: idOf("user-student") })).courses.map(String);
  assert.ok(guest.lectures.length > 10, "titles of lectures are public");
  for (const nobody of [guest, fresh]) assert.deepEqual(nobody.files, [], "files are for owners only");
  assert.ok(student.files.length > 0);
  for (const file of all) {
    const line = student.files.find((f) => f[3] === String(file._id));
    if (!owned.includes(String(file.courseId)) || file.published === false || file.status !== "ready") { assert.ok(!line, file.title); assert.ok(!student.text.includes(String(file._id)), file.title); }
    if (file.locked) assert.ok(!student.text.includes(String(file._id)), "a locked file has no address");
  }
  assert.ok(all.some((f) => f.locked) && all.some((f) => f.published === false), "the data has such files");
  for (const text of [guest.text, fresh.text, student.text]) assert.doesNotMatch(text, /keyHex|objectKey|videoId|@example/);
});

test("today's app names a student's places in the browser the way the new app looks for them", { skip: NEW && "about today's app" }, async () => {
  const c = await signedIn("student");
  const { text } = await c.get(`/watch/${idOf("course-accounting")}/${idOf("lecture-accounting-0-0")}`);
  assert.equal(/data-uk="([0-9a-f]+)"/.exec(text)?.[1], crypto.createHash("sha1").update(USERS.student.email).digest("hex").slice(0, 12)); // as in tests/e2e/student.js
});

test("the new app makes sure of every index of today's app, with the same rules", { skip: !NEW }, async () => {
  const wanted = [];
  const models = path.join(__dirname, "../../src/models");
  for (const file of fs.readdirSync(models)) {
    const model = Object.values({ m: require(path.join(models, file)) }).flatMap((m) => (m?.modelName ? [m] : Object.values(m ?? {}).filter((x) => x?.modelName)));
    for (const m of model) for (const [key, { background, ...rules }] of m.schema.indexes()) wanted.push([m.collection.name, key, rules]);
  }
  assert.ok(wanted.length > 30, `${wanted.length} indexes found in src/models`);
  for (const [name, key, rules] of wanted) {
    const same = (await db.collection(name).indexes()).find((index) => JSON.stringify(index.key) === JSON.stringify(key));
    assert.ok(same, `${name} ${JSON.stringify(key)}`);
    const { v, key: _, name: __, ...now } = same;
    assert.deepEqual(now, rules, `${name} ${JSON.stringify(key)}`);
  }
});

test("www leads to the one address, with the rest of the link", { skip: !NEW }, async () => {
  const { hostname, port } = new URL(await world.start(APP, { BASE_URL: "http://ohs.test" }));
  const res = await new Promise((resolve, reject) => require("node:http").get({ hostname, port, path: "/courses?x=1", headers: { host: "www.ohs.test" } }, resolve).on("error", reject));
  res.resume();
  assert.deepEqual([res.statusCode, res.headers.location], [301, "http://ohs.test/courses?x=1"]);
});

test("viewers who leave in the middle of a video do not stop the app", { skip: !NEW }, async () => {
  const c = await signedIn("student");
  const cookie = [...c.jar].map(([k, v]) => `${k}=${v}`).join("; ");
  const video = `/stream/${uuidOf("video-accounting-0-0")}/`;
  const list = await c.get(`${video}480p/playlist.m3u8`);
  const piece = new URL(list.text.split("\n").find((line) => line && !line.startsWith("#")), `${base}${video}480p/playlist.m3u8`);
  // Some leave before the first byte, some after it. On Render this ended the whole server.
  await Promise.all(Array.from({ length: 60 }, async (_, i) => {
    const stop = new AbortController();
    const asked = fetch(piece, { headers: { cookie }, signal: stop.signal });
    if (i % 2) setTimeout(() => stop.abort(), i % 12); else await asked.then((res) => res.body.getReader().read()).catch(() => {}).finally(() => stop.abort());
    await asked.catch(() => {});
  }));
  assert.equal((await fetch(piece, { headers: { cookie } }).then((res) => res.arrayBuffer().then(() => res))).status, 200);
  assert.equal((await fetch(`${base}/healthz`)).status, 200);
});

test("a course page sends its lectures once: no ids for those who may not open them, little beside the HTML", { skip: !NEW }, async () => {
  const course = await db.collection("courses").findOne({ _id: idOf("course-accounting") });
  const ids = course.chapters.flatMap((chapter) => chapter.videos.map((v) => String(v._id)));
  const guest = await client().get(`/course/${course._id}`);
  for (const chapter of course.chapters) for (const v of chapter.videos) assert.ok(guest.text.includes(v.title), v.title);
  assert.ok(ids.every((id) => !guest.text.includes(id)), "a lecture's id");
  const owner = await (await signedIn("student")).get(`/course/${course._id}`);
  assert.ok(ids.every((id) => owner.text.includes(`/watch/${course._id}/${id}`)));
  assert.equal(owner.text.match(/lesson-num/g).length, ids.length, "each row's markup only once");
});
