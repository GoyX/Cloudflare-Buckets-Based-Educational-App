const mongoose = require("mongoose");

const userSchema = new mongoose.Schema(
  {
    userName: {
      required: true,
      type: String,
      trim: true,
      minLength: 3,
      maxLength: 30,
    },
    email: {
      required: true,
      type: String,
      trim: true,
      lowercase: true,
      minLength: 5,
      maxLength: 100,
      unique: true,
    },
    // Hash only. `select: false` keeps it out of every query (and out of any
    // template/JSON that receives a user document) unless explicitly requested
    // with `.select("+password")` (ASVS 15.3.1 minimal data exposure).
    password: {
      required: true,
      type: String,
      minLength: 8,
      maxLength: 256,
      trim: true,
      select: false,
    },
    courses: {
      type: [mongoose.Schema.Types.ObjectId],
      ref: "Course",
      default: [],
    },
    verified: {
      type: Boolean,
      default: false,
    },
    userId: {
      type: Number,
      unique: true,
      sparse: true,
    },
    admin: {
      type: Boolean,
      default: false,
    },
    sessionLimitExempt: {
      type: Boolean,
      default: false,
    },
    // Brute-force throttling state (ASVS 6.3.1).
    failedLoginCount: { type: Number, default: 0, min: 0 },
    lockUntil: { type: Date, default: null },
    passwordChangedAt: { type: Date },
  },
  { timestamps: true },
);

module.exports = mongoose.model("User", userSchema);
