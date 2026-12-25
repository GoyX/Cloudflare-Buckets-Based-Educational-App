/**
 * In a real browser: the private chat between a super admin and an admin, and the switches that turn features off.
 * Run: npm run test:e2e   (see admin.js for what it needs)
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { idOf } = require("../local/seed.js");
const { at, problems, open, phone, shot, post, eventually, features, COURSE, FIRST, person } = require("../local/visitors.js");

test("private chat: sending, reading, typing, locking, taking back, and nobody else", async () => {
  const [boss, admin] = await Promise.all([open("super"), open("admin", { ...phone, locale: "ar" })]);
  // The open connection of the admin, which this test can cut.
  const line = { cut: false, all: [] };
  await admin.routeWebSocket(/\/live$/, (ws) => { if (line.cut) return void ws.close(); ws.connectToServer(); line.all.push(ws); });
  await boss.goto(`${at.base}/admin/chat/${person("admin")}`);
  await boss.waitForLoadState("domcontentloaded");
  const say_ = async (page, text) => { await page.fill("#chat-text", text); await page.locator(".chat-send").click(); };
  await boss.locator(".chat-send").waitFor();
  await boss.waitForTimeout(500);
  await say_(boss, "رسالة <b>أولى</b>");
  const last = (page) => page.locator(".msg").last();
  await last(boss).locator(".msg-meta .sr-only").filter({ hasText: "Sent" }).waitFor();
  await eventually("the admin is told, without the text", async () => { const n = await at.db.collection("notifications").findOne({ kind: "chat", userId: person("admin"), unread: true }); return n && !JSON.stringify(n).includes("أولى"); });
  await admin.goto(`${at.base}/admin/chat`);
  await admin.locator(".chat-count").first().waitFor();
  await shot(admin, "chat-list-phone");
  await admin.locator(".chat-person").click();
  await admin.locator(".msg-text", { hasText: "رسالة <b>أولى</b>" }).waitFor();
  await last(boss).locator(".is-read").waitFor(); // seen
  await eventually("the notice is cleared", async () => !(await at.db.collection("notifications").countDocuments({ kind: "chat", userId: person("admin"), unread: true })));
  await admin.locator("#chat-text").pressSequentially("أكتب الآن", { delay: 60 });
  await boss.locator(".chat-head .chat-on", { hasText: "typing" }).waitFor();
  await admin.locator(".chat-send").click();
  await boss.locator(".msg:not([data-mine]) .msg-text", { hasText: "أكتب الآن" }).waitFor();
  await shot(admin, "chat-phone");
  await shot(boss, "chat-desk");
  assert.equal(await at.db.collection("notifications").countDocuments({ kind: "chat", userId: person("super"), unread: true }), 0, "no notice while the chat is on the screen");

  // The same message sent twice after a lost answer is there once.
  const same = { with: String(person("super")), text: "مرة واحدة", key: `same-${"0".repeat(16)}` };
  assert.equal((await post(admin, "/admin/chat/send", same)).status, 200);
  assert.equal((await post(admin, "/admin/chat/send", same)).status, 200);
  assert.equal(await at.db.collection("chatmessages").countDocuments({ key: same.key }), 1);

  // A lost connection keeps the message, and it goes on demand.
  await admin.route("**/admin/chat/send", (route) => route.abort());
  line.cut = true;
  await Promise.all(line.all.map((ws) => ws.close().catch(() => {})));
  await say_(admin, "بلا اتصال");
  await admin.locator(".msg[data-failed]").waitFor();
  await admin.unroute("**/admin/chat/send");
  line.cut = false;
  await admin.locator(".msg-again .btn-quiet").click();
  await boss.locator(".msg-text", { hasText: "بلا اتصال" }).waitFor();

  // Taken back: gone on both sides and in the database.
  await admin.locator(".msg", { hasText: "بلا اتصال" }).locator(".menu-button").click();
  await admin.locator(".menu:popover-open .is-danger").click();
  await admin.locator('dialog[open] button[value="yes"]').click();
  await boss.locator(".msg-text", { hasText: "بلا اتصال" }).waitFor({ state: "detached" });
  assert.equal(await at.db.collection("chatmessages").countDocuments({ text: "بلا اتصال" }), 0);

  // Locked: the admin reads only, whatever is sent past the page; the super admin still writes.
  await boss.locator(".chat-head .menu-button").click();
  await boss.locator(".menu:popover-open button").first().click();
  await boss.locator('dialog[open] button[value="yes"]').click();
  await admin.locator(".chat-lock").waitFor();
  assert.equal(await admin.locator("#chat-text").count(), 0);
  assert.deepEqual((({ status, body }) => [status, body.code])(await post(admin, "/admin/chat/send", { ...same, key: `other-${"0".repeat(16)}` })), [409, "locked"]);
  assert.equal((await post(admin, "/admin/chat/lock", { with: String(person("super")), locked: false })).status, 403);
  await say_(boss, "ما زلت أكتب");
  await admin.locator(".msg-text", { hasText: "ما زلت أكتب" }).waitFor();
  await boss.locator(".chat-head .menu-button").click();
  await boss.locator(".menu:popover-open button").first().click();
  await admin.locator("#chat-text").waitFor();

  // One's own messages only, and nobody else gets in.
  const bossMessage = await at.db.collection("chatmessages").findOne({ side: "super", removed: { $ne: true } });
  await post(admin, "/admin/chat/remove", { with: String(person("super")), id: String(bossMessage._id) });
  assert.ok((await at.db.collection("chatmessages").findOne({ _id: bossMessage._id })).text);
  const student = await open("student");
  for (const verb of ["sync", "send", "older", "remove", "lock"]) assert.ok([401, 403, 404].includes((await post(student, `/admin/chat/${verb}`, same)).status), verb);
  await student.goto(`${at.base}/admin/chat/${person("super")}`);
  assert.equal(new URL(student.url()).pathname, "/", "a student is sent home");
  assert.equal((await admin.request.get(`${at.base}/admin/chat/${person("student")}`)).status(), 404);
  assert.equal((await post(boss, "/admin/chat/sync", { with: String(person("student")) })).status, 404);
  const guest = await open(null);
  await guest.goto(`${at.base}/courses`);
  assert.equal((await post(guest, "/admin/chat/sync", {})).status, 401);

  // Switched off for everyone, and back with everything in it.
  const total = await at.db.collection("chatmessages").countDocuments();
  await features(boss, { chatOpen: false });
  assert.deepEqual((({ status, body }) => [status, body.code])(await post(boss, "/admin/chat/sync", {})), [409, "off"]);
  await admin.locator(".chat").waitFor({ state: "detached", timeout: 25_000 });
  await features(boss, { chatOpen: true });
  assert.equal(await at.db.collection("chatmessages").countDocuments(), total);
  await Promise.all([boss, admin, student, guest].map((p) => p.context().close()));
});

test("each feature can be switched off by the super admin, and is refused by the server then", async () => {
  const [boss, student] = await Promise.all([open("super"), open("student")]);
  await features(boss, { supportOpen: false, paymentsOpen: false, finishOpen: false, pushOpen: false, bulkMailOpen: false });
  await student.goto(`${at.base}/support`);
  assert.equal(await student.locator("#main form").count(), 0);
  await student.goto(`${at.base}/payment/${idOf("course-anatomy")}`);
  assert.equal(await student.locator("#main form").count(), 0);
  await student.goto(`${at.base}/watch/${COURSE}/${FIRST}`);
  assert.equal(await student.locator(".finish").count(), 0);
  assert.equal((await post(student, "/lectures/finished", { courseId: COURSE, lectures: [FIRST], done: true })).status, 409);
  await student.goto(`${at.base}/course/${COURSE}`);
  assert.equal(await student.locator(".pick-head").count(), 0);
  await boss.goto(`${at.base}/admin/mail/write/${idOf("letter-draft")}`);
  await boss.waitForLoadState("networkidle");
  await boss.getByRole("button", { name: "Send", exact: true }).click();
  await boss.locator(".window-ask[open] button", { hasText: "Send" }).click();
  await boss.getByText("turned off in the app settings").waitFor();
  assert.equal((await at.db.collection("mailcampaigns").findOne({ _id: idOf("letter-draft") })).status, "draft");
  // An admin who is not a super admin does not get to the switches.
  const admin = await open("admin");
  for (const address of ["settings", "slides"]) { await admin.goto(`${at.base}/admin/${address}`); assert.equal(new URL(admin.url()).pathname, "/dashboard"); }
  await features(boss, { supportOpen: true, paymentsOpen: true, finishOpen: true, pushOpen: true, bulkMailOpen: true });
  await student.goto(`${at.base}/support`);
  assert.ok(await student.locator("#main form").count());
  await Promise.all([boss, student, admin].map((p) => p.context().close()));
});

test("no page broke along the way", () => assert.deepEqual(problems, []));
