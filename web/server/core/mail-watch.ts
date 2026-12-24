/**
 * What became of the mail that left. Resend tells us (POST /webhooks/resend); whatever it did not tell is asked for a
 * little later. A link that was turned away is made again and sent through the Gmail account, when there is one.
 */
import { createHmac } from "node:crypto";
import { text } from "@/text";
import { issueLink } from "./account";
import { type MailRow, ObjectId, c, isId, oid, same } from "./db";
import { env } from "./env";
import { soon } from "./later";
import { background, log } from "./log";
import { domainOf, hasBackup, passwordChangedMail, resend, resetMail, verifyMail } from "./mail";
import { safeEqual } from "./tokens";

type Status = MailRow["status"];
type Bounce = { message?: unknown; type?: unknown; subType?: unknown; diagnosticCode?: unknown };
/** News can arrive twice and in the wrong order, so a status only ever moves to a later one. */
const LATER: Status[] = ["queued", "sending", "sent", "delayed", "delivered", "failed", "suppressed", "bounced", "complained"];
const STATUS: Record<string, Status> = { sent: "sent", delivery_delayed: "delayed", delivered: "delivered", opened: "delivered", clicked: "delivered", failed: "failed", canceled: "failed", suppressed: "suppressed", bounced: "bounced", complained: "complained" };
export const statusOf = (event: unknown): Status | null => (typeof event === "string" && Object.hasOwn(STATUS, event) ? STATUS[event]! : null);
export const MISSED: Status[] = ["failed", "suppressed", "bounced", "complained"];

const said = ({ message, diagnosticCode }: Bounce) => [diagnosticCode, message].flat().filter((x): x is string => typeof x === "string" && !!x).join(" ").replace(/\s+/g, " ").slice(0, 400);
export const whyOf = (status: Status, bounce: Bounce = {}): MailRow["why"] => {
  if (status === "suppressed") return "suppressed";
  if (status === "complained") return "spam";
  if (status === "failed") return "notSent";
  const words = `${said(bounce)} ${String(bounce.subType ?? "")}`;
  // First what the receiving server said about us: Gmail refuses a domain with the same numbers other servers use for people.
  if (/5\.7\.\d|reputation|unsolicited|spam|block(ed|list)|blacklist|policy|not accepted due/i.test(words)) return "refused";
  if (/[45]\.2\.2|mailbox ?full|over ?quota|out of storage/i.test(words)) return "full";
  if (/5\.1\.[0-9]|no ?email|does not exist|no such (user|mailbox|domain)|user unknown|unknown user/i.test(words) || String(bounce.type).toLowerCase() === "permanent") return "noAddress";
  return "unknown";
};

/** Writes down what happened to one message, and acts when a person is waiting for it. */
const heard = async (row: MailRow, status: Status, bounce?: Bounce) => {
  const mails = await c("mails");
  const bad = MISSED.includes(status);
  const why = bad ? whyOf(status, bounce) : undefined;
  const detail = bounce ? said(bounce) : "";
  const { modifiedCount } = await mails.updateOne({ _id: row._id, status: { $in: LATER.slice(0, LATER.indexOf(status)) } }, { $set: { status, via: "resend", changedAt: new Date(), ...(why ? { why } : {}), ...(detail ? { detail } : {}), ...(bad || status === "delivered" ? { checkAt: null } : {}) } });
  // The reason may come after the fact itself.
  if (!modifiedCount) { if (detail) await mails.updateOne({ _id: row._id, status, detail: { $exists: false } }, { $set: { why, detail } }); return; }
  if (bad && row.userId && ["verify", "reset", "changed"].includes(row.kind)) background("mailAround", () => around({ ...row, status, why }));
};

/** The same kind of message once more. The old link is not kept anywhere, so a new one is made. */
export const sendAnew = async (row: Pick<MailRow, "kind" | "userId">, other: boolean) => {
  const user = row.userId && await (await c("users")).findOne({ _id: row.userId }, { projection: { email: 1, lang: 1, verified: 1, deactivatedAt: 1 } });
  if (!user || user.deactivatedAt) return false;
  const lang = user.lang === "en" ? "en" : "ar";
  if (row.kind === "changed") { await passwordChangedMail(lang, user.email, user._id, other); return true; }
  // Someone who has not confirmed the address gets no other link, and someone who has needs no second confirmation.
  if (row.kind === "verify" ? user.verified : row.kind !== "reset" || !user.verified) return false;
  const token = await issueLink(user._id);
  await (row.kind === "verify" ? verifyMail(lang, user.email, String(user._id), token, other) : resetMail(lang, user.email, user._id, token, other));
  return true;
};
const HALF_HOUR = 30 * 60_000;
const around = async (row: MailRow) => {
  if (!hasBackup() || row.why === "noAddress" || row.why === "spam" || row.at.getTime() < Date.now() - HALF_HOUR) return;
  const mails = await c("mails");
  // Only for the newest one: a link made now would switch off a newer one that is already on its way.
  const newest = await mails.findOne({ userId: row.userId, kind: row.kind }, { projection: { _id: 1 }, sort: { at: -1 } });
  if (!newest || !same(newest._id, row._id)) return;
  if (!(await mails.findOneAndUpdate({ _id: row._id, again: { $ne: true } }, { $set: { again: true } }, { projection: { _id: 1 } }))) return;
  if (await sendAnew(row, true)) log.info("mail.sent_around", { kind: row.kind });
};

const FIVE_MINUTES = 300;
/** Answers with a status code. Only someone who knows the shared secret can have signed these exact bytes a moment ago. */
export const mailHook = async (_: unknown, id: string, time: string, signatures: string, body: string): Promise<number> => {
  const secret = env().mail.hookSecret;
  if (!secret) return 404;
  if (!id || !(Math.abs(Date.now() / 1000 - Number(time)) < FIVE_MINUTES)) return 400;
  const wanted = createHmac("sha256", Buffer.from(secret.replace(/^whsec_/, ""), "base64")).update(`${id}.${time}.${body}`).digest("base64");
  if (!signatures.split(" ").some((one) => one.startsWith("v1,") && safeEqual(one.slice(3), wanted))) return 401;
  let event: { type?: unknown; data?: { email_id?: unknown; bounce?: Bounce; failed?: { reason?: unknown }; tags?: Record<string, unknown> } };
  try { event = JSON.parse(body); } catch { return 400; }
  const status = typeof event?.type === "string" && event.type.startsWith("email.") ? statusOf(event.type.slice(6)) : null;
  const data = event?.data;
  if (!status || !data || typeof data !== "object") return 200; // about something else
  const ours = data.tags?.mail;
  const mails = await c("mails");
  // Our own mark first: the news can be here before the answer to our sending is.
  const row = (isId(ours) ? await mails.findOne({ _id: oid(ours) }) : null) ?? (typeof data.email_id === "string" ? await mails.findOne({ providerId: data.email_id }) : null);
  if (row) await heard(row, status, status === "failed" ? { message: data.failed?.reason } : data.bounce);
  return 200;
};

const STEPS = [2 * 60_000, 10 * 60_000, 3_600_000, 6 * 3_600_000, 24 * 3_600_000];
const ROUND = 15;
let quietUntil = 0;
/** Asks about messages of which nothing was heard yet, more and more seldom, and after a day and a half no more. */
export const checkMails = async () => {
  const mails = await c("mails");
  for (let i = 0; i < ROUND && quietUntil < Date.now(); i++) {
    const row = await mails.findOneAndUpdate({ checkAt: { $lte: new Date() } }, [{ $set: { checks: { $add: [{ $ifNull: ["$checks", 0] }, 1] }, checkAt: { $add: ["$$NOW", { $ifNull: [{ $arrayElemAt: [STEPS, { $ifNull: ["$checks", 0] }] }, 0] }] } } }], { returnDocument: "after", sort: { checkAt: 1 } });
    if (!row) break;
    if ((row.checks ?? 0) > STEPS.length) await mails.updateOne({ _id: row._id }, { $set: { checkAt: null } });
    if (!row.providerId) continue;
    const answer = await resend(`/emails/${encodeURIComponent(row.providerId)}`);
    const found = await answer.json().catch(() => null) as { last_event?: unknown; bounce?: Bounce } | null;
    if ([401, 403, 429].includes(answer.status)) { // a key that may only send, or too many questions
      quietUntil = Date.now() + (answer.status === 429 ? 60_000 : 3_600_000);
      log.warn("mail.may_not_ask", { status: answer.status });
      break;
    }
    const status = answer.ok ? statusOf(found?.last_event) : null;
    if (status) await heard(row, status, found?.bounce);
  }
  const next = await mails.findOne({ checkAt: { $gt: new Date(0) } }, { projection: { checkAt: 1 }, sort: { checkAt: 1 } });
  if (next?.checkAt) soon(Math.max(10_000, Math.max(next.checkAt.getTime(), quietUntil) - Date.now()));
};

/** What an earlier message was about, from its first line. The last words of each are how the Express app wrote it. */
const kindOf = (subject: string): MailRow["kind"] => {
  const starts = (key: "verifyTitle" | "resetTitle" | "changedTitle", older: string) => [text("ar").mail[key], text("en").mail[key], older].some((title) => subject.startsWith(title));
  return starts("verifyTitle", "توثيق البريد الالكتروني") ? "verify" : starts("resetTitle", "إعادة تعيين كلمة المرور") ? "reset" : starts("changedTitle", "تم تغيير كلمة المرور") ? "changed" : "other";
};
const PAGES = 10;
/** Brings in what Resend sent before the app kept its own list, for people who have an account. Null when the key may only send. */
export const fetchEarlier = async (): Promise<number | null> => {
  const [mails, users] = await Promise.all([c("mails"), c("users")]);
  let after = "";
  let added = 0;
  for (let page = 0; page < PAGES; page++) {
    const answer = await resend(`/emails?limit=100${after && `&after=${encodeURIComponent(after)}`}`);
    if (answer.status === 401 || answer.status === 403) return null;
    if (!answer.ok) throw new Error(`mail provider answered ${answer.status}`);
    const { data, has_more } = await answer.json() as { has_more?: boolean; data?: { id: string; to: string[]; subject?: string; created_at: string; last_event?: string }[] };
    if (!data?.length) break;
    after = data.at(-1)!.id;
    const found = data.flatMap((m) => { const to = String(m.to?.[0] ?? "").toLowerCase(); const at = new Date(m.created_at); return to && typeof m.id === "string" && Number.isFinite(at.getTime()) ? [{ ...m, address: to, at }] : []; });
    const people = await users.find({ email: { $in: [...new Set(found.map((m) => m.address))] } }, { projection: { email: 1 } }).toArray();
    const known = new Set((await mails.find({ providerId: { $in: found.map((m) => m.id) } }, { projection: { providerId: 1 } }).toArray()).map((m) => m.providerId));
    const rows = found.flatMap((m): MailRow[] => {
      const user = people.find((u) => u.email === m.address);
      if (!user || known.has(m.id)) return [];
      const status = statusOf(m.last_event) ?? "sent";
      return [{ _id: new ObjectId(), kind: kindOf(m.subject ?? ""), userId: user._id, to: m.address, domain: domainOf(m.address), status, via: "resend", providerId: m.id, ...(MISSED.includes(status) ? { why: whyOf(status) } : {}), at: m.at, changedAt: m.at, sentAt: m.at, checkAt: null }];
    });
    if (rows.length) added += (await mails.insertMany(rows, { ordered: false })).insertedCount;
    if (!has_more) break;
  }
  return added;
};
