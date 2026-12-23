const mongoose = require("mongoose");

/**
 * One line per person, day and course: the sums behind every analytics chart.
 * `courseId: null` is the person's "was here today" line; `userId: null` counts visitors
 * who are not signed in.
 */
const activityDaySchema = new mongoose.Schema({
  day: { type: String, required: true }, // YYYY-MM-DD, Baghdad time
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  courseId: { type: mongoose.Schema.Types.ObjectId, ref: "Course", default: null },
  watchSeconds: { type: Number },
  lectureViews: { type: Number },
  courseViews: { type: Number },
  downloads: { type: Number },
  at: { type: Date, default: Date.now }, // for expiry
});

activityDaySchema.index({ day: 1, userId: 1, courseId: 1 }, { unique: true });
activityDaySchema.index({ courseId: 1, day: 1 });
activityDaySchema.index({ userId: 1, day: -1 });
// The database is small: daily lines are kept for 13 months.
activityDaySchema.index({ at: 1 }, { expireAfterSeconds: 400 * 24 * 60 * 60 });

module.exports = mongoose.model("ActivityDay", activityDaySchema);
