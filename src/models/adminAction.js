const mongoose = require("mongoose");

/** Who changed what: one line per admin action. Admin eyes only, and it cannot be erased. */
const adminActionSchema = new mongoose.Schema({
  adminName: { type: String, maxLength: 80 },
  adminNumber: { type: Number },
  action: { type: String, required: true, maxLength: 40 },
  target: { type: String, maxLength: 260, default: "" }, // title or name, as it was then
  targetId: { type: mongoose.Schema.Types.ObjectId, ref: "User" }, // the account acted on
  courseId: { type: mongoose.Schema.Types.ObjectId, ref: "Course", default: null },
  at: { type: Date, default: Date.now },
});

adminActionSchema.index({ at: -1 });

// Nothing in the app can remove a line. (Erasing a student only blanks their name.)
const refuse = function () {
  throw new Error("The admin history cannot be erased");
};
for (const operation of ["deleteOne", "deleteMany", "findOneAndDelete", "findOneAndRemove"]) {
  adminActionSchema.pre(operation, { document: true, query: true }, refuse);
}

module.exports = mongoose.model("AdminAction", adminActionSchema);
