/**
 * Authentication / authorization middleware.
 *
 * Previously four near-identical copies that (a) accepted any algorithm jsonwebtoken
 * allows for the key type, and (b) "failed open" - granting access when the session
 * store was unreachable, so revoked or blocked sessions kept working during a DB
 * blip (ASVS 16.5.3, 9.1.2, 7.4.1). Now one resolver with explicit outcomes.
 */
const jwt = require("jsonwebtoken");
const User = require("../models/user.js");
const roles = require("./roles.js");
const connectDB = require("./db.js");
const sessionManager = require("./sessionManager.js");
const logger = require("./logger.js");
const { getConfig } = require("../config");
const { renderError } = require("./respond.js");

const COOKIE = "toJtkn";
const ALGORITHMS = ["HS256"]; // allow-list; never "none", never asymmetric confusion

/** @returns {{state: "anonymous"|"invalid"|"revoked"|"unavailable"|"ok", user?: object}} */
const resolveIdentity = async (req) => {
  const token = req.cookies && req.cookies[COOKIE];
  if (!token || typeof token !== "string") return { state: "anonymous" };

  let claims;
  try {
    claims = jwt.verify(token, getConfig().privateKey, { algorithms: ALGORITHMS });
  } catch {
    return { state: "invalid" };
  }

  try {
    const session = await sessionManager.validateSession(claims.sessionId, sessionManager.getClientIp(req));
    if (!session) return { state: "revoked" };
  } catch (err) {
    logger.error("auth.session_store_unavailable", { requestId: req.id, err });
    return { state: "unavailable" };
  }
  return { state: "ok", user: claims };
};

const clearAuthCookie = (res) => res.clearCookie(COOKIE);

/** Page route that requires login. */
const isAuth = async (req, res, next) => {
  const { state, user } = await resolveIdentity(req);
  if (state === "ok") {
    req.user = user;
    return next();
  }
  if (state === "unavailable") return renderError(req, res, { status: 503 });
  if (state !== "anonymous") clearAuthCookie(res);
  return res.redirect("/login");
};

/** Page route that works for anonymous and logged-in users. */
const checkAuth = async (req, res, next) => {
  const { state, user } = await resolveIdentity(req);
  req.user = state === "ok" ? user : null; // unavailable => anonymous (never elevated)
  if (state === "invalid" || state === "revoked") clearAuthCookie(res);
  return next();
};

/** Login / signup pages: bounce signed-in users to the home page. */
const isNotAuth = async (req, res, next) => {
  const { state } = await resolveIdentity(req);
  req.user = null;
  if (state === "ok") return res.redirect("/");
  if (state === "invalid" || state === "revoked") clearAuthCookie(res);
  return next();
};

/** JSON / media endpoints: status codes only, no redirects. */
const isAuthApi = async (req, res, next) => {
  const { state, user } = await resolveIdentity(req);
  if (state === "ok") {
    req.user = user;
    return next();
  }
  if (state === "unavailable") return res.sendStatus(503);
  // Say *why* (no cookie / bad token / revoked session) so a 401 is diagnosable.
  logger.warn("auth.api_401", { requestId: req.id, method: req.method, path: req.originalUrl, reason: state });
  return res
    .status(401)
    .json({ error: "انتهت الجلسة أو غير مصرح، أعد تسجيل الدخول", reason: state });
};

const lookupAdmin = async (email) => {
  const connect = await connectDB();
  if (!connect) return { unavailable: true };
  // Authorization is re-read from the database on every request (ASVS 8.3.2); the
  // JWT `admin` claim is only used to decide which links the UI shows.
  const doc = await User.findOne({ email }, roles.ROLE_FIELDS).lean();
  return { isAdmin: roles.isAdmin(doc), isSuper: roles.isSuper(doc) };
};

const checkAdmin = async (req, res, next) => {
  if (!req.user) return res.redirect("/");
  const result = await lookupAdmin(req.user.data);
  if (result.unavailable) return renderError(req, res, { status: 503 });
  if (!result.isAdmin) {
    logger.audit("authz.denied", { requestId: req.id, path: req.path, outcome: "denied", reason: "not_admin" });
    return res.redirect("/");
  }
  Object.assign(req.user, { admin: true, superAdmin: result.isSuper });
  return next();
};

/** After checkAdmin: the things only a super admin may do. */
const checkSuper = (req, res, next) => {
  if (req.user && req.user.superAdmin) return next();
  logger.audit("authz.denied", { requestId: req.id, path: req.path, outcome: "denied", reason: "not_super_admin" });
  return res.redirect("/dashboard");
};

const checkAdminApi = async (req, res, next) => {
  if (!req.user) return res.sendStatus(401);
  const result = await lookupAdmin(req.user.data);
  if (result.unavailable) return res.sendStatus(503);
  if (!result.isAdmin) {
    logger.audit("authz.denied", { requestId: req.id, path: req.path, outcome: "denied", reason: "not_admin" });
    return res.sendStatus(403);
  }
  Object.assign(req.user, { admin: true, superAdmin: result.isSuper });
  return next();
};

module.exports = { isAuth, isNotAuth, checkAuth, checkAdmin, checkSuper, isAuthApi, checkAdminApi, resolveIdentity, COOKIE };
