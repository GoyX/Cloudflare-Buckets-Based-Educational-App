/**
 * "Type your password again" before something that cannot easily be undone, so an
 * unlocked screen or a stolen session is not enough on its own.
 */
const User = require("../models/user.js");
const rateLimit = require("./rateLimit.js");
const logger = require("./logger.js");
const { comparePassword } = require("./passwords.js");
const { renderError } = require("./respond.js");

const MAX_FAILS = 5;
const WINDOW_MS = 15 * 60 * 1000;

/** True when the signed-in person typed their own password; otherwise answers the request. */
const confirmPassword = async (req, res, back) => {
  const key = req.user.data;
  const refuse = (status, message) => {
    logger.audit("authz.denied", { requestId: req.id, path: req.path, outcome: "denied", reason: "password_not_confirmed" });
    renderError(req, res, { status, message, back });
    return false;
  };

  const locked = rateLimit.lockedFor("confirm-fail", key, MAX_FAILS);
  if (locked) return refuse(429, `محاولات خاطئة كثيرة، انتظر ${rateLimit.minutesLabel(locked)} ثم أعد المحاولة`);

  const typed = req.body && req.body.password;
  const me = await User.findOne({ email: key }).select("+password");
  if (typeof typed !== "string" || !typed || !me || !(await comparePassword(typed, me.password))) {
    rateLimit.hit(`confirm-fail|${key}`, WINDOW_MS);
    return refuse(403, "كلمة المرور غير صحيحة");
  }
  rateLimit.clear(`confirm-fail|${key}`);
  return true;
};

module.exports = { confirmPassword };
