const mongoose = require("mongoose");

/** Who downloaded which course file, and how often. */
const fileDownloadSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  documentId: { type: mongoose.Schema.Types.ObjectId, ref: "CourseDocument", required: true },
  courseId: { type: mongoose.Schema.Types.ObjectId, ref: "Course", required: true },
  title: { type: String, maxLength: 160 }, // kept after the file is deleted
  count: { type: Number },
  firstAt: { type: Date },
  lastAt: { type: Date },
});

fileDownloadSchema.index({ userId: 1, documentId: 1 }, { unique: true });
fileDownloadSchema.index({ courseId: 1 });

module.exports = mongoose.model("FileDownload", fileDownloadSchema);
