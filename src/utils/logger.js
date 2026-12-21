/**
 * Minimal structured logger (FIASSE S2.5 Transparency, ASVS 16.2/16.4).
 *  - one JSON object per line (JSON encoding neutralises log-injection, ASVS 16.4.1)
 *  - values under sensitive keys are redacted (ASVS 16.2.5)
 *  - `audit()` marks security-relevant events for the log pipeline (ASVS 16.3)
 */
const LEVELS = { debug: 10, info: 20, warn: 30, error: 40, silent: 100 };
const SENSITIVE_KEY = /pass(word)?|token|secret|authorization|cookie|otp|csrf|keyhex|api[-_]?key|^key$/i;
const MAX_DEPTH = 4;

const redact = (value, depth = 0) => {
  if (value === null || typeof value !== "object") return value;
  if (depth >= MAX_DEPTH) return "[truncated]";
  if (value instanceof Error) return serializeError(value);
  if (Array.isArray(value)) return value.slice(0, 20).map((v) => redact(v, depth + 1));
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = SENSITIVE_KEY.test(k) ? "[redacted]" : redact(v, depth + 1);
  }
  return out;
};

const serializeError = (err) => ({
  name: err.name,
  message: err.message,
  code: err.code,
  status: err.status,
  stack: err.stack,
});

function createLogger({ level = "info", write } = {}) {
  const threshold = LEVELS[level] ?? LEVELS.info;
  const sink = write || ((line, lvl) => (lvl >= LEVELS.warn ? process.stderr : process.stdout).write(line + "\n"));

  const emit = (levelName, msg, fields) => {
    if (LEVELS[levelName] < threshold) return;
    const record = { ts: new Date().toISOString(), level: levelName, msg, ...redact(fields || {}) };
    sink(JSON.stringify(record), LEVELS[levelName]);
  };

  const api = {
    debug: (msg, f) => emit("debug", msg, f),
    info: (msg, f) => emit("info", msg, f),
    warn: (msg, f) => emit("warn", msg, f),
    error: (msg, f) => emit("error", msg, f),
    /** Security-relevant event: who/what/where/when/outcome. */
    audit: (event, f) => emit("info", event, { audit: true, ...f }),
  };
  return api;
}

const defaultLogger = createLogger({
  level: process.env.LOG_LEVEL || (process.env.NODE_ENV === "test" ? "silent" : "info"),
});

module.exports = defaultLogger;
module.exports.createLogger = createLogger;
module.exports.redact = redact;
