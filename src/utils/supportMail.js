const { Resend } = require("resend");

// Optional: e-mail the admins when a support request arrives. Set
// SUPPORT_NOTIFY_EMAIL (one address, or several separated by commas).
// Without it nothing is sent and the request still reaches the dashboard.
// Only a short summary is e-mailed; the full technical log stays in the
// dashboard.
const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;
const FROM_ADDRESS = process.env.MAIL_FROM || "OHS Academy <onboarding@resend.dev>";

const notifyAdmins = async (ticket) => {
  const recipients = String(process.env.SUPPORT_NOTIFY_EMAIL || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (!resend || recipients.length === 0) return;

  const baseUrl = process.env.BASE_URL || "http://localhost:3000";
  const sender = ticket.userId
    ? `${ticket.userName} (المعرّف ${ticket.userId})`
    : `${ticket.userName || "زائر"} - ${ticket.guestContact || "بلا وسيلة تواصل"}`;

  const text = [
    `رسالة دعم جديدة`,
    `المرسل: ${sender}`,
    `الصفحة: ${ticket.pageLabel}`,
    `المشكلة: ${ticket.issueLabel}`,
    ``,
    String(ticket.message).slice(0, 600),
    ``,
    `التقرير الكامل مع السجلات: ${baseUrl}/admin/support/${ticket._id}`,
  ].join("\n");

  const { error } = await resend.emails.send({
    from: FROM_ADDRESS,
    to: recipients,
    subject: `[دعم] ${ticket.pageLabel}: ${ticket.issueLabel}`.slice(0, 200),
    text,
  });
  if (error) console.error("supportMail error:", error.message || error);
};

module.exports = { notifyAdmins };
