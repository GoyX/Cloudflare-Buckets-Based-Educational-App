/**
 * Flood limiter built on the project's own in-memory counter (utils/rateLimit.js), so the
 * app keeps one rate-limiting mechanism. Used for whole-site and endpoint-level caps;
 * per-account limits (login, reset, change-password, support) stay in the controllers.
 */
const rl = require("../utils/rateLimit.js");
const logger = require("../utils/logger.js");
const { renderError } = require("../utils/respond.js");

const limit = ({ name, max, windowMs, enabled = true, json = false, key = (req) => rl.ipOf(req) }) => (req, res, next) => {
  if (!enabled) return next();
  const wait = rl.throttle(name, key(req), max, windowMs);
  if (!wait) return next();
  logger.audit("ratelimit.exceeded", { limiter: name, requestId: req.id, path: req.path, ip: req.ip, outcome: "denied" });
  res.set("Retry-After", String(wait));
  return json ? res.status(429).json({ error: "too_many_requests" }) : renderError(req, res, { status: 429, back: "/" });
};

module.exports = { limit };
