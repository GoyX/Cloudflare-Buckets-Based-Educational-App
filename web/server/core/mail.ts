/** E-mails, in the reader's language. The look follows the app: its light colours, sharp and simple, readable with images off. */
import { text, type Lang } from "@/text";
import { fill } from "@/text/fill";
import { type MailKind, type MailRow, ObjectId, c, oid } from "./db";
import { env } from "./env";
import { soon } from "./later";
import { log } from "./log";
import { sendBySmtp } from "./smtp";

const html = (value: string) => value.replace(/[&<>"]/g, (ch) => `&#${ch.charCodeAt(0)};`);

type Message = { to: string | string[]; subject: string; text: string; html?: string };
export interface About { kind: MailKind; userId?: ObjectId; /** This time through the Gmail account, because the other way failed. */ around?: boolean }

const HOUR = 3_600_000;
export const domainOf = (address: string) => { const domain = address.split("@").at(-1)!.toLowerCase(); return domain === "googlemail.com" ? "gmail.com" : domain; };
export const hasBackup = () => !!(env().gmail.user && env().gmail.password);
/** The provider tells us at once when the webhook is set up; then asking is only for what got lost. */
export const firstCheck = () => new Date(Date.now() + (env().mail.hookSecret ? 10 * 60_000 : 30_000));
/** Statuses that say what a mailbox's keeper thinks of our domain. A wrong address or a full box says nothing about it. */
const VERDICT = { status: { $in: ["delivered", "bounced"] as MailRow["status"][] }, why: { $nin: ["noAddress", "full"] as MailRow["why"][] } };
/** The last three messages to this domain were all turned away: it refuses us, not one person. */
export const refuses = async (domain: string) => {
  const last = await (await c("mails")).find({ domain, via: "resend", at: { $gt: new Date(Date.now() - 72 * HOUR) }, ...VERDICT }, { projection: { status: 1, at: 1 } }).sort({ at: -1 }).limit(3).toArray();
  return last.length === 3 && last.every((m) => m.status === "bounced") ? last[0]!.at : null;
};
/** Resend sends. Only while a domain refuses us does the Gmail account go first, and every six hours Resend is tried again to see whether that is over. */
const order = async (domain: string, around?: boolean): Promise<("resend" | "gmail")[]> => {
  if (!hasBackup()) return ["resend"];
  const since = around ? new Date() : await refuses(domain).catch(() => null);
  return since && since.getTime() > Date.now() - 6 * HOUR ? ["gmail", "resend"] : ["resend", "gmail"];
};
/** What happened to a message is written down, but a message never waits for or fails because of that. */
const written = (work: Promise<unknown>) => work.catch((err) => log.warn("mail.not_written", { err }));

export const sendMail = async (message: Message, { kind, userId, around }: About) => {
  const to = [message.to].flat();
  const now = new Date();
  const row: MailRow = { _id: new ObjectId(), kind, userId: userId ?? null, to: to.join(", "), domain: domainOf(to[0]!), status: "queued", at: now, changedAt: now, sentAt: now };
  const mails = await c("mails");
  await written(mails.insertOne(row));
  let problem: unknown;
  for (const via of await order(row.domain, around)) {
    try {
      const providerId = via === "resend" ? await byResend(message, String(row._id)) : (await byGmail(message), null);
      // The provider's answer may already have come in by its own way: that one stays.
      await written(mails.updateOne({ _id: row._id }, [{ $set: { via, ...(providerId ? { providerId: { $literal: providerId }, checkAt: { $cond: [{ $in: ["$status", ["queued", "delayed"]] }, firstCheck(), null] } } : {}), status: { $cond: [{ $eq: ["$status", "queued"] }, "sent", "$status"] } } }]));
      if (providerId) soon(firstCheck().getTime() - Date.now() + 1000);
      return;
    } catch (err) { log.warn(`mail.${via}_failed`, { err }); problem = err; }
  }
  await written(mails.updateOne({ _id: row._id }, { $set: { status: "failed", why: "notSent", detail: String((problem as Error)?.message ?? problem).slice(0, 300), changedAt: new Date() } }));
  throw problem;
};
const byGmail = async (message: Message) => {
  const { gmail, mail } = env();
  await sendBySmtp({ ...gmail, name: mail.from.split("<")[0]!.trim() || "OHS Academy" }, { ...message, to: [message.to].flat() });
};
/** Every question to the mail service. */
export const resend = (path: string, { method = "GET", body, headers }: { method?: string; body?: unknown; headers?: Record<string, string> } = {}) =>
  fetch(`${env().mail.url}${path}`, {
    method, headers: { authorization: `Bearer ${env().mail.key}`, "user-agent": "ohs-web", ...(body ? { "content-type": "application/json" } : {}), ...headers },
    ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(10_000),
  });
const byResend = async (message: Message, row: string) => {
  const response = await resend("/emails", { method: "POST", body: { from: env().mail.from, ...message, to: [message.to].flat(), tags: [{ name: "mail", value: row }] } });
  const answer = await response.json().catch(() => null) as { id?: unknown; name?: unknown } | null;
  if (!response.ok) throw new Error(`mail provider answered ${response.status}${typeof answer?.name === "string" ? ` ${answer.name.slice(0, 60)}` : ""}`);
  return typeof answer?.id === "string" ? answer.id : null;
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
const send = (lang: Lang, to: string, about: About, parts: Parameters<typeof letter>[1]) =>
  sendMail({ to, subject: `${parts.title} - OHS Academy`, text: [...parts.lines, parts.button?.url, parts.after].filter(Boolean).join("\n\n"), html: letter(lang, parts) }, about);

export const verifyMail = (lang: Lang, to: string, id: string, token: string, around?: boolean) => {
  const t = text(lang).mail;
  return send(lang, to, { kind: "verify", userId: oid(id), around }, { title: t.verifyTitle, lines: [t.verifyBody], button: { label: t.verifyButton, url: `${env().baseUrl}/verify/${id}/${token}` }, after: t.verifyIgnore });
};
export const resetMail = (lang: Lang, to: string, userId: ObjectId, token: string, around?: boolean) => {
  const t = text(lang).mail;
  return send(lang, to, { kind: "reset", userId, around }, { title: t.resetTitle, lines: [t.resetBody], button: { label: t.resetButton, url: `${env().baseUrl}/reset-password/${encodeURIComponent(to)}/${token}` }, after: t.resetIgnore });
};
export const passwordChangedMail = (lang: Lang, to: string, userId: ObjectId, around?: boolean) => {
  const t = text(lang).mail;
  return send(lang, to, { kind: "changed", userId, around }, { title: t.changedTitle, lines: [t.changedBody] });
};
/** To the team, always in Arabic. Only a summary: the technical report stays in the dashboard. */
export const supportMail = async (ticket: { id: string; from: string; page: string; issue: string; message: string }) => {
  if (!env().supportNotify.length || !env().mail.key) return;
  const t = text("ar").mail;
  await sendMail({ to: env().supportNotify, subject: `[${t.supportTag}] ${ticket.page}: ${ticket.issue}`.slice(0, 200), text: fill(t.supportBody, { ...ticket, message: ticket.message.slice(0, 600), url: `${env().baseUrl}/admin/support/${ticket.id}` }) }, { kind: "support" });
};
