/**
 * In a real browser: everything new arrives over one open connection, without asking again and again; what is done on a page
 * changes that page in place; several announcements at once; clearing a chat; files switched off on their own.
 * Run: npm run test:e2e   (see admin.js for what it needs)
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { WebSocket } = require("../../web/node_modules/ws");
const { USERS, idOf } = require("../local/seed.js");
const { at, problems, open, phone, post, eventually, features, COURSE, FIRST, person } = require("../local/visitors.js");

/** Counts what a page asks the server for, and marks the page: the mark is gone if the page is loaded again. */
const watched = async (page) => {
  const asked = [];
  page.on("request", (r) => { const url = new URL(r.url()); if (url.origin === at.base && !/^\/(_next|icons|css)\//.test(url.pathname)) asked.push(`${r.method()} ${url.pathname}`); });
  await page.evaluate(() => { window.still = true; });
  return { asked, stays: async (what) => assert.equal(await page.evaluate(() => window.still === true), true, `${what}: the page was loaded again`) };
};
const connected = (page) => new Promise((done, fail) => { const late = setTimeout(() => fail(new Error("no connection")), 15_000); page.on("websocket", (w) => { if (new URL(w.url()).pathname === "/live") w.on("framereceived", () => { clearTimeout(late); done(); }); }); });
const arrive = async (page, address) => { const line = connected(page); await page.goto(`${at.base}${address}`); await line; await page.waitForLoadState("networkidle"); };
const close = (...pages) => Promise.all(pages.map((p) => p.context().close()));

test("a chat message, who is there, and the badges come over the open connection, and no page asks for them", async () => {
  const [boss, admin] = await Promise.all([open("super"), open("admin")]);
  await Promise.all([arrive(boss, `/admin/chat/${person("admin")}`), arrive(admin, "/courses")]);
  const [b, a] = [await watched(boss), await watched(admin)];
  const say_ = async (page, text) => { await page.fill("#chat-text", text); await page.locator(".chat-send").click(); };
  // The admin is elsewhere in the app: the number on the arrow appears by itself.
  const before_ = Date.now();
  await say_(boss, "وصلت فوراً");
  await admin.locator(".topnav .nav-arrow[aria-label*='waiting']").waitFor({ timeout: 4000 });
  assert.ok(Date.now() - before_ < 4000);
  await admin.locator(".topnav .nav-arrow").click();
  await admin.locator('.menu:popover-open a[href="/admin/chat"] .badge').waitFor();
  await admin.locator('.menu:popover-open a[href="/admin/chat"]').click();
  await admin.locator(".chat-person").first().click();
  await admin.locator(".msg-text", { hasText: "وصلت فوراً" }).waitFor();
  await a.stays("opening the chat");
  await boss.locator(".msg").last().locator(".is-read").waitFor({ timeout: 4000 });
  await boss.waitForTimeout(1500);
  // Now both are in it. Several messages, and not one request on either side.
  a.asked.length = 0; b.asked.length = 0;
  const took = [];
  for (let n = 0; n < 4; n++) {
    const [from, to] = n % 2 ? [admin, boss] : [boss, admin];
    const started = Date.now();
    await say_(from, `رسالة ${n}`);
    await to.locator(".msg:not([data-mine]) .msg-text", { hasText: `رسالة ${n}` }).waitFor({ timeout: 4000 });
    took.push(Date.now() - started);
  }
  assert.ok(took.every((ms) => ms < 2000), took.join(" "));
  assert.deepEqual([a.asked, b.asked], [[], []], "sent and received over the connection alone");
  // Leaving is seen.
  await boss.locator(".chat-head .chat-on").waitFor();
  await admin.close();
  await boss.locator(".chat-head .chat-on").waitFor({ state: "detached", timeout: 15_000 });
  await boss.waitForTimeout(3000);
  assert.deepEqual(b.asked, [], "presence needs no request");
  await close(boss, admin);
});

test("a support answer, a new course and a waiting request show on the badges and in the page without loading it again", async () => {
  const [student, boss] = await Promise.all([open("fresh"), open("super")]);
  await Promise.all([arrive(student, "/courses"), arrive(boss, "/dashboard")]);
  const b = await watched(boss);
  // The student asks to be activated: the number on the dashboard follows.
  const waiting = boss.locator('.tile[href="/admin/payments"] .badge');
  const before_ = await waiting.count() ? await waiting.innerText() : "";
  await student.goto(`${at.base}/payment/${idOf("course-python")}`);
  await student.locator('form:has([name="course"]) button').click();
  await eventually("the dashboard counts it", async () => (await waiting.count()) && (await waiting.innerText()) !== before_);
  await b.stays("a new request");
  // The course is given: the student's bell counts it, and the course opens where they are.
  await student.goto(`${at.base}/course/${idOf("course-python")}`);
  await student.locator(".buy").waitFor();
  const s2 = await watched(student);
  await boss.goto(`${at.base}/admin/manage/${USERS.fresh.userId}`);
  await boss.waitForLoadState("networkidle");
  const b2 = await watched(boss);
  await boss.locator(`form:has([name="courseId"][value="${idOf("course-python")}"]) button`).click();
  await eventually("the course is theirs", async () => (await at.db.collection("users").findOne({ _id: person("fresh") })).courses.some((c) => String(c) === String(idOf("course-python"))));
  await boss.locator(".toast").waitFor();
  await b2.stays("giving a course");
  await student.locator(".my-course").waitFor({ timeout: 8000 });
  await s2.stays("getting a course");
  await student.locator(".bell .bell-badge").waitFor({ timeout: 6000 });
  await close(student, boss);
});

test("a course one has: progress and going on first, what it is about behind one press; marking changes it in place", async () => {
  const page = await open("student", { ...phone, locale: "ar" });
  await page.goto(`${at.base}/course/${COURSE}`);
  await page.waitForLoadState("networkidle");
  const w = await watched(page);
  assert.equal(await page.locator("#details").getAttribute("open"), null);
  assert.equal(await page.locator("#details .detail-body").isVisible(), false);
  assert.ok((await page.locator(".my-course a.btn").first().getAttribute("href")).startsWith(`/watch/${COURSE}/`));
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.locator("#details summary").click();
  await page.locator("#details .detail-body").waitFor();
  const done = () => page.locator('.lesson[data-done="true"]').count();
  const was = await done();
  await page.locator(".pick-head button[aria-expanded]").click();
  await page.locator('.chapter[open] .lesson-pick').last().click();
  await page.waitForTimeout(400);
  await page.locator(".pick-bar .btn:not(.btn-line):not(.btn-quiet)").click();
  await eventually("it is marked", async () => (await done()) !== was);
  await w.stays("marking");
  // Under the video: finished, two arrows, and the rest behind three dots.
  await page.goto(`${at.base}/watch/${COURSE}/${FIRST}`);
  await page.waitForLoadState("networkidle");
  assert.ok(await page.locator(".watch-controls > *").count() <= 2);
  await page.locator(".watch-steps .menu-button").click();
  const next = page.locator(".menu:popover-open input[type=checkbox]");
  const on = await next.isChecked();
  await page.locator(".menu:popover-open label").click();
  assert.equal(await next.isChecked(), !on);
  await page.reload();
  await page.waitForLoadState("networkidle");
  await page.locator(".watch-steps .menu-button").click();
  assert.equal(await page.locator(".menu:popover-open input[type=checkbox]").isChecked(), !on, "remembered");
  await close(page);
});

test("several announcements at once, each for its own readers; stopped and deleted from the list", async () => {
  const boss = await open("super");
  const publish = async (title, group) => {
    await boss.goto(`${at.base}/admin/news/new`, { waitUntil: "networkidle" });
    await boss.fill("#titleAr", title);
    await boss.fill("#bodyAr", "نص");
    for (const name of ["studentsOn", "adminsOn"]) await boss.locator(`#news-to [name=${name}]`).setChecked(name === `${group}On`, { force: true });
    await boss.locator('main form button[type="submit"]').click();
    await boss.locator(".window-ask button[value=yes]").click();
    await boss.waitForURL(`${at.base}/admin/news`);
  };
  const [student, admin] = await Promise.all([open("student"), open("admin")]);
  await Promise.all([arrive(student, "/courses"), arrive(admin, "/courses")]);
  const s = await watched(student);
  await publish("For students", "students");
  await student.locator(".window-news[open]", { hasText: "For students" }).waitFor({ timeout: 25_000 }); // while the page is open
  await s.stays("an announcement");
  await publish("For admins", "admins");
  await admin.locator(".window-news[open]", { hasText: "For admins" }).waitFor({ timeout: 25_000 });
  assert.equal(await admin.locator(".window-news[open]", { hasText: "For students" }).count(), 0);
  // A second one for students waits until the first is closed.
  await publish("Second for students", "students");
  await student.waitForTimeout(1000);
  await student.keyboard.press("Escape");
  await student.locator(".window-news[open]", { hasText: "Second for students" }).waitFor({ timeout: 25_000 });
  assert.equal(await at.db.collection("announcements").countDocuments({ on: true }), 3);
  const row = boss.locator("#news-list li", { hasText: "Second for students" });
  const b = await watched(boss);
  await row.locator(".menu-button").click();
  await boss.locator(".menu:popover-open button").first().click();
  await boss.locator(".window-ask[open] button[value=yes]").click();
  await eventually("stopped", async () => (await at.db.collection("announcements").countDocuments({ on: true })) === 2);
  await row.locator(".badge", { hasText: /off|hidden|not/i }).waitFor();
  await row.locator(".menu-button").click();
  await boss.locator(".menu:popover-open .is-danger").click();
  await boss.locator(".window-ask[open] button[value=yes]").click();
  await row.waitFor({ state: "detached" });
  await b.stays("the list of announcements");
  await admin.goto(`${at.base}/admin/news`);
  assert.equal(new URL(admin.url()).pathname, "/dashboard");
  await close(boss, student, admin);
});

test("a super admin clears one chat: empty on both sides and in the database, and nobody else can", async () => {
  const [boss, admin] = await Promise.all([open("super"), open("admin")]);
  await Promise.all([arrive(boss, `/admin/chat/${person("admin")}`), arrive(admin, `/admin/chat/${person("super")}`)]);
  await admin.locator(".msg").first().waitFor();
  assert.equal((await post(admin, "/admin/chat/clear", { with: String(person("super")) })).status, 403);
  await boss.locator(".chat-head .menu-button").click();
  await boss.locator(".menu:popover-open .is-danger").click();
  await boss.locator(".window-ask[open] button[value=yes]").click();
  await Promise.all([boss, admin].map((p) => p.locator(".msg").first().waitFor({ state: "detached" })));
  assert.equal(await at.db.collection("chatmessages").countDocuments({ text: { $gt: "" } }), 0);
  await boss.fill("#chat-text", "من جديد"); await boss.locator(".chat-send").click();
  await admin.locator(".msg-text", { hasText: "من جديد" }).waitFor();
  await close(boss, admin);
});

test("files can be switched off while lectures stay on", async () => {
  const [boss, admin] = await Promise.all([open("super"), open("admin")]);
  await features(boss, { filesOpen: false });
  await admin.goto(`${at.base}/manage/${COURSE}`, { waitUntil: "networkidle" });
  await admin.locator("#add-videos").waitFor();
  assert.equal(await admin.locator(".docman input[type=file]").count(), 0);
  assert.equal((await post(admin, "/admin/documents/uploads", { courseId: String(COURSE), filename: "a.pdf", size: 10 })).status, 403);
  await features(boss, { filesOpen: true, uploadsOpen: false });
  await admin.goto(`${at.base}/manage/${COURSE}`, { waitUntil: "networkidle" });
  assert.equal(await admin.locator("#add-videos").count(), 0);
  assert.ok(await admin.locator(".docman input[type=file]").count());
  assert.notEqual((await post(admin, "/admin/documents/uploads", { courseId: String(COURSE), filename: "a.pdf", size: 10 })).status, 403);
  await features(boss, { uploadsOpen: true });
  await close(boss, admin);
});

test("the connection opens only for the signed-in from this site, tells a student nothing of chats, and ends with the session", async () => {
  const student = await open("student");
  const cookies = await student.context().cookies(at.base);
  const cookie = cookies.map((c) => `${c.name}=${c.value}`).join("; ");
  const dial = (headers) => new Promise((done) => {
    const socket = new WebSocket(`${at.base.replace("http", "ws")}/live`, { headers });
    socket.on("open", () => done({ socket, status: 101 }));
    socket.on("unexpected-response", (_, r) => { done({ status: r.statusCode }); socket.terminate(); });
    socket.on("error", () => done({ status: 0 }));
  });
  for (const headers of [{ origin: at.base }, { origin: "https://evil.example", cookie }, { cookie }]) assert.ok([400, 401, 403].includes((await dial(headers)).status), JSON.stringify(headers.origin ?? "none"));
  const { socket, status } = await dial({ origin: at.base, cookie });
  assert.equal(status, 101);
  const heard = [];
  socket.on("message", (m) => heard.push(String(m)));
  const ended = new Promise((done) => socket.on("close", (code) => done(code)));
  for (const verb of ["sync", "send", "clear"]) socket.send(JSON.stringify({ t: "ask", id: verb, verb, body: { with: String(person("super")), text: "x", key: `k-${"0".repeat(16)}` } }));
  socket.send("{nonsense");
  const boss = await open("super");
  await boss.goto(`${at.base}/admin/chat/${person("admin")}`);
  await boss.fill("#chat-text", "سر بين اثنين"); await boss.locator(".chat-send").click();
  await boss.waitForTimeout(1500);
  assert.ok(!heard.join("").includes("سر"), "nothing of a chat");
  assert.equal(await at.db.collection("chatmessages").countDocuments({ text: "x" }), 0);
  assert.ok(!/"messages"|"people"/.test(heard.join("")), heard.join("\n").slice(0, 300));
  // Signed out in the browser: the connection is closed by the server.
  await student.goto(`${at.base}/profile`);
  await student.locator('form[action*="logout"] button, button:has-text("Sign out"), button:has-text("Log out")').first().click();
  const yes = student.locator(".window-ask[open] button[value=yes]");
  await yes.waitFor({ timeout: 1500 }).then(() => yes.click()).catch(() => {});
  assert.ok([4401, 4000, 1006, 1008].includes(await Promise.race([ended, new Promise((r) => setTimeout(() => r("still open"), 12_000))])), "closed");
  await close(student, boss);
});

test("nothing on a page is ever drawn over the bars while it is scrolled", async () => {
  const page = await open("student", phone);
  for (const address of ["/", `/course/${COURSE}`, `/watch/${COURSE}/${FIRST}`]) {
    await page.goto(`${at.base}${address}`);
    await page.waitForLoadState("networkidle");
    for (let y = 0; y <= 900; y += 150) {
      await page.evaluate((to) => scrollTo(0, to), y);
      const over = await page.evaluate(() => [".topbar", ".tabbar"].flatMap((name) => { const bar = document.querySelector(name); const r = bar.getBoundingClientRect(); return [0.1, 0.3, 0.5, 0.7, 0.9].map((x) => document.elementFromPoint(r.left + r.width * x, r.top + r.height / 2)).filter((el) => el && !bar.contains(el)).map((el) => `${name}: ${el.className}`); }));
      assert.deepEqual(over, [], `${address} at ${y}`);
    }
  }
  await close(page);
});

test("no page broke along the way", () => assert.deepEqual(problems, []));
