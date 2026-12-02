const Token = require("../models/token.js");
const { randomToken, sha256Hex } = require("./tokens.js");
const { getConfig } = require("../config");

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/; // 32 random bytes, base64url

/** Create (or replace) the single live token for user+purpose. Returns the RAW token for the e-mail link. */
const issue = async (userId, purpose) => {
  const raw = randomToken(32);
  const expiresAt = new Date(Date.now() + getConfig().security.tokenTtlMinutes * 60 * 1000);
  await Token.findOneAndUpdate(
    { user: userId, purpose },
    { $set: { tokenHash: sha256Hex(raw), expiresAt } },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  );
  return raw;
};

const query = (purpose, raw) =>
  typeof raw === "string" && TOKEN_RE.test(raw)
    ? { tokenHash: sha256Hex(raw), purpose, expiresAt: { $gt: new Date() } }
    : null;

/** Check validity without consuming (renders the "choose a new password" form). */
const peek = async (purpose, raw) => {
  const q = query(purpose, raw);
  return q ? Token.findOne(q).lean() : null;
};

/** Atomically validate AND delete: a token can be used exactly once, even under races. */
const consume = async (purpose, raw) => {
  const q = query(purpose, raw);
  return q ? Token.findOneAndDelete(q).lean() : null;
};

const revokeAll = (userId, purpose) => Token.deleteMany({ user: userId, purpose });

module.exports = { issue, peek, consume, revokeAll, TOKEN_RE };
