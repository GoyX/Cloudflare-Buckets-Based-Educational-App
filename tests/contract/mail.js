/** Only people get an e-mail out of the app. It leaves through the mail service; what is turned away goes through a Gmail account, when there is one. */
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { createHmac } = require("node:crypto");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const tls = require("node:tls");
const mongoose = require("mongoose");
const { startWorld, until } = require("../local/world.js");
const { USERS } = require("../local/seed.js");
const { createClient } = require("./client.js");

const APP = process.env.CONTRACT_APP;
const skip = APP === "express" && "only in the new app";
// The local Workers runtime trusts only real certificates, so there the mail service takes over: that is tested too.
const trusts = APP === "next";
const SECRET = Buffer.from("a secret only for tests").toString("base64");
let world, base, db, server, dir, refuse = false;
const heard = [];
/** A mail server that speaks just enough, with a certificate made for this run. */
const startServer = async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ohs-smtp-"));
  const [key, cert] = ["key.pem", "cert.pem"].map((name) => path.join(dir, name));
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert, "-days", "1", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost"], { stdio: "ignore" });
  server = tls.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, (socket) => {
    const talk = { lines: [], message: "" };
    let left = "", inside = false;
    socket.on("error", () => {});
    socket.write("220 ready\r\n");
    socket.on("data", (data) => {
      left += data;
      for (let end; (end = left.indexOf("\r\n")) >= 0; ) {
        const line = left.slice(0, end);
        left = left.slice(end + 2);
        if (inside) { if (line === ".") { inside = false; heard.push(talk); socket.write("250 taken\r\n"); } else talk.message += `${line}\n`; continue; }
        talk.lines.push(line);
        if (line.startsWith("EHLO")) socket.write("250-localhost\r\n250 AUTH PLAIN\r\n");
        else if (line.startsWith("AUTH")) socket.write(refuse ? "535 no\r\n" : "235 yes\r\n");
        else if (line === "DATA") { inside = true; socket.write("354 go on\r\n"); } else socket.write("250 yes\r\n");
      }
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return cert;
};
before(async () => {
  if (skip) return;
  const [cert] = await Promise.all([startServer(), startWorld({ withVideo: false }).then((w) => (world = w))]);
  base = await world.start(APP, {
    TURNSTILE_SITE_KEY: "local-site", TURNSTILE_SECRET: "local-secret", TURNSTILE_URL: `${world.mail.url}/human`,
    GMAIL_USER: "academy@example.test", GMAIL_APP_PASSWORD: "abcd efgh ijkl mnop", GMAIL_HOST: "localhost", GMAIL_PORT: String(server.address().port), ...(trusts ? { NODE_EXTRA_CA_CERTS: cert } : {}),
    RESEND_WEBHOOK_SECRET: `whsec_${SECRET}`,
  });
  db = (await mongoose.createConnection(world.mongoUri).asPromise()).db;
}, { timeout: 90_000 });
after(async () => { await db?.client.close(); world?.stop(); server?.close(); if (dir) fs.rmSync(dir, { recursive: true, force: true }); });
const sent = () => [...heard, ...world.mail.messages].length;
const ask = (page, field, values) => createClient(base).submit(page, field, values);
const words = (message) => Buffer.from(/Content-Type: text\/plain[\s\S]*?\n\n([\s\S]*?)\n--/.exec(message)[1], "base64").toString("utf8");

test("a program that fills in the forms makes no account and causes no e-mail", { skip }, async () => {
  for (const human of [{}, { human: "a-program" }]) {
    assert.match((await ask("/signup", "userName", { userName: "برنامج", email: "stranger@example.test", password: "river-stone-7731", ...human })).text, /برنامجاً آلياً/);
    assert.match((await ask("/forgot-password", "email", { email: USERS.finished.email, ...human })).text, /برنامجاً آلياً/);
  }
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.equal(sent(), 0);
  const page = await createClient(base).get("/signup");
  assert.match(page.headers.get("content-security-policy"), /frame-src https:\/\/challenges\.cloudflare\.com/);
  assert.doesNotMatch(page.text, /local-secret/);
});
/** The mail service telling the app what happened, signed as it signs. */
const news = async (type, message, extra = {}, { secret = SECRET, time = Math.floor(Date.now() / 1000) } = {}) => {
  const body = JSON.stringify({ type: `email.${type}`, created_at: new Date().toISOString(), data: { email_id: message.id, to: message.to, tags: Object.fromEntries((message.tags ?? []).map((t) => [t.name, t.value])), ...extra } });
  const signature = createHmac("sha256", Buffer.from(secret, "base64")).update(`msg_1.${time}.${body}`).digest("base64");
  return (await fetch(`${base}/webhooks/resend`, { method: "POST", body, headers: { "content-type": "application/json", "svix-id": "msg_1", "svix-timestamp": String(time), "svix-signature": `v1,bm90IHRoaXM= v1,${signature}` } })).status;
};
const REFUSED = { bounce: { type: "Transient", subType: "General", message: "The recipient's mail server said no.", diagnosticCode: ["smtp; 550-5.7.1 Gmail has detected that this message is likely unsolicited mail due to the very low reputation of the sending domain."] } };
const rowOf = (message) => db.collection("mails").findOne({ _id: new mongoose.Types.ObjectId(message.tags[0].value) });
const clear = () => { heard.length = 0; world.mail.messages.length = 0; };
const join = (email) => ask("/signup", "userName", { userName: "طالب جديد", email, password: "river-stone-7731", human: "a-person" });

test("a person's message leaves through the mail service, and what became of it is written down", { skip }, async () => {
  const said = await join("person@example.test");
  assert.match(said.text || `${said.status} ${said.location}`, /تم تسجيل الحساب/);
  await until(async () => world.mail.messages.length === 1, "the message");
  assert.equal(heard.length, 0);
  const [message] = world.mail.messages;
  assert.equal((await rowOf(message)).kind, "verify");
  assert.equal(await news("delivered", message), 200);
  assert.equal((await rowOf(message)).status, "delivered");
  assert.equal(await news("sent", message), 200); // late news changes nothing
  assert.equal((await rowOf(message)).status, "delivered");
});
test("news without the right signature, or old news, is not believed", { skip }, async () => {
  const [message] = world.mail.messages;
  assert.equal(await news("complained", message, {}, { secret: Buffer.from("someone else's").toString("base64") }), 401);
  assert.equal(await news("complained", message, {}, { time: Math.floor(Date.now() / 1000) - 3600 }), 400);
  assert.equal((await rowOf(message)).status, "delivered");
  assert.equal((await fetch(`${base}/webhooks/resend`)).status, 405);
});
test("a message that was turned away is sent again with a new link, through the Gmail account, whole and in Arabic", { skip }, async () => {
  clear();
  await join("turned-away@example.test");
  await until(async () => world.mail.messages.length === 1, "the message");
  const [first] = world.mail.messages;
  assert.equal(await news("bounced", first, REFUSED), 200);
  const row = await rowOf(first);
  assert.deepEqual([row.status, row.why], ["bounced", "refused"]);
  let again;
  if (trusts) {
    await until(async () => heard.length === 1, "the message by the other way");
    const [{ lines, message }] = heard;
    assert.ok(lines.includes("MAIL FROM:<academy@example.test>") && lines.includes("RCPT TO:<turned-away@example.test>"));
    assert.equal(Buffer.from(lines.find((line) => line.startsWith("AUTH")).split(" ")[2], "base64").toString(), "\0academy@example.test\0abcdefghijklmnop");
    again = words(message);
    assert.equal(world.mail.messages.length, 1);
  } else {
    // The made-up certificate is not trusted there, so the second try falls back to the mail service.
    await until(async () => world.mail.messages.length === 2, "the second try", 20_000);
    again = world.mail.messages[1].text;
  }
  assert.match(again, /توثيق|تأكيد/);
  const link = (text) => /\/verify\/\S+/.exec(text)[0];
  assert.notEqual(link(again), link(first.text));
  assert.match((await createClient(base).get(link(again))).text, /تم توثيق الحساب بنجاح/);
  assert.equal(await news("bounced", first, REFUSED), 200); // the same news twice sends nothing more
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.equal(sent(), 2);
});
test("an address that does not exist gets no second message", { skip }, async () => {
  clear();
  await join("no-such-box@example.test");
  await until(async () => world.mail.messages.length === 1, "the message");
  await news("bounced", world.mail.messages[0], { bounce: { type: "Permanent", subType: "NoEmail", message: "550 5.1.1 The email account that you tried to reach does not exist." } });
  assert.equal((await rowOf(world.mail.messages[0])).why, "noAddress");
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.equal(sent(), 1);
});
test("when the mail service is down, the Gmail account sends at once", { skip: skip || (!trusts && "this runtime cannot trust the made-up certificate") }, async () => {
  clear();
  world.mail.down = true;
  try { await ask("/forgot-password", "email", { email: USERS.student.email, human: "a-person" }); await until(async () => heard.length === 1, "the message"); } finally { world.mail.down = false; }
  assert.match(words(heard[0].message), /\/reset-password\//);
});
/** The last three messages to this domain were turned away a moment ago. */
const refusing = async () => {
  const at = new Date();
  await db.collection("mails").insertMany([1, 2, 3].map((n) => ({ kind: "reset", userId: null, to: `x${n}@example.test`, domain: "example.test", status: "bounced", why: "refused", via: "resend", at, changedAt: at })));
};
test("while a domain refuses us, the Gmail account goes first", { skip: skip || (!trusts && "this runtime cannot trust the made-up certificate") }, async () => {
  clear();
  await refusing();
  await ask("/forgot-password", "email", { email: USERS.fresh.email, human: "a-person" });
  await until(async () => heard.length === 1, "the message");
  assert.equal(world.mail.messages.length, 0);
});
test("when Gmail refuses, the mail service sends it", { skip }, async () => {
  refuse = true;
  clear();
  await refusing();
  await ask("/forgot-password", "email", { email: USERS.finished.email, human: "a-person" });
  await until(async () => world.mail.messages.length === 1, "the message", 20_000);
  assert.match(world.mail.messages[0].text, /\/reset-password\//);
  assert.equal(heard.length, 0);
});
