const { getConfig } = require("../config");

/**
 * Only same-site relative paths may be used as a "back" target
 * (the old code reflected the Referer header into an href: CWE-601).
 */
const safeBack = (candidate, fallback = "/") => {
  if (typeof candidate !== "string" || candidate.length === 0 || candidate.length > 2048) return fallback;
  try {
    const base = new URL(getConfig().baseUrl);
    const url = new URL(candidate, base);
    if (url.host !== base.host) return fallback;
    return url.pathname + url.search;
  } catch {
    return fallback;
  }
};

const GENERIC_MESSAGES = {
  400: "طلب غير صالح",
  403: "غير مسموح",
  404: "الصفحة غير موجودة (404)",
  413: "حجم الطلب يتجاوز الحد المسموح به",
  429: "محاولات كثيرة، يرجى الانتظار قليلاً ثم المحاولة مرة أخرى",
  503: "الخدمة غير متاحة مؤقتاً، حاول بعد قليل",
};

/** Render the error page with a correct HTTP status (previously always 200). */
const renderError = (req, res, { status = 500, message, back = "/" } = {}) =>
  res.status(status).render("error", {
    error: message || GENERIC_MESSAGES[status] || "حدث خطأ داخلي",
    back: safeBack(back),
    user: req.user || null,
  });

module.exports = { safeBack, renderError, GENERIC_MESSAGES };
