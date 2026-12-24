/** The mail the app sent and what became of it. For super admins only: it is a list of people's addresses. */
import { adminDid } from "../activity";
import { type MailRow, c, isId, oid } from "../db";
import { env } from "../env";
import { throttle } from "../limits";
import { background, log } from "../log";
import { hasBackup, refuses } from "../mail";
import { MISSED, fetchEarlier, sendAnew } from "../mail-watch";
import { type Ctx, mustSuper } from "../session";
import { type Did, PAGE, literally, no, pageOf } from "./common";

const VIEWS = ["missed", "waiting", "delivered", "all"] as const;
export type MailView = (typeof VIEWS)[number];
/** The person behind an address, if there still is one. */
const PERSON = { $lookup: { from: "users", localField: "to", foreignField: "email", as: "user", pipeline: [{ $project: { userName: 1, userId: 1, verified: 1, deactivatedAt: 1 } }] } };
/**
 * People who are still without their mail: the last one that did not arrive, for each address. Whoever got a later
 * one, or has confirmed the address in the meantime, is not waiting for anything.
 */
const missedBy = (match: object) => [
  { $match: { status: { $in: MISSED }, ...match } }, { $sort: { at: -1 as const } }, { $group: { _id: "$to", mail: { $first: "$$ROOT" }, times: { $sum: 1 } } },
  { $replaceWith: { $mergeObjects: ["$mail", { times: "$times" }] } }, PERSON,
  { $match: { $nor: [{ kind: "verify", "user.verified": true }] } },
  { $lookup: { from: "mails", localField: "to", foreignField: "to", let: { at: "$at" }, as: "later", pipeline: [{ $match: { status: "delivered", $expr: { $gt: ["$at", "$$at"] } } }, { $limit: 1 }, { $project: { _id: 1 } }] } },
  { $match: { later: { $size: 0 } } },
];
export const mailsPage = async (ctx: Ctx, asked: string, typed: string, campaignId: string, page: unknown) => {
  await mustSuper(ctx);
  const view = VIEWS.find((v) => v === asked) ?? "missed";
  const now = pageOf(page);
  const mails = await c("mails");
  const match = { ...(typed.trim() ? { to: literally(typed) } : {}), ...(isId(campaignId) ? { campaignId: oid(campaignId) } : {}) };
  const found = view === "missed" ? missedBy(match) : [{ $match: { ...(view === "waiting" ? { status: { $in: ["sent", "delayed"] }, via: "resend" } : view === "delivered" ? { status: "delivered" } : { status: { $ne: "queued" } }), ...match } }];
  const [rows, [missed], domains, refused] = await Promise.all([
    mails.aggregate([...found, { $sort: { at: -1 } }, { $skip: (now - 1) * PAGE }, { $limit: PAGE + 1 }, ...(view === "missed" ? [] : [PERSON])]).toArray(),
    mails.aggregate([...missedBy({}), { $count: "n" }]).toArray(),
    mails.aggregate([
      { $match: { at: { $gte: new Date(Date.now() - 14 * 86_400_000) }, via: "resend" } },
      { $group: { _id: "$domain", all: { $sum: 1 }, delivered: { $sum: { $cond: [{ $eq: ["$status", "delivered"] }, 1, 0] } }, missed: { $sum: { $cond: [{ $in: ["$status", MISSED] }, 1, 0] } } } }, { $sort: { all: -1, _id: 1 } }, { $limit: 6 },
    ]).toArray(),
    refuses("gmail.com"),
  ]);
  return {
    view, page: now, more: rows.length > PAGE, missed: (missed?.n ?? 0) as number, refused: !!refused, backup: hasBackup(), hook: !!env().mail.hookSecret,
    domains: domains.map((d) => ({ name: d._id as string, all: d.all as number, delivered: d.delivered as number, missed: d.missed as number })),
    items: rows.slice(0, PAGE).map((m) => {
      const user = m.user[0];
      return {
        id: String(m._id), to: m.to as string, kind: m.kind as MailRow["kind"], status: m.status as MailRow["status"], via: (m.via ?? null) as MailRow["via"] | null, why: (m.why ?? null) as MailRow["why"] | null, detail: (m.detail ?? "") as string, at: m.at.toISOString() as string, times: (m.times ?? 1) as number,
        user: user ? { number: (user.userId ?? null) as number | null, name: user.userName as string, verified: !!user.verified, stopped: !!user.deactivatedAt } : null,
      };
    }),
  };
};
/** The same message again with a new link. When the first was turned away, the Gmail account goes first this time. */
export const mailAgain = async (ctx: Ctx, id: string): Promise<Did> => {
  const me = await mustSuper(ctx);
  const row = isId(id) ? await (await c("mails")).findOne({ _id: oid(id) }) : null;
  if (!row?.userId) return no("mailGone");
  if (await throttle("mail-again", String(row.userId), 3, 10 * 60_000)) return no("mailTestsMany");
  try { if (!(await sendAnew(row, MISSED.includes(row.status)))) return no("mailNotNeeded"); } catch (err) { log.warn("mail.again_failed", { err }); return no("mailNotSent"); }
  background("adminDid", async () => { const user = await (await c("users")).findOne({ _id: row.userId! }, { projection: { userName: 1 } }); await adminDid(me, "mail_again", { target: user?.userName ?? "", targetId: row.userId! }); });
  return { note: "mailAgain" };
};
export const importMails = async (ctx: Ctx): Promise<Did> => {
  await mustSuper(ctx);
  try { return (await fetchEarlier()) === null ? no("mailKey") : { note: "mailImported" }; } catch (err) { log.warn("mail.import_failed", { err }); return no("mailNotSent"); }
};
