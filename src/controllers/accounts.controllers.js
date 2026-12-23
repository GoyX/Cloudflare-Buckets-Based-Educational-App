/** Super admin only: who is an admin, and deactivating or erasing student accounts. */
const User = require("../models/user.js");
const PushSubscription = require("../models/pushSubscription.js");
const connectDB = require("../utils/db.js");
const roles = require("../utils/roles.js");
const sessionManager = require("../utils/sessionManager.js");
const analytics = require("../utils/analytics.js");
const logger = require("../utils/logger.js");
const { confirmPassword } = require("../utils/confirmPassword.js");
const { eraseStudent } = require("../utils/eraseStudent.js");
const { renderError } = require("../utils/respond.js");
const { getConfig } = require("../config");

const FIELDS = `_id userId userName courses ${roles.ROLE_FIELDS}`;

const findByNumber = async (value) => {
  const number = Number(value);
  return Number.isInteger(number) ? User.findOne({ userId: number }, FIELDS).lean() : null;
};

const signOutEverywhere = async (userId) => {
  await sessionManager.revokeAllSessions(userId);
  await PushSubscription.deleteMany({ userId });
};

/** The history line and the server log for one of these actions. */
const record = async (req, action, target) => {
  await analytics.adminDid(req.user.data, action, { targetId: target._id, target: target.userName });
  logger.audit(`superadmin.${action}`, { requestId: req.id, admin: req.user.data, targetRef: String(target._id), outcome: "success" });
};

/** Every handler here: database first, one error page, and the action itself. */
const handler = (back, work) => async (req, res) => {
  try {
    if (!(await connectDB())) return renderError(req, res, { status: 503, back: back(req) });
    return await work(req, res);
  } catch (error) {
    console.error("accounts:", error);
    return renderError(req, res, { status: 500, message: "تعذّر تنفيذ العملية", back: back(req) });
  }
};
const toAdmins = () => "/admin/admins";
const toStudent = (req) => `/admin/manage/${encodeURIComponent(req.params.userId)}`;

const renderAdmins = async (req, res, extra = {}) => {
  const listed = getConfig().superAdminEmails;
  const [supers, admins] = await Promise.all([
    User.find({ email: { $in: listed } }, "userName userId email verified").lean(),
    User.find({ admin: true }, "userName userId email").sort({ userName: 1 }).lean(),
  ]);
  return res.render("admins", {
    user: req.user,
    supers,
    admins: admins.filter((a) => !listed.includes(a.email)),
    note: { added: "تمت إضافة المشرف", removed: "تمت إزالة المشرف" }[req.query.done] || null,
    error: null,
    ...extra,
  });
};

const adminsGET = handler(toAdmins, (req, res) => renderAdmins(req, res));

const adminAddPOST = handler(toAdmins, async (req, res) => {
  const target = await findByNumber(req.body.userId);
  const problem = !target
    ? "لا يوجد مستخدم بهذا الرقم"
    : target.deactivatedAt
      ? "هذا الحساب موقوف"
      : !target.verified
        ? "هذا الحساب لم يوثّق بريده بعد"
        : !roles.isStudent(target)
          ? "هذا المستخدم مشرف بالفعل"
          : null;
  if (problem) return renderAdmins(req, res.status(400), { error: problem });

  await User.updateOne({ _id: target._id }, { $set: { admin: true } });
  // Sign-ins carry the role, so the new admin signs in again to get the admin pages.
  await signOutEverywhere(target._id);
  await record(req, "admin_added", target);
  return res.redirect("/admin/admins?done=added");
});

const adminRemovePOST = handler(toAdmins, async (req, res) => {
  const target = await findByNumber(req.params.userId);
  if (!target || target.admin !== true) return renderError(req, res, { status: 404, message: "هذا المشرف غير موجود", back: toAdmins() });
  if (roles.isSuper(target)) return renderError(req, res, { status: 400, message: "لا يمكن إزالة مشرف أعلى", back: toAdmins() });
  if (!(await confirmPassword(req, res, toAdmins()))) return undefined;

  await User.updateOne({ _id: target._id }, { $set: { admin: false, sessionLimitExempt: false } });
  await signOutEverywhere(target._id);
  await record(req, "admin_removed", target);
  return res.redirect("/admin/admins?done=removed");
});

/** The student named in the address, or an answer saying why not. */
const studentOrRefuse = async (req, res) => {
  const target = await findByNumber(req.params.userId);
  if (!target) {
    renderError(req, res, { status: 404, message: "المستخدم غير موجود", back: "/dashboard" });
    return null;
  }
  if (!roles.isStudent(target)) {
    renderError(req, res, { status: 400, message: "حسابات المشرفين لا توقف ولا تحذف. أزل صلاحية الإشراف أولاً.", back: toStudent(req) });
    return null;
  }
  return target;
};

const deactivatePOST = handler(toStudent, async (req, res) => {
  const target = await studentOrRefuse(req, res);
  if (!target || !(await confirmPassword(req, res, toStudent(req)))) return undefined;

  await User.updateOne({ _id: target._id }, { $set: { deactivatedAt: new Date() } });
  await signOutEverywhere(target._id);
  await record(req, "student_deactivated", target);
  return res.redirect(`${toStudent(req)}?done=deactivated`);
});

const reactivatePOST = handler(toStudent, async (req, res) => {
  const target = await studentOrRefuse(req, res);
  if (!target) return undefined;

  await User.updateOne({ _id: target._id }, { $unset: { deactivatedAt: 1 } });
  await record(req, "student_reactivated", target);
  return res.redirect(`${toStudent(req)}?done=reactivated`);
});

const erasePOST = handler(toStudent, async (req, res) => {
  const target = await studentOrRefuse(req, res);
  if (!target) return undefined;
  if (!target.deactivatedAt) return renderError(req, res, { status: 400, message: "أوقف الحساب أولاً قبل حذفه", back: toStudent(req) });
  if (!(await confirmPassword(req, res, toStudent(req)))) return undefined;

  await eraseStudent(target);
  // The number, not the name: the point of erasing is that the name is gone.
  await analytics.adminDid(req.user.data, "student_erased", { target: `#${target.userId}` });
  logger.audit("superadmin.student_erased", { requestId: req.id, admin: req.user.data, targetRef: String(target._id), outcome: "success" });
  return res.redirect("/dashboard?done=erased");
});

module.exports = { adminsGET, adminAddPOST, adminRemovePOST, deactivatePOST, reactivatePOST, erasePOST };
