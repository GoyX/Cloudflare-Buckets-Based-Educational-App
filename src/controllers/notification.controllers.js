/** The notification center and this device's push subscription. Every route requires sign-in. */
const notifications = require("../utils/notifications.js");
const connectDB = require("../utils/db.js");
const { HttpError } = require("../utils/httpError.js");
const logger = require("../utils/logger.js");
const { renderError } = require("../utils/respond.js");

const currentUser = async (req) => {
  if (!(await connectDB())) throw new HttpError(503, "فشل الاتصال بالخدمة");
  const userId = await notifications.userIdOf(req.user.data);
  if (!userId) throw new HttpError(401, "انتهت الجلسة، أعد تسجيل الدخول");
  return userId;
};

/** JSON routes: errors keep their real message. */
const api = (fn) => async (req, res) => {
  try {
    res.set("Cache-Control", "no-store");
    await fn(req, res, await currentUser(req));
  } catch (error) {
    if (error.expose) return res.status(error.status).json({ error: error.message });
    logger.error("notifications.request_failed", { requestId: req.id, err: error });
    return res.status(500).json({ error: "حدث خطأ داخلي" });
  }
};

const page = (fn) => async (req, res) => {
  try {
    res.set("Cache-Control", "no-store");
    await fn(req, res, await currentUser(req));
  } catch (error) {
    if (!error.expose) logger.error("notifications.page_failed", { requestId: req.id, err: error });
    return renderError(req, res, { status: error.status || 500, message: error.expose ? error.message : undefined, back: "/" });
  }
};

const centerGET = page(async (req, res, userId) => {
  res.render("notifications", { user: req.user, items: await notifications.list(userId) });
});

const openGET = page(async (req, res, userId) => {
  res.redirect((await notifications.open(userId, req.params.id)) || "/notifications");
});

const readAllPOST = page(async (req, res, userId) => {
  await notifications.readAll(userId);
  res.redirect("/notifications");
});

const unreadGET = api(async (req, res, userId) => {
  res.json({ count: await notifications.unreadCount(userId) });
});

const subscribePOST = api(async (req, res, userId) => {
  await notifications.subscribe({
    userId,
    sessionId: req.user.sessionId,
    subscription: req.body && req.body.subscription,
    userAgent: req.get("user-agent"),
  });
  res.json({ ok: true });
});

const unsubscribePOST = api(async (req, res, userId) => {
  await notifications.unsubscribe(userId, req.body && req.body.endpoint);
  res.json({ ok: true });
});

const testPOST = api(async (req, res, userId) => {
  res.json({ sent: await notifications.sendTest(userId, req.body && req.body.endpoint) });
});

module.exports = { centerGET, openGET, readAllPOST, unreadGET, subscribePOST, unsubscribePOST, testPOST };
