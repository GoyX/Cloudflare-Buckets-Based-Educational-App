const { Resend } = require("resend");
const { getConfig } = require("../config");

let client = null;
let transportOverride = null;

/** Tests (or another provider) can replace the transport; signature: ({to, subject, text, html}) => Promise */
const setTransport = (fn) => {
  transportOverride = fn;
};

const withTimeout = (promise, ms) => {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("mail provider timed out")), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
};

const deliver = async ({ to, subject, text, html }) => {
  if (transportOverride) return transportOverride({ to, subject, text, html });
  const { mail } = getConfig();
  client = client || new Resend(mail.resendApiKey);
  const { error } = await withTimeout(client.emails.send({ from: mail.from, to, subject, text, html }), mail.timeoutMs);
  if (error) throw new Error(error.message || "mail provider error");
};

const layout = (title, body, linkHtml) => `
<div dir="rtl" style="font-family: Arial, sans-serif; max-width: 540px; margin: auto; padding: 24px; border: 1px solid #e5e7eb; border-radius: 8px;">
  <h2 style="color: #1d4ed8; margin-bottom: 16px;">${title}</h2>
  <p style="color: #374151; line-height: 1.7;">${body}</p>
  ${linkHtml || ""}
</div>`;

const button = (href, label) =>
  `<a href="${href}" style="display: inline-block; margin: 24px 0; padding: 12px 28px; background-color: #1d4ed8; color: #fff; text-decoration: none; border-radius: 6px; font-weight: bold;">${label}</a>`;

/** Links contain only a base64url token (no e-mail address, no user id). */
const sendVerificationMail = (to, token) => {
  const link = `${getConfig().baseUrl}/verify/${token}`;
  return deliver({
    to,
    subject: "توثيق البريد الالكتروني - Operative High Class",
    text: `مرحباً،\n\nاضغط على الرابط التالي لتوثيق حسابك (صالح لفترة محدودة):\n${link}\n\nإذا لم تطلب هذا، تجاهل الرسالة.`,
    html: layout("توثيق البريد الالكتروني", "اضغط على الزر أدناه لتوثيق حسابك في <strong>OHS Academy</strong>.", button(link, "توثيق الحساب")),
  });
};

const sendResetMail = (to, token) => {
  const link = `${getConfig().baseUrl}/reset-password/${token}`;
  return deliver({
    to,
    subject: "إعادة تعيين كلمة المرور - Operative High Class",
    text: `مرحباً،\n\nاضغط على الرابط التالي لإعادة تعيين كلمة المرور (صالح لفترة محدودة، ويعمل مرة واحدة):\n${link}\n\nإذا لم تطلب هذا، تجاهل الرسالة.`,
    html: layout("إعادة تعيين كلمة المرور", "اضغط على الزر أدناه لإعادة تعيين كلمة مرورك. إذا لم تطلب ذلك، تجاهل الرسالة وستبقى كلمة مرورك كما هي.", button(link, "إعادة تعيين كلمة المرور")),
  });
};

/** ASVS 6.3.7: tell the user when their credentials change, so a takeover is noticed. */
const sendPasswordChangedMail = (to) =>
  deliver({
    to,
    subject: "تم تغيير كلمة المرور - Operative High Class",
    text: "تم تغيير كلمة مرور حسابك وإنهاء جميع الجلسات. إذا لم تكن أنت، أعد تعيين كلمة المرور فوراً وتواصل مع الدعم.",
    html: layout("تم تغيير كلمة المرور", "تم تغيير كلمة مرور حسابك وإنهاء جميع الجلسات. إذا لم تكن أنت من قام بذلك، أعد تعيين كلمة المرور فوراً وتواصل مع الدعم."),
  });

module.exports = { sendVerificationMail, sendResetMail, sendPasswordChangedMail, setTransport };
