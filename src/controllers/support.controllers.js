const mongoose = require("mongoose");
const connectDB = require("../utils/db.js");
const User = require("../models/user.js");
const SupportTicket = require("../models/supportTicket.js");
const notifications = require("../utils/notifications.js");
const analytics = require("../utils/analytics.js");
const rateLimit = require("../utils/rateLimit.js");
const serverLog = require("../utils/serverLog.js");
const supportMail = require("../utils/supportMail.js");
const { PAGES, findPage, findIssue } = require("../utils/supportCatalog.js");

const SUPPORT_MAX = 5; // reports per student (or IP) ...
const SUPPORT_WINDOW_MS = 60 * 60 * 1000; // ... per hour
const MESSAGE_MIN = 10;
const MESSAGE_MAX = 1500;

/* ---------- input cleaning: nothing from the browser is trusted ---------- */

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g;
const str = (value, max) =>
  typeof value === "string" ? value.replace(CONTROL, "").slice(0, max) : "";

const cleanFrom = (value) => {
  const v = str(value, 200);
  return /^\/(?!\/)[A-Za-z0-9\-._~\/%?=&]*$/.test(v) ? v : "";
};

const cleanLog = (list, max) =>
  Array.isArray(list)
    ? list
        .slice(-max)
        .map((e) =>
          e && typeof e === "object"
            ? { t: str(e.t, 40), l: str(e.l, 12), p: str(e.p, 120), m: str(e.m, 300) }
            : null,
        )
        .filter(Boolean)
    : [];

const CONTEXT_KEYS = [
  "url", "ref", "lang", "tz", "screen", "viewport", "dpr", "online", "conn",
  "downlink", "rtt", "saveData", "standalone", "dark", "visible", "pageAgeSec",
];
const cleanContext = (raw) => {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  CONTEXT_KEYS.forEach((key) => {
    const v = raw[key];
    if (typeof v === "string") out[key] = str(v, 200);
    else if (typeof v === "number" && Number.isFinite(v)) out[key] = v;
    else if (typeof v === "boolean") out[key] = v;
  });
  const w = raw.lastWatch;
  if (w && typeof w === "object") {
    out.lastWatch = {
      url: str(w.url, 200),
      title: str(w.title, 120),
      t: Number.isFinite(w.t) ? w.t : 0,
      d: Number.isFinite(w.d) ? w.d : 0,
    };
  }
  return out;
};

const parseDiag = (raw) => {
  try {
    const parsed = JSON.parse(String(raw || "{}").slice(0, 80000));
    return {
      context: cleanContext(parsed.context),
      log: cleanLog(parsed.log, 80),
    };
  } catch {
    return { context: {}, log: [] };
  }
};

/* ---------- student side ---------- */

const loadSender = async (req) => {
  if (!req.user) return null;
  return User.findOne({ email: req.user.data }, "userName email userId").lean();
};

const renderSupport = async (req, res, extra = {}) => {
  let sender = null;
  let senderError = false;
  try {
    sender = await loadSender(req);
  } catch (error) {
    senderError = true;
    console.error("support: loading sender failed:", error.message);
  }
  return res.render("support", {
    css: "support.css",
    pages: PAGES,
    user: req.user,
    sender,
    senderError,
    sent: null,
    errors: null,
    error: null,
    draft: null,
    prefill: { page: "", issue: "", from: "" },
    ...extra,
  });
};

const supportGET = async (req, res) => {
  const page = findPage(str(req.query.page, 40)) ? str(req.query.page, 40) : "";
  const issue = page && findIssue(page, str(req.query.issue, 60)) ? str(req.query.issue, 60) : "";
  const sentRaw = str(req.query.sent, 12);
  return renderSupport(req, res, {
    sent: /^[A-Z0-9]{4,12}$/.test(sentRaw) ? sentRaw : null,
    prefill: { page, issue, from: cleanFrom(req.query.from) },
  });
};

const supportPOST = async (req, res) => {
  const body = req.body || {};
  const pageKey = str(body.page, 40);
  const issueKey = str(body.issue, 60);
  const message = str(body.message, 5000).trim();
  const from = cleanFrom(body.from);
  const guestName = str(body.guestName, 60).trim();
  const guestContact = str(body.guestContact, 120).trim();
  const draft = { page: pageKey, issue: issueKey, message, guestName, guestContact, from };

  try {
    const connect = await connectDB();
    if (!connect) {
      return renderSupport(req, res, { error: "فشل الاتصال بالخدمة، حاول بعد قليل", draft });
    }

    const sender = await loadSender(req);
    if (req.user && !sender) {
      return renderSupport(req, res, { error: "تعذّر العثور على حسابك", draft });
    }

    const page = findPage(pageKey);
    const issue = findIssue(pageKey, issueKey);
    const problems = [];
    if (!page) problems.push("اختر الصفحة التي تواجه فيها المشكلة");
    else if (!issue) problems.push("اختر نوع المشكلة");
    if (message.length < MESSAGE_MIN) problems.push(`اشرح المشكلة (${MESSAGE_MIN} أحرف على الأقل)`);
    if (message.length > MESSAGE_MAX) problems.push(`الشرح يجب ألا يتجاوز ${MESSAGE_MAX} حرفاً`);
    if (!sender) {
      if (guestName.length < 2) problems.push("اكتب اسمك");
      if (guestContact.length < 3) problems.push("اكتب وسيلة للتواصل معك (بريد إلكتروني أو رقم أو معرّف تيليغرام)");
    }
    if (problems.length > 0) {
      return renderSupport(req, res, { errors: problems, draft });
    }

    // Counted only after the form is valid, so a typo does not use up an attempt.
    const ip = rateLimit.ipOf(req);
    const waitSeconds = rateLimit.throttle(
      "support",
      sender ? `u:${rateLimit.normalizeEmail(sender.email)}` : `ip:${ip}`,
      SUPPORT_MAX,
      SUPPORT_WINDOW_MS,
    );
    if (waitSeconds) {
      return renderSupport(req, res, {
        error: `أرسلت عدداً كبيراً من الرسائل، انتظر ${rateLimit.minutesLabel(waitSeconds)} ثم أعد المحاولة`,
        draft,
      });
    }

    const diag = parseDiag(body.diag);
    const ticket = await SupportTicket.create({
      sender: sender ? sender._id : undefined,
      userId: sender ? sender.userId : undefined,
      userName: sender ? sender.userName : guestName,
      email: sender ? sender.email : undefined,
      guestContact: sender ? undefined : guestContact,
      pageKey: page.key,
      pageLabel: page.label,
      issueKey: issue.key,
      issueLabel: issue.label,
      message,
      reportedFrom: from,
      ip: str(ip, 80),
      userAgent: str(req.get("user-agent") || "", 400),
      clientContext: diag.context,
      clientLog: diag.log,
      serverLog: serverLog.snapshot({ email: sender ? sender.email : "", ip }),
    });

    // Best effort: never fail the student's request because e-mail failed.
    supportMail.notifyAdmins(ticket).catch((error) => {
      console.error("support: admin notification failed:", error.message);
    });

    const ref = String(ticket._id).slice(-6).toUpperCase();
    return res.redirect(`/support?sent=${ref}#report`);
  } catch (error) {
    console.error("supportPOST error:", error);
    return renderSupport(req, res, {
      error: "تعذّر إرسال الرسالة الآن، جرّب مرة أخرى بعد قليل",
      draft,
    });
  }
};

/* ---------- admin side ---------- */

const logTime = (iso) => (typeof iso === "string" && iso.length >= 19 ? iso.slice(11, 19) : "");

const buildReport = (t) => {
  const lines = [];
  lines.push(`تقرير دعم #${String(t._id).slice(-6).toUpperCase()}`);
  lines.push(`التاريخ: ${new Date(t.createdAt).toISOString()}`);
  lines.push(
    t.userId
      ? `المرسل: ${t.userName} | المعرّف: ${t.userId} | البريد: ${t.email}`
      : `المرسل (زائر): ${t.userName} | التواصل: ${t.guestContact}`,
  );
  lines.push(`الصفحة: ${t.pageLabel}`);
  lines.push(`المشكلة: ${t.issueLabel}`);
  if (t.reportedFrom) lines.push(`أُرسلت من: ${t.reportedFrom}`);
  lines.push("", "الرسالة:", t.message, "");
  lines.push("--- الجهاز والاتصال ---");
  lines.push(`IP: ${t.ip || "-"}`);
  lines.push(`User-Agent: ${t.userAgent || "-"}`);
  Object.entries(t.clientContext || {}).forEach(([k, v]) => {
    lines.push(`${k}: ${typeof v === "object" ? JSON.stringify(v) : v}`);
  });
  lines.push("", "--- سجل المتصفح (console) ---");
  (t.clientLog || []).forEach((e) => lines.push(`[${logTime(e.t)}] [${e.l}] [${e.p}] ${e.m}`));
  lines.push("", "--- سجل الخادم ---");
  (t.serverLog || []).forEach((e) => lines.push(`[${logTime(e.t)}] [${e.l}] [${e.src}] ${e.m}`));
  return lines.join("\n");
};

const adminSupportListGET = async (req, res) => {
  try {
    const connect = await connectDB();
    if (!connect) {
      return res.render("error", { css: "error.css", error: "فشل الاتصال بالخدمة", back: "/dashboard", user: req.user });
    }
    const filter = ["open", "resolved", "all"].includes(req.query.status) ? req.query.status : "open";
    const query = filter === "all" ? {} : { status: filter };

    const [tickets, openCount, resolvedCount] = await Promise.all([
      SupportTicket.find(query)
        .select("-clientLog -serverLog -clientContext")
        .sort({ createdAt: -1 })
        .limit(100)
        .lean(),
      SupportTicket.countDocuments({ status: "open" }),
      SupportTicket.countDocuments({ status: "resolved" }),
    ]);

    return res.render("supportInbox", {
      css: "dashboard.css",
      tickets,
      filter,
      openCount,
      resolvedCount,
      user: req.user,
    });
  } catch (error) {
    console.error("adminSupportListGET error:", error);
    return res.render("error", { css: "error.css", error: "تعذّر تحميل رسائل الدعم", back: "/dashboard", user: req.user });
  }
};

const adminSupportDetailGET = async (req, res) => {
  try {
    const connect = await connectDB();
    if (!connect) {
      return res.render("error", { css: "error.css", error: "فشل الاتصال بالخدمة", back: "/admin/support", user: req.user });
    }
    if (!mongoose.isValidObjectId(req.params.ticketId)) {
      return res.render("error", { css: "error.css", error: "رسالة الدعم غير موجودة", back: "/admin/support", user: req.user });
    }
    const ticket = await SupportTicket.findById(req.params.ticketId).lean();
    if (!ticket) {
      return res.render("error", { css: "error.css", error: "رسالة الدعم غير موجودة", back: "/admin/support", user: req.user });
    }
    return res.render("supportTicket", {
      css: "dashboard.css",
      ticket,
      ref: String(ticket._id).slice(-6).toUpperCase(),
      report: buildReport(ticket),
      logTime,
      user: req.user,
    });
  } catch (error) {
    console.error("adminSupportDetailGET error:", error);
    return res.render("error", { css: "error.css", error: "تعذّر تحميل الرسالة", back: "/admin/support", user: req.user });
  }
};

const adminSupportStatusPOST = async (req, res) => {
  try {
    const connect = await connectDB();
    if (!connect || !mongoose.isValidObjectId(req.params.ticketId)) return res.redirect("/admin/support");
    const resolve = req.body && req.body.action === "resolve";
    const before = await SupportTicket.findOne({ _id: req.params.ticketId }, "sender status issueLabel").lean();
    await SupportTicket.updateOne(
      { _id: req.params.ticketId },
      resolve ? { $set: { status: "resolved", resolvedAt: new Date() } } : { $set: { status: "open" }, $unset: { resolvedAt: 1 } },
    );
    // Only a real change is news (the button can be pressed twice).
    if (before && (before.status === "resolved") !== resolve) {
      notifications.ticketUpdated({ ticket: before, resolved: resolve });
      analytics.adminDid(req.user.data, resolve ? "ticket_resolved" : "ticket_reopened", { target: before.issueLabel });
    }
    return res.redirect(`/admin/support/${req.params.ticketId}`);
  } catch (error) {
    console.error("adminSupportStatusPOST error:", error);
    return res.redirect("/admin/support");
  }
};

const adminSupportDeletePOST = async (req, res) => {
  try {
    const connect = await connectDB();
    if (connect && mongoose.isValidObjectId(req.params.ticketId)) {
      const gone = await SupportTicket.findOne({ _id: req.params.ticketId }, "issueLabel").lean();
      await SupportTicket.deleteOne({ _id: req.params.ticketId });
      if (gone) analytics.adminDid(req.user.data, "ticket_deleted", { target: gone.issueLabel });
    }
  } catch (error) {
    console.error("adminSupportDeletePOST error:", error);
  }
  return res.redirect("/admin/support?status=all");
};

module.exports = {
  supportGET,
  supportPOST,
  adminSupportListGET,
  adminSupportDetailGET,
  adminSupportStatusPOST,
  adminSupportDeletePOST,
  _buildReport: buildReport,
};
