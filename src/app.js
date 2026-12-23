require("dotenv").config();

// bcrypt (logins), file reads and DNS lookups all share libuv's small default
// thread pool (4). A burst of logins used to be able to stall static files and
// video requests behind slow password hashes. Must be set before first use.
if (!process.env.UV_THREADPOOL_SIZE) process.env.UV_THREADPOOL_SIZE = "16";

// Keep a short per-student trail of server errors so a support request can
// carry it to the admins. Installed first so every later console.error counts.
const serverLog = require("./utils/serverLog.js");
serverLog.installConsole();

const { getConfig } = require("./config");
let config;
try {
  config = getConfig();
} catch (error) {
  // Unsafe or missing configuration is a deploy-time bug: refuse to start.
  if (require.main === module) {
    process.stderr.write(`${error.message}\n`);
    process.exit(1);
  }
  throw error;
}
const logger = require("./utils/logger.js");
const express = require("express");
const compression = require("compression");
const crypto = require("crypto");
const fs = require("fs");
const mongoose = require("mongoose");
const cookieParser = require("cookie-parser");
const connectDB = require("./utils/db.js");
const counter = require("./utils/viewsCounter.js");
const settings = require("./utils/settings.js");
const routes = require("./routes/routes.js");
const protectRoute = require("./utils/jwt.js");
const { securityHeaders } = require("./middleware/security.js");
const csrf = require("./middleware/csrfInstance.js");
const { limit } = require("./middleware/limit.js");
const { rejectOperatorInjection } = require("./middleware/sanitize.js");
const { requestContext } = require("./middleware/requestContext.js");
const { notFound: _unusedNotFound, errorHandler } = require("./middleware/errorHandlers.js");
const { renderError } = require("./utils/respond.js");
const path = require("path");

const app = express();

const isProduction = process.env.NODE_ENV === "production";
const publicDir = path.join(__dirname, "public");

app.set("trust proxy", config.trustProxy);
app.set("query parser", "simple"); // flat query strings: no nested-object injection
app.disable("x-powered-by");

app.set("view engine", "ejs");
// Templates live OUTSIDE the static root (they used to be downloadable at /views/*.ejs).
app.set("views", path.join(__dirname, "views"));
app.locals.thumbAttrs = require("./utils/storageEngine.js").thumbAttrs;
app.locals.coverSrc = require("./utils/storageEngine.js").coverSrc;
app.locals.documentIcon = require("./utils/documentTypes.js").iconFor;
app.locals.documentLimits = () => require("./utils/documentStore.js").limits();
app.locals.csrfToken = ""; // overridden per request by the CSRF middleware
app.locals.telegramUrl = process.env.TELEGRAM_URL || "https://t.me/";
app.locals.oneDeviceLimit = true;
// Web Push: the public signing key, and a marker that changes with every sign-in so the
// browser knows to register its subscription again.
app.locals.pushPublicKey = () => require("./utils/webPush.js").publicKey();
app.locals.sessionMarker = (user) =>
  user && user.sessionId ? crypto.createHash("sha1").update(String(user.sessionId)).digest("hex").slice(0, 16) : "";

// Cache-busting URLs for the shared CSS/JS: asset("/styles/build.css") ->
// "/styles/build.css?v=<hash>". A changed file gets a new URL, so versioned
// assets can be cached for a year without ever serving stale code after a
// deploy. If anything goes wrong the plain URL is returned (still works).
const assetVersions = new Map();
app.locals.asset = (urlPath) => {
  try {
    if (isProduction && assetVersions.has(urlPath)) {
      return `${urlPath}?v=${assetVersions.get(urlPath)}`;
    }
    const filePath = path.join(publicDir, urlPath);
    if (!filePath.startsWith(publicDir)) return urlPath;
    const version = isProduction
      ? crypto.createHash("md5").update(fs.readFileSync(filePath)).digest("hex").slice(0, 10)
      : Math.floor(fs.statSync(filePath).mtimeMs).toString(36);
    if (isProduction) assetVersions.set(urlPath, version);
    return `${urlPath}?v=${version}`;
  } catch {
    return urlPath;
  }
};

// Small template helpers.
//  - userKey: a short, non-reversible id so per-student data kept in the
//    browser (watch progress) is not shared between accounts on one device.
//  - formatDuration: 754 -> "12:34".
app.locals.userKey = (user) =>
  user && user.data
    ? crypto.createHash("sha1").update(String(user.data)).digest("hex").slice(0, 12)
    : "";
app.locals.formatDuration = (seconds) => {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  if (!total) return "";
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = h ? String(m).padStart(2, "0") : String(m);
  return `${h ? `${h}:` : ""}${mm}:${String(s).padStart(2, "0")}`;
};

// Lets the shared navbar highlight the page the student is on.
app.use((req, res, next) => {
  res.locals.currentPath = req.path;
  next();
});

// Request id + structured access log (route TEMPLATE only, so reset/verify tokens that
// travel in the path never reach the logs; morgan printed the raw URL).
app.use(requestContext);

// Liveness/readiness first: before any heavy middleware, never rate limited.
// (route registered below, next to the original implementation)

app.use(securityHeaders(config));

// Video segments and course documents are served byte for byte: compressing them would
// delay video and break Content-Length / Range for downloads. Both routes also skip the
// page-only middleware below and have their own limits.
const isMedia = (req) => req.path.startsWith("/stream/") || req.path.startsWith("/documents/");

// HTML, CSS and JS shrink by ~70-80%.
app.use(
  compression({
    threshold: 1024,
    brotli: { params: { [require("zlib").constants.BROTLI_PARAM_QUALITY]: 4 } },
    filter: (req, res) => !isMedia(req) && compression.filter(req, res),
  }),
);

const DAY = 24 * 60 * 60;
app.use(
  express.static(publicDir, {
    dotfiles: "ignore",
    index: false,
    setHeaders: (res, filePath) => {
      const versioned = res.req && res.req.query && res.req.query.v;
      const rel = path.relative(publicDir, filePath).split(path.sep).join("/");
      if (versioned || rel.startsWith("fonts/") || rel.startsWith("js/vendor/")) {
        // URL changes whenever the file does (or the file is a pinned vendor asset).
        res.set("Cache-Control", `public, max-age=${365 * DAY}, immutable`);
      } else if (!isProduction) {
        return;
      } else if (rel.startsWith("uploads/")) {
        // Thumbnails are saved under random names and never rewritten.
        res.set("Cache-Control", `public, max-age=${30 * DAY}, immutable`);
      } else if (/^(icons|images|avatars)\//.test(rel)) {
        res.set("Cache-Control", `public, max-age=${7 * DAY}`);
      }
    },
  }),
);

// The service worker (push notifications only). Served from the root so it covers the whole
// site, and never cached, so a new version reaches devices on their next visit.
const serviceWorkerFile = path.join(__dirname, "sw", "sw.js");
app.get("/sw.js", (req, res) => {
  res.set({ "Cache-Control": "no-store", "Content-Type": "text/javascript; charset=utf-8", "Service-Worker-Allowed": "/" });
  res.sendFile(serviceWorkerFile, { cacheControl: false });
});

// Thumbnails stored in R2 (ephemeral-disk hosts). Placed with the static files,
// before cookies/CSRF/rate limiting, because it is just as public and cheap.
app.get("/uploads/:name", (req, res, next) =>
  require("./controllers/thumbnail.controllers.js").thumbnailGET(req, res, next).catch(next),
);

app.use(cookieParser());
// Small bodies by default; only the upload-URL endpoint may carry thousands of paths.
// The telemetry beacons bring their own tiny parsers (below).
const smallJson = express.json({ limit: "64kb" });
const uploadJson = express.json({ limit: "1mb" });
const OWN_PARSER = new Set(["/api/vitals", "/csp-report"]);
app.use((req, res, next) => {
  if (OWN_PARSER.has(req.path)) return next();
  return (req.path === "/admin/videos/upload-urls" ? uploadJson : smallJson)(req, res, next);
});
// extended:false => flat key/value pairs only (no qs nested-object parsing)
app.use(express.urlencoded({ extended: false, limit: "256kb", parameterLimit: 5000 }));
app.use(rejectOperatorInjection);
app.use((req, res, next) => (isMedia(req) || req.path === "/healthz" ? next() : csrf.middleware(req, res, next)));
app.use((req, res, next) =>
  isMedia(req)
    ? next()
    : limit({ name: "global", max: 600, windowMs: 60 * 1000, enabled: config.security.rateLimitEnabled })(req, res, next),
);

// From here on: remember who each request belongs to and record failures.
app.use(serverLog.middleware);

// NOTE: the /smtp-test diagnostic route was removed. Mail is sent through Resend (HTTP API),
// so an SMTP probe tested nothing the app uses, and it let any admin session make the server
// open outbound SMTP connections with the mail credentials.

const pingDatabase = () => {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("database ping timed out")), 3000);
  });
  const ping = mongoose.connection.readyState === 1 && mongoose.connection.db
    ? mongoose.connection.db.admin().ping()
    : Promise.reject(new Error("database not connected"));
  return Promise.race([ping, timeout]).finally(() => clearTimeout(timer));
};

app.get("/healthz", async (req, res) => {
  try {
    await pingDatabase();
    // R2 state is informational only: failing health on a Cloudflare incident would just make the host
      // restart-loop a healthy process.
      return res.status(200).json({ success: "true", r2: require("./utils/videoDelivery.js").getHealth() });
  } catch (error) {
    console.error("healthz: database check failed:", error.message);
    connectDB().catch(() => {});
    return res.status(503).json({ success: "false" });
  }
});

const WEB_VITALS = { LCP: 60000, FCP: 60000, TTFB: 60000, INP: 60000, CLS: 10 };
const normalizeMetricPath = (p) => {
  if (typeof p !== "string" || !/^\/[A-Za-z0-9/_.:-]{0,100}$/.test(p)) return "other";
  const segments = p.split("/");
  if (/^(reset-password|verify)$/.test(segments[1] || "") && segments.length > 2) return `/${segments[1]}/:token`;
  return segments
    .map((seg) => {
      if (/^[0-9a-f]{24}$/i.test(seg)) return ":id";
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(seg)) return ":id";
      if (/^\d+$/.test(seg)) return ":n";
      if (/^[A-Za-z0-9_-]{32,}$/.test(seg)) return ":token";
      return seg;
    })
    .join("/");
};
const beaconLimit = limit({ name: "beacon", max: 60, windowMs: 60 * 1000, enabled: config.security.rateLimitEnabled, json: true });
app.post("/api/vitals", beaconLimit, express.json({ type: ["application/json", "text/plain"], limit: "2kb" }), rejectOperatorInjection, (req, res) => {
  const { name, value } = req.body || {};
  const max = WEB_VITALS[name];
  if (max === undefined || typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > max) return res.sendStatus(400);
  logger.info("web_vital", { metric: name, value: Math.round(value * 1000) / 1000, path: normalizeMetricPath(req.body.path) });
  return res.sendStatus(204);
});
app.post("/csp-report", beaconLimit, express.json({ type: ["application/csp-report", "application/json"], limit: "8kb" }), (req, res) => {
  const r = (req.body && req.body["csp-report"]) || {};
  const clip = (v) => (typeof v === "string" ? v.slice(0, 200) : undefined);
  logger.warn("csp.violation", { directive: clip(r["violated-directive"]), blocked: clip(r["blocked-uri"]), page: clip(String(r["document-uri"] || "").split("?")[0]), source: clip(r["source-file"]) });
  return res.sendStatus(204);
});

// Per-user HTML must be revalidated by the browser (media endpoints set their own policy).
app.use((req, res, next) => {
  if (!req.path.startsWith("/stream/") && !res.getHeader("Cache-Control")) res.setHeader("Cache-Control", "private, no-cache");
  next();
});

// What a super admin set on the settings page, for this request's code and templates.
// The support link: the one saved there, else TELEGRAM_URL (e.g. https://t.me/your_username).
app.use(async (req, res, next) => {
  if (isMedia(req)) return next();
  const values = await settings.load();
  res.locals.telegramUrl = values.supportTelegramUrl;
  res.locals.oneDeviceLimit = values.oneDeviceLimit;
  return next();
});

app.use(counter.count);

// A signed-in student who opened a page was active today (analytics).
app.use((req, res, next) => {
  res.on("finish", () => {
    if (req.method === "GET" && res.statusCode === 200 && req.user && String(res.getHeader("content-type")).startsWith("text/html")) {
      require("./utils/analytics.js").present(req.user);
    }
  });
  next();
});

app.use(routes);

app.use((req, res) => {
  res.status(404);

  // Missing files (an old thumbnail after a redeploy, a favicon...) get a tiny
  // plain answer instead of a full rendered error page.
  if (/\.[a-z0-9]{2,5}$/i.test(req.path)) {
    return res.type("text/plain").send("Not found");
  }

  // Look the visitor up so the navbar still shows them as signed in.
  protectRoute.checkAuth(req, res, () => {
    const renderData = {
      css: "error.css",
      error: "الصفحة غير موجودة (404)",
      back: "/",
      user: req.user || null,
    };

    res.render("error", renderData, (err, html) => {
      if (err) {
        return res.send(
          `<html><head><meta charset="utf-8"><title>Not Found</title></head><body><h1>الصفحة غير موجودة (404)</h1><a href="/">العودة</a></body></html>`,
        );
      }
      res.send(html);
    });
  });
});

app.use(errorHandler);

// Last-resort process handlers: all route handlers are wrapped, so a stray rejection is a
// bug in background work. Record it and keep serving; crash on truly unknown exceptions.
process.on("unhandledRejection", (reason) =>
  logger.error("process.unhandled_rejection", { err: reason instanceof Error ? reason : new Error(String(reason)) }),
);

const start = () => {
  const PORT = config.port;
  connectDB()
    .then((conn) => {
      if (!conn) {
        console.error("Could not connect to MongoDB. Exiting.");
        process.exit(1);
      }
      for (const warning of config.warnings) logger.warn("config.warning", { warning });
      const server = app.listen(PORT, "0.0.0.0", () => {
        logger.info("server.listening", { port: PORT, env: config.nodeEnv });
      });
      // Reverse proxies / load balancers keep connections open for up to a
      // minute. Node's default (5s) closes them first, which shows up as
      // random 502s and dropped video segments. Stay open longer than they do.
      server.keepAliveTimeout = 65 * 1000;
      server.headersTimeout = 66 * 1000;
      counter.start && counter.start();
      require("./utils/documentStore.js").startCleanup();
      require("./utils/notifications.js").announcePending();
      // One-off removal of never-verified accounts: does nothing unless CLEANUP_UNVERIFIED is set.
      require("./utils/cleanupUnverified.js").runFromEnv(connectDB);
      // Deploys and restarts send SIGTERM: finish what's in flight, save the
      // pending view count, then exit.
      let shuttingDown = false;
      const shutdown = (signal, exitCode = 0) => {
        if (shuttingDown) return;
        shuttingDown = true;
        logger.info("server.shutting_down", { signal });
        const forceExit = setTimeout(() => process.exit(exitCode || 1), 8000);
        forceExit.unref();
        server.close(async () => {
          try {
            // Send what is still queued, but never hold the shutdown for it.
            await Promise.race([require("./utils/notifications.js").idle(), new Promise((r) => setTimeout(r, 4000).unref())]);
            await counter.flush();
            await mongoose.disconnect();
          } catch (error) {
            console.error("Shutdown cleanup error:", error);
          }
          process.exit(exitCode);
        });
        if (typeof server.closeIdleConnections === "function") {
          server.closeIdleConnections();
        }
      };
      process.on("SIGTERM", () => shutdown("SIGTERM"));
      process.on("SIGINT", () => shutdown("SIGINT"));
      process.on("uncaughtException", (err) => {
        logger.error("process.uncaught_exception", { err });
        shutdown("uncaughtException", 1);
      });
    })
    .catch((err) => {
      console.error("Startup error:", err);
      process.exit(1);
    });
};

// Importing this file (tests) must not open ports or connect to the database.
if (require.main === module) start();

module.exports = app;
module.exports.normalizeMetricPath = normalizeMetricPath;
