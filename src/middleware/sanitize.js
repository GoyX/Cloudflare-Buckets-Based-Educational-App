/**
 * Rejects request bodies/queries that smuggle MongoDB operators or prototype keys
 * (ASVS 1.2.4, 15.3.6). With `extended:false` urlencoded parsing this mainly protects
 * the JSON endpoints; handlers still validate types explicitly.
 */
const FORBIDDEN_KEY = /^\$|^__proto__$|^constructor$|^prototype$/;
const MAX_DEPTH = 6;

const hasForbiddenKey = (value, depth = 0) => {
  if (value === null || typeof value !== "object") return false;
  if (depth > MAX_DEPTH) return true;
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_KEY.test(key) || hasForbiddenKey(value[key], depth + 1)) return true;
  }
  return false;
};

const rejectOperatorInjection = (req, res, next) => {
  if (hasForbiddenKey(req.body) || hasForbiddenKey(req.query)) {
    return res.status(400).json({ error: "invalid_request" });
  }
  return next();
};

module.exports = { rejectOperatorInjection, hasForbiddenKey };
