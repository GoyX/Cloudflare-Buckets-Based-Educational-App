const mongoose = require("mongoose");
const bcrypt = require("bcrypt");
const mailer = require("../utils/nodemailer.js");
const jwt = require("jsonwebtoken");
const { validationResult } = require("express-validator");

const connectDB = require("../utils/db.js");
const User = require("../models/user.js");
const Otp = require("../models/otp.js");
const sessionManager = require("../utils/sessionManager.js");
const rateLimit = require("../utils/rateLimit.js");
const crypto = require("crypto");

// Constant-time string comparison for secrets carried in links.
const safeEqual = (a, b) => {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
};

// Generous limits: they only stop scripts, not students who mistype.
const LOGIN_MAX_FAILS = 10; // wrong passwords per account+IP ...
const LOGIN_WINDOW_MS = 15 * 60 * 1000; // ... per 15 minutes
const MAIL_MAX = 3; // verification / reset e-mails per target ...
const MAIL_WINDOW_MS = 10 * 60 * 1000; // ... per 10 minutes
const SIGNUP_MAX_PER_IP = 60; // sign-ups per IP ...
const SIGNUP_WINDOW_MS = 60 * 60 * 1000; // ... per hour

const generateOtp = () => Math.floor(100000 + Math.random() * 900000);

const renderSignup = (res, req, overrides = {}) =>
  res.render("signup", {
    css: "signup.css",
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

const signupGET = (req, res) => renderSignup(res, req);
const loginGET = (req, res) => renderLogin(res, req);

const signupPOST = async (req, res) => {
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

    const oldUser = await User.findOne({ email });
    if (oldUser) {
      return renderSignup(res, req, { error: "البريد الالكتروني مسجل بالفعل" });
    }

    const SALT_ROUNDS = 12;
    const hashedPassword = await bcrypt.hash(password, SALT_ROUNDS);

    const newUser = new User({
      userName,
      email,
      password: hashedPassword,
      userId: Math.floor(100000 + Math.random() * 900000),
    });

    const saveUser = await newUser.save();

    const otp = generateOtp();
    const otpHashed = await bcrypt.hash(otp.toString(), SALT_ROUNDS);
    const newOtp = new Otp({ otp: otpHashed, otpUser: saveUser._id });
    await newOtp.save();

    const otpForLink = otpHashed.replace(/\//g, "slash");

    mailer.sendMail(email, otpForLink, saveUser._id).catch((mailErr) => {
      console.error("sendMail (background) error:", mailErr);
    });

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

    otp = otp.replace(/slash/g, "/");
    const isValid = safeEqual(checkOtp.otp, otp);
    if (!isValid) {
      return renderVerify(res, req, {
        error: "فشل التوثيق: الرمز غير صالح",
        newCode: user._id,
      });
    }

    await User.findByIdAndUpdate(user._id, { verified: true });
    await Otp.findOneAndDelete({ _id: checkOtp._id });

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

    await Otp.findOneAndDelete({ otpUser: checkUser._id });

    const SALT_ROUNDS = 12;
    const otp = generateOtp();
    const otpHashed = await bcrypt.hash(otp.toString(), SALT_ROUNDS);
    const newOtp = new Otp({ otp: otpHashed, otpUser: checkUser._id });
    await newOtp.save();

    const otpForLink = otpHashed.replace(/\//g, "slash");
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
    const lockedSeconds = rateLimit.lockedFor("login-fail", loginKey, LOGIN_MAX_FAILS);
    if (lockedSeconds) {
      return renderLogin(res, req, {
        error: `محاولات دخول خاطئة كثيرة، انتظر ${rateLimit.minutesLabel(lockedSeconds)} ثم أعد المحاولة`,
      });
    }

    const user = await User.findOne({ email });
    if (!user) {
      rateLimit.hit(`login-fail|${loginKey}`, LOGIN_WINDOW_MS);
      return renderLogin(res, req, {
        error: "البريد الالكتروني أو كلمة المرور خاطئة",
      });
    }
    if (!user.verified) {
      return renderLogin(res, req, {
        error: "يجب تأكيد البريد الالكتروني أولاً، تحقق من بريدك الالكتروني",
      });
    }

    const checkPassword = await bcrypt.compare(password, user.password);
    if (!checkPassword) {
      rateLimit.hit(`login-fail|${loginKey}`, LOGIN_WINDOW_MS);
      return renderLogin(res, req, {
        error: "البريد الالكتروني أو كلمة المرور خاطئة",
      });
    }

    rateLimit.clear(`login-fail|${loginKey}`);

    const clientIp = sessionManager.getClientIp(req);
    const deviceId = sessionManager.getOrCreateDeviceId(req, res);

    const blocked = await sessionManager.isBlocked({ ip: clientIp, deviceId });
    if (blocked) {
      return renderLogin(res, req, {
        error: "تم حظر هذا الجهاز أو عنوان IP من الدخول، تواصل مع الدعم إذا كنت تعتقد أن هذا خطأ",
      });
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
      { expiresIn: "7d" },
    );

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
    const user = await User.findOne({ email });

    if (!user || !user.verified) {
      return renderForgot(res, req, {
        note: "إذا كان البريد مسجلاً وموثقاً، ستصلك رسالة لإعادة التعيين",
      });
    }

    const waitSeconds = rateLimit.throttle(
      "reset-mail",
      rateLimit.normalizeEmail(email),
      MAIL_MAX,
      MAIL_WINDOW_MS,
    );
    if (waitSeconds) {
      return renderForgot(res, req, {
        error: `تم إرسال عدة رسائل مؤخراً، انتظر ${rateLimit.minutesLabel(waitSeconds)} ثم أعد المحاولة`,
      });
    }

    await Otp.findOneAndDelete({ otpUser: user._id });

    const SALT_ROUNDS = 12;
    const otp = generateOtp();
    const otpHashed = await bcrypt.hash(otp.toString(), SALT_ROUNDS);
    const otpForLink = otpHashed.replace(/\//g, "slash");

    const newOtp = new Otp({ otp: otpHashed, otpUser: user._id });
    await newOtp.save();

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
    const decodedOtp = otp.replace(/slash/g, "/");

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

    if (!safeEqual(findOtp.otp, decodedOtp)) {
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
    const decodedOtp = String(otp || "").replace(/slash/g, "/");
    if (!safeEqual(otpCheck.otp, decodedOtp)) {
      return renderReset(res, req, {
        error: "الجلسة غير صالحة، أعد الإرسال مرة أخرى",
      });
    }

    const hashedPassword = await bcrypt.hash(password, 12);

    const updatePassword = await User.findOneAndUpdate(
      { email: user.email },
      { $set: { password: hashedPassword } },
    );

    if (!updatePassword) {
      return renderReset(res, req, {
        error: "فشل إعادة التعيين، جرب مرة أخرى في وقت لاحق",
      });
    }

    await Otp.findOneAndDelete({ otpUser: user._id });

    // Anyone who held the old password (or a stolen session) is signed out.
    try {
      await sessionManager.revokeAllSessions(user._id);
    } catch (revokeError) {
      console.error("resetPasswordPOST: revoking sessions failed:", revokeError);
    }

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

    const account = await User.findOne({ email: req.user.data });
    if (!account) {
      return renderChange(res, req, { error: "تعذّر العثور على حسابك" });
    }

    const matches = await bcrypt.compare(oldPassword, account.password);
    if (!matches) {
      return renderChange(res, req, { error: "كلمة المرور الحالية غير صحيحة" });
    }

    if (oldPassword === newPassword) {
      return renderChange(res, req, {
        error: "كلمة المرور الجديدة يجب أن تختلف عن الحالية",
      });
    }

    const hashedPassword = await bcrypt.hash(newPassword, 12);
    await User.updateOne({ _id: account._id }, { $set: { password: hashedPassword } });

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
    }
  } catch (error) {
    console.error("logout session revoke failed:", error);
  }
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
