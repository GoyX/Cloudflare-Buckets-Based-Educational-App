/**
 * Anti-automation (ASVS 2.4.1, 6.3.1; OWASP API4/API6). The old app had none, so
 * login brute force, signup floods and password-reset e-mail bombing (a paid
 * Resend quota!) were unconstrained.
 *
 * Limits are per-process. For multiple instances put a shared store (Redis) behind
 * express-rate-limit or enforce at the edge (Cloudflare rate limiting rules).
 */
const { rateLimit, ipKeyGenerator } = require("express-rate-limit");
const logger = require("../utils/logger.js");
const { renderError } = require("../utils/respond.js");

const wantsJson = (req) => /^\/(api|admin\/videos)\//.test(req.path) || req.is("application/json");

const makeLimiter = (name, { windowMs, limit, enabled, keyBy, skipSuccessfulRequests = false }) =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    skipSuccessfulRequests,
    skip: () => !enabled,
    keyGenerator: (req) => {
      const ip = ipKeyGenerator(req.ip || "");
      return keyBy ? `${ip}|${keyBy(req)}` : ip;
    },
    handler: (req, res) => {
      logger.audit("ratelimit.exceeded", { limiter: name, requestId: req.id, path: req.path, ip: req.ip, outcome: "denied" });
      res.set("Retry-After", String(Math.ceil(windowMs / 1000)));
      if (wantsJson(req)) return res.status(429).json({ error: "too_many_requests" });
      return renderError(req, res, { status: 429, back: req.get("referer") || "/" });
    },
  });

const emailKey = (req) => String((req.body && req.body.email) || "").trim().toLowerCase().slice(0, 100);

function createLimiters(config) {
  const enabled = config.security.rateLimitEnabled;
  const MIN = 60 * 1000;
  return {
    global: makeLimiter("global", { windowMs: MIN, limit: 300, enabled }),
    login: makeLimiter("login", { windowMs: 15 * MIN, limit: 10, enabled, skipSuccessfulRequests: true }),
    signup: makeLimiter("signup", { windowMs: 60 * MIN, limit: 5, enabled }),
    // Per IP and per target e-mail: stops mail bombing of one victim from many IPs of ours.
    recoveryIp: makeLimiter("recovery_ip", { windowMs: 60 * MIN, limit: 10, enabled }),
    recoveryEmail: makeLimiter("recovery_email", { windowMs: 60 * MIN, limit: 3, enabled, keyBy: emailKey }),
    tokenUse: makeLimiter("token_use", { windowMs: 15 * MIN, limit: 10, enabled }),
    // Re-signing on upload retries can burst, so this is generous; the route is admin-only anyway.
    adminApi: makeLimiter("admin_api", { windowMs: MIN, limit: 300, enabled }),
    beacon: makeLimiter("beacon", { windowMs: MIN, limit: 60, enabled }),
  };
}

module.exports = { createLimiters, makeLimiter };
