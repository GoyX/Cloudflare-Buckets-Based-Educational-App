const mongoose = require("mongoose");
const bcrypt = require("bcrypt");
const mailer = require("../utils/nodemailer.js");
const jwt = require("jsonwebtoken");
const { validationResult } = require("express-validator");

const connectDB = require("../utils/db.js");
const User = require("../models/user.js");
const Otp = require("../models/otp.js");
const sessionManager = require("../utils/sessionManager.js");
const analytics = require("../utils/analytics.js");
const notifications = require("../utils/notifications.js");
const roles = require("../utils/roles.js");
const settings = require("../utils/settings.js");
const { comparePassword } = require("../utils/passwords.js");
const rateLimit = require("../utils/rateLimit.js");
const crypto = require("crypto");
const { randomToken, sha256Hex, randomInt } = require("../utils/tokens.js");
const { checkPassword: passwordProblem } = require("../utils/passwordPolicy.js");
const logger = require("../utils/logger.js");
// bcrypt cost: 12 by default; lower only in tests (BCRYPT_ROUNDS)
const ROUNDS = require("../config").getConfig().bcryptRounds;
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/; // 32 random bytes, base64url

// Constant-time string comparison for secrets carried in links.
const safeEqual = (a, b) => {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
};

// Generous limits: they only stop scripts, not students who mistype.
const LOGIN_WINDOW_MS = 15 * 60 * 1000; // change-password attempts are counted over this long
const MAIL_MAX = 3; // verification / reset e-mails per target ...
const MAIL_WINDOW_MS = 10 * 60 * 1000; // ... per 10 minutes
const SIGNUP_MAX_PER_IP = 60; // sign-ups per IP ...
const SIGNUP_WINDOW_MS = 60 * 60 * 1000; // ... per hour

// Links carry a 256-bit random token; only its SHA-256 is stored (a database read no longer
// yields usable reset/verify links). The `Otp` schema is unchanged: `otp` just holds the hash.
const issueToken = async (userId) => {
  const raw = randomToken(32);
  await Otp.findOneAndDelete({ otpUser: userId });
  await Otp.create({ otp: sha256Hex(raw), otpUser: userId });
  return raw;
};

// A real bcrypt hash of a random value: spend the same CPU when the account does not exist,
// so response time does not reveal which e-mails are registered (ASVS 6.3.8).
let dummyHashPromise = null;
const dummyHash = () => (dummyHashPromise = dummyHashPromise || bcrypt.hash(randomToken(16), ROUNDS));

const notifyPasswordChanged = (email) =>
  mailer.sendPasswordChangedMail(email).catch((err) => console.error("password-changed mail failed:", err.message));

const renderSignup = (res, req, overrides = {}) =>
  res.render("signup", {
    css: "signup.css",
    closed: !settings.current().signupsOpen,
    errors: null,
    error: null,
    note: null,
    user: req.user,
    ...overrides,
  });

const renderLogin = (res, req, overrides = {}) =>
  res.render("login", {
    css: "login.css",
    errors: null,
    error: null,
    note: null,
    user: req.user,
    ...overrides,
  });

const renderVerify = (res, req, overrides = {}) =>
  res.render("verify", {
    css: "verify.css",
    errors: null,
    error: null,
    note: null,
    newCode: false,
    user: req.user,
    ...overrides,
  });

const renderForgot = (res, req, overrides = {}) =>
  res.render("forgot-password", {
    css: "forgotPassword.css",
    errors: null,
    error: null,
    note: null,
    user: req.user,
    ...overrides,
  });

const renderReset = (res, req, overrides = {}) =>
  res.render("resetPassword", {
    css: "resetPassword.css",
    errors: null,
    error: null,
    note: null,
    user: req.user,
    email: req.params.email,
    otp: req.params.otp,
    ...overrides,
  });

const renderChange = (res, req, overrides = {}) =>
  res.render("changePassword", {
    css: "changePassword.css",
    errors: null,
    error: null,
    note: null,
    user: req.user,
    ...overrides,
  });

const SIGNUPS_CLOSED = "التسجيل مغلق حالياً";
const signupGET = (req, res) => renderSignup(res, req);
const loginGET = (req, res) => renderLogin(res, req);

const signupPOST = async (req, res) => {
  if (!settings.current().signupsOpen) return renderSignup(res, req, { error: SIGNUPS_CLOSED });
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return renderSignup(res, req, { errors: errors.array() });
  }

  try {
    const connect = await connectDB();
    if (!connect) {
      return res.render("error", {
        css: "error.css",
        error: "فشل الاتصال بالخدمة",
        back: "/signup",
        user: req.user,
      });
    }

    const { userName, email, password } = req.body;

    if (rateLimit.throttle("signup-ip", rateLimit.ipOf(req), SIGNUP_MAX_PER_IP, SIGNUP_WINDOW_MS)) {
      return renderSignup(res, req, {
        error: "محاولات تسجيل كثيرة من هذه الشبكة، أعد المحاولة لاحقاً",
      });
    }

    const oldUser = await User.findOne({ email }, "_id").lean();
    if (oldUser) {
      return renderSignup(res, req, { error: "البريد الالكتروني مسجل بالفعل" });
    }
    const hashedPassword = await bcrypt.hash(password, ROUNDS);
    // 6-digit random ids collide at ~1k users (birthday bound): retry on a duplicate id.
    let saveUser = null;
    for (let attempt = 0; attempt < 8 && !saveUser; attempt++) {
      try {
        saveUser = await User.create({ userName, email, password: hashedPassword, userId: randomInt(100000, 999999) });
      } catch (err) {
        if (!(err.code === 11000 && err.keyPattern && err.keyPattern.userId)) throw err;
      }
    }
    if (!saveUser) throw new Error("could not allocate a unique userId");
    logger.audit("auth.signup", { requestId: req.id, ip: req.ip, userRef: String(saveUser._id), outcome: "success" });
    const otpForLink = await issueToken(saveUser._id);
    try {
      await mailer.sendMail(email, otpForLink, saveUser._id);
    } catch (mailErr) {
      console.error("signup sendMail failed:", mailErr);
      await Promise.all([
        User.findByIdAndDelete(saveUser._id),
        Otp.deleteMany({ otpUser: saveUser._id }),
      ]);
      return renderSignup(res, req, {
        error: "تعذر إرسال رسالة التوثيق حالياً، أعد المحاولة بعد قليل",
      });
    }

    return renderSignup(res, req, {
      note: "تم تسجيل الحساب، تحقق من بريدك الالكتروني للتوثيق (صالح 10 دقائق)",
    });
  } catch (error) {
    console.error("signupPOST error:", error);
    if (error.code === 11000) {
      return renderSignup(res, req, { error: "حدث خطأ، أعد المحاولة" });
    }
    return renderSignup(res, req, {
      error: "فشل التسجيل، أعد المحاولة في وقت لاحق",
    });
  }
};

const verify = async (req, res) => {
  try {
    const connect = await connectDB();
    if (!connect) {
      return res.render("error", {
        css: "error.css",
        error: "فشل الاتصال بالخدمة",
        back: "/signup",
        user: req.user,
      });
    }

    const { id } = req.params;
    let { otp } = req.params;

    if (!mongoose.isValidObjectId(id)) {
      return renderVerify(res, req, {
        error: "فشل التوثيق: المستخدم غير موجود",
      });
    }

    const user = await User.findById(id);
    if (!user) {
      return renderVerify(res, req, {
        error: "فشل التوثيق: المستخدم غير موجود",
      });
    }
    if (user.verified) {
      return renderVerify(res, req, {
        error: "الحساب موثق بالفعل! سجل الدخول",
      });
    }

    const checkOtp = await Otp.findOne({ otpUser: user._id });
    if (!checkOtp) {
      return renderVerify(res, req, {
        error: "فشل التوثيق: انتهت صلاحية الرمز",
        newCode: user._id,
      });
    }

    const isValid = TOKEN_RE.test(otp) && safeEqual(checkOtp.otp, sha256Hex(otp));
    if (!isValid) {
      return renderVerify(res, req, {
        error: "فشل التوثيق: الرمز غير صالح",
        newCode: user._id,
      });
    }

    // single use, race-safe: only one request can delete the matching token
    const consumed = await Otp.findOneAndDelete({ _id: checkOtp._id, otp: sha256Hex(otp) });
    if (!consumed) {
      return renderVerify(res, req, { error: "فشل التوثيق: الرمز غير صالح", newCode: user._id });
    }
    await User.findByIdAndUpdate(user._id, { verified: true });
    logger.audit("auth.email_verified", { requestId: req.id, userRef: String(user._id), outcome: "success" });

    return renderVerify(res, req, {
      note: "تم توثيق الحساب بنجاح! يمكنك تسجيل الدخول الآن",
    });
  } catch (error) {
    console.error("verify error:", error);
    return renderVerify(res, req, {
      error: "فشل التوثيق، حاول مرة أخرى في وقت لاحق",
    });
  }
};

const newVerify = async (req, res) => {
  try {
    const connect = await connectDB();
    if (!connect) {
      return res.render("error", {
        css: "error.css",
        error: "فشل الاتصال بالخدمة",
        back: "/signup",
        user: req.user,
      });
    }

    const { id } = req.params;

    if (!mongoose.isValidObjectId(id)) {
      return renderVerify(res, req, { error: "المستخدم غير موجود" });
    }

    const checkUser = await User.findById(id);
    if (!checkUser) {
      return renderVerify(res, req, {
        error: "فشل إرسال بريد التوثيق: المستخدم غير موجود",
      });
    }
    if (checkUser.verified) {
      return renderVerify(res, req, {
        error: "الحساب موثق بالفعل! سجل الدخول",
      });
    }

    const waitSeconds = rateLimit.throttle(
      "verify-mail",
      String(checkUser._id),
      MAIL_MAX,
      MAIL_WINDOW_MS,
    );
    if (waitSeconds) {
      return renderVerify(res, req, {
        error: `تم إرسال عدة رسائل مؤخراً، انتظر ${rateLimit.minutesLabel(waitSeconds)} ثم أعد المحاولة`,
      });
    }

    const otpForLink = await issueToken(checkUser._id);
    await mailer.sendMail(checkUser.email, otpForLink, checkUser._id);

    return renderVerify(res, req, {
      note: "تم إرسال بريد توثيق جديد، تحقق من بريدك الإلكتروني",
    });
  } catch (error) {
    console.error("newVerify error:", error);
    return renderVerify(res, req, {
      error: "فشل إرسال بريد التوثيق، حاول مرة أخرى في وقت لاحق",
    });
  }
};

const loginPOST = async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return renderLogin(res, req, { errors: errors.array() });
  }

  try {
    const connect = await connectDB();
    if (!connect) {
      return res.render("error", {
        css: "error.css",
        error: "فشل الاتصال بالخدمة",
        back: "/login",
        user: req.user,
      });
    }

    const { email, password } = req.body;

    const loginKey = `${rateLimit.ipOf(req)}|${rateLimit.normalizeEmail(email)}`;
    const lockedSeconds = rateLimit.lockedFor("login-fail", loginKey, settings.current().loginMaxFailures);
    if (lockedSeconds) {
      return renderLogin(res, req, {
        error: `محاولات دخول خاطئة كثيرة، انتظر ${rateLimit.minutesLabel(lockedSeconds)} ثم أعد المحاولة`,
      });
    }

    const user = await User.findOne({ email }).select("+password");
    // Exactly one bcrypt comparison on every path (unknown account included), and the
    // verification state is revealed only after a CORRECT password (ASVS 6.3.8).
    const passwordOk = user
      ? await comparePassword(password, user.password)
      : (await bcrypt.compare(password, await dummyHash()), false);
    if (!user || !passwordOk) {
      rateLimit.hit(`login-fail|${loginKey}`, settings.current().loginLockMinutes * 60 * 1000);
      logger.audit("auth.login_failed", { requestId: req.id, ip: req.ip, userRef: user ? String(user._id) : undefined, outcome: "denied" });
      return renderLogin(res, req, { error: "البريد الالكتروني أو كلمة المرور خاطئة" });
    }
    if (!user.verified) {
      return renderLogin(res, req, { error: "يجب تأكيد البريد الالكتروني أولاً، تحقق من بريدك الالكتروني" });
    }
    rateLimit.clear(`login-fail|${loginKey}`);
    // Said only after a correct password, like the verification state above.
    if (user.deactivatedAt) {
      return renderLogin(res, req, { error: "هذا الحساب موقوف، تواصل مع الدعم" });
    }

    const clientIp = sessionManager.getClientIp(req);
    const deviceId = sessionManager.getOrCreateDeviceId(req, res);

    const superAdmin = roles.isSuper(user);
    const blocked = !superAdmin && (await sessionManager.isBlocked({ ip: clientIp, deviceId }));
    if (blocked) {
      return renderLogin(res, req, {
        error: "تم حظر هذا الجهاز أو عنوان IP من الدخول، تواصل مع الدعم إذا كنت تعتقد أن هذا خطأ",
      });
    }

    // A super admin is an admin too: record it, so pages and analytics agree.
    if (superAdmin && !user.admin) {
      await User.updateOne({ _id: user._id }, { $set: { admin: true } });
      user.admin = true;
    }

    const sessionId = await sessionManager.createSession({
      userId: user._id,
      ip: clientIp,
      deviceId,
      userAgent: req.headers["user-agent"] || "",
      exempt: user.admin || user.sessionLimitExempt,
    });

    const token = jwt.sign(
      { data: user.email, admin: user.admin, sessionId },
      process.env.PRIVATE_KEY,
      { algorithm: "HS256", expiresIn: "7d" },
    );
    analytics.signedIn(user, { ip: clientIp, userAgent: req.headers["user-agent"] });
    logger.audit("auth.login", { requestId: req.id, ip: clientIp, userRef: String(user._id), admin: !!user.admin, outcome: "success" });

    res.cookie("toJtkn", token, {
      httpOnly: true,
      sameSite: "lax",
      maxAge: 7 * 24 * 60 * 60 * 1000,
      secure: process.env.NODE_ENV === "production",
    });

    return res.redirect("/");
  } catch (error) {
    console.error("loginPOST error:", error);
    return renderLogin(res, req, {
      error: "فشلت عملية تسجيل الدخول، حاول مرة أخرى في وقت لاحق",
    });
  }
};

// A signed-in student already proves who they are, so they change the
// password with the old one instead of going through the e-mail link.
const forgotPasswordGET = (req, res) => {
  if (req.user) return res.redirect("/change-password");
  return renderForgot(res, req);
};

const forgotPasswordPOST = async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return renderForgot(res, req, { errors: errors.array() });
  }

  try {
    const connect = await connectDB();
    if (!connect) {
      return res.render("error", {
        css: "error.css",
        error: "فشل الاتصال بالخدمة",
        back: "/login",
        user: req.user,
      });
    }

    const { email } = req.body;
    const NEUTRAL = "إذا كان البريد مسجلاً وموثقاً، ستصلك رسالة لإعادة التعيين";
    // The throttle applies to EVERY address, and a throttled request gets the same neutral
    // answer: before, only registered addresses ever saw "wait 10 minutes", which let anyone
    // test whether an e-mail has an account (ASVS 6.3.8).
    const waitSeconds = rateLimit.throttle("reset-mail", rateLimit.normalizeEmail(email), MAIL_MAX, MAIL_WINDOW_MS);
    if (waitSeconds) {
      logger.audit("ratelimit.exceeded", { limiter: "reset-mail", requestId: req.id, ip: req.ip, outcome: "denied" });
      return renderForgot(res, req, { note: NEUTRAL });
    }
    const user = await User.findOne({ email });
    if (!user || !user.verified) {
      return renderForgot(res, req, { note: NEUTRAL });
    }

    const otpForLink = await issueToken(user._id);
    logger.audit("auth.reset_requested", { requestId: req.id, ip: req.ip, userRef: String(user._id), outcome: "success" });
    mailer.sendResetMail(user.email, otpForLink).catch((mailErr) => {
      console.error("sendResetMail (background) error:", mailErr);
    });

    return renderForgot(res, req, {
      note: "إذا كان البريد مسجلاً وموثقاً، ستصلك رسالة لإعادة التعيين",
    });
  } catch (error) {
    console.error("forgotPasswordPOST error:", error);
    return renderForgot(res, req, {
      error: "فشل إرسال بريد إعادة التعيين، حاول مرة أخرى في وقت لاحق",
    });
  }
};

const resetPasswordGET = async (req, res) => {
  try {
    const connect = await connectDB();
    if (!connect) {
      return res.render("error", {
        css: "error.css",
        error: "فشل الاتصال بالخدمة",
        back: "/login",
        user: req.user,
      });
    }

    const { email, otp } = req.params;

    const findUser = await User.findOne({ email });
    if (!findUser) {
      return renderReset(res, req, {
        error: "الجلسة غير صالحة، أعد الإرسال مرة أخرى",
      });
    }

    const findOtp = await Otp.findOne({ otpUser: findUser._id });
    if (!findOtp) {
      return renderReset(res, req, {
        error: "انتهت صلاحية الجلسة، أعد طلب إعادة التعيين",
      });
    }

    if (!TOKEN_RE.test(String(otp || "")) || !safeEqual(findOtp.otp, sha256Hex(otp))) {
      return renderReset(res, req, {
        error: "الجلسة غير صالحة، أعد الإرسال مرة أخرى",
      });
    }

    return renderReset(res, req);
  } catch (error) {
    console.error("resetPasswordGET error:", error);
    return renderReset(res, req, {
      error: "الجلسة غير صالحة، أعد الإرسال مرة أخرى",
    });
  }
};

const resetPasswordPOST = async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return renderReset(res, req, { errors: errors.array() });
  }

  try {
    const connect = await connectDB();
    if (!connect) {
      return res.render("error", {
        css: "error.css",
        error: "فشل الاتصال بالخدمة",
        back: "/login",
        user: req.user,
      });
    }

    const { email, otp } = req.params;
    const { password } = req.body;

    const waitSeconds = rateLimit.throttle(
      "reset-submit",
      `${rateLimit.ipOf(req)}|${rateLimit.normalizeEmail(email)}`,
      10,
      MAIL_WINDOW_MS,
    );
    if (waitSeconds) {
      return renderReset(res, req, {
        error: `محاولات كثيرة، انتظر ${rateLimit.minutesLabel(waitSeconds)} ثم أعد المحاولة`,
      });
    }

    const user = await User.findOne({ email });
    if (!user) {
      return renderReset(res, req, {
        error: "الجلسة غير صالحة، أعد الإرسال مرة أخرى",
      });
    }

    const otpCheck = await Otp.findOne({ otpUser: user._id });
    if (!otpCheck) {
      return renderReset(res, req, {
        error: "انتهت صلاحية الجلسة، أعد طلب إعادة التعيين",
      });
    }

    // SECURITY: the reset token in the link MUST match the stored one.
    // Previously this step only checked that *some* reset request existed
    // for the account, so anyone who knew a student's e-mail could request a
    // reset and then set a new password without ever seeing the e-mail link.
    if (!TOKEN_RE.test(String(otp || "")) || !safeEqual(otpCheck.otp, sha256Hex(otp))) {
      logger.audit("auth.reset_rejected", { requestId: req.id, ip: req.ip, outcome: "denied", reason: "invalid_token" });
      return renderReset(res, req, { error: "الجلسة غير صالحة، أعد الإرسال مرة أخرى" });
    }
    // Policy is checked BEFORE the token is consumed, so a rejected password does not burn the link.
    const problem = passwordProblem(password, { email: user.email, userName: user.userName });
    if (problem) return renderReset(res, req, { errors: [{ msg: problem }] });
    const consumed = await Otp.findOneAndDelete({ _id: otpCheck._id, otp: sha256Hex(otp) });
    if (!consumed) {
      return renderReset(res, req, { error: "الجلسة غير صالحة، أعد الإرسال مرة أخرى" });
    }
    const hashedPassword = await bcrypt.hash(password, ROUNDS);

    const updatePassword = await User.findOneAndUpdate(
      { email: user.email },
      { $set: { password: hashedPassword } },
    );

    if (!updatePassword) {
      return renderReset(res, req, {
        error: "فشل إعادة التعيين، جرب مرة أخرى في وقت لاحق",
      });
    }

    // Anyone who held the old password (or a stolen session) is signed out.
    try {
      await sessionManager.revokeAllSessions(user._id);
    } catch (revokeError) {
      console.error("resetPasswordPOST: revoking sessions failed:", revokeError);
    }
    logger.audit("auth.password_reset", { requestId: req.id, ip: req.ip, userRef: String(user._id), outcome: "success" });
    notifyPasswordChanged(user.email);

    return renderReset(res, req, {
      note: "تم إعادة تعيين كلمة المرور، سجل دخولك الآن",
    });
  } catch (error) {
    console.error("resetPasswordPOST error:", error);
    return renderReset(res, req, {
      error: "فشل إعادة التعيين، جرب مرة أخرى في وقت لاحق",
    });
  }
};

const changePasswordGET = (req, res) => renderChange(res, req);

const changePasswordPOST = async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return renderChange(res, req, { errors: errors.array() });
  }

  try {
    const connect = await connectDB();
    if (!connect) {
      return res.render("error", {
        css: "error.css",
        error: "فشل الاتصال بالخدمة",
        back: "/profile",
        user: req.user,
      });
    }

    const { oldPassword, newPassword } = req.body;

    // Guessing the old password from a stolen session must not be possible
    // at speed: 10 attempts per account per 15 minutes.
    const waitSeconds = rateLimit.throttle(
      "change-password",
      rateLimit.normalizeEmail(req.user.data),
      10,
      LOGIN_WINDOW_MS,
    );
    if (waitSeconds) {
      return renderChange(res, req, {
        error: `محاولات كثيرة، انتظر ${rateLimit.minutesLabel(waitSeconds)} ثم أعد المحاولة`,
      });
    }

    const account = await User.findOne({ email: req.user.data }).select("+password");
    if (!account) {
      return renderChange(res, req, { error: "تعذّر العثور على حسابك" });
    }

    const matches = await comparePassword(oldPassword, account.password);
    if (!matches) {
      return renderChange(res, req, { error: "كلمة المرور الحالية غير صحيحة" });
    }

    if (oldPassword === newPassword) {
      return renderChange(res, req, {
        error: "كلمة المرور الجديدة يجب أن تختلف عن الحالية",
      });
    }

    const problem = passwordProblem(newPassword, { email: account.email, userName: account.userName });
    if (problem) return renderChange(res, req, { errors: [{ msg: problem }] });
    const hashedPassword = await bcrypt.hash(newPassword, ROUNDS);
    await User.updateOne({ _id: account._id }, { $set: { password: hashedPassword } });
    logger.audit("auth.password_changed", { requestId: req.id, userRef: String(account._id), outcome: "success" });
    notifyPasswordChanged(account.email);

    // Sign out every OTHER device (someone may have the old password), but
    // keep this one signed in.
    try {
      const sessions = await sessionManager.getActiveSessions(account._id);
      for (const session of sessions) {
        if (session.sessionId !== req.user.sessionId) {
          await sessionManager.revokeSession(session.sessionId);
        }
      }
    } catch (revokeError) {
      console.error("changePasswordPOST: revoking other sessions failed:", revokeError);
    }

    return renderChange(res, req, { note: "تم تغيير كلمة المرور بنجاح" });
  } catch (error) {
    console.error("changePasswordPOST error:", error);
    return renderChange(res, req, {
      error: "فشل تغيير كلمة المرور، جرب مرة أخرى في وقت لاحق",
    });
  }
};

const logout = async (req, res) => {
  try {
    if (req.user && req.user.sessionId) {
      await sessionManager.revokeSession(req.user.sessionId);
      await notifications.forgetSession(req.user.sessionId); // this device stops receiving
    }
  } catch (error) {
    console.error("logout session revoke failed:", error);
  }
  logger.audit("auth.logout", { requestId: req.id, outcome: "success" });
    res.clearCookie("toJtkn");
    return res.redirect("/login");
};

module.exports = {
  signupGET,
  loginGET,
  loginPOST,
  signupPOST,
  verify,
  newVerify,
  forgotPasswordGET,
  forgotPasswordPOST,
  resetPasswordGET,
  resetPasswordPOST,
  changePasswordGET,
  changePasswordPOST,
  logout,
};
