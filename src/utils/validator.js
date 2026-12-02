const { body } = require("express-validator");
const { checkPassword } = require("./passwordPolicy.js");

const requiredMsg = (field) => `حقل ${field} مطلوب`;
const minMsg = (field, n) => `${field} يجب أن يكون ${n} أحرف على الأقل`;
const maxMsg = (field, n) => `${field} يجب ألا يتجاوز ${n} حرفاً`;

const emailField = () =>
  body("email")
    .isString().withMessage("صيغة البريد الالكتروني غير صحيحة")
    .bail()
    .trim()
    .notEmpty().withMessage(requiredMsg("البريد الالكتروني"))
    .isLength({ max: 100 }).withMessage(maxMsg("البريد الالكتروني", 100))
    .isEmail().withMessage("صيغة البريد الالكتروني غير صحيحة")
    .normalizeEmail();

// Passwords are taken exactly as typed (ASVS 6.2.8): no trim, no case folding.
const newPasswordField = () =>
  body("password")
    .isString().withMessage(requiredMsg("كلمة المرور"))
    .bail()
    .notEmpty().withMessage(requiredMsg("كلمة المرور"))
    .custom((value, { req }) => {
      const problem = checkPassword(value, { email: req.body.email, userName: req.body.userName });
      if (problem) throw new Error(problem);
      return true;
    });

const signupValidator = [
  body("userName")
    .isString().withMessage(requiredMsg("اسم المستخدم"))
    .bail()
    .trim()
    .notEmpty().withMessage(requiredMsg("اسم المستخدم"))
    .isLength({ min: 3 }).withMessage(minMsg("اسم المستخدم", 3))
    .isLength({ max: 30 }).withMessage(maxMsg("اسم المستخدم", 30)),
  emailField(),
  newPasswordField(),
];

const loginValidator = [
  emailField(),
  // Cap length so bcrypt cannot be fed megabytes of input.
  body("password")
    .isString().withMessage(requiredMsg("كلمة المرور"))
    .bail()
    .notEmpty().withMessage(requiredMsg("كلمة المرور"))
    .isLength({ max: 128 }).withMessage(maxMsg("كلمة المرور", 128)),
];

const forgotPasswordValidator = [emailField()];
const resendVerificationValidator = [emailField()];
const resetPasswordValidator = [newPasswordField()];

const bounded = (name, label, max) =>
  body(name).isString().bail().trim().notEmpty().withMessage(requiredMsg(label)).isLength({ max }).withMessage(maxMsg(label, max));

const addCourseValidator = [
  bounded("title", "عنوان الكورس", 256).isLength({ min: 8 }).withMessage(minMsg("عنوان الكورس", 8)),
  bounded("description", "وصف الكورس", 2400).isLength({ min: 8 }).withMessage(minMsg("وصف الكورس", 8)),
  body("price").notEmpty().withMessage(requiredMsg("السعر")).isFloat({ min: 0, max: 100000 }).withMessage("السعر يجب أن يكون رقماً موجباً"),
  bounded("lang", "لغة الكورس", 50),
  body("hours").notEmpty().withMessage(requiredMsg("عدد الساعات")).isFloat({ min: 0, max: 10000 }).withMessage("عدد الساعات يجب أن يكون رقماً موجباً"),
  body("chapterTitle").notEmpty().withMessage("يجب إضافة فصل واحد على الأقل"),
];

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LABEL_RE = /^[a-zA-Z0-9_-]{1,32}$/;

/** Shared by the "add video" and "add course" paths. Throws on invalid metadata. */
const parseQualities = (json) => {
  let parsed;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error("بيانات جودة الفيديو غير صالحة");
  }
  if (!Array.isArray(parsed) || parsed.length === 0 || parsed.length > 12) {
    throw new Error("يجب توفر جودة واحدة على الأقل للفيديو");
  }
  return parsed.map((q) => {
    if (!q || typeof q.label !== "string" || typeof q.bandwidth !== "number" || typeof q.playlist !== "string" || !LABEL_RE.test(q.label)) {
      throw new Error("بيانات جودة الفيديو غير صالحة");
    }
    // Request Surface Minimization: copy only the fields the schema defines.
    return { label: q.label, bandwidth: q.bandwidth, playlist: q.playlist.slice(0, 300), resolution: typeof q.resolution === "string" ? q.resolution.slice(0, 20) : undefined };
  });
};

const addVideoValidator = [
  bounded("videoTitle", "عنوان الفيديو", 256),
  body("videoId").isString().bail().trim().notEmpty().withMessage("معرّف الفيديو مفقود — تأكد من اكتمال رفع الفيديو قبل الحفظ").matches(UUID_RE).withMessage("معرّف الفيديو غير صالح"),
  body("keyHex").isString().bail().trim().notEmpty().withMessage("مفتاح التشفير مفقود — تأكد من اكتمال رفع الفيديو قبل الحفظ").matches(/^[0-9a-f]{32}$/i).withMessage("مفتاح التشفير غير صالح"),
  body("durationSeconds").notEmpty().withMessage("مدة الفيديو مفقودة").isFloat({ min: 0, max: 1e6 }).withMessage("مدة الفيديو غير صالحة"),
  body("qualitiesJson").isString().bail().notEmpty().withMessage("بيانات جودة الفيديو مفقودة — تأكد من اكتمال رفع الفيديو قبل الحفظ").custom((value) => {
    parseQualities(value);
    return true;
  }),
];

module.exports = {
  signupValidator,
  loginValidator,
  forgotPasswordValidator,
  resendVerificationValidator,
  resetPasswordValidator,
  addCourseValidator,
  addVideoValidator,
  parseQualities,
  UUID_RE,
};
