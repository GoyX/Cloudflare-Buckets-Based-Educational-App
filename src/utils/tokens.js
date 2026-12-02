/**
 * CSPRNG-backed secrets and comparisons (ASVS 11.5.1, 6.4.1).
 * Replaces the old non-cryptographic OTPs and the "bcrypt hash used as an emailed token" scheme.
 */
const crypto = require("crypto");

/** 256-bit URL-safe random token. */
const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString("base64url");

const sha256Hex = (value) => crypto.createHash("sha256").update(String(value)).digest("hex");

/** Constant-time string comparison that is safe for unequal lengths. */
const safeEqual = (a, b) => {
  const ha = crypto.createHash("sha256").update(String(a)).digest();
  const hb = crypto.createHash("sha256").update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
};

/** Uniform integer in [min, max] using crypto.randomInt. */
const randomInt = (min, max) => crypto.randomInt(min, max + 1);

module.exports = { randomToken, sha256Hex, safeEqual, randomInt };
