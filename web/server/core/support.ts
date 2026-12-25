/** The support form and what it stores. Pages and problems are kept as keys and shown in the reader's language. */
import { text } from "@/text";
import { ObjectId, c } from "./db";
import { minutes, throttle } from "./limits";
import { deskChanged } from "./shell";
import { background, log } from "./log";
import { supportMail } from "./mail";
import { type Ctx, identify } from "./session";
import { settings } from "./site";
import type { Told } from "./account";

const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g;
const str = (value: unknown, max: number) => (typeof value === "string" ? value.replace(CONTROL, "").slice(0, max) : "");
/** A path of this site, or nothing. */
const cleanFrom = (value: unknown) => { const v = str(value, 200); return /^\/(?!\/)[A-Za-z0-9\-._~/%?=&]*$/.test(v) ? v : ""; };
const cleanLog = (list: unknown) => (Array.isArray(list) ? list.slice(-80).filter((e) => e && typeof e === "object").map((e) => ({ t: str(e.t, 40), l: str(e.l, 12), p: str(e.p, 120), m: str(e.m, 300) })) : []);
const CONTEXT = ["url", "ref", "lang", "tz", "screen", "viewport", "dpr", "online", "conn", "downlink", "rtt", "saveData", "standalone", "dark", "visible", "pageAgeSec", "version"];
const cleanContext = (raw: Record<string, unknown> | undefined) => {
  const out: Record<string, unknown> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const key of CONTEXT) {
    const v = raw[key];
    if (typeof v === "string") out[key] = str(v, 200);
    else if (typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v))) out[key] = v;
  }
  return out;
};
const diagnosis = (raw: string) => { try { const parsed = JSON.parse(raw.slice(0, 80_000)); return { context: cleanContext(parsed.context), log: cleanLog(parsed.log) }; } catch { return { context: {}, log: [] }; } };

export const supportPage = async (ctx: Ctx) => {
  const [me, site] = await Promise.all([identify(ctx), settings()]);
  return { me: me ? { name: me.userName, userId: me.userId } : null, telegram: site.supportTelegramUrl, open: site.supportOpen };
};
export const report = async (ctx: Ctx, fields: Record<string, string | undefined>): Promise<Told & { ref?: string }> => {
  const me = await identify(ctx);
  if (!(await settings()).supportOpen) return { problem: "supportOff" };
  const page = text("ar").support.pages.find((p) => p.key === fields.page);
  const issue = page?.issues.find((i) => i.key === fields.issue);
  const message = str(fields.message, 5000).trim();
  const guestName = str(fields.guestName, 60).trim();
  const guestContact = str(fields.guestContact, 120).trim();
  const problems: Told["problems"] = [];
  if (!page) problems.push("supportPage");
  else if (!issue) problems.push("supportIssue");
  if (message.length < 10) problems.push("supportShort");
  if (message.length > 1500) problems.push("supportLong");
  if (!me && guestName.length < 2) problems.push("supportName");
  if (!me && guestContact.length < 3) problems.push("supportContact");
  if (!page || !issue || problems.length) return { problems };
  const wait = await throttle("support", me ? `u:${me.id}` : `ip:${ctx.ip}`, 5, 3_600_000);
  if (wait) return { problem: "supportMany", minutes: minutes(wait) };

  const { context, log: browserLog } = diagnosis(str(fields.diag, 80_000));
  const now = new Date();
  const _id = new ObjectId();
  await (await c("supporttickets")).insertOne({
    _id, ...(me ? { sender: me._id, userId: me.userId, userName: me.userName, email: me.email } : { userName: guestName, guestContact }),
    pageKey: page.key, pageLabel: page.label, issueKey: issue.key, issueLabel: issue.label, message, reportedFrom: cleanFrom(fields.from), status: "open",
    ip: ctx.ip.slice(0, 80), userAgent: ctx.ua.slice(0, 400), clientContext: context, clientLog: browserLog, serverLog: [], createdAt: now, updatedAt: now, __v: 0,
  });
  deskChanged();
  log.info("support.received", { ticket: String(_id), issue: issue.key });
  background("supportMail", () => supportMail({ id: String(_id), from: me ? `${me.userName} (${me.userId})` : `${guestName} - ${guestContact}`, page: page.label, issue: issue.label, message }));
  return { ref: String(_id).slice(-6).toUpperCase() };
};
