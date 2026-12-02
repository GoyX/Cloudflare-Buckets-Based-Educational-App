const path = require("path");
const fs = require("fs");
const express = require("express");
const compression = require("compression");
const cookieParser = require("cookie-parser");
const mongoose = require("mongoose");

const { getConfig } = require("./config");
const connectDB = require("./utils/db.js");
const logger = require("./utils/logger.js");
const counter = require("./utils/viewsCounter.js");
const { assetUrl, buildId, PUBLIC_DIR } = require("./utils/assets.js");
const { thumbSrc, thumbSrcset } = require("./utils/storageEngine.js");
const { securityHeaders } = require("./middleware/security.js");
const { createCsrf } = require("./middleware/csrf.js");
const { createLimiters } = require("./middleware/rateLimit.js");
const { rejectOperatorInjection } = require("./middleware/sanitize.js");
const { requestContext } = require("./middleware/requestContext.js");
const { requireDatabase } = require("./middleware/requireDatabase.js");
const { notFound, errorHandler } = require("./middleware/errorHandlers.js");
const { createRoutes } = require("./routes/routes.js");
const MainControllers = require("./controllers/main.controllers.js");
const { asyncHandler } = require("./utils/asyncHandler.js");

const WEB_VITALS = { LCP: 60000, FCP: 60000, TTFB: 60000, INP: 60000, CLS: 10 };
const ONE_YEAR = 60 * 60 * 24 * 365;

/**
 * Collapse identifiers so the metric path has low cardinality and can never carry a
 * secret. Works segment by segment: anything id-like or long/random becomes a placeholder,
 * and the token-bearing routes are redacted outright.
 */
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

const staticHeaders = (res, filePath) => {
  const versioned = !!(res.req && res.req.query && res.req.query.v);
  if (versioned || filePath.includes(`${path.sep}vendor${path.sep}`) || filePath.includes(`${path.sep}uploads${path.sep}`)) {
    // Content-addressed: the URL changes whenever the bytes change.
    res.setHeader("Cache-Control", `public, max-age=${ONE_YEAR}, immutable`);
  } else if (/\.(png|jpe?g|webp|gif|svg|ico|woff2?)$/i.test(filePath)) {
    res.setHeader("Cache-Control", "public, max-age=86400, stale-while-revalidate=604800");
  } else {
    res.setHeader("Cache-Control", "public, max-age=0, must-revalidate");
  }
};

/** Pure factory (no listening, no DB connection) so tests and the server share the same app. */
function createApp({ config = getConfig() } = {}) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", config.trustProxy);
  app.set("query parser", "simple"); // flat query strings: no nested-object injection
  app.set("view engine", "ejs");
  // Templates live outside the static root (they used to be downloadable at /views/*.ejs).
  app.set("views", path.join(__dirname, "views"));

  app.locals.csrfToken = ""; // overridden per request by the CSRF middleware
  app.locals.asset = (p) => assetUrl(p, { isProd: config.isProd });
  app.locals.thumbSrc = thumbSrc;
  app.locals.thumbSrcset = thumbSrcset;
  app.locals.supportTelegramUrl = config.supportTelegramUrl;

  app.use(requestContext);

  // Liveness/readiness: before any heavy middleware, never rate limited.
  app.get("/healthz", async (req, res) => {
    try {
      if (mongoose.connection.readyState !== 1 || !mongoose.connection.db) throw new Error("database not connected");
      await Promise.race([mongoose.connection.db.admin().ping(), new Promise((_, rej) => setTimeout(() => rej(new Error("database ping timed out")), 3000).unref())]);
      return res.status(200).json({ success: "true" });
    } catch (error) {
      logger.warn("healthz.database_check_failed", { reason: error.message });
      connectDB().catch(() => {});
      return res.status(503).json({ success: "false" });
    }
  });

  app.use(securityHeaders(config));
  app.use(
    compression({
      threshold: 1024,
      brotli: { params: { [require("zlib").constants.BROTLI_PARAM_QUALITY]: 4 } },
      filter: (req, res) => !req.path.startsWith("/stream/") && compression.filter(req, res),
    }),
  );
  app.use(express.static(PUBLIC_DIR, { dotfiles: "ignore", index: false, setHeaders: staticHeaders }));

  // ---- service worker: root scope, never cached by the browser HTTP cache, versioned per build
  const swSource = fs.readFileSync(path.join(__dirname, "sw", "sw.js"), "utf8");
  const swBody = swSource.replaceAll("__BUILD_ID__", buildId(["/styles/build.css", "/js/ui.js"], { isProd: config.isProd }));
  app.get("/sw.js", (req, res) => {
    res.set({ "Cache-Control": "no-cache", "Service-Worker-Allowed": "/", "Content-Type": "text/javascript; charset=utf-8" });
    res.send(swBody);
  });
  app.get("/offline", asyncHandler(MainControllers.offlineGET));

  app.use(cookieParser());
  // Small by default; only the upload-URL endpoint may carry thousands of file paths.
  const smallJson = express.json({ limit: "64kb" });
  const uploadJson = express.json({ limit: "1mb" });
  // Each JSON endpoint gets the body limit it needs; the telemetry beacons bring their own
  // (tiny) parsers below, so they must not be consumed by the generic one first.
  const OWN_PARSER = new Set(["/api/vitals", "/csp-report"]);
  app.use((req, res, next) => {
    if (OWN_PARSER.has(req.path)) return next();
    return (req.path === "/admin/videos/upload-urls" ? uploadJson : smallJson)(req, res, next);
  });
  app.use(express.urlencoded({ extended: false, limit: "256kb", parameterLimit: 5000 }));
  app.use(rejectOperatorInjection);

  const limiters = createLimiters(config);
  const csrf = createCsrf({ secret: config.privateKey, isProd: config.isProd, baseUrl: config.baseUrl, exemptPrefixes: ["/api/vitals", "/csp-report"] });
  app.use((req, res, next) => (req.path.startsWith("/stream/") ? next() : csrf.middleware(req, res, next)));
  app.use((req, res, next) => (req.path.startsWith("/stream/") ? next() : limiters.global(req, res, next)));

  // ---- telemetry endpoints (no auth, no cookies needed, tiny validated payloads)
  app.post("/api/vitals", limiters.beacon, express.json({ type: ["application/json", "text/plain"], limit: "2kb" }), rejectOperatorInjection, (req, res) => {
    const { name, value } = req.body || {};
    const max = WEB_VITALS[name];
    if (max === undefined || typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > max) return res.sendStatus(400);
    logger.info("web_vital", { metric: name, value: Math.round(value * 1000) / 1000, path: normalizeMetricPath(req.body.path) });
    return res.sendStatus(204);
  });
  app.post("/csp-report", limiters.beacon, express.json({ type: ["application/csp-report", "application/json"], limit: "8kb" }), (req, res) => {
    const r = (req.body && req.body["csp-report"]) || {};
    const clip = (v) => (typeof v === "string" ? v.slice(0, 200) : undefined);
    logger.warn("csp.violation", { directive: clip(r["violated-directive"]), blocked: clip(r["blocked-uri"]), page: clip(String(r["document-uri"] || "").split("?")[0]), source: clip(r["source-file"]) });
    return res.sendStatus(204);
  });

  app.use(counter.count);
  app.use(requireDatabase);
  app.use(createRoutes({ csrf, limiters }));

  app.use(notFound);
  app.use(errorHandler);
  return app;
}

module.exports = { createApp, normalizeMetricPath };
