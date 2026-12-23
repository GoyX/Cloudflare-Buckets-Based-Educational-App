const express = require("express");
const { wrapController, asyncHandler } = require("../utils/asyncHandler.js");
const csrf = require("../middleware/csrfInstance.js");
const { limit } = require("../middleware/limit.js");
const { noStore } = require("../middleware/security.js");
const { getConfig } = require("../config");

const MainControllers = wrapController(require("../controllers/main.controllers.js"));
const AuthControllers = wrapController(require("../controllers/auth.controllers.js"));
const CourseControllers = wrapController(require("../controllers/course.controllers.js"));
const AdminControllers = wrapController(require("../controllers/admin.controllers.js"));
const SupportControllers = wrapController(require("../controllers/support.controllers.js"));
const WatchControllers = wrapController(require("../controllers/watch.controllers.js"));
const StreamControllers = wrapController(require("../controllers/stream.controllers.js"));
const UploadControllers = wrapController(require("../controllers/upload.controllers.js"));
const SecurityControllers = wrapController(require("../controllers/security.controllers.js"));
const DiagnosticsControllers = wrapController(require("../controllers/diagnostics.controllers.js"));
const DocumentAdminControllers = wrapController(require("../controllers/documentAdmin.controllers.js"));
const NotificationControllers = wrapController(require("../controllers/notification.controllers.js"));
const AnalyticsControllers = wrapController(require("../controllers/analytics.controllers.js"));
const documentDownloads = require("../controllers/documentDownload.controllers.js");
const DocumentDownloadControllers = wrapController({
  metaGET: documentDownloads.metaGET,
  contentGET: documentDownloads.contentGET,
});

const AccountControllers = wrapController(require("../controllers/accounts.controllers.js"));

const SettingsControllers = wrapController(require("../controllers/settings.controllers.js"));

const validator = require("../utils/validator.js");
const rawProtect = require("../utils/jwt.js");
const scriptedForm = require("../middleware/scriptedForm.js");
const protectRoute = Object.fromEntries(
  ["isAuth", "isNotAuth", "checkAuth", "checkAdmin", "checkSuper", "isAuthApi", "checkAdminApi"].map((k) => [k, asyncHandler(rawProtect[k])]),
);
const { upload } = require("../utils/storageEngine.js");

const router = express.Router();

router.get("/", protectRoute.checkAuth, MainControllers.homeGET);
router.get("/courses", protectRoute.checkAuth, CourseControllers.courseShopGET);
router.get(
  "/course/:courseId",
  protectRoute.checkAuth,
  CourseControllers.courseGET,
);

router.get("/signup", noStore, protectRoute.isNotAuth, AuthControllers.signupGET);
router.post(
  "/signup",
  protectRoute.isNotAuth,
  validator.signupValidator,
  AuthControllers.signupPOST,
);

router.get("/verify/:id/:otp", noStore, protectRoute.checkAuth, AuthControllers.verify);
router.post("/verify/:id", protectRoute.checkAuth, AuthControllers.newVerify);

router.get("/login", noStore, protectRoute.isNotAuth, AuthControllers.loginGET);
router.post(
  "/login",
  protectRoute.isNotAuth,
  validator.loginValidator,
  AuthControllers.loginPOST,
);

router.get("/logout", (req, res) => res.redirect("/profile"));
router.post("/logout", protectRoute.checkAuth, AuthControllers.logout);

router.get("/forgot-password", protectRoute.checkAuth, AuthControllers.forgotPasswordGET);
router.post(
  "/forgot-password",
  protectRoute.checkAuth,
  validator.forgotPasswordValidator,
  AuthControllers.forgotPasswordPOST,
);

router.get(
  "/reset-password/:email/:otp",
  noStore,
  protectRoute.checkAuth,
  AuthControllers.resetPasswordGET,
);
router.post(
  "/reset-password/:email/:otp",
  protectRoute.checkAuth,
  validator.resetPasswordValidator,
  AuthControllers.resetPasswordPOST,
);

router.get("/profile", protectRoute.isAuth, MainControllers.userProfileGET);

// Anyone can open the support page (someone who cannot log in needs it most);
// signed-in students are recognised automatically.
router.get("/support", protectRoute.checkAuth, SupportControllers.supportGET);
router.post("/support", protectRoute.checkAuth, SupportControllers.supportPOST);

router.get(
  "/change-password",
  protectRoute.isAuth,
  AuthControllers.changePasswordGET,
);
router.post(
  "/change-password",
  protectRoute.isAuth,
  validator.changePasswordValidator,
  AuthControllers.changePasswordPOST,
);

router.get(
  "/payment/:courseId",
  protectRoute.isAuth,
  CourseControllers.coursePayment,
);

router.get("/watch/:courseId", protectRoute.isAuth, WatchControllers.watchGET);
router.get(
  "/watch/:courseId/:videoId",
  protectRoute.isAuth,
  WatchControllers.watchGET,
);

router.get(
  "/stream/:videoId/master.m3u8",
  protectRoute.isAuthApi,
  StreamControllers.masterPlaylistGET,
);
router.get(
  "/stream/:videoId/:quality/playlist.m3u8",
  protectRoute.isAuthApi,
  StreamControllers.qualityPlaylistGET,
);
router.get(
  "/stream/:videoId/:quality/:segment",
  protectRoute.isAuthApi,
  StreamControllers.segmentGET,
);
router.get(
  "/stream/:videoId/key",
  protectRoute.isAuthApi,
  StreamControllers.keyGET,
);

const adminGuard = [protectRoute.isAuth, protectRoute.checkAdmin];
const superGuard = [...adminGuard, protectRoute.checkSuper];
const adminGuardApi = [protectRoute.isAuthApi, protectRoute.checkAdminApi];

router.post(
  "/admin/videos/upload-urls",
  ...adminGuardApi,
  limit({ name: "admin-api", max: 300, windowMs: 60 * 1000, enabled: getConfig().security.rateLimitEnabled, json: true }),
  UploadControllers.getUploadUrlsPOST,
);

// Course documents: management (JSON, CSRF header required on every POST).
const documentAdmin = [
  ...adminGuardApi,
  limit({ name: "documents-admin", max: 600, windowMs: 60 * 1000, enabled: getConfig().security.rateLimitEnabled, json: true, key: (req) => req.user.data }),
];
router.get("/admin/documents/course/:courseId", ...documentAdmin, DocumentAdminControllers.listGET);
router.post("/admin/documents/uploads", ...documentAdmin, DocumentAdminControllers.uploadsPOST);
router.post("/admin/documents/reorder", ...documentAdmin, DocumentAdminControllers.reorderPOST);
router.post("/admin/documents/locks", ...documentAdmin, DocumentAdminControllers.locksPOST);
router.post("/admin/documents/:documentId/complete", ...documentAdmin, DocumentAdminControllers.completePOST);
router.post("/admin/documents/:documentId/update", ...documentAdmin, DocumentAdminControllers.updatePOST);
router.post("/admin/documents/:documentId/delete", ...documentAdmin, DocumentAdminControllers.deletePOST);

// Course documents: downloads. Per-user limits (students often share one carrier IP).
const documentDownload = [
  protectRoute.isAuthApi,
  limit({ name: "documents-download", max: 600, windowMs: 60 * 1000, enabled: getConfig().security.rateLimitEnabled, json: true, key: (req) => req.user.data }),
];
router.get("/documents/:documentId", ...documentDownload, DocumentDownloadControllers.metaGET);
router.get("/documents/:documentId/content", ...documentDownload, DocumentDownloadControllers.contentGET);

// Notification center and push devices. Limits are per user: students often share a carrier IP.
const notificationLimit = (name, max) =>
  limit({ name, max, windowMs: 60 * 1000, enabled: getConfig().security.rateLimitEnabled, json: true, key: (req) => req.user.data });
router.get("/notifications", protectRoute.isAuth, NotificationControllers.centerGET);
router.get("/notifications/unread-count", protectRoute.isAuthApi, notificationLimit("notifications-count", 120), NotificationControllers.unreadGET);
router.get("/notifications/:id/open", protectRoute.isAuth, NotificationControllers.openGET);
router.post("/notifications/read-all", protectRoute.isAuth, NotificationControllers.readAllPOST);
router.post("/notifications/subscribe", protectRoute.isAuthApi, notificationLimit("notifications-device", 30), NotificationControllers.subscribePOST);
router.post("/notifications/unsubscribe", protectRoute.isAuthApi, notificationLimit("notifications-device", 30), NotificationControllers.unsubscribePOST);

// Makes outbound connections to R2: super admin only and throttled.
router.get(
  "/admin/diagnostics",
  ...superGuard,
  limit({ name: "admin-diagnostics", max: 6, windowMs: 60 * 1000, enabled: getConfig().security.rateLimitEnabled }),
  DiagnosticsControllers.diagnosticsGET,
);

router.get("/dashboard", ...adminGuard, AdminControllers.dashboardGET);
router.post("/dashboard", ...adminGuard, AdminControllers.dashboardPOST);
router.post("/admin/app-status", ...adminGuard, AdminControllers.appStatusPOST);

router.get("/admin/add-course", ...adminGuard, AdminControllers.addCourseGET);
router.post(
  "/admin/add-course",
  ...adminGuard,
  // Cover uploads are switched off: the multipart form is parsed, any file in it is refused.
  upload.none(),
  csrf.verifyToken,
  scriptedForm,
  validator.addCourseValidator,
  AdminControllers.addCoursePOST,
);

router.get("/admin/courses", ...adminGuard, AdminControllers.manageCoursesGET);
router.post(
  "/admin/courses/:courseId/delete",
  ...superGuard,
  AdminControllers.deleteCoursePOST,
);

router.get(
  "/manage/:courseId",
  ...adminGuard,
  CourseControllers.courseManageGET,
);
router.post(
  "/manage/:courseId/add-video",
  ...adminGuard,
  scriptedForm,
  validator.addVideoValidator,
  CourseControllers.courseManagePOST,
);
router.post(
  "/manage/:courseId/add-chapter",
  ...adminGuard,
  scriptedForm,
  CourseControllers.addChapterPOST,
);
router.post(
  "/manage/:courseId/delete-video/:chapterId/:videoId",
  ...adminGuard,
  CourseControllers.deleteVideoPOST,
);

router.get(
  "/admin/manage/:userId",
  ...adminGuard,
  AdminControllers.userManageGET,
);
router.post(
  "/admin/manage/:userId",
  ...adminGuard,
  AdminControllers.userManagePOST,
);
router.post(
  "/admin/manage/:userId/session-exempt",
  ...adminGuard,
  AdminControllers.toggleSessionExemptPOST,
);
router.post(
  "/admin/manage/:userId/sessions/:sessionId/revoke",
  ...adminGuard,
  AdminControllers.revokeSessionPOST,
);

// Super admin only: who is an admin, and ending student accounts.
router.get("/admin/admins", ...superGuard, AccountControllers.adminsGET);
router.post("/admin/admins", ...superGuard, AccountControllers.adminAddPOST);
router.post("/admin/admins/:userId/remove", ...superGuard, AccountControllers.adminRemovePOST);
router.post("/admin/manage/:userId/deactivate", ...superGuard, AccountControllers.deactivatePOST);
router.post("/admin/manage/:userId/reactivate", ...superGuard, AccountControllers.reactivatePOST);
router.post("/admin/manage/:userId/erase", ...superGuard, AccountControllers.erasePOST);

router.get("/admin/settings", ...superGuard, SettingsControllers.settingsGET);
router.post("/admin/settings", ...superGuard, SettingsControllers.settingsPOST);

router.get("/admin/support", ...adminGuard, SupportControllers.adminSupportListGET);
router.get("/admin/support/:ticketId", ...adminGuard, SupportControllers.adminSupportDetailGET);
router.post("/admin/support/:ticketId/status", ...adminGuard, SupportControllers.adminSupportStatusPOST);
router.post("/admin/support/:ticketId/delete", ...adminGuard, SupportControllers.adminSupportDeletePOST);

router.get("/admin/security", ...superGuard, SecurityControllers.securityGET);
router.post("/admin/security/block", ...superGuard, SecurityControllers.blockPOST);
router.post(
  "/admin/security/unblock/:blockId",
  ...superGuard,
  SecurityControllers.unblockPOST,
);

// Analytics: the player's report (students), then the admin pages.
router.post("/analytics/watch", protectRoute.isAuthApi, notificationLimit("analytics-watch", 30), AnalyticsControllers.watchPOST);
router.get("/admin/analytics", ...adminGuard, AnalyticsControllers.overviewGET);
router.get("/admin/analytics/courses/:courseId", ...adminGuard, AnalyticsControllers.courseGET);
router.get("/admin/analytics/courses/:courseId/lectures/:lectureId", ...adminGuard, AnalyticsControllers.lectureGET);
router.get("/admin/analytics/users", ...adminGuard, AnalyticsControllers.studentsGET);
router.get("/admin/analytics/users/:userNumber", ...adminGuard, AnalyticsControllers.studentGET);
router.get("/admin/analytics/users/:userNumber/export", ...superGuard, AnalyticsControllers.studentExportGET);
router.get("/admin/analytics/history", ...adminGuard, AnalyticsControllers.historyGET);

router.get("/offline", MainControllers.offlineGET);

module.exports = router;
