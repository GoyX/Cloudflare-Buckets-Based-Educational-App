const mongoose = require("mongoose");

/** Each successful sign-in, kept for half a year. */
const signInSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  at: { type: Date, default: Date.now },
  ip: { type: String, maxLength: 80 },
  userAgent: { type: String, maxLength: 400 },
});

signInSchema.index({ userId: 1, at: -1 });
signInSchema.index({ at: 1 }, { expireAfterSeconds: 180 * 24 * 60 * 60 });

module.exports = mongoose.model("SignIn", signInSchema);
