const mongoose = require("mongoose");

// One document (key "main") holding the notice shown on the home page,
// e.g. "the platform is under maintenance until 9 PM".
const appStatusSchema = new mongoose.Schema(
  {
    key: { type: String, default: "main", unique: true },
    active: { type: Boolean, default: false },
    level: {
      type: String,
      enum: ["info", "warning", "maintenance"],
      default: "info",
    },
    message: { type: String, trim: true, maxLength: 400, default: "" },
  },
  { timestamps: true },
);

module.exports = mongoose.model("AppStatus", appStatusSchema);
