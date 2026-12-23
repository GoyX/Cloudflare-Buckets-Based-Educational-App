/** Super admin only: the application settings page. */
const connectDB = require("../utils/db.js");
const settings = require("../utils/settings.js");
const analytics = require("../utils/analytics.js");
const logger = require("../utils/logger.js");
const { TYPES } = require("../utils/documentTypes.js");
const { renderError } = require("../utils/respond.js");

const FILE_TYPES = [...Object.keys(TYPES), "zip"];
const LIMITS = { maxUploadMb: [1, 500], loginMaxFailures: [3, 50], loginLockMinutes: [1, 1440] };
const LABELS = {
  signupsOpen: "التسجيل",
  oneDeviceLimit: "قيد الجهاز الواحد",
  supportTelegramUrl: "رابط الدعم",
  maxUploadMb: "حجم الملفات",
  disabledFileTypes: "أنواع الملفات",
  loginMaxFailures: "محاولات الدخول",
  loginLockMinutes: "مدة الإيقاف المؤقت",
};

const isTelegramLink = (value) => {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && ["t.me", "telegram.me"].includes(url.hostname) && !url.username && !url.password;
  } catch {
    return false;
  }
};

/** The submitted form as settings, plus what is wrong with it. */
const read = (body) => {
  const problems = [];
  const values = {
    signupsOpen: body.signupsOpen === "on",
    oneDeviceLimit: body.oneDeviceLimit === "on",
    supportTelegramUrl: String(body.supportTelegramUrl || "").trim(),
  };
  if (!isTelegramLink(values.supportTelegramUrl) || values.supportTelegramUrl.length > 200) {
    problems.push("رابط الدعم يجب أن يبدأ بـ https://t.me/");
  }
  for (const [key, [min, max]] of Object.entries(LIMITS)) {
    const number = Number(body[key]);
    if (!Number.isInteger(number) || number < min || number > max) problems.push(`${LABELS[key]}: أدخل عدداً صحيحاً من ${min} إلى ${max}`);
    values[key] = number;
  }
  const allowed = new Set([].concat(body.fileTypes || []));
  values.disabledFileTypes = FILE_TYPES.filter((type) => !allowed.has(type));
  return { values, problems };
};

const render = (req, res, values, extra = {}) =>
  res.render("settings", { user: req.user, values, fileTypes: FILE_TYPES, limits: LIMITS, note: null, errors: null, ...extra });

const settingsGET = async (req, res) =>
  render(req, res, await settings.load(), { note: req.query.done === "saved" ? "تم حفظ الإعدادات" : null });

const settingsPOST = async (req, res) => {
  try {
    if (!(await connectDB())) return renderError(req, res, { status: 503, back: "/admin/settings" });
    const { values, problems } = read(req.body);
    if (problems.length) return render(req, res.status(400), { ...settings.current(), ...values }, { errors: problems });

    const before = await settings.load();
    const changed = Object.keys(values).filter((key) => String(values[key]) !== String(before[key]));
    await settings.save(values);
    if (changed.length) {
      await analytics.adminDid(req.user.data, "settings_changed", { target: changed.map((key) => LABELS[key]).join("، ") });
      logger.audit("superadmin.settings_changed", { requestId: req.id, admin: req.user.data, changed, outcome: "success" });
    }
    return res.redirect("/admin/settings?done=saved");
  } catch (error) {
    console.error("settingsPOST error:", error);
    return renderError(req, res, { status: 500, message: "تعذّر حفظ الإعدادات", back: "/admin/settings" });
  }
};

module.exports = { settingsGET, settingsPOST };
