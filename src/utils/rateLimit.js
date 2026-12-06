// Tiny in-memory rate limiter (no extra dependency).
//
// Designed for a student platform where many users share one public IP
// (mobile carriers put thousands of students behind a handful of addresses),
// so limits are keyed by what is being protected (the target e-mail / account)
// combined with the IP, never by the IP alone for sensitive actions.
//
// Limits are deliberately generous: they only stop automated abuse
// (password guessing, mail-bombing), never a normal student who mistyped a
// password a few times.

const buckets = new Map(); // key -> { count, resetAt }
const MAX_KEYS = 20000;

const now = () => Date.now();

const sweep = () => {
  const t = now();
  for (const [key, entry] of buckets) {
    if (entry.resetAt <= t) buckets.delete(key);
  }
  // Hard cap: if an attacker floods unique keys, drop the oldest ones.
  while (buckets.size > MAX_KEYS) {
    buckets.delete(buckets.keys().next().value);
  }
};

const sweeper = setInterval(sweep, 60 * 1000);
sweeper.unref();

const hit = (key, windowMs) => {
  const t = now();
  let entry = buckets.get(key);
  if (!entry || entry.resetAt <= t) {
    entry = { count: 0, resetAt: t + windowMs };
    buckets.set(key, entry);
  }
  entry.count += 1;
  return entry;
};

const peek = (key) => {
  const entry = buckets.get(key);
  if (!entry || entry.resetAt <= now()) return null;
  return entry;
};

const clear = (key) => buckets.delete(key);

const ipOf = (req) => req.ip || (req.connection && req.connection.remoteAddress) || "unknown";

const normalizeEmail = (value) =>
  typeof value === "string" ? value.trim().toLowerCase().slice(0, 200) : "";

/**
 * Counts one attempt for `key` and tells the caller whether it is over the
 * limit. Returns 0 when the attempt is allowed, otherwise the number of
 * seconds until the window resets.
 */
const throttle = (name, key, max, windowMs) => {
  if (!key) return 0;
  const entry = hit(`${name}|${key}`, windowMs);
  if (entry.count <= max) return 0;
  return Math.max(1, Math.ceil((entry.resetAt - now()) / 1000));
};

/** Seconds left on an existing lock (>= max recorded), without counting. */
const lockedFor = (name, key, max) => {
  const entry = peek(`${name}|${key}`);
  if (!entry || entry.count < max) return 0;
  return Math.max(1, Math.ceil((entry.resetAt - now()) / 1000));
};

const minutesLabel = (seconds) => {
  const m = Math.max(1, Math.ceil(seconds / 60));
  return m === 1 ? "دقيقة واحدة" : m === 2 ? "دقيقتين" : m <= 10 ? `${m} دقائق` : `${m} دقيقة`;
};

module.exports = { hit, peek, clear, throttle, lockedFor, minutesLabel, ipOf, normalizeEmail, _reset: () => buckets.clear() };
