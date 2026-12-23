const mongoose = require("mongoose");

/** One document (key "main"): what a super admin changed on the settings page. Secrets never go here. */
const settingsSchema = new mongoose.Schema(
  {
    key: { type: String, default: "main", unique: true },
    signupsOpen: { type: Boolean },
    oneDeviceLimit: { type: Boolean },
    supportTelegramUrl: { type: String, trim: true, maxLength: 200 },
    maxUploadMb: { type: Number },
    disabledFileTypes: { type: [String], default: undefined },
    loginMaxFailures: { type: Number },
    loginLockMinutes: { type: Number },
  },
  { timestamps: true },
);

module.exports = mongoose.model("Settings", settingsSchema);
