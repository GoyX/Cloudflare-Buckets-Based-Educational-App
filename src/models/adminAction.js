const mongoose = require("mongoose");

/** Who changed what: one line per admin action. Admin eyes only. */
const adminActionSchema = new mongoose.Schema({
  adminName: { type: String, maxLength: 80 },
  adminNumber: { type: Number },
  action: { type: String, required: true, maxLength: 40 },
  target: { type: String, maxLength: 260, default: "" }, // title or name, as it was then
  courseId: { type: mongoose.Schema.Types.ObjectId, ref: "Course", default: null },
  at: { type: Date, default: Date.now },
});

adminActionSchema.index({ at: -1 });

module.exports = mongoose.model("AdminAction", adminActionSchema);
