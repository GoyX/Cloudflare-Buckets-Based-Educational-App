/**
 * Notification center and Web Push over real HTTP: the real app, fake database,
 * in-memory R2, and a stand-in for the push services (no network).
 */
const { test, beforeEach, after } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const bcrypt = require("bcrypt");
const { setup, start } = require("./helpers/harness.js");
const { createFakeR2 } = require("./helpers/fakeR2.js");
const files = require("./helpers/files.js");

// A long quiet period: idle() is what ends it, so grouping is tested without timing.
process.env.NOTIFY_DELAY_MS = "60000";
// The admin used here is a super admin: diagnostics and course deletion are theirs alone.
const env = setup({ R2_DOCUMENTS_BUCKET: "docs-private", BASE_URL: "https://academy.example", SUPER_ADMIN_EMAILS: "admin@example.com" });
const { models, app } = env;
const S = (p) => require(path.join(env.src, p));

const r2 = createFakeR2();
S("utils/videoDelivery.js").__setSend(r2.send);
const notifications = S("utils/notifications.js");
const webPush = S("utils/webPush.js");
const { ObjectId } = require("mongoose").Types;

let pushed = [];
let pushError = null;
webPush.__setSender(async (subscription, payload, options) => {
  if (pushError) throw Object.assign(new Error("Received unexpected response code"), { statusCode: pushError });
  pushed.push({ endpoint: subscription.endpoint, message: JSON.parse(payload), options });
});

const PASSWORD = "Correct-Horse-Battery-9";
let ids;
let users;
const open = [];
const client = async () => {
  const c = await start(app);
  open.push(c);
  return c;
};
after(async () => Promise.all(open.map((c) => c.close())));

beforeEach(async () => {
  await notifications.idle();
  Object.values(models).forEach((m) => m.reset());
  r2.reset();
  pushed = [];
  pushError = null;
  S("utils/rateLimit.js")._reset();
  S("utils/sessionManager.js").invalidateAllSessions();

  ids = { course: new ObjectId(), chapter: new ObjectId(), lecture: new ObjectId(), lecture2: new ObjectId(), other: new ObjectId() };
  const lecture = (_id, n) => ({ _id, title: `Lecture ${n}`, videoId: `${n}1111111-1111-4111-8111-111111111111`, keyHex: "0".repeat(32), documentsLocked: false, qualities: [] });
  models.Course.docs.push(
    { _id: ids.course, title: "Anatomy <b>basics</b>", description: "d", price: 1, lang: "AR", students: 2, documentsLocked: false, learnPoint: [],
      chapters: [{ _id: ids.chapter, chapTitle: "Chapter 1", documentsLocked: false, videos: [lecture(ids.lecture, 1), lecture(ids.lecture2, 2)] }] },
    { _id: ids.other, title: "Surgery", description: "d", price: 1, lang: "AR", students: 1, documentsLocked: false, learnPoint: [], chapters: [] },
  );
  const password = await bcrypt.hash(PASSWORD, 4);
  const make = (name, extra) => models.User.create({ userName: name, email: `${name}@example.com`, verified: true, password, userId: Math.floor(1e5 + models.User.docs.length), ...extra });
  users = {
    admin: await make("admin", { admin: true, courses: [ids.course] }),
    student: await make("student", { courses: [ids.course] }),
    second: await make("second", { courses: [ids.course] }),
    outsider: await make("outsider", { courses: [ids.other] }),
    unverified: await make("unverified", { courses: [ids.course], verified: false }),
  };
});

const login = async (name) => {
  const c = await client();
  assert.equal((await c.post("/login", { form: { email: `${name}@example.com`, password: PASSWORD } })).status, 302);
  return c;
};
const api = async (c, url, json) => {
  const res = await c.post(url, { json });
  let body = null;
  try { body = JSON.parse(res.text); } catch { /* HTML */ }
  return { status: res.status, body };
};

/** A device: what a browser's PushSubscription.toJSON() gives, with a real key pair. */
const device = (name = "phone", host = "web.push.apple.com") => {
  const ecdh = crypto.createECDH("prime256v1");
  ecdh.generateKeys();
  return {
    ecdh,
    auth: crypto.randomBytes(16),
    get subscription() {
      return { endpoint: `https://${host}/send/${name}`, expirationTime: null, keys: { p256dh: ecdh.getPublicKey().toString("base64url"), auth: this.auth.toString("base64url") } };
    },
  };
};
const register = async (c, d) => {
  const r = await api(c, "/notifications/subscribe", { subscription: d.subscription });
  assert.equal(r.status, 200, JSON.stringify(r.body));
};

/** Full upload as the browser does it. */
const upload = async (a, { filename = "notes.pdf", label = filename, where = {}, ...over } = {}) => {
  const bytes = files.pdf(label);
  const r = await api(a, "/admin/documents/uploads", { courseId: String(ids.course), filename, size: bytes.length, ...where, ...over });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  r2.put(models.CourseDocument.docs.find((d) => String(d._id) === r.body.document.id).stagingKey, bytes, "docs-private");
  const done = await api(a, `/admin/documents/${r.body.document.id}/complete`, {});
  assert.equal(done.status, 200, JSON.stringify(done.body));
  return done.body.document;
};
const inLecture = () => ({ chapterId: String(ids.chapter), videoId: String(ids.lecture) });
const lock = (a, locked, where = {}) => api(a, "/admin/documents/locks", { courseId: String(ids.course), locked, ...where });
const linesOf = (user) => models.Notification.docs.filter((n) => String(n.userId) === String(user._id));
const count = async (c) => JSON.parse((await c.get("/notifications/unread-count")).text).count;

// ------------------------------------------------------------------ files
test("uploading files tells each enrolled student once, on every registered device", async () => {
  const a = await login("admin");
  const s = await login("student");
  const phone = device("phone");
  await register(s, phone);
  await register(a, device("admin-laptop", "fcm.googleapis.com"));

  await upload(a, { filename: "one.pdf", where: inLecture() });
  await upload(a, { filename: "two.pdf", where: inLecture() });
  await upload(a, { filename: "syllabus.pdf" });
  assert.equal(models.Notification.docs.length, 0, "waits for the batch to finish");
  await notifications.idle();

  const [line, ...rest] = linesOf(users.student);
  assert.equal(rest.length, 0, "three files, one line");
  assert.equal(line.count, 3);
  assert.equal(line.url, `/course/${ids.course}`, "files in different places: the course page");
  assert.equal(linesOf(users.second).length, 1);
  for (const who of ["admin", "outsider", "unverified"]) assert.equal(linesOf(users[who]).length, 0, who);

  assert.equal(pushed.length, 1);
  assert.equal(pushed[0].endpoint, phone.subscription.endpoint);
  assert.equal(pushed[0].message.title, "Anatomy <b>basics</b>");
  assert.match(pushed[0].message.body, /^3 ملفات جديدة، آخرها: syllabus$/);
  assert.equal(pushed[0].message.url, `/notifications/${line._id}/open`);
  assert.equal(pushed[0].message.tag, `files:${ids.course}`);
  assert.equal(pushed[0].message.unread, 1);
  assert.equal(pushed[0].options.vapidDetails.subject, "https://academy.example");
  assert.equal(await count(s), 1);
});

test("a single lecture file links to that lecture and names the file", async () => {
  const a = await login("admin");
  await upload(a, { filename: "slides.pdf", where: inLecture() });
  await notifications.idle();
  const [line] = linesOf(users.student);
  assert.equal(line.url, `/watch/${ids.course}/${ids.lecture}`);
  assert.equal(notifications.describe(line).body, "ملف جديد: slides");

  // More in the same lecture keeps the link; something elsewhere widens it to the course.
  await upload(a, { filename: "more.pdf", where: inLecture() });
  await notifications.idle();
  assert.equal(linesOf(users.student)[0].url, `/watch/${ids.course}/${ids.lecture}`);
  await upload(a, { filename: "other.pdf", where: { chapterId: String(ids.chapter), videoId: String(ids.lecture2) } });
  await notifications.idle();
  assert.equal(linesOf(users.student)[0].url, `/course/${ids.course}`);
  assert.equal(linesOf(users.student)[0].count, 3);
});

test("hidden and locked files are announced only when students can actually open them, and only once", async () => {
  const a = await login("admin");

  const hidden = await upload(a, { filename: "hidden.pdf", published: false });
  await notifications.idle();
  assert.equal(linesOf(users.student).length, 0, "hidden");

  assert.equal((await lock(a, true)).status, 200);
  await upload(a, { filename: "locked.pdf", where: inLecture() });
  await notifications.idle();
  assert.equal(linesOf(users.student).length, 0, "course locked");

  assert.equal((await lock(a, false)).status, 200);
  await notifications.idle();
  assert.equal(linesOf(users.student)[0].count, 1, "unlocking announces the waiting file, not the hidden one");

  const record = models.CourseDocument.docs.find((d) => String(d._id) === hidden.id);
  assert.equal((await api(a, `/admin/documents/${hidden.id}/update`, { revision: record.revision, published: true })).status, 200);
  await notifications.idle();
  assert.equal(linesOf(users.student)[0].count, 2, "publishing announces it");

  await lock(a, true);
  await lock(a, false);
  await notifications.idle();
  assert.equal(linesOf(users.student)[0].count, 2, "locking again is not news");
});

test("replacing a file is announced as an update", async () => {
  const a = await login("admin");
  const s = await login("student");
  const first = await upload(a, { filename: "v1.pdf" });
  await notifications.idle();
  assert.equal((await api(s, "/notifications/read-all", {})).status, 302);
  await upload(a, { filename: "v2.pdf", label: "second version", replaceId: first.id });
  await notifications.idle();
  const newest = linesOf(users.student).find((n) => n.unread);
  assert.equal(notifications.describe(newest).body, "تحديث ملف: v1", "the document keeps its title");
});

test("a restart between upload and announcement loses nothing", async () => {
  const a = await login("admin");
  await upload(a, { filename: "kept.pdf" });
  // Startup runs this; the flag in the database is all it needs.
  await notifications.announcePending();
  await notifications.idle();
  assert.equal(linesOf(users.student).length, 1);
  assert.equal(linesOf(users.student)[0].count, 1);
});

test("deleting the course removes its notifications", async () => {
  const a = await login("admin");
  await upload(a);
  await notifications.idle();
  assert.ok(models.Notification.docs.length > 0);
  assert.equal((await a.post(`/admin/courses/${ids.course}/delete`, { form: {} })).status, 302);
  await notifications.idle();
  assert.equal(models.Notification.docs.length, 0);
});

// ------------------------------------------------------------------ lectures, notice, tickets
test("new lectures notify enrolled students and are counted", async () => {
  const a = await login("admin");
  const s = await login("student");
  await register(s, device());
  const video = { keyHex: "a".repeat(32), durationSeconds: "5", chapterId: String(ids.chapter), qualitiesJson: JSON.stringify([{ label: "720p", bandwidth: 1, playlist: "720p/p.m3u8" }]) };
  for (const [n, videoTitle] of [["3", "Heart"], ["4", "Lungs"]]) {
    const res = await a.post(`/manage/${ids.course}/add-video`, { form: { ...video, videoId: `${n}0000000-0000-4000-8000-000000000000`, videoTitle } });
    assert.equal(res.status, 302);
    await notifications.idle();
  }
  const [line, ...rest] = linesOf(users.student);
  assert.equal(rest.length, 0);
  assert.equal(line.count, 2);
  assert.equal(notifications.describe(line).body, "محاضرتان جديدتان، آخرها: Lungs");
  assert.match(line.url, new RegExp(`^/watch/${ids.course}/[0-9a-f]{24}$`));
  assert.equal(pushed.length, 2, "each lecture alerts; the device replaces the older message");
  assert.equal(pushed[1].message.tag, pushed[0].message.tag);
  assert.equal(linesOf(users.outsider).length, 0);
  assert.equal(linesOf(users.admin).length, 0);
});

test("publishing or changing the platform notice notifies everyone; saving it unchanged does not", async () => {
  const a = await login("admin");
  const save = async (fields) => {
    const res = await a.post("/admin/app-status", { form: fields });
    assert.equal(res.status, 302);
    await notifications.idle();
  };
  await save({ action: "publish", level: "maintenance", message: "صيانة الليلة" });
  for (const who of ["student", "second", "outsider"]) assert.equal(linesOf(users[who]).length, 1, who);
  assert.equal(linesOf(users.admin).length + linesOf(users.unverified).length, 0);
  assert.equal(notifications.describe(linesOf(users.student)[0]).body, "صيانة الليلة");

  await save({ action: "publish", level: "maintenance", message: "صيانة الليلة" });
  assert.equal(linesOf(users.student)[0].count, 1, "unchanged");
  await save({ action: "publish", level: "info", message: "انتهت الصيانة" });
  assert.equal(linesOf(users.student).length, 1, "the unread line is replaced by the newest text");
  assert.equal(linesOf(users.student)[0].detail, "انتهت الصيانة");
  await save({ action: "clear" });
  assert.equal(linesOf(users.student)[0].count, 2, "taking it down is silent");
});

test("resolving or reopening a support ticket notifies its sender only, once per change", async () => {
  const a = await login("admin");
  const ticket = await models.SupportTicket.create({ sender: users.student._id, issueLabel: "الفيديو لا يعمل", status: "open", pageKey: "x", pageLabel: "x", issueKey: "x", message: "m" });
  const guest = await models.SupportTicket.create({ issueLabel: "x", status: "open", pageKey: "x", pageLabel: "x", issueKey: "x", message: "m" });
  const act = async (id, action) => {
    assert.equal((await a.post(`/admin/support/${id}/status`, { form: { action } })).status, 302);
    await notifications.idle();
  };
  await act(ticket._id, "resolve");
  await act(ticket._id, "resolve");
  await act(guest._id, "resolve");
  assert.equal(models.Notification.docs.length, 1);
  assert.equal(linesOf(users.student)[0].count, 1);
  assert.match(linesOf(users.student)[0].detail, /^تم حل المشكلة.*الفيديو لا يعمل$/);
  await act(ticket._id, "reopen");
  assert.match(linesOf(users.student)[0].detail, /^أُعيد فتح/);
});

// ------------------------------------------------------------------ the center
test("the center lists my notifications, escapes them, and reading marks them read", async () => {
  const a = await login("admin");
  const s = await login("student");
  const other = await login("second");
  await upload(a, { filename: "<img src=x onerror=alert(1)>.pdf", label: "x" });
  await notifications.idle();

  const page = await s.get("/notifications");
  assert.equal(page.status, 200);
  assert.equal(page.headers.get("cache-control"), "no-store");
  assert.match(page.text, /Anatomy &lt;b&gt;basics&lt;\/b&gt;/);
  assert.doesNotMatch(page.text, /<img src=x|<b>basics/);
  assert.match(page.text, /is-unread/);
  assert.match(page.text, /data-notif-bell/);
  assert.equal(await count(s), 1);

  const line = linesOf(users.student)[0];
  const stolen = await other.get(`/notifications/${line._id}/open`);
  assert.equal(stolen.location, "/notifications", "not yours: nothing happens");
  assert.equal(linesOf(users.student)[0].unread, true);
  assert.equal((await s.get("/notifications/not-an-id/open")).location, "/notifications");

  const opened = await s.get(`/notifications/${line._id}/open`);
  assert.equal(opened.status, 302);
  assert.equal(opened.location, `/course/${ids.course}`);
  assert.equal(linesOf(users.student)[0].unread, false);
  assert.ok(linesOf(users.student)[0].readAt);
  assert.equal(await count(s), 0);
  assert.doesNotMatch((await s.get("/notifications")).text, /is-unread/);

  await upload(a, { filename: "later.pdf" });
  await notifications.idle();
  assert.equal(linesOf(users.student).length, 2, "after reading, the next event is a new line");
  assert.equal(await count(s), 1);
  assert.equal((await s.post("/notifications/read-all", { form: {} })).status, 302);
  assert.equal(await count(s), 0);
  assert.equal(await count(other), 1, "only my own");
});

test("the device's notification switch lives in the profile's settings tab", async () => {
  const s = await login("student");
  const center = await s.get("/notifications");
  assert.doesNotMatch(center.text, /data-push-panel/);

  const account = await s.get("/profile");
  assert.match(account.text, /href="\/profile\?tab=settings"/);
  assert.doesNotMatch(account.text, /data-push-panel/);
  assert.match(account.text, /data-push-prompt/);
  assert.match(account.text, /id="user-id"/);

  const settings = await s.get("/profile?tab=settings");
  assert.equal(settings.status, 200);
  assert.match(settings.text, /data-push-panel/);
  assert.match(settings.text, /href="\/profile\?tab=settings" aria-current="page"/);
  assert.doesNotMatch(settings.text, /data-push-prompt|id="user-id"/);
  assert.equal(settings.text.match(/data-push-note[ >]/g).length, 1, "one message box for the script to fill");

  assert.doesNotMatch((await s.get("/profile?tab=<script>")).text, /data-push-panel|<script>"/);
  const guest = await client();
  assert.equal((await guest.get("/profile?tab=settings")).location, "/login");
});

test("a stored link that leaves the site is never followed", async () => {
  const s = await login("student");
  for (const url of ["https://evil.example/", "//evil.example", "/\\evil.example", "javascript:alert(1)"]) {
    const row = await models.Notification.create({ userId: users.student._id, kind: "status", groupKey: url, url, unread: true, at: new Date() });
    assert.equal((await s.get(`/notifications/${row._id}/open`)).location, "/notifications", url);
  }
});

test("everything requires sign-in, and every change requires the CSRF token", async () => {
  const guest = await client();
  assert.equal((await guest.get("/notifications")).location, "/login");
  assert.equal((await guest.get("/notifications/unread-count")).status, 401);
  assert.equal((await api(guest, "/notifications/subscribe", { subscription: device().subscription })).status, 401);
  assert.doesNotMatch((await guest.get("/")).text, /push-key|notifications\.js|data-notif-bell/);

  const s = await login("student");
  for (const url of ["/notifications/subscribe", "/notifications/unsubscribe"]) {
    assert.equal((await s.post(url, { json: { subscription: device().subscription }, csrf: false })).status, 403, url);
  }
  assert.equal((await s.post("/notifications/read-all", { form: {}, csrf: false })).status, 403);
  assert.equal(models.PushSubscription.docs.length, 0);
});

// ------------------------------------------------------------------ devices
test("only real push services are accepted, so the server cannot be made to call other hosts", async () => {
  const s = await login("student");
  const good = device().subscription;
  const bad = [
    "http://web.push.apple.com/x", "https://169.254.169.254/latest", "https://localhost/x", "https://evil.example/x",
    "https://fcm.googleapis.com.evil.example/x", "https://evil.example/?u=https://fcm.googleapis.com", "https://fcm.googleapis.com:8443/x",
    "https://user:pw@fcm.googleapis.com/x", "not a url", `https://fcm.googleapis.com/${"x".repeat(3000)}`,
  ];
  for (const endpoint of bad) assert.equal((await api(s, "/notifications/subscribe", { subscription: { ...good, endpoint } })).status, 400, endpoint);
  for (const keys of [undefined, { p256dh: "short", auth: good.keys.auth }, { p256dh: good.keys.p256dh, auth: "short" }, { p256dh: 5, auth: [] }]) {
    assert.equal((await api(s, "/notifications/subscribe", { subscription: { ...good, keys } })).status, 400);
  }
  assert.equal(models.PushSubscription.docs.length, 0);
  for (const host of ["fcm.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com", "wns2-par02p.notify.windows.com"]) {
    await register(s, device(host, host));
  }
  assert.equal(models.PushSubscription.docs.length, 4);
});

test("a device follows whoever signs in on it, and sign-out stops it", async () => {
  const a = await login("admin");
  const phone = device("shared");
  const first = await login("student");
  await register(first, phone);
  const second = await login("second");
  await register(second, phone);
  assert.equal(models.PushSubscription.docs.length, 1);
  assert.equal(String(models.PushSubscription.docs[0].userId), String(users.second._id));

  await upload(a, { filename: "a.pdf" });
  await notifications.idle();
  assert.equal(pushed.length, 1, "one message: to the account now on the device");

  assert.equal((await second.post("/logout", { form: {} })).status, 302);
  assert.equal(models.PushSubscription.docs.length, 0);
});

test("a sign-in replaced elsewhere (one session per student) receives nothing more", async () => {
  const a = await login("admin");
  const oldPhone = await login("student");
  await register(oldPhone, device("old"));
  await login("student"); // signs the first one out
  await upload(a);
  await notifications.idle();
  assert.equal(pushed.length, 0);
  assert.equal(models.PushSubscription.docs.length, 0);
  assert.equal(linesOf(users.student).length, 1, "the center still has it");
});

test("dead subscriptions are dropped; a passing failure keeps them and never breaks the upload", async () => {
  const a = await login("admin");
  const s = await login("student");
  await register(s, device("p"));
  pushError = 500;
  await upload(a, { filename: "a.pdf" });
  await notifications.idle();
  assert.equal(models.PushSubscription.docs.length, 1);
  assert.equal(linesOf(users.student).length, 1);
  pushError = 410;
  await upload(a, { filename: "b.pdf" });
  await notifications.idle();
  assert.equal(models.PushSubscription.docs.length, 0);
});

test("only the owner can remove a device, and devices per account are capped", async () => {
  const s = await login("student");
  const other = await login("second");
  const phone = device("mine");
  await register(s, phone);
  const mine = phone.subscription.endpoint;
  assert.equal((await api(other, "/notifications/unsubscribe", { endpoint: mine })).status, 200);
  assert.equal(models.PushSubscription.docs.length, 1, "cannot remove someone else's");

  for (let i = 0; i < 14; i++) await register(s, device(`extra-${i}`));
  assert.equal(models.PushSubscription.docs.length, 10);
});

// ------------------------------------------------------------------ the wire and the worker
test("the message is encrypted for the device and signed with the site's own key", async () => {
  const webpush = require("web-push");
  const ece = require("http_ece");
  const phone = device("wire");
  const subscription = phone.subscription;
  let options;
  webPush.__setSender(async (_sub, _payload, given) => { options = given; });
  await webPush.send({ endpoint: subscription.endpoint, ...subscription.keys }, { title: "t", tag: "files:1" });
  const request = webpush.generateRequestDetails(subscription, JSON.stringify({ title: "سرّي" }), options);
  webPush.__setSender(async (sub, payload, given) => pushed.push({ endpoint: sub.endpoint, message: JSON.parse(payload), options: given }));

  assert.equal(request.body.includes("سرّي"), false);
  const plain = ece.decrypt(request.body, { version: "aes128gcm", privateKey: phone.ecdh, authSecret: phone.auth.toString("base64url") });
  assert.deepEqual(JSON.parse(plain.toString()), { title: "سرّي" });
  assert.match(request.headers.Topic, /^[A-Za-z0-9_-]{32}$/);

  const [, jwt, key] = /^vapid t=([^,]+), k=(.+)$/.exec(request.headers.Authorization);
  assert.equal(key, webPush.publicKey());
  const [header, claims, signature] = jwt.split(".");
  assert.equal(JSON.parse(Buffer.from(claims, "base64url")).aud, "https://web.push.apple.com");
  const raw = Buffer.from(key, "base64url");
  const verifier = crypto.createPublicKey({ key: { kty: "EC", crv: "P-256", x: raw.subarray(1, 33).toString("base64url"), y: raw.subarray(33).toString("base64url") }, format: "jwk" });
  assert.ok(crypto.verify("sha256", Buffer.from(`${header}.${claims}`), { key: verifier, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url")));

  webPush.__resetKeys();
  assert.equal(webPush.publicKey(), key, "derived from PRIVATE_KEY: the same after a restart");
});

test("service worker: every push shows something, and a click only opens this site", async () => {
  const listeners = {};
  const shown = [];
  const opened = [];
  const messages = [];
  let refuses = () => false;
  const self = {
    location: { origin: "https://academy.example" },
    addEventListener: (type, fn) => (listeners[type] = fn),
    registration: {
      showNotification: async (title, options) => {
        if (refuses(options)) throw new TypeError("not allowed here");
        shown.push({ title, ...options });
      },
    },
    clients: { matchAll: async () => [{ url: "https://academy.example/", postMessage: (m) => messages.push(m) }], openWindow: async (url) => opened.push(url), claim: async () => {} },
    navigator: {},
    skipWaiting: () => {},
  };
  vm.runInNewContext(fs.readFileSync(path.join(env.src, "sw", "sw.js"), "utf8"), { self, URL, caches: { keys: async () => [] } });
  assert.equal(listeners.fetch, undefined);
  const fire = async (type, event) => {
    let done;
    listeners[type]({ ...event, waitUntil: (p) => (done = p) });
    await done;
  };
  await fire("push", { data: { json: () => ({ title: "T", body: "B", tag: "files:1", url: "/notifications/abc/open", unread: 2 }) } });
  await fire("push", { data: { json: () => { throw new SyntaxError("garbage"); } } });
  await fire("push", { data: null });
  assert.equal(shown.length, 3);
  assert.deepEqual([shown[0].title, shown[0].body, shown[0].tag, shown[0].renotify, shown[0].dir], ["T", "B", "files:1", true, "rtl"]);
  assert.equal(shown[1].title, "OHS Academy");

  // Open pages are told to update, and a device refusing the extras still gets the message.
  assert.equal(messages.length, 3);
  assert.equal(messages[0].type, "notifications-changed");
  refuses = (options) => "badge" in options;
  await fire("push", { data: { json: () => ({ title: "T", body: "B", tag: "files:2" }) } });
  assert.equal(shown.at(-1).badge, undefined);
  assert.equal(shown.at(-1).body, "B");
  refuses = () => false;

  for (const url of ["/notifications/abc/open", "https://evil.example/", "//evil.example/x", "javascript:alert(1)"]) {
    await fire("notificationclick", { notification: { close: () => {}, data: { url } } });
  }
  assert.equal(opened[0], "https://academy.example/notifications/abc/open");
  assert.deepEqual(opened.slice(1), Array(3).fill("https://academy.example/notifications"));
});
