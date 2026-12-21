const jwt = require("jsonwebtoken");
const User = require("../models/user.js");
const connectDB = require("./db.js");
const sessionManager = require("./sessionManager.js");

const isAuth = async (req, res, next) => {
  try {
    const token = req.cookies.toJtkn;
    if (!token) {
      return res.redirect("/login");
    }

    jwt.verify(token, process.env.PRIVATE_KEY, async (err, data) => {
      if (err) {
        res.clearCookie("toJtkn");
        return res.redirect("/login");
      }

      try {
        const session = await sessionManager.validateSession(
          data.sessionId,
          sessionManager.getClientIp(req),
        );
        if (!session) {
          res.clearCookie("toJtkn");
          return res.redirect("/login");
        }
      } catch (dbError) {
        console.error("isAuth session check failed, failing open:", dbError);
      }

      req.user = data;
      next();
    });
  } catch (error) {
    console.error(error);
    return res.redirect("/");
  }
};

const checkAuth = async (req, res, next) => {
  try {
    const token = req.cookies.toJtkn;
    if (!token) {
      req.user = null;
      return next();
    }

    jwt.verify(token, process.env.PRIVATE_KEY, async (err, data) => {
      if (err) {
        res.clearCookie("toJtkn");
        req.user = null;
        return next();
      }

      try {
        const session = await sessionManager.validateSession(
          data.sessionId,
          sessionManager.getClientIp(req),
        );
        if (!session) {
          res.clearCookie("toJtkn");
          req.user = null;
          return next();
        }
      } catch (dbError) {
        console.error("checkAuth session check failed, failing open:", dbError);
      }

      req.user = data;
      next();
    });
  } catch (error) {
    console.error(error);
    req.user = null;
    next();
  }
};

const isNotAuth = async (req, res, next) => {
  try {
    const token = req.cookies.toJtkn;
    if (!token) {
      req.user = null;
      return next();
    }
    jwt.verify(token, process.env.PRIVATE_KEY, async (err, data) => {
      if (err) {
        res.clearCookie("toJtkn");
        req.user = null;
        return next();
      }

      try {
        const session = await sessionManager.validateSession(
          data.sessionId,
          sessionManager.getClientIp(req),
        );
        if (!session) {
          res.clearCookie("toJtkn");
          req.user = null;
          return next();
        }
      } catch (dbError) {
        console.error("isNotAuth session check failed, failing open to 'not authenticated':", dbError);
        req.user = null;
        return next();
      }

      return res.redirect("/");
    });
  } catch (error) {
    console.error(error);
    return res.redirect("/");
  }
};

const unauthorized = (req, res, reason) => {
  console.warn(`[auth] 401 ${req.method} ${req.originalUrl} reason=${reason}`);
  return res
    .status(401)
    .json({ error: "انتهت الجلسة أو غير مصرح، أعد تسجيل الدخول", reason });
};

const isAuthApi = async (req, res, next) => {
  try {
    const token = req.cookies.toJtkn;
    if (!token) {
      return unauthorized(req, res, "no-cookie");
    }

    jwt.verify(token, process.env.PRIVATE_KEY, async (err, data) => {
      if (err) {
        return unauthorized(req, res, `jwt-${err.name}`);
      }

      try {
        const session = await sessionManager.validateSession(
          data.sessionId,
          sessionManager.getClientIp(req),
        );
        if (!session) {
          return unauthorized(req, res, "session-missing-or-blocked");
        }
      } catch (dbError) {
        console.error("isAuthApi session check failed, failing open:", dbError);
      }

      req.user = data;
      next();
    });
  } catch (error) {
    console.error(error);
    return unauthorized(req, res, "exception");
  }
};

const checkAdmin = async (req, res, next) => {
  try {
    if (!req.user) {
      return res.redirect("/");
    }

    const connect = await connectDB();

    if (!connect) {
      return res.render("error", {
        css: "error.css",
        error: "فشل الاتصال بالخدمة",
        back: "/",
        user: req.user,
      });
    }

    const checkIsAdmin = await User.findOne({ email: req.user.data });
    if (!checkIsAdmin || checkIsAdmin.admin === false) {
      return res.redirect("/");
    }

    next();
  } catch (error) {
    console.error(error);
    return res.redirect("/");
  }
};

const checkAdminApi = async (req, res, next) => {
  try {
    if (!req.user) {
      return unauthorized(req, res, "no-user");
    }

    const connect = await connectDB();
    if (!connect) {
      return res.sendStatus(503);
    }

    const checkIsAdmin = await User.findOne({ email: req.user.data });
    if (!checkIsAdmin || checkIsAdmin.admin === false) {
      console.warn(`[auth] 403 ${req.method} ${req.originalUrl} user=${req.user.data} not-admin`);
      return res.sendStatus(403);
    }

    next();
  } catch (error) {
    console.error(error);
    return res.sendStatus(500);
  }
};

module.exports = {
  isAuth,
  isNotAuth,
  checkAuth,
  checkAdmin,
  isAuthApi,
  checkAdminApi,
};
