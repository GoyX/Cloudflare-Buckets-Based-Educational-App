require("dotenv").config();

// bcrypt (logins), file reads and DNS lookups all share libuv's small default
// thread pool (4). A burst of logins used to be able to stall static files and
// video requests behind slow password hashes. Must be set before first use.
if (!process.env.UV_THREADPOOL_SIZE) process.env.UV_THREADPOOL_SIZE = "16";

// Keep a short per-student trail of server errors so a support request can
// carry it to the admins. Installed first so every later console.error counts.
const serverLog = require("./utils/serverLog.js");
serverLog.installConsole();

const express = require("express");
const compression = require("compression");
const crypto = require("crypto");
const fs = require("fs");
const mongoose = require("mongoose");
const morgan = require("morgan");
const cookieParser = require("cookie-parser");
const connectDB = require("./utils/db.js");
const counter = require("./utils/viewsCounter.js");
const routes = require("./routes/routes.js");
const protectRoute = require("./utils/jwt.js");
const path = require("path");

const app = express();

const isProduction = process.env.NODE_ENV === "production";
const publicDir = path.join(__dirname, "public");

app.set("trust proxy", 1);
app.disable("x-powered-by");

app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "/public/views"));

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

// Where students contact us to pay / get help. Set TELEGRAM_URL on the server
// (for example https://t.me/your_username).
app.locals.telegramUrl = process.env.TELEGRAM_URL || "https://t.me/";

// Lets the shared navbar highlight the page the student is on.
app.use((req, res, next) => {
  res.locals.currentPath = req.path;
  next();
});

if (process.env.NODE_ENV !== "test") {
  // Per-request logging used to print every static file and every video
  // segment (several lines per second per viewer) synchronously. In
  // production only page requests and failures are logged.
  app.use(
    morgan(isProduction ? "tiny" : "dev", {
      skip: (req, res) =>
        isProduction &&
        res.statusCode < 400 &&
        (req.path.startsWith("/stream/") || /\.[a-z0-9]+$/i.test(req.path)),
    }),
  );
}

// Basic hardening headers. (No Content-Security-Policy on purpose: the pages
// use inline scripts and several CDNs, so a CSP needs its own careful pass.)
app.use((req, res, next) => {
  res.set({
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "SAMEORIGIN",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  });
  if (isProduction && req.secure) {
    res.set("Strict-Transport-Security", "max-age=15552000");
  }
  next();
});

// HTML, CSS and JS shrink by ~70-80%. Video segments are skipped: they are
// already compressed and must not be delayed.
app.use(
  compression({
    threshold: 1024,
    filter: (req, res) =>
      !req.path.startsWith("/stream/") && compression.filter(req, res),
  }),
);

app.use(express.urlencoded({ extended: true }));
app.use(express.json({ limit: "2mb" }));

app.use(cookieParser());

const DAY = 24 * 60 * 60;
app.use(
  express.static(publicDir, {
    setHeaders: (res, filePath) => {
      const versioned = res.req && res.req.query && res.req.query.v;
      const rel = path.relative(publicDir, filePath).split(path.sep).join("/");
      if (versioned) {
        // URL changes whenever the file does, so it can never go stale.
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

// From here on: remember who each request belongs to and record failures.
app.use(serverLog.middleware);

// Diagnostic endpoint: it opens outbound SMTP connections with the mail
// credentials, so it must not be callable by the public (it was a free way to
// make the server do slow outbound work and to probe the mail configuration).
app.use("/smtp-test", protectRoute.isAuth, protectRoute.checkAdmin);
app.use(require("./routes/smtp-test.route.js"));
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
    return res.status(200).json({ success: "true" });
  } catch (error) {
    console.error("healthz: database check failed:", error.message);
    connectDB().catch(() => {});
    return res.status(503).json({ success: "false" });
  }
});

app.use(counter.count);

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

const escapeHtml = (value) =>
  String(value).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);

app.use((err, req, res, next) => {
  console.error("Unhandled error:", err);

  const message =
    err.code === "LIMIT_FILE_SIZE"
      ? "حجم الملف يتجاوز الحد المسموح به (5 MB)"
      : err.message || "حدث خطأ داخلي";

  res.status(err.status || 500);
  const renderData = {
    css: "error.css",
    error: message,
    back: req.headers.referer || "/",
    user: req.user || null,
  };

  res.render("error", renderData, (renderErr, html) => {
    if (renderErr) {
      return res.send(
        `<html><head><meta charset="utf-8"><title>Error</title></head><body><h1>${escapeHtml(message)}</h1><a href="${escapeHtml(renderData.back)}">العودة</a></body></html>`,
      );
    }
    res.send(html);
  });
});

const PORT = process.env.PORT || 3000;

connectDB()
  .then((conn) => {
    if (!conn) {
      console.error("Could not connect to MongoDB. Exiting.");
      process.exit(1);
    }
    const server = app.listen(PORT, "0.0.0.0", () => {
      console.log(
        `Server running on port ${PORT} [${process.env.NODE_ENV || "development"}]`,
      );
    });

    // Reverse proxies / load balancers keep connections open for up to a
    // minute. Node's default (5s) closes them first, which shows up as
    // random 502s and dropped video segments. Stay open longer than they do.
    server.keepAliveTimeout = 65 * 1000;
    server.headersTimeout = 66 * 1000;

    // Deploys and restarts send SIGTERM: finish what's in flight, save the
    // pending view count, then exit.
    let shuttingDown = false;
    const shutdown = (signal) => {
      if (shuttingDown) return;
      shuttingDown = true;
      console.log(`${signal} received, shutting down gracefully...`);

      const forceExit = setTimeout(() => process.exit(0), 8000);
      forceExit.unref();

      server.close(async () => {
        try {
          await counter.flush();
          await mongoose.disconnect();
        } catch (error) {
          console.error("Shutdown cleanup error:", error);
        }
        process.exit(0);
      });
      if (typeof server.closeIdleConnections === "function") {
        server.closeIdleConnections();
      }
    };
    process.on("SIGTERM", () => shutdown("SIGTERM"));
    process.on("SIGINT", () => shutdown("SIGINT"));
  })
  .catch((err) => {
    console.error("Startup error:", err);
    process.exit(1);
  });
