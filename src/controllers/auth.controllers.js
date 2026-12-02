const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const { validationResult } = require("express-validator");

const User = require("../models/user.js");
const sessionManager = require("../utils/sessionManager.js");
const tokenService = require("../utils/tokenService.js");
const mailer = require("../utils/mailer.js");
const logger = require("../utils/logger.js");
const { randomInt, randomToken } = require("../utils/tokens.js");
const { getConfig } = require("../config");
const { COOKIE } = require("../utils/jwt.js");
const { checkPassword } = require("../utils/passwordPolicy.js");

const AUTH_COOKIE_MAX_AGE = 7 * 24 * 60 * 60 * 1000;
const USER_ID_ATTEMPTS = 8;

const MSG = {
  loginFailed: "البريد الالكتروني أو كلمة المرور خاطئة، أو الحساب مقفل مؤقتاً بعد محاولات متكررة",
  signupNote: "تم استلام طلبك. إن كان البريد صالحاً ستصلك رسالة توثيق خلال دقائق، تحقق من بريدك (وصندوق الرسائل غير المرغوبة).",
  resendNote: "إذا كان البريد مسجلاً وغير موثق، ستصلك رسالة توثيق جديدة.",
  forgotNote: "إذا كان البريد مسجلاً وموثقاً، ستصلك رسالة لإعادة التعيين",
  verifyInvalid: "رابط التوثيق غير صالح أو منتهي الصلاحية. اطلب رابطاً جديداً.",
  resetInvalid: "رابط إعادة التعيين غير صالح أو منتهي الصلاحية. اطلب رابطاً جديداً.",
};

const view = (res, req, name, locals = {}, status = 200) =>
  res.status(status).render(name, { errors: null, error: null, note: null, user: req.user || null, ...locals });

const background = (label, promise) =>
  promise.catch((err) => logger.error("mail.send_failed", { label, err }));

// A real bcrypt hash of a random value: lets us spend the same CPU time when the
// account does not exist (ASVS 6.3.8 - no user enumeration through response time).
let dummyHashPromise = null;
const dummyHash = () => {
  dummyHashPromise = dummyHashPromise || bcrypt.hash(randomToken(16), getConfig().bcryptRounds);
  return dummyHashPromise;
};

const hashPassword = (password) => bcrypt.hash(password, getConfig().bcryptRounds);

// ---------------------------------------------------------------- signup
const signupGET = (req, res) => view(res, req, "signup");

const createUserWithUniqueId = async ({ userName, email, password }) => {
  for (let attempt = 0; attempt < USER_ID_ATTEMPTS; attempt++) {
    try {
      return await User.create({ userName, email, password, userId: randomInt(100000, 999999) });
    } catch (err) {
      const collidedOnUserId = err.code === 11000 && err.keyPattern && err.keyPattern.userId;
      if (!collidedOnUserId) throw err;
    }
  }
  throw new Error("could not allocate a unique userId");
};

const signupPOST = async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return view(res, req, "signup", { errors: errors.array() }, 400);

  const { userName, email, password } = req.body;
  // Hash first, look up second: both branches burn the same CPU time.
  const hashed = await hashPassword(password);
  const existing = await User.findOne({ email }, "_id verified").lean();

  if (existing) {
    logger.audit("auth.signup_existing_email", { requestId: req.id, ip: req.ip, outcome: "ignored" });
    if (!existing.verified) {
      background("verify", tokenService.issue(existing._id, "verify").then((t) => mailer.sendVerificationMail(email, t)));
    }
    return view(res, req, "signup", { note: MSG.signupNote });
  }

  try {
    const created = await createUserWithUniqueId({ userName, email, password: hashed });
    logger.audit("auth.signup", { requestId: req.id, ip: req.ip, userRef: String(created._id), outcome: "success" });
    background("verify", tokenService.issue(created._id, "verify").then((t) => mailer.sendVerificationMail(email, t)));
  } catch (err) {
    if (err.code !== 11000) throw err; // lost a race on e-mail uniqueness: behave like "existing"
  }
  return view(res, req, "signup", { note: MSG.signupNote });
};

// ---------------------------------------------------------------- e-mail verification
const verifyGET = async (req, res) => {
  const found = await tokenService.peek("verify", req.params.token);
  if (!found) return view(res, req, "verify", { error: MSG.verifyInvalid, token: null }, 400);
  // A GET never changes state: mail scanners that pre-fetch links must not consume the token.
  return view(res, req, "verify", { token: req.params.token });
};

const verifyResendGET = (req, res) => view(res, req, "verify", { token: null });

const verifyPOST = async (req, res) => {
  const consumed = await tokenService.consume("verify", req.params.token);
  if (!consumed) return view(res, req, "verify", { error: MSG.verifyInvalid, token: null }, 400);
  await User.updateOne({ _id: consumed.user }, { $set: { verified: true } });
  logger.audit("auth.email_verified", { requestId: req.id, userRef: String(consumed.user), outcome: "success" });
  return view(res, req, "verify", { note: "تم توثيق الحساب بنجاح! يمكنك تسجيل الدخول الآن", token: null, done: true });
};

const verifyResendPOST = async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return view(res, req, "verify", { errors: errors.array(), token: null }, 400);
  const { email } = req.body;
  const user = await User.findOne({ email }, "_id verified").lean();
  if (user && !user.verified) {
    background("verify", tokenService.issue(user._id, "verify").then((t) => mailer.sendVerificationMail(email, t)));
  }
  return view(res, req, "verify", { note: MSG.resendNote, token: null });
};

// ---------------------------------------------------------------- login / logout
const loginGET = (req, res) => view(res, req, "login");

const comparePassword = async (password, hash) => {
  if (await bcrypt.compare(password, hash)) return true;
  // Legacy: before v2 passwords were trimmed before hashing (ASVS 6.2.8 forbids that
  // for new passwords). Accept the trimmed form so existing users are not locked out.
  const trimmed = password.trim();
  return trimmed !== password && bcrypt.compare(trimmed, hash);
};

const registerFailure = async (user, requestId) => {
  const { loginMaxFailures, loginLockMinutes } = getConfig().security;
  const updated = await User.findOneAndUpdate({ _id: user._id }, { $inc: { failedLoginCount: 1 } }, { new: true, projection: "failedLoginCount" }).lean();
  if (updated && updated.failedLoginCount >= loginMaxFailures) {
    await User.updateOne({ _id: user._id }, { $set: { lockUntil: new Date(Date.now() + loginLockMinutes * 60 * 1000), failedLoginCount: 0 } });
    logger.audit("auth.account_locked", { requestId, userRef: String(user._id), outcome: "denied" });
  }
};

const loginPOST = async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return view(res, req, "login", { errors: errors.array() }, 400);

  const { email, password } = req.body;
  const user = await User.findOne({ email }).select("+password");
  const locked = !!(user && user.lockUntil && user.lockUntil > new Date());
  // Always do exactly one bcrypt comparison, whatever the account state.
  const passwordOk = user && !locked ? await comparePassword(password, user.password) : (await bcrypt.compare(password, await dummyHash()), false);

  if (!user || !passwordOk) {
    if (user && !locked) await registerFailure(user, req.id).catch((err) => logger.error("auth.failure_counter_error", { err }));
    logger.audit("auth.login_failed", { requestId: req.id, ip: req.ip, userRef: user ? String(user._id) : undefined, locked, outcome: "denied" });
    return view(res, req, "login", { error: MSG.loginFailed }, 401);
  }

  // Correct password from here on, so revealing the verification state leaks nothing.
  if (!user.verified) {
    return view(res, req, "login", { error: "يجب تأكيد البريد الالكتروني أولاً، تحقق من بريدك الالكتروني", showResend: true }, 403);
  }

  const clientIp = sessionManager.getClientIp(req);
  const deviceId = sessionManager.getOrCreateDeviceId(req, res);
  if (await sessionManager.isBlocked({ ip: clientIp, deviceId })) {
    logger.audit("auth.login_blocked", { requestId: req.id, ip: clientIp, userRef: String(user._id), outcome: "denied" });
    return view(res, req, "login", { error: "تم حظر هذا الجهاز أو عنوان IP من الدخول، تواصل مع الدعم إذا كنت تعتقد أن هذا خطأ" }, 403);
  }

  if (user.failedLoginCount || user.lockUntil) {
    await User.updateOne({ _id: user._id }, { $set: { failedLoginCount: 0, lockUntil: null } });
  }

  const sessionId = await sessionManager.createSession({
    userId: user._id,
    ip: clientIp,
    deviceId,
    userAgent: req.headers["user-agent"] || "",
    exempt: user.admin || user.sessionLimitExempt,
  });

  const token = jwt.sign({ data: user.email, admin: user.admin, sessionId }, getConfig().privateKey, { algorithm: "HS256", expiresIn: "7d" });
  res.cookie(COOKIE, token, { httpOnly: true, sameSite: "lax", maxAge: AUTH_COOKIE_MAX_AGE, secure: getConfig().isProd });
  logger.audit("auth.login", { requestId: req.id, ip: clientIp, userRef: String(user._id), admin: !!user.admin, outcome: "success" });
  return res.redirect("/");
};

const logoutPOST = async (req, res) => {
  if (req.user && req.user.sessionId) {
    await sessionManager.revokeSession(req.user.sessionId).catch((err) => logger.error("auth.logout_revoke_failed", { requestId: req.id, err }));
    logger.audit("auth.logout", { requestId: req.id, outcome: "success" });
  }
  res.clearCookie(COOKIE);
  return res.redirect("/login");
};

// Logging out is a state change, so it is POST-only now (ASVS 3.5.3). Old GET links just go home.
const logoutGET = (req, res) => res.redirect("/profile");

// ---------------------------------------------------------------- password reset
const forgotPasswordGET = (req, res) => view(res, req, "forgot-password");

const forgotPasswordPOST = async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return view(res, req, "forgot-password", { errors: errors.array() }, 400);

  const { email } = req.body;
  const user = await User.findOne({ email }, "_id verified").lean();
  if (user && user.verified) {
    logger.audit("auth.reset_requested", { requestId: req.id, ip: req.ip, userRef: String(user._id), outcome: "success" });
    background("reset", tokenService.issue(user._id, "reset").then((t) => mailer.sendResetMail(email, t)));
  }
  return view(res, req, "forgot-password", { note: MSG.forgotNote });
};

const resetPasswordGET = async (req, res) => {
  const found = await tokenService.peek("reset", req.params.token);
  if (!found) return view(res, req, "resetPassword", { error: MSG.resetInvalid, token: null }, 400);
  return view(res, req, "resetPassword", { token: req.params.token });
};

const resetPasswordPOST = async (req, res) => {
  const { token } = req.params;
  const errors = validationResult(req);
  if (!errors.isEmpty()) return view(res, req, "resetPassword", { errors: errors.array(), token }, 400);

  // The reset form carries no e-mail, so the "no personal data in the password" rule
  // (ASVS 6.2.11) is evaluated against the account that owns the token. The token is
  // only peeked here, so a rejected password does not burn it.
  const pending = await tokenService.peek("reset", token);
  if (!pending) return view(res, req, "resetPassword", { error: MSG.resetInvalid, token: null }, 400);
  const owner = await User.findOne({ _id: pending.user }, "email userName").lean();
  const problem = owner && checkPassword(req.body.password, { email: owner.email, userName: owner.userName });
  if (problem) return view(res, req, "resetPassword", { errors: [{ msg: problem }], token }, 400);

  const hashed = await hashPassword(req.body.password);
  // THE FIX: the token is verified and consumed atomically. The old code only checked
  // that *some* OTP document existed for the e-mail in the URL and never compared it,
  // so anyone could reset any account that had requested a reset.
  const consumed = await tokenService.consume("reset", token);
  if (!consumed) {
    logger.audit("auth.reset_rejected", { requestId: req.id, ip: req.ip, outcome: "denied", reason: "invalid_token" });
    return view(res, req, "resetPassword", { error: MSG.resetInvalid, token: null }, 400);
  }

  const user = await User.findOneAndUpdate(
    { _id: consumed.user },
    { $set: { password: hashed, passwordChangedAt: new Date(), failedLoginCount: 0, lockUntil: null } },
    { projection: "email" },
  ).lean();
  if (!user) return view(res, req, "resetPassword", { error: MSG.resetInvalid, token: null }, 400);

  // ASVS 7.4.3: a recovered account must not keep sessions an attacker may hold.
  await sessionManager.revokeAllSessions(consumed.user);
  logger.audit("auth.password_reset", { requestId: req.id, ip: req.ip, userRef: String(consumed.user), outcome: "success" });
  background("password-changed", mailer.sendPasswordChangedMail(user.email));
  return view(res, req, "resetPassword", { note: "تم إعادة تعيين كلمة المرور، سجل دخولك الآن", token: null, done: true });
};

module.exports = {
  signupGET, signupPOST,
  verifyGET, verifyPOST, verifyResendGET, verifyResendPOST,
  loginGET, loginPOST,
  logoutGET, logoutPOST,
  forgotPasswordGET, forgotPasswordPOST,
  resetPasswordGET, resetPasswordPOST,
};
