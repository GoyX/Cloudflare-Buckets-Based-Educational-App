/**
 * CSRF defence in depth (ASVS 3.5.1, 3.5.3, 3.3.2). Previously the app relied on
 * SameSite=Lax alone, leaving admin actions (delete course, grant paid courses,
 * block users) and GET /logout exposed to same-site/legacy-browser CSRF.
 *
 * Layer 1  Fetch Metadata / Origin validation on every unsafe method.
 * Layer 2  Signed double-submit token: cookie holds 256 random bits, the form/header
 *          carries HMAC(key, cookie). An attacker can neither read the cookie nor forge
 *          the HMAC; `__Host-` prefix in production blocks cookie tossing from subdomains.
 */
const crypto = require("crypto");
const { safeEqual } = require("../utils/tokens.js");
const { HttpError } = require("../utils/httpError.js");
const logger = require("../utils/logger.js");

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const COOKIE_VALUE_RE = /^[A-Za-z0-9_-]{43}$/;

function createCsrf({ secret, isProd, baseUrl, exemptPrefixes = [] }) {
  const cookieName = isProd ? "__Host-csrf" : "csrf";
  const key = crypto.createHmac("sha256", secret || "dev-only-insecure").update("csrf-v1").digest();
  const allowedHosts = new Set([new URL(baseUrl).host]);

  const tokenFor = (cookieValue) =>
    crypto.createHmac("sha256", key).update(cookieValue).digest("base64url");

  const ensureCookie = (req, res) => {
    let value = req.cookies && req.cookies[cookieName];
    if (typeof value !== "string" || !COOKIE_VALUE_RE.test(value)) {
      value = crypto.randomBytes(32).toString("base64url");
      res.cookie(cookieName, value, { httpOnly: true, sameSite: "lax", secure: isProd, path: "/" });
      if (req.cookies) req.cookies[cookieName] = value;
    }
    return value;
  };

  const originIsSameSite = (req) => {
    const site = req.get("sec-fetch-site");
    if (site) return site === "same-origin" || site === "none";
    const origin = req.get("origin");
    if (origin) {
      try {
        const host = new URL(origin).host;
        return host === req.get("host") || allowedHosts.has(host);
      } catch {
        return false;
      }
    }
    return true; // non-browser client without ambient cookies, or very old browser (token still required)
  };

  const submittedToken = (req) => req.get("x-csrf-token") || (req.body && req.body._csrf) || "";

  const verifyToken = (req, res, next) => {
    const cookieValue = req.cookies && req.cookies[cookieName];
    const given = submittedToken(req);
    if (!cookieValue || typeof given !== "string" || !given || !safeEqual(tokenFor(cookieValue), given)) {
      logger.audit("csrf.rejected", { requestId: req.id, path: req.path, method: req.method, outcome: "denied", reason: "bad_token" });
      return next(new HttpError(403, "انتهت صلاحية الجلسة، أعد تحميل الصفحة وحاول مرة أخرى"));
    }
    return next();
  };

  const middleware = (req, res, next) => {
    const cookieValue = ensureCookie(req, res);
    res.locals.csrfToken = tokenFor(cookieValue);
    if (SAFE_METHODS.has(req.method)) return next();

    if (!originIsSameSite(req)) {
      logger.audit("csrf.rejected", { requestId: req.id, path: req.path, method: req.method, outcome: "denied", reason: "cross_site" });
      return next(new HttpError(403, "طلب غير مسموح به"));
    }
    if (exemptPrefixes.some((p) => req.path.startsWith(p))) return next();
    // Multipart bodies are not parsed yet; that route verifies after multer runs.
    if (req.is("multipart/form-data")) return next();
    return verifyToken(req, res, next);
  };

  return { middleware, verifyToken, tokenFor, cookieName };
}

module.exports = { createCsrf };
