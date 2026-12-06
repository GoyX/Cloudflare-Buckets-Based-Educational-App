const { AsyncLocalStorage } = require("async_hooks");

// Keeps a short, in-memory trail of what went wrong on the server for each
// student (by account, or by IP when signed out). When a student sends a
// support request, the admin receives that trail with it: failed requests
// (e.g. a video segment answering 403) and console.error / console.warn
// messages raised while serving this student's requests.
//
// Nothing is written to disk and nothing is kept for long: the buffers are
// small, capped, and lost on restart.

const als = new AsyncLocalStorage();

const MAX_KEYS = 1000; // distinct accounts/IPs remembered
const PER_KEY = 30; // entries kept per account/IP
const GLOBAL_MAX = 60; // recent system-wide errors
const MSG_MAX = 300;
const SYSTEM_WINDOW_MS = 15 * 60 * 1000;
const USER_WINDOW_MS = 60 * 60 * 1000;

const buckets = new Map(); // key -> entry[]
const systemErrors = [];

const fmtArg = (a) => {
  if (a instanceof Error) {
    const code = a.code ? ` (code ${a.code})` : "";
    return `${a.name}: ${a.message}${code}`;
  }
  if (typeof a === "string") return a;
  try {
    return JSON.stringify(a);
  } catch {
    return String(a);
  }
};

const clean = (text) =>
  String(text)
    .replace(/\s+/g, " ")
    // other people's e-mail addresses must not travel into someone else's report
    // reset / verify links carry a secret in the path; never copy it into a ticket
    .replace(/(\/reset-password\/)\S+/g, "$1[redacted]")
    .replace(/(\/verify\/)\S+/g, "$1[redacted]")
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[email]")
    .replace(/(password|passwd|token|secret|authorization|cookie)\s*[=:]\s*\S+/gi, "$1=[hidden]")
    .slice(0, MSG_MAX);

const pushTo = (key, entry) => {
  let list = buckets.get(key);
  if (!list) {
    if (buckets.size >= MAX_KEYS) buckets.delete(buckets.keys().next().value);
    list = [];
    buckets.set(key, list);
  }
  list.push(entry);
  if (list.length > PER_KEY) list.shift();
};

const emailOf = (ctx) => {
  const data = ctx && ctx.req && ctx.req.user && ctx.req.user.data;
  return data ? String(data).trim().toLowerCase() : "";
};

// `shared: false` keeps an entry out of the system-wide list. Request lines
// (method + path + status) belong to that student only; the shared list is
// for console errors such as a database outage that explain many reports.
const record = (level, message, ctx, shared = true) => {
  const entry = { t: Date.now(), l: level, m: clean(message) };
  if (ctx) {
    const email = emailOf(ctx);
    if (email) pushTo(`u:${email}`, entry);
    if (ctx.ip) pushTo(`ip:${ctx.ip}`, entry);
  }
  if (level === "error" && shared) {
    systemErrors.push(entry);
    if (systemErrors.length > GLOBAL_MAX) systemErrors.shift();
  }
};

let consoleInstalled = false;
const installConsole = () => {
  if (consoleInstalled) return;
  consoleInstalled = true;
  ["error", "warn"].forEach((level) => {
    const original = console[level].bind(console);
    console[level] = (...args) => {
      try {
        record(level, args.map(fmtArg).join(" "), als.getStore());
      } catch {
        /* logging must never break the app */
      }
      original(...args);
    };
  });
};

// Express middleware: remembers who the request belongs to (so console
// messages raised while serving it can be attributed) and records failures.
const middleware = (req, res, next) => {
  const ctx = { req, ip: req.ip || "", start: Date.now() };
  res.on("finish", () => {
    if (res.statusCode >= 400) {
      const url = String(req.originalUrl || req.url || "").split("?")[0];
      record(
        res.statusCode >= 500 ? "error" : "warn",
        `${req.method} ${url} -> ${res.statusCode} (${Date.now() - ctx.start}ms)`,
        ctx,
        false,
      );
    }
  });
  als.run(ctx, next);
};

/**
 * What the admin gets next to a support request:
 *  - this student's recent entries (by account and by IP, last hour)
 *  - recent errors anywhere on the server (last 15 minutes), because a
 *    database outage affects everyone and explains a lot of reports.
 */
const snapshot = ({ email, ip } = {}) => {
  const now = Date.now();
  const seen = new Set();
  const out = [];

  const take = (list, src, windowMs, limit) => {
    if (!list) return;
    list
      .filter((e) => now - e.t <= windowMs && !seen.has(e))
      .slice(-limit)
      .forEach((e) => {
        seen.add(e);
        out.push({ t: new Date(e.t).toISOString(), l: e.l, m: e.m, src });
      });
  };

  const key = email ? String(email).trim().toLowerCase() : "";
  if (key) take(buckets.get(`u:${key}`), "user", USER_WINDOW_MS, PER_KEY);
  if (ip) take(buckets.get(`ip:${ip}`), "ip", USER_WINDOW_MS, PER_KEY);
  take(systemErrors, "system", SYSTEM_WINDOW_MS, 10);

  return out.sort((a, b) => (a.t < b.t ? -1 : 1));
};

module.exports = { installConsole, middleware, snapshot, record, context: () => als.getStore(), _reset: () => { buckets.clear(); systemErrors.length = 0; } };
