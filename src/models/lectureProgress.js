const mongoose = require("mongoose");

/** How far one student has got in one lecture, and which parts they watched. */
const lectureProgressSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  courseId: { type: mongoose.Schema.Types.ObjectId, ref: "Course", required: true },
  lectureId: { type: mongoose.Schema.Types.ObjectId, required: true },
  views: { type: Number },
  watchSeconds: { type: Number },
  duration: { type: Number },
  // The lecture cut into equal parts: { "7": seconds watched of part 7 }.
  b: { type: mongoose.Schema.Types.Mixed },
  firstAt: { type: Date },
  lastAt: { type: Date },
  completedAt: { type: Date },
});

lectureProgressSchema.index({ userId: 1, lectureId: 1 }, { unique: true });
lectureProgressSchema.index({ courseId: 1, lectureId: 1 });

module.exports = mongoose.model("LectureProgress", lectureProgressSchema);
