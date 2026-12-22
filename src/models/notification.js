const mongoose = require("mongoose");

/**
 * One line in one person's notification center.
 *
 * Events of the same sort (`groupKey`, e.g. "files:<courseId>") are folded into the
 * UNREAD line for that group and counted, so ten uploaded files are one line, not ten.
 * Reading it closes the group; the next event starts a new line.
 */
const notificationSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    kind: { type: String, enum: ["files", "lecture", "status", "support"], required: true },
    groupKey: { type: String, required: true, maxLength: 80 },
    courseId: { type: mongoose.Schema.Types.ObjectId, ref: "Course", default: null },
    subject: { type: String, maxLength: 260, default: "" }, // course title
    detail: { type: String, maxLength: 500, default: "" }, // newest file, lecture or message
    url: { type: String, maxLength: 200, default: "/notifications" },
    count: { type: Number, default: 1 },
    updated: { type: Boolean, default: false }, // a single file that replaced another
    unread: { type: Boolean, default: true },
    readAt: { type: Date },
    at: { type: Date, default: Date.now }, // latest event in the line (sort order)
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true },
);

notificationSchema.index({ userId: 1, at: -1 });
notificationSchema.index({ userId: 1, unread: 1 });
notificationSchema.index({ userId: 1, groupKey: 1 }, { unique: true, partialFilterExpression: { unread: true } });
notificationSchema.index({ courseId: 1 });
notificationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model("Notification", notificationSchema);
