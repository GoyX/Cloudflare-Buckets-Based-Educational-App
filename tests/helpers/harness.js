/**
 * Boots the real Express app with fake models, a captured mail transport and a tiny
 * cookie-aware HTTP client. Call setup() BEFORE requiring anything from ../../src.
 */
const path = require("path");
const os = require("os");
const fs = require("fs");
const Module = require("module");
const { FakeModel } = require("./fakeDb.js");

const SRC = path.join(__dirname, "..", "..", "src");

function setup(extraEnv = {}) {
  const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), "ohs-uploads-"));
  Object.assign(process.env, {
    NODE_ENV: "test",
    PRIVATE_KEY: "test-private-key-test-private-key-test-private-key-0123456789",
    BASE_URL: "http://localhost",
    MONGO_URI: "mongodb://fake/test",
    BCRYPT_ROUNDS: "4",
    UPLOAD_DIR: uploadDir,
    R2_ACCOUNT_ID: "acct", R2_ACCESS_KEY_ID: "k", R2_SECRET_ACCESS_KEY: "s", R2_BUCKET: "b",
    RESEND_API_KEY: "re_test",
    ...extraEnv,
  });

  const models = {
    User: new FakeModel("User", { hidden: ["password"], unique: ["email", "userId"] }),
    Otp: new FakeModel("Otp"),
    SupportTicket: new FakeModel("SupportTicket"),
    AppStatus: new FakeModel("AppStatus"),
    Course: new FakeModel("Course"),
    SessionGroup: new FakeModel("SessionGroup"),
    Block: new FakeModel("Block"),
    Counter: new FakeModel("Counter"),
    CourseDocument: new FakeModel("CourseDocument", { uniqueTogether: [["videoId", "slot"]], timestamps: true }),
    Notification: new FakeModel("Notification", { timestamps: true }),
    PushSubscription: new FakeModel("PushSubscription", { unique: ["endpoint"], timestamps: true }),
    ActivityDay: new FakeModel("ActivityDay"),
    LectureProgress: new FakeModel("LectureProgress"),
    FileDownload: new FakeModel("FileDownload"),
    SignIn: new FakeModel("SignIn"),
    AdminAction: new FakeModel("AdminAction"),
    Settings: new FakeModel("Settings"),
  };
  const inject = (rel, exportsObj) => {
    const file = require.resolve(path.join(SRC, rel));
    const m = new Module(file); m.filename = file; m.loaded = true; m.exports = exportsObj;
    require.cache[file] = m;
  };
  inject("models/user.js", models.User);
  inject("models/otp.js", models.Otp);
  inject("models/supportTicket.js", models.SupportTicket);
  inject("models/appStatus.js", models.AppStatus);
  inject("models/course.js", models.Course);
  inject("models/session.js", models.SessionGroup);
  inject("models/block.js", models.Block);
  inject("models/counter.js", models.Counter);
  inject("models/courseDocument.js", models.CourseDocument);
  inject("models/notification.js", models.Notification);
  inject("models/pushSubscription.js", models.PushSubscription);
  inject("models/activityDay.js", models.ActivityDay);
  inject("models/lectureProgress.js", models.LectureProgress);
  inject("models/fileDownload.js", models.FileDownload);
  inject("models/signIn.js", models.SignIn);
  inject("models/adminAction.js", models.AdminAction);
  inject("models/settings.js", models.Settings);
  inject("utils/db.js", async () => ({}));

  const mailer = require(path.join(SRC, "utils/nodemailer.js"));
  const outbox = [];
  mailer.setTransport(async (m) => { outbox.push(m); return { data: { id: "test" }, error: null }; });

  const { resetConfig, getConfig } = require(path.join(SRC, "config"));
  resetConfig();
  const app = require(path.join(SRC, "app.js"));
  return { models, outbox, app, getConfig, uploadDir, src: SRC };
}

async function start(app) {
  const server = await new Promise((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const jar = new Map();

  const request = async (method, url, { form, json, headers = {}, csrf = true, body } = {}) => {
    const h = { ...headers };
    const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
    if (cookie) h.cookie = cookie;
    let payload = body;
    if (form) {
      const fields = { ...form };
      if (csrf && fields._csrf === undefined) fields._csrf = await client.csrfToken();
      payload = new URLSearchParams(fields).toString();
      h["content-type"] = "application/x-www-form-urlencoded";
    } else if (json !== undefined) {
      payload = JSON.stringify(json);
      h["content-type"] = h["content-type"] || "application/json";
      if (csrf && !h["x-csrf-token"]) h["x-csrf-token"] = await client.csrfToken();
    }
    const cookieHeader = [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
    if (cookieHeader) h.cookie = cookieHeader;
    const res = await fetch(base + url, { method, headers: h, body: payload, redirect: "manual" });
    for (const sc of res.headers.getSetCookie()) {
      const [pair] = sc.split(";"); const i = pair.indexOf("=");
      const name = pair.slice(0, i), value = pair.slice(i + 1);
      /Max-Age=0|Expires=Thu, 01 Jan 1970/i.test(sc) ? jar.delete(name) : jar.set(name, value);
    }
    const text = await res.text();
    return { status: res.status, headers: res.headers, text, location: res.headers.get("location") };
  };

  const client = {
    base, jar, request,
    cookieHeader: () => [...jar].map(([k, v]) => `${k}=${v}`).join("; "),
    get: (u, o) => request("GET", u, o),
    post: (u, o) => request("POST", u, o),
    async csrfToken() {
      const res = await fetch(base + "/offline", { headers: { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") }, redirect: "manual" });
      for (const sc of res.headers.getSetCookie()) { const [pair] = sc.split(";"); const i = pair.indexOf("="); jar.set(pair.slice(0, i), pair.slice(i + 1)); }
      const html = await res.text();
      const m = html.match(/name="csrf-token" content="([^"]+)"/);
      return m ? m[1] : "";
    },
    close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }),
  };
  return client;
}

module.exports = { setup, start, SRC };
