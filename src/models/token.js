const mongoose = require("mongoose");

/**
 * Single-use, expiring, hashed tokens for e-mail verification and password reset
 * (ASVS 6.4.1). Only the SHA-256 of the token is stored, so a database read does
 * not yield usable reset links. Replaces the old `Otp` collection.
 */
const tokenSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  purpose: { type: String, enum: ["verify", "reset"], required: true },
  tokenHash: { type: String, required: true, unique: true },
  expiresAt: { type: Date, required: true },
});

// At most one live token per user+purpose (re-issuing replaces the old one).
tokenSchema.index({ user: 1, purpose: 1 }, { unique: true });
// MongoDB removes expired documents automatically.
tokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model("Token", tokenSchema);
