const crypto = require("crypto");
const logger = require("../utils/logger.js");
const { sha256Hex } = require("../utils/tokens.js");

const ID_RE = /^[A-Za-z0-9-]{8,64}$/;
const STATIC_RE = /\.(css|js|map|png|jpe?g|webp|gif|svg|ico|woff2?|webmanifest|json)$/i;

/** Request id + structured access log. Logs the route TEMPLATE, never raw URLs, so reset/verify tokens never reach logs (ASVS 14.2.1, 16.2.5). */
const requestContext = (req, res, next) => {
  const incoming = req.get("x-request-id");
  req.id = incoming && ID_RE.test(incoming) ? incoming : crypto.randomUUID();
  res.setHeader("X-Request-Id", req.id);
  const startedAt = process.hrtime.bigint();

  res.on("finish", () => {
    if (req.path === "/healthz" || STATIC_RE.test(req.path)) return;
    const ms = Number(process.hrtime.bigint() - startedAt) / 1e6;
    const route = req.route ? `${req.baseUrl || ""}${req.route.path}` : "(unmatched)";
    logger[res.statusCode >= 500 ? "error" : "info"]("http.request", {
      requestId: req.id,
      method: req.method,
      route,
      status: res.statusCode,
      ms: Math.round(ms),
      ip: req.ip,
      actor: req.user && req.user.data ? sha256Hex(req.user.data).slice(0, 12) : undefined,
    });
  });
  next();
};

module.exports = { requestContext };
