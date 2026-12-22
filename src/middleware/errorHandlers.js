const logger = require("../utils/logger.js");
const serverLog = require("../utils/serverLog.js");
const { renderError, GENERIC_MESSAGES } = require("../utils/respond.js");

const API_PATH = /^\/(stream|api|documents|admin\/videos|admin\/documents|csp-report)(\/|$)/;

const notFound = (req, res) => {
  if (API_PATH.test(req.path)) return res.sendStatus(404);
  return renderError(req, res, { status: 404, back: "/" });
};

/** Maps known library errors to safe, user-facing statuses. */
const classify = (err) => {
  if (err.code === "LIMIT_FILE_SIZE") return { status: 413, message: "حجم الملف يتجاوز الحد المسموح به (5 MB)" };
  if (typeof err.code === "string" && err.code.startsWith("LIMIT_")) return { status: 400, message: "طلب غير صالح" };
  if (err.type === "entity.too.large") return { status: 413 };
  if (err.type === "entity.parse.failed" || err.type === "encoding.unsupported") return { status: 400 };
  if (err.expose === true && Number.isInteger(err.status)) return { status: err.status, message: err.message };
  return { status: 500 };
};

/** Last-resort handler (ASVS 16.5.4): log everything, reveal nothing (ASVS 16.5.1). */
// eslint-disable-next-line no-unused-vars
const errorHandler = (err, req, res, next) => {
  const { status, message } = classify(err);
  if (status >= 500) {
    logger.error("http.unhandled_error", { requestId: req.id, path: req.path, err });
    // keep the support-ticket "server log" feature working (it records via console.error)
    serverLog.record("error", `Unhandled ${err.name || "Error"}: ${err.message}`, serverLog.context());
  }
  else logger.warn("http.client_error", { requestId: req.id, path: req.path, status, code: err.code || err.type });

  if (res.headersSent) return res.end();
  if (API_PATH.test(req.path) || req.is("application/json")) {
    return res.status(status).json({ error: GENERIC_MESSAGES[status] ? status : "error" });
  }
  return renderError(req, res, { status, message, back: req.get("referer") || "/" });
};

module.exports = { notFound, errorHandler };
