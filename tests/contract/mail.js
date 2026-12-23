/** Only people get an e-mail out of the app, and it can leave through a Gmail account instead of the mail service. */
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const tls = require("node:tls");
const { startWorld, until } = require("../local/world.js");
const { USERS } = require("../local/seed.js");
const { createClient } = require("./client.js");

const APP = process.env.CONTRACT_APP;
const skip = APP === "express" && "only in the new app";
// The local Workers runtime trusts only real certificates, so there the mail service takes over: that is tested too.
const trusts = APP === "next";
let world, base, server, dir, refuse = false;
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
  });
}, { timeout: 90_000 });
after(() => { world?.stop(); server?.close(); if (dir) fs.rmSync(dir, { recursive: true, force: true }); });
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
test("a person's message leaves through the Gmail account, whole and in Arabic", { skip: skip || (!trusts && "this runtime cannot trust the made-up certificate") }, async () => {
  const said = await ask("/signup", "userName", { userName: "طالب جديد", email: "person@example.test", password: "river-stone-7731", human: "a-person" });
  assert.match(said.text || `${said.status} ${said.location}`, /تم تسجيل الحساب/);
  await until(async () => heard.length === 1, "the message");
  const [{ lines, message }] = heard;
  assert.ok(lines.includes("MAIL FROM:<academy@example.test>") && lines.includes("RCPT TO:<person@example.test>"));
  assert.equal(Buffer.from(lines.find((line) => line.startsWith("AUTH")).split(" ")[2], "base64").toString(), "\0academy@example.test\0abcdefghijklmnop");
  assert.match(words(message), /توثيق|تأكيد/);
  const link = /\/verify\/\S+/.exec(words(message))[0];
  assert.match((await createClient(base).get(link)).text, /تم توثيق الحساب بنجاح/);
  assert.equal(world.mail.messages.length, 0);
});
test("when Gmail refuses, the mail service sends it", { skip }, async () => {
  refuse = true;
  heard.length = 0;
  await ask("/forgot-password", "email", { email: USERS.finished.email, human: "a-person" });
  await until(async () => world.mail.messages.length === 1, "the message", 20_000);
  assert.match(world.mail.messages[0].text, /\/reset-password\//);
  assert.equal(heard.length, 0);
});
