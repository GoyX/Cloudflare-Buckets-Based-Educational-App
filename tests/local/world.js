/**
 * Everything the app needs, on this computer: a real MongoDB, S3-compatible storage, a short encrypted
 * lecture and made-up data. Used by the contract tests, the screenshots and manual checks.
 *
 *   MONGOD=/path/to/mongod node tests/local/world.js     (needs ffmpeg once, for the test lecture)
 *
 * MONGOD defaults to "mongod" on the PATH. MONGO_URI uses a running server instead; its database is
 * ERASED, so only a local address is accepted.
 */
const { spawn, execFileSync } = require("child_process");
const fs = require("fs");
const http = require("http");
const net = require("net");
const os = require("os");
const path = require("path");
const { startS3 } = require("./s3.js");
const { seed } = require("./seed.js");

const ROOT = path.join(__dirname, "..", "..");
const CACHE = path.join(os.tmpdir(), "ohs-local");

const answers = (port) =>
  new Promise((resolve) => {
    const socket = net.connect(port, "127.0.0.1", () => { socket.destroy(); resolve(true); });
    socket.on("error", () => resolve(false));
  });
const until = async (check, what, ms = 20_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`${what} did not start in time`);
};
const freePort = () =>
  new Promise((resolve) => {
    const server = net.createServer().listen(0, "127.0.0.1", () => { const { port } = server.address(); server.close(() => resolve(port)); });
  });

const startMongo = async () => {
  if (process.env.MONGO_URI) {
    if (!/^mongodb:\/\/(127\.0\.0\.1|localhost)[:/]/.test(process.env.MONGO_URI)) throw new Error("MONGO_URI must be a local address: the test data replaces everything in it");
    return { uri: process.env.MONGO_URI, stop: () => {} };
  }
  for (let attempt = 0; ; attempt++) {
    const port = await freePort();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ohs-mongo-"));
    const child = spawn(process.env.MONGOD || "mongod", ["--dbpath", dir, "--port", String(port), "--bind_ip", "127.0.0.1", "--wiredTigerCacheSizeGB", "0.25", "--quiet"], { stdio: "ignore" });
    const stop = () => { child.kill("SIGKILL"); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10 }); };
    let failure = null;
    child.on("error", (error) => (failure = error));
    child.on("exit", (code) => (failure ??= new Error(`mongod stopped with ${code}`)));
    try {
      await until(() => { if (failure) throw failure; return answers(port); }, "mongod");
      await new Promise((r) => setTimeout(r, 200)); // another test run may have taken the same port a moment earlier
      if (failure) throw failure;
      return { uri: `mongodb://127.0.0.1:${port}/ohs-local`, stop };
    } catch (error) {
      stop();
      if (error.code === "ENOENT" || attempt === 2) throw error;
    }
  }
};

/** Stands in for the language model: texts about the same made-up subject get the same numbers. AI_URL=<world.mail.url>/meaning turns it on. */
const SUBJECTS = [/محاسب|نقود|أموال/, /Python|برمج|كود/i, /عظام|هيكل|جسم/];
const meaningOf = (text) => [...SUBJECTS.map((subject) => (subject.test(text) ? 1 : 0)), SUBJECTS.some((subject) => subject.test(text)) ? 0 : 1];

/** Stands in for the e-mail service: keeps every message instead of sending it, and can be asked what became of one (`fate` decides; `down` makes it fail). TURNSTILE_URL=<world.mail.url>/human lets only "a-person" pass. */
const startMail = () =>
  new Promise((resolve) => {
    const messages = [], batches = [];
    const mail = { messages, batches, down: false, fate: () => ({ last_event: "delivered" }) };
    let n = 0;
    const keep = (message) => { const id = `local-${++n}`; messages.push({ ...message, id, at: new Date().toISOString() }); return { id }; };
    const known = [];
    const shown = ({ id, to, subject, at }) => ({ object: "email", id, to, subject, created_at: at, ...mail.fate(to[0]) });
    const server = http.createServer(async (req, res) => {
      let body = "";
      for await (const chunk of req) body += chunk;
      if (req.url === "/meaning") return void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ result: { data: JSON.parse(body).text.map(meaningOf) } }));
      if (req.url === "/human") return void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(JSON.parse(body).response === "a-person" ? { success: true } : { success: false, "error-codes": ["invalid-input-response"] }));
      const answer = (status, value) => void res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
      if (mail.down) return answer(500, { name: "application_error", message: "down for a test" });
      if (req.method === "GET" && req.url.startsWith("/emails?")) return answer(200, { object: "list", has_more: false, data: known.map(shown).reverse() });
      if (req.method === "GET") { const one = known.find((m) => req.url === `/emails/${m.id}`); return one ? answer(200, shown(one)) : answer(404, { name: "not_found" }); }
      if (req.url === "/emails/batch") { const all = JSON.parse(body); batches.push({ key: req.headers["idempotency-key"], mode: req.headers["x-batch-validation"], size: all.length }); const data = all.map(keep); known.push(...messages.slice(-all.length)); return answer(200, { data }); }
      if (req.method === "POST" && body) { const made = keep(JSON.parse(body)); known.push(messages.at(-1)); return answer(200, made); }
      answer(200, {});
    });
    server.listen(0, "127.0.0.1", () => resolve(Object.assign(mail, { server, known, url: `http://127.0.0.1:${server.address().port}` })));
  });

/** A 20-second lecture made by the project's own encoder, so it is stored exactly like a real one. */
const testLecture = () => {
  const dir = path.join(CACHE, "lecture");
  if (!fs.existsSync(path.join(dir, "manifest.json"))) {
    fs.mkdirSync(CACHE, { recursive: true });
    const input = path.join(CACHE, "input.mp4");
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=1280x720:rate=25:duration=20", "-f", "lavfi", "-i", "sine=frequency=330:duration=20", "-c:v", "libx264", "-preset", "veryfast", "-b:v", "1200k", "-g", "50", "-pix_fmt", "yuv420p", "-c:a", "aac", input]);
    const script = `require(${JSON.stringify(path.join(ROOT, "scripts/lib/encodeOne.js"))}).encodeOneVideo({ inputPath: ${JSON.stringify(input)}, outputRoot: ${JSON.stringify(CACHE)}, baseUrl: "https://example.test", folderName: "lecture" })`;
    execFileSync(process.execPath, ["-e", script], { stdio: "ignore" });
  }
  const files = {};
  for (const name of ["master.m3u8", ...["480p", "original"].flatMap((q) => fs.readdirSync(path.join(dir, q)).map((f) => `${q}/${f}`))]) files[name] = fs.readFileSync(path.join(dir, name));
  return { files, keyHex: JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8")).keyHex };
};

const MEANING = "/meaning";
/** Settings for an app process that should use this world. */
const envFor = (world, port, extra = {}) => ({
  PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "development", PORT: String(port), BASE_URL: `http://127.0.0.1:${port}`, MONGO_URI: world.mongoUri,
  PRIVATE_KEY: "local-only-local-only-local-only-local-only-0123456789", R2_ACCOUNT_ID: "local", R2_ACCESS_KEY_ID: "local", R2_SECRET_ACCESS_KEY: "local", R2_BUCKET: "files", R2_ENDPOINT: world.s3.url,
  RESEND_API_KEY: "re_local", RESEND_BASE_URL: world.mail.url, SUPER_ADMIN_EMAILS: "super@example.test", THUMBNAIL_STORAGE: "r2", LOG_LEVEL: "warn", SUPPORT_TELEGRAM_URL: "https://t.me/example_support", AI_URL: world.mail.url + MEANING, ...extra,
});

const startWorld = async ({ withVideo = true } = {}) => {
  const [mongo, s3, mail] = await Promise.all([startMongo(), startS3(), startMail()]);
  const video = withVideo ? testLecture() : null;
  const reseed = () => seed({ uri: mongo.uri, put: (key, body, headers) => s3.put(`files/${key}`, body, headers), video });
  await reseed();
  const apps = [];
  const world = { mongoUri: mongo.uri, s3, mail, reseed };
  /** Runs today's Express app against this world. */
  world.startExpress = async (extra) => {
    const port = await freePort();
    const child = spawn(process.execPath, ["src/app.js"], { cwd: ROOT, env: envFor(world, port, extra), stdio: ["ignore", process.env.SHOW_LOGS ? "inherit" : "ignore", "inherit"] });
    apps.push(child);
    await until(async () => (await fetch(`http://127.0.0.1:${port}/healthz`).catch(() => null))?.ok, "the app");
    return `http://127.0.0.1:${port}`;
  };
  /** Runs the new app (web/) as it runs on a Node server. Build it first: npm --prefix web run build. */
  world.startNext = async (extra) => {
    const port = await freePort();
    const child = spawn(process.execPath, ["dist/node.mjs"], { cwd: path.join(ROOT, "web"), env: envFor(world, port, { LOCAL_TEST: "1", ...extra }), stdio: ["ignore", process.env.SHOW_LOGS ? "inherit" : "ignore", "inherit"] });
    apps.push(child);
    await until(async () => (await fetch(`http://127.0.0.1:${port}/healthz`).catch(() => null))?.ok, "the new app");
    return `http://127.0.0.1:${port}`;
  };
  /** Runs the new app as it runs on Cloudflare Workers, in their own runtime. Build it first: npm --prefix web run build:worker. */
  world.startWorker = async (extra) => {
    const [port, inspector] = [await freePort(), await freePort()];
    const { PATH, HOME, NODE_ENV, PORT, ...vars } = envFor(world, port, { LOCAL_TEST: "1", ...extra });
    const state = fs.mkdtempSync(path.join(os.tmpdir(), "ohs-worker-"));
    const settings = path.join(state, "vars.env");
    fs.writeFileSync(settings, Object.entries(vars).map(([name, value]) => `${name}=${JSON.stringify(value)}`).join("\n"));
    const child = spawn(path.join(ROOT, "web/node_modules/.bin/wrangler"), ["dev", "--local", "--ip", "127.0.0.1", "--port", String(port), "--inspector-port", String(inspector), "--persist-to", state, "--env-file", settings, "--show-interactive-dev-session=false", "--log-level", process.env.SHOW_LOGS ? "log" : "error"], { cwd: path.join(ROOT, "web"), env: { PATH, HOME, WRANGLER_SEND_METRICS: "false" }, stdio: ["ignore", process.env.SHOW_LOGS ? "inherit" : "ignore", "inherit"], detached: true });
    apps.push({ kill: () => { try { process.kill(-child.pid, "SIGKILL"); } catch { /* already gone */ } fs.rmSync(state, { recursive: true, force: true, maxRetries: 5 }); } });
    await until(async () => (await fetch(`http://127.0.0.1:${port}/healthz`).catch(() => null))?.ok, "the worker", 60_000);
    return `http://127.0.0.1:${port}`;
  };
  /** The app a test run was asked for: "express" (today's), "next" (on Node) or "worker" (on Workers). */
  world.start = (which, extra) => ({ express: world.startExpress, next: world.startNext, worker: world.startWorker })[which](extra);
  world.stop = () => { for (const app of apps) app.kill("SIGKILL"); for (const { server } of [s3, mail]) { server.closeAllConnections(); server.close(); } mongo.stop(); };
  return world;
};

module.exports = { startWorld, envFor, freePort, until };

if (require.main === module) {
  startWorld().then(async (world) => {
    const { USERS, PASSWORD } = require("./seed.js");
    console.log(`App:      ${await (process.argv.includes("--next") ? world.startNext() : world.startExpress())}\nDatabase: ${world.mongoUri}\nPassword: ${PASSWORD}\nAccounts: ${Object.values(USERS).map((u) => u.email).join(", ")}`);
    process.on("SIGINT", () => { world.stop(); process.exit(0); });
  });
}
