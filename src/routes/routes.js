const express = require("express");
const MainControllers = require("../controllers/main.controllers.js");
const AuthControllers = require("../controllers/auth.controllers.js");
const CourseControllers = require("../controllers/course.controllers.js");
const AdminControllers = require("../controllers/admin.controllers.js");
const WatchControllers = require("../controllers/watch.controllers.js");
const StreamControllers = require("../controllers/stream.controllers.js");
const UploadControllers = require("../controllers/upload.controllers.js");
const SecurityControllers = require("../controllers/security.controllers.js");
const validator = require("../utils/validator.js");
const jwtMiddleware = require("../utils/jwt.js");
const { upload } = require("../utils/storageEngine.js");
const { wrapController, asyncHandler } = require("../utils/asyncHandler.js");
const { noStore, privateNoCache } = require("../middleware/security.js");

const wrapped = (c) => wrapController(c);
const Main = wrapped(MainControllers);
const Auth = wrapped(AuthControllers);
const Course = wrapped(CourseControllers);
const Admin = wrapped(AdminControllers);
const Watch = wrapped(WatchControllers);
const Stream = wrapped(StreamControllers);
const Upload = wrapped(UploadControllers);
const Security = wrapped(SecurityControllers);

const { isAuth, isNotAuth, checkAuth, checkAdmin, isAuthApi, checkAdminApi } = Object.fromEntries(
  ["isAuth", "isNotAuth", "checkAuth", "checkAdmin", "isAuthApi", "checkAdminApi"].map((k) => [k, asyncHandler(jwtMiddleware[k])]),
);

/**
 * @param {{csrf: ReturnType<typeof import("../middleware/csrf.js").createCsrf>, limiters: ReturnType<typeof import("../middleware/rateLimit.js").createLimiters>}} deps
 */
function createRoutes({ csrf, limiters }) {
  const router = express.Router();

  // Per-user HTML must be revalidated; media endpoints set their own Cache-Control.
  router.use((req, res, next) => (req.path.startsWith("/stream/") ? next() : privateNoCache(req, res, next)));

  // ---- public catalog
  router.get("/", checkAuth, Main.homeGET);
  router.get("/courses", checkAuth, Course.courseShopGET);
  router.get("/course/:courseId", checkAuth, Course.courseGET);

  // ---- account lifecycle (pages carry secrets in the URL or credentials: never cached)
  router.get("/signup", noStore, isNotAuth, Auth.signupGET);
  router.post("/signup", limiters.signup, isNotAuth, validator.signupValidator, Auth.signupPOST);

  router.get("/verify", noStore, Auth.verifyResendGET);
  router.post("/verify/resend", limiters.recoveryIp, limiters.recoveryEmail, validator.resendVerificationValidator, Auth.verifyResendPOST);
  router.get("/verify/:token", noStore, Auth.verifyGET);
  router.post("/verify/:token", limiters.tokenUse, Auth.verifyPOST);

  router.get("/login", noStore, isNotAuth, Auth.loginGET);
  router.post("/login", limiters.login, isNotAuth, validator.loginValidator, Auth.loginPOST);
  router.get("/logout", Auth.logoutGET);
  router.post("/logout", checkAuth, Auth.logoutPOST);

  router.get("/forgot-password", noStore, Auth.forgotPasswordGET);
  router.post("/forgot-password", limiters.recoveryIp, limiters.recoveryEmail, validator.forgotPasswordValidator, Auth.forgotPasswordPOST);
  router.get("/reset-password/:token", noStore, Auth.resetPasswordGET);
  router.post("/reset-password/:token", limiters.tokenUse, validator.resetPasswordValidator, Auth.resetPasswordPOST);

  // ---- authenticated learner
  router.get("/profile", noStore, isAuth, Main.userProfileGET);
  router.get("/payment/:courseId", noStore, isAuth, Course.coursePayment);
  router.get("/watch/:courseId", noStore, isAuth, Watch.watchGET);
  router.get("/watch/:courseId/:videoId", noStore, isAuth, Watch.watchGET);

  // ---- HLS delivery (auth + ownership are enforced in the controller)
  router.get("/stream/:videoId/master.m3u8", isAuthApi, Stream.masterPlaylistGET);
  router.get("/stream/:videoId/:quality/playlist.m3u8", isAuthApi, Stream.qualityPlaylistGET);
  router.get("/stream/:videoId/:quality/:segment", isAuthApi, Stream.segmentGET);
  router.get("/stream/:videoId/key", isAuthApi, Stream.keyGET);

  // ---- admin
  const adminGuard = [noStore, isAuth, checkAdmin];
  const adminGuardApi = [isAuthApi, checkAdminApi];

  router.post("/admin/videos/upload-urls", ...adminGuardApi, limiters.adminApi, Upload.getUploadUrlsPOST);
  router.get("/dashboard", ...adminGuard, Admin.dashboardGET);
  router.post("/dashboard", ...adminGuard, Admin.dashboardPOST);
  router.get("/admin/add-course", ...adminGuard, Admin.addCourseGET);
  // multipart: the body is only readable after multer, so the CSRF token is verified right after it.
  router.post("/admin/add-course", ...adminGuard, upload.single("thumbnail"), csrf.verifyToken, validator.addCourseValidator, Admin.addCoursePOST);
  router.get("/admin/courses", ...adminGuard, Admin.manageCoursesGET);
  router.post("/admin/courses/:courseId/delete", ...adminGuard, Admin.deleteCoursePOST);
  router.get("/manage/:courseId", ...adminGuard, Course.courseManageGET);
  router.post("/manage/:courseId/add-video", ...adminGuard, validator.addVideoValidator, Course.courseManagePOST);
  router.post("/manage/:courseId/add-chapter", ...adminGuard, Course.addChapterPOST);
  router.post("/manage/:courseId/delete-video/:chapterId/:videoId", ...adminGuard, Course.deleteVideoPOST);
  router.get("/admin/manage/:userId", ...adminGuard, Admin.userManageGET);
  router.post("/admin/manage/:userId", ...adminGuard, Admin.userManagePOST);
  router.post("/admin/manage/:userId/session-exempt", ...adminGuard, Admin.toggleSessionExemptPOST);
  router.post("/admin/manage/:userId/sessions/:sessionId/revoke", ...adminGuard, Admin.revokeSessionPOST);
  router.get("/admin/security", ...adminGuard, Security.securityGET);
  router.post("/admin/security/block", ...adminGuard, Security.blockPOST);
  router.post("/admin/security/unblock/:blockId", ...adminGuard, Security.unblockPOST);

  return router;
}

module.exports = { createRoutes };
