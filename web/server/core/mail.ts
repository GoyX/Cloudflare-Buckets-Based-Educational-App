/** E-mails, in the reader's language. The look follows the app: its light colours, sharp and simple, readable with images off. */
import { text, type Lang } from "@/text";
import { fill } from "@/text/fill";
import { env } from "./env";
import { log } from "./log";
import { sendBySmtp } from "./smtp";

const html = (value: string) => value.replace(/[&<>"]/g, (ch) => `&#${ch.charCodeAt(0)};`);

type Message = { to: string | string[]; subject: string; text: string; html?: string };
/** Through the Gmail account when there is one; should it fail (Google allows about 500 a day), the message still goes out by Resend. */
export const sendMail = async (message: Message) => {
  const { gmail, mail } = env();
  if (!gmail.user || !gmail.password) return byResend(message);
  try {
    await sendBySmtp({ ...gmail, name: mail.from.split("<")[0]!.trim() || "OHS Academy" }, { ...message, to: [message.to].flat() });
  } catch (err) {
    log.warn("mail.gmail_failed", { err });
    await byResend(message);
  }
};
const byResend = async (message: Message) => {
  const { key, from, url } = env().mail;
  const response = await fetch(`${url}/emails`, {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json", "user-agent": "ohs-web" },
    body: JSON.stringify({ from, ...message, to: Array.isArray(message.to) ? message.to : [message.to] }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`mail provider answered ${response.status}`);
  await response.body?.cancel();
};

const letter = (lang: Lang, { title, lines, button, after }: { title: string; lines: string[]; button?: { label: string; url: string }; after?: string }) => {
  const p = (line: string, style = "color:#0b1b2b;font-size:16px") => `<p style="margin:0 0 16px;line-height:1.8;${style}">${html(line)}</p>`;
  return `<!doctype html><html lang="${lang}" dir="${lang === "ar" ? "rtl" : "ltr"}"><body style="margin:0;padding:24px 12px;background:#e9eef2;font-family:'IBM Plex Sans Arabic',Tahoma,Arial,sans-serif">
<div style="max-width:520px;margin:auto;padding:28px;background:#f8fafc;border-radius:20px">
<p style="margin:0 0 20px;font-weight:700;color:#0058d0">OHS Academy</p>
<h1 style="margin:0 0 16px;font-size:22px;line-height:1.5;color:#0b1b2b">${html(title)}</h1>
${lines.map((line) => p(line)).join("\n")}
${button ? `<p style="margin:24px 0"><a href="${html(button.url)}" style="display:inline-block;padding:14px 28px;background:#006ff8;color:#ffffff;text-decoration:none;border-radius:12px;font-weight:700">${html(button.label)}</a></p>` : ""}
${after ? p(after, "color:#33485c;font-size:14px") : ""}
</div></body></html>`;
};
const send = (lang: Lang, to: string, parts: Parameters<typeof letter>[1]) =>
  sendMail({ to, subject: `${parts.title} - OHS Academy`, text: [...parts.lines, parts.button?.url, parts.after].filter(Boolean).join("\n\n"), html: letter(lang, parts) });

export const verifyMail = (lang: Lang, to: string, id: string, token: string) => {
  const t = text(lang).mail;
  return send(lang, to, { title: t.verifyTitle, lines: [t.verifyBody], button: { label: t.verifyButton, url: `${env().baseUrl}/verify/${id}/${token}` }, after: t.verifyIgnore });
};
export const resetMail = (lang: Lang, to: string, token: string) => {
  const t = text(lang).mail;
  return send(lang, to, { title: t.resetTitle, lines: [t.resetBody], button: { label: t.resetButton, url: `${env().baseUrl}/reset-password/${encodeURIComponent(to)}/${token}` }, after: t.resetIgnore });
};
export const passwordChangedMail = (lang: Lang, to: string) => {
  const t = text(lang).mail;
  return send(lang, to, { title: t.changedTitle, lines: [t.changedBody] });
};
/** To the team, always in Arabic. Only a summary: the technical report stays in the dashboard. */
export const supportMail = async (ticket: { id: string; from: string; page: string; issue: string; message: string }) => {
  if (!env().supportNotify.length || !env().mail.key) return;
  const t = text("ar").mail;
  await sendMail({ to: env().supportNotify, subject: `[${t.supportTag}] ${ticket.page}: ${ticket.issue}`.slice(0, 200), text: fill(t.supportBody, { ...ticket, message: ticket.message.slice(0, 600), url: `${env().baseUrl}/admin/support/${ticket.id}` }) });
};
