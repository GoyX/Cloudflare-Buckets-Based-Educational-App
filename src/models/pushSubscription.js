const mongoose = require("mongoose");

/**
 * One browser or installed app that agreed to receive push messages.
 * `endpoint` is unique, so signing in to another account on the same device moves it.
 * It is only used while the sign-in that registered it (`sessionId`) is still alive.
 */
const pushSubscriptionSchema = new mongoose.Schema(
  {
    endpoint: { type: String, required: true, unique: true, maxLength: 2048 },
    p256dh: { type: String, required: true, maxLength: 200 },
    auth: { type: String, required: true, maxLength: 200 },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    sessionId: { type: String, required: true, maxLength: 64 },
    userAgent: { type: String, maxLength: 400 },
  },
  { timestamps: true },
);

pushSubscriptionSchema.index({ userId: 1 });
pushSubscriptionSchema.index({ sessionId: 1 });

module.exports = mongoose.model("PushSubscription", pushSubscriptionSchema);
