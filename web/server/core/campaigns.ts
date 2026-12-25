/**
 * Messages to many people, written by super admins. Who gets one is decided when it starts; it then leaves in small
 * groups, so that it can be stopped, never crowds out the mail with links, and pauses by itself when too much is turned away.
 */
import { text } from "@/text";
import { uploadUrl } from "../http/storage";
import { adminDid } from "./activity";
import { type Did, PAGE, no, pageOf } from "./admin/common";
import { type MailRow, ObjectId, type User, c, isDuplicate, isId, oid } from "./db";
import { env } from "./env";
import { soon } from "./later";
import { throttle } from "./limits";
import { background, log } from "./log";
import { firstCheck, domainOf, hasBackup, refuses, resend, sendMail } from "./mail";
import { type Design, draw, lacks, readDesign } from "./mail-design";
import { type Ctx, GROUPS, type Group, type Me, inGroup, mustSuper } from "./session";
import { settings } from "./site";
import { randomHex, safeEqual, sign } from "./tokens";

const DAY = 86_400_000;
export interface Audience { who: "all" | "pick" | "filter"; people: { number: number; name: string }[]; role: "any" | Group; enrolment: "any" | "in" | "out" | "none"; courses: string[]; lang: "any" | "ar" | "en"; joinedFrom: string; joinedTo: string; activity: "any" | "active" | "quiet"; days: number; waiting: boolean }
type Status = "draft" | "preparing" | "sending" | "paused" | "stopped" | "done";
interface Campaign { _id: ObjectId; design: Design; audience: Audience; status: Status; by: string; createdAt: Date; updatedAt: Date; startedAt?: Date; finishedAt?: Date; nextAt?: Date | null; checkFrom?: Date; why?: "hand" | "bounces" | "provider" | null; detail?: string; full?: boolean; total?: number; news?: { id: string; group: Group } }
const table = async () => (await c("mailcampaigns")) as unknown as import("mongodb").Collection<Campaign>;

/* ---------- who ---------- */
const choice = <T extends string>(value: unknown, all: readonly T[]): T => (all.includes(value as T) ? (value as T) : all[0]!);
const readAudience = (raw: unknown): Audience => {
  const a = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const day = (value: unknown) => (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) ? value : "");
  return {
    who: choice(a.who, ["all", "pick", "filter"]), role: choice(a.role, ["any", ...GROUPS]), enrolment: choice(a.enrolment, ["any", "in", "out", "none"]), lang: choice(a.lang, ["any", "ar", "en"]), activity: choice(a.activity, ["any", "active", "quiet"]),
    people: (Array.isArray(a.people) ? a.people : []).slice(0, 500).flatMap((p) => (Number.isInteger(p?.number) ? [{ number: p.number as number, name: String(p.name ?? "").slice(0, 60) }] : [])),
    courses: (Array.isArray(a.courses) ? a.courses : []).filter(isId).slice(0, 200), joinedFrom: day(a.joinedFrom), joinedTo: day(a.joinedTo), days: Math.min(365, Math.max(1, Math.round(Number(a.days)) || 30)), waiting: a.waiting === true,
  };
};
/** Only people who confirmed their address, still have their account and did not ask to be left alone. */
const REACHABLE = { verified: true, deactivatedAt: null, noMail: { $ne: true } } as const;
/** Addresses that do not exist, or whose owner called our mail spam. Writing there again is what ruins a domain. */
const deadAddresses = async () => (await c("mails")).distinct("to", { $or: [{ why: { $in: ["noAddress", "spam", "suppressed"] } }, { status: { $in: ["complained", "suppressed"] } }] });
const wanted = async (a: Audience): Promise<object> => {
  if (a.who === "all") return {};
  if (a.who === "pick") return { userId: { $in: a.people.map((p) => p.number) } };
  const all: object[] = [];
  const courses = a.courses.map(oid);
  if (a.role && a.role !== "any") all.push(inGroup(a.role)); // messages from before this choice have none
  if (a.enrolment === "in") all.push({ courses: { $in: courses } });
  if (a.enrolment === "out") all.push({ courses: { $nin: courses } });
  if (a.enrolment === "none") all.push({ "courses.0": { $exists: false } });
  // Whoever never chose a language reads the app in Arabic.
  if (a.lang !== "any") all.push({ lang: a.lang === "en" ? "en" : { $ne: "en" } });
  // Days as they are in Baghdad.
  if (a.joinedFrom) all.push({ createdAt: { $gte: new Date(`${a.joinedFrom}T00:00:00+03:00`) } });
  if (a.joinedTo) all.push({ createdAt: { $lt: new Date(Date.parse(`${a.joinedTo}T00:00:00+03:00`) + DAY) } });
  if (a.activity !== "any") {
    const since = new Date(Date.now() - a.days * DAY);
    const seen = (await Promise.all([
      c("activitydays").then((x) => x.distinct("userId", { at: { $gte: since } })), c("signins").then((x) => x.distinct("userId", { at: { $gte: since } })), c("sessiongroups").then((x) => x.distinct("userId", { "sessions.lastSeenAt": { $gte: since } })),
    ])).flat();
    all.push({ _id: a.activity === "active" ? { $in: seen } : { $nin: seen } });
  }
  if (a.waiting) all.push({ _id: { $in: await (await c("paymentrequests")).distinct("userId", { status: "waiting" }) } });
  return all.length ? { $and: all } : {};
};
const reach = async (a: Audience) => { const who = await wanted(a); return { who, reachable: { $and: [who, REACHABLE, { email: { $nin: await deadAddresses() } }] } }; };
export const countAudience = async (ctx: Ctx, raw: unknown) => {
  await mustSuper(ctx);
  const { who, reachable } = await reach(readAudience(raw));
  const users = await c("users");
  const [all, n] = await Promise.all([users.countDocuments(who), users.countDocuments(reachable as never)]);
  return { n, left: all - n };
};

/* ---------- writing ---------- */
const PER_DAY = 60;
const perDay = async () => { const row = await (await c("settings")).findOne({ key: "mail" }); return Number.isInteger(row?.perDay) ? (row!.perDay as number) : PER_DAY; };
const progressOf = async (ids: ObjectId[]) => {
  const rows = await (await c("mails")).aggregate<{ _id: { id: ObjectId; status: MailRow["status"] }; n: number }>([{ $match: { campaignId: { $in: ids } } }, { $group: { _id: { id: "$campaignId", status: "$status" }, n: { $sum: 1 } } }]).toArray();
  return (id: ObjectId) => { const n = (...all: MailRow["status"][]) => rows.filter((r) => String(r._id.id) === String(id) && all.includes(r._id.status)).reduce((sum, r) => sum + r.n, 0); return { left: n("queued", "sending"), under: n("sent", "delayed"), delivered: n("delivered"), missed: n("bounced", "failed", "suppressed", "complained"), skipped: n("skipped") }; };
};
const iso = (date?: Date | null) => (date ? date.toISOString() : null);
export const campaigns = async (ctx: Ctx, page: unknown) => {
  await mustSuper(ctx);
  const now = pageOf(page);
  const rows = await (await table()).find({}, { projection: { "design.blocks": 0 } }).sort({ createdAt: -1 }).skip((now - 1) * PAGE).limit(PAGE + 1).toArray();
  const [progress, limit] = [await progressOf(rows.map((r) => r._id)), await perDay()];
  return { page: now, more: rows.length > PAGE, perDay: limit, items: rows.slice(0, PAGE).map((r) => ({ id: String(r._id), subject: r.design.subject, status: r.status, why: r.why ?? null, full: !!r.full, by: r.by, at: iso(r.startedAt ?? r.updatedAt)!, total: r.total ?? 0, ...progress(r._id) })) };
};
/** One message with everything its page shows; without an id, an empty one to start from. Null when there is none. */
export const campaign = async (ctx: Ctx, id: string) => {
  const me = await mustSuper(ctx);
  const row = id ? (isId(id) ? await (await table()).findOne({ _id: oid(id) }) : null) : undefined;
  if (row === null) return null;
  const [courses, limit, refused, progress] = await Promise.all([
    c("courses").then((x) => x.find({}, { projection: { title: 1 } }).sort({ _id: 1 }).toArray()), perDay(), refuses("gmail.com"), row ? progressOf([row._id]) : null,
  ]);
  return {
    id, status: row?.status ?? ("draft" as const), why: row?.why ?? null, detail: row?.detail ?? "", full: !!row?.full, by: row?.by ?? "", startedAt: iso(row?.startedAt), finishedAt: iso(row?.finishedAt), total: row?.total ?? 0, progress: progress && row ? progress(row._id) : null,
    design: readDesign(row?.design ?? { lang: ctx.lang }), audience: readAudience(row?.audience), courses: courses.map((x) => ({ id: String(x._id), title: x.title })), perDay: limit, refused: !!refused, backup: hasBackup(), myAddress: me.email, base: env().baseUrl, maxMb: MAIL_MB,
  };
};
type Saved = Did & { id?: string };
export const saveCampaign = async (ctx: Ctx, id: string, design: unknown, audience: unknown): Promise<Saved> => {
  const me = await mustSuper(ctx);
  const now = new Date();
  const values = { design: readDesign(design), audience: readAudience(audience), updatedAt: now };
  const all = await table();
  if (!id) {
    const row = { _id: new ObjectId(), ...values, status: "draft" as const, by: me.userName, createdAt: now };
    await all.insertOne(row);
    return { id: String(row._id), note: "saved" };
  }
  const { matchedCount } = isId(id) ? await all.updateOne({ _id: oid(id), status: "draft" }, { $set: values }) : { matchedCount: 0 };
  return matchedCount ? { id, note: "saved" } : no("mailGone");
};
export const copyCampaign = async (ctx: Ctx, id: string): Promise<Did> => {
  const me = await mustSuper(ctx);
  const all = await table();
  const row = isId(id) ? await all.findOne({ _id: oid(id) }) : null;
  if (!row) return no("mailGone");
  const now = new Date();
  const copy = { _id: new ObjectId(), design: row.design, audience: row.audience, status: "draft" as const, by: me.userName, createdAt: now, updatedAt: now };
  await all.insertOne(copy);
  return { redirect: `/admin/mail/write/${copy._id}` };
};
export const deleteCampaign = async (ctx: Ctx, id: string): Promise<Did> => {
  await mustSuper(ctx);
  const gone = isId(id) && (await (await table()).deleteOne({ _id: oid(id), status: "draft" })).deletedCount;
  return gone ? { redirect: "/admin/mail/write" } : no("mailGone");
};
const problemOf = (design: Design): Did | null => { const what = lacks(design); return what && no(({ subject: "mailSubject", content: "mailContent", link: "mailLink" } as const)[what]); };

export const MAIL_MB = 5;
const TYPES: Record<string, string> = { "image/gif": "gif", "image/png": "png", "image/jpeg": "jpg" };
export const mailType = (name: string) => Object.keys(TYPES).find((type) => name.endsWith(`.${TYPES[type]}`))!;
/** A picture stays for good: mail that was sent goes on asking for it. */
export const mailUpload = async (ctx: Ctx, type: string, size: number): Promise<Did & { file?: { name: string; url: string; headers: Record<string, string> } }> => {
  await mustSuper(ctx);
  if (!Object.hasOwn(TYPES, type)) return no("mailPicture");
  if (!Number.isInteger(size) || size < 1 || size > MAIL_MB * 1024 * 1024) return no("newsSize", { max: MAIL_MB });
  const name = `${randomHex(16)}.${TYPES[type]}`;
  return { file: { name, url: await uploadUrl(`mail/${name}`, { seconds: 900, headers: { "content-type": type, "content-length": String(size) } }), headers: { "content-type": type } } };
};

/* ---------- leaving the list ---------- */
const keyOf = (id: string) => sign("mail-choice", id);
const letterFor = (design: Design, user: { _id: ObjectId; userName: string }) => {
  const t = text(design.lang).mail;
  const id = String(user._id);
  const place = `${id}/${keyOf(id)}`;
  const { base, ...rest } = { base: env().baseUrl, name: user.userName, reason: t.bulkReason, leave: t.bulkLeave };
  return { ...draw(design, { base, ...rest, leaveUrl: `${base}/unsubscribe/${place}` }), headers: { "List-Unsubscribe": `<${base}/mail/unsubscribe/${place}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } };
};
/** The link in the mail is the permission: it works without signing in, and only for the person it was sent to. */
const readerOf = async (id: string, key: string) => (isId(id) && safeEqual(key, keyOf(id)) ? (await c("users")).findOne({ _id: oid(id) }, { projection: { noMail: 1 } }) : null);
export const mailChoice = async (_: Ctx, id: string, key: string) => { const user = await readerOf(id, key); return user && { off: !!user.noMail }; };
export const setMailChoice = async (_: Ctx, id: string, key: string, off: boolean) => {
  const user = await readerOf(id, key);
  if (user) await (await c("users")).updateOne({ _id: user._id }, off ? { $set: { noMail: true } } : { $unset: { noMail: 1 } });
  return !!user;
};

/* ---------- sending ---------- */
export const testCampaign = async (ctx: Ctx, raw: unknown): Promise<Did> => {
  const me = await mustSuper(ctx);
  const design = readDesign(raw);
  const problem = problemOf(design);
  if (problem) return problem;
  if (await throttle("mail-test", me.id, 10, 10 * 60_000)) return no("mailTestsMany");
  const { headers: _, ...letter } = letterFor(design, me);
  try { await sendMail({ to: me.email, ...letter }, { kind: "test", userId: me._id }); } catch { return no("mailNotSent"); }
  return { note: "mailTested" };
};
const act = async (ctx: Ctx, id: string) => { const me = await mustSuper(ctx); return { me, all: await table(), row: isId(id) ? await (await table()).findOne({ _id: oid(id) }) : null }; };
export const startCampaign = async (ctx: Ctx, id: string): Promise<Did> => {
  const { me, all, row } = await act(ctx, id);
  if (!row || row.status !== "draft") return no("mailGone");
  if (!(await settings()).bulkMailOpen) return no("bulkMailOff");
  const problem = problemOf(row.design);
  if (problem) return problem;
  if (!(await (await c("users")).countDocuments((await reach(row.audience)).reachable as never, { limit: 1 }))) return no("mailNobody");
  const now = new Date();
  const { modifiedCount } = await all.updateOne({ _id: row._id, status: "draft" }, { $set: { status: "preparing", startedAt: now, checkFrom: now, nextAt: now, by: me.userName } });
  if (!modifiedCount) return no("mailGone");
  background("adminDid", () => adminDid(me, "mail_started", { target: row.design.subject }));
  soon(500);
  return { redirect: `/admin/mail/write/${id}` };
};
/** "What's new" as a message to many: it leaves in the same small groups, and can be paused and stopped like any other. */
export const mailNews = async (me: Me, news: { id: string; group: Group }, designs: { lang: "any" | "ar" | "en"; design: unknown }[]) => {
  const now = new Date();
  const [all, users] = await Promise.all([table(), c("users")]);
  for (const { lang, design } of designs) {
    const audience = readAudience({ who: "filter", role: news.group, lang });
    if (!(await users.countDocuments((await reach(audience)).reachable as never, { limit: 1 }))) continue;
    await all.insertOne({ _id: new ObjectId(), design: readDesign(design), audience, status: "preparing", by: me.userName, createdAt: now, updatedAt: now, startedAt: now, checkFrom: now, nextAt: now, news });
  }
  soon(500);
};
/** What has not left yet stays here. */
export const stopNewsMails = async (id: string, groups: readonly Group[]) => {
  if (!groups.length) return;
  const all = await table();
  const now = new Date();
  for (const { _id } of await all.find({ "news.id": id, "news.group": { $in: [...groups] }, status: { $in: ["preparing", "sending", "paused"] } }, { projection: { _id: 1 } }).toArray()) {
    await all.updateOne({ _id }, { $set: { status: "stopped", why: "hand", detail: "", finishedAt: now } });
    await (await c("mails")).updateMany({ campaignId: _id, status: "queued" }, { $set: { status: "skipped" } });
  }
};
/** How many an e-mail to each group would reach, and how many leave in a day. */
export const newsMailReach = async () => {
  const users = await c("users");
  const [perGroup, limit] = await Promise.all([Promise.all(GROUPS.map(async (role) => [role, await users.countDocuments((await reach(readAudience({ who: "filter", role }))).reachable as never)] as const)), perDay()]);
  return { people: Object.fromEntries(perGroup) as Record<Group, number>, perDay: limit };
};
export const steerCampaign = async (ctx: Ctx, id: string, action: string): Promise<Did> => {
  const { me, all, row } = await act(ctx, id);
  if (!row) return no("mailGone");
  const now = new Date();
  if (action === "resume") {
    if (!(await settings()).bulkMailOpen) return no("bulkMailOff");
    if (!(await all.updateOne({ _id: row._id, status: "paused" }, { $set: { status: row.total ? "sending" : "preparing", nextAt: now, checkFrom: now, why: null, detail: "" } })).modifiedCount) return no("mailGone");
    background("adminDid", () => adminDid(me, "mail_started", { target: row.design.subject }));
    soon(500);
    return { note: "mailResumed" };
  }
  const stop = action === "stop";
  const { modifiedCount } = await all.updateOne({ _id: row._id, status: { $in: ["preparing", "sending", ...(stop ? ["paused" as const] : [])] } }, { $set: { status: stop ? "stopped" : "paused", why: "hand", detail: "", ...(stop ? { finishedAt: now } : {}) } });
  if (!modifiedCount) return no("mailGone");
  if (stop) await (await c("mails")).updateMany({ campaignId: row._id, status: "queued" }, { $set: { status: "skipped" } });
  background("adminDid", () => adminDid(me, "mail_stopped", { target: row.design.subject }));
  return { note: stop ? "mailStopped" : "mailPaused" };
};
export const setMailPace = async (ctx: Ctx, typed: string): Promise<Did> => {
  await mustSuper(ctx);
  const n = Number(typed);
  if (!Number.isInteger(n) || n < 1 || n > 50_000) return no("mailPace");
  const now = new Date();
  await (await c("settings")).updateOne({ key: "mail" }, { $set: { perDay: n, updatedAt: now }, $setOnInsert: { createdAt: now, __v: 0 } }, { upsert: true });
  await (await table()).updateMany({ status: "sending", full: true }, { $set: { nextAt: now, full: false } });
  soon(500);
  return { note: "saved" };
};

const GROUP = 25;
const PAUSE_MS = 30_000;
/** Of the first ten that were answered, or more, one in five turned away is too many. */
const ENOUGH = 10;
const TOO_MANY = 0.2;
/** Called by the housekeeping. One group of one message at a time; several servers never take the same one. */
export const sendCampaigns = async () => {
  if (!(await settings()).bulkMailOpen) return; // switched off: what is on its way waits, and goes on when it is switched on again
  const all = await table();
  const now = new Date();
  // If this server dies in the middle, another one goes on after a minute and a half.
  const job = await all.findOneAndUpdate({ status: { $in: ["preparing", "sending"] }, $or: [{ nextAt: null }, { nextAt: { $lte: now } }] }, { $set: { nextAt: new Date(now.getTime() + 90_000) } }, { sort: { nextAt: 1 }, returnDocument: "after" });
  if (job) {
    const { status, ...after } = await (job.status === "preparing" ? prepare(job) : sendGroup(job)).catch((err): Partial<Campaign> => { log.warn("mail.group_failed", { err }); return { nextAt: new Date(Date.now() + 60_000) }; });
    if (Object.keys(after).length) await all.updateOne({ _id: job._id }, { $set: after });
    // Someone may have paused or stopped it meanwhile: that stays.
    if (status) await all.updateOne({ _id: job._id, status: job.status }, { $set: { status } });
  }
  const next = await all.findOne({ status: { $in: ["preparing", "sending"] } }, { projection: { nextAt: 1 }, sort: { nextAt: 1 } });
  if (next) soon(Math.max(1000, (next.nextAt?.getTime() ?? 0) - Date.now()));
};
const prepare = async (job: Campaign): Promise<Partial<Campaign>> => {
  const [mails, users] = await Promise.all([c("mails"), c("users")]);
  const { reachable } = await reach(job.audience);
  const people = await users.find(reachable as never, { projection: { email: 1 } }).toArray();
  const now = new Date();
  for (let i = 0; i < people.length; i += 500) {
    const rows = people.slice(i, i + 500).map((u): MailRow => ({ _id: new ObjectId(), kind: "bulk", userId: u._id, to: u.email, domain: domainOf(u.email), status: "queued", at: now, changedAt: now, campaignId: job._id }));
    try { await mails.insertMany(rows, { ordered: false }); } catch (error) { if (!isDuplicate(error)) throw error; } // begun before, by a server that stopped
  }
  return { status: "sending", total: await mails.countDocuments({ campaignId: job._id }), nextAt: now };
};
const later = (ms: number) => new Date(Date.now() + ms);
const sendGroup = async (job: Campaign): Promise<Partial<Campaign>> => {
  const mails = await c("mails");
  const mine = { campaignId: job._id };
  const heard = await mails.find({ ...mine, changedAt: { $gte: job.checkFrom ?? job.startedAt! }, status: { $in: ["delivered", "bounced", "complained", "suppressed"] }, why: { $ne: "full" } }, { projection: { status: 1 } }).toArray();
  if (heard.length >= ENOUGH && heard.filter((m) => m.status !== "delivered").length > heard.length * TOO_MANY) return { status: "paused", why: "bounces", nextAt: null };

  // A group that was being sent when a server stopped goes out under its old name, so that Resend sends nothing twice.
  const begun = await mails.findOne({ ...mine, status: "sending" }, { projection: { batch: 1 } });
  let batch = begun?.batch;
  if (!batch) {
    const room = (await perDay()) - (await mails.countDocuments({ kind: "bulk", sentAt: { $gte: later(-DAY) } }));
    const next = await mails.find({ ...mine, status: "queued" }, { projection: { _id: 1 } }).sort({ _id: 1 }).limit(Math.max(1, Math.min(GROUP, room))).toArray();
    if (!next.length) return { status: "done", finishedAt: new Date(), nextAt: null };
    if (room < 1) return { full: true, nextAt: later(3_600_000) };
    batch = randomHex(8);
    await mails.updateMany({ _id: { $in: next.map((m) => m._id) }, status: "queued" }, { $set: { status: "sending", batch, sentAt: new Date() } });
  }
  const rows = await mails.find({ ...mine, batch, status: "sending" }).sort({ _id: 1 }).toArray();
  const people = await (await c("users")).find({ _id: { $in: rows.map((m) => m.userId!) }, ...REACHABLE } as never, { projection: { userName: 1, email: 1 } }).toArray() as Pick<User, "_id" | "userName" | "email">[];
  const jobs = rows.flatMap((row) => { const user = people.find((u) => String(u._id) === String(row.userId)); return user ? [{ row, user }] : []; });
  const left = rows.filter((row) => !jobs.some((j) => j.row === row)).map((row) => row._id);
  if (left.length) await mails.updateMany({ _id: { $in: left } }, { $set: { status: "skipped" }, $unset: { sentAt: 1 } });
  if (!jobs.length) return { full: false, nextAt: new Date() };

  const from = env().mail.bulkFrom || env().mail.from;
  const answer = await resend("/emails/batch", {
    method: "POST", headers: { "idempotency-key": `ohs-${job._id}-${batch}`, "x-batch-validation": "permissive" },
    body: jobs.map(({ row, user }) => ({ from, to: [user.email], ...letterFor(job.design, user), tags: [{ name: "mail", value: String(row._id) }] })),
  });
  const said = await answer.json().catch(() => null) as { name?: string; message?: string; data?: { id: string }[]; errors?: { index: number; message?: string }[] } | null;
  const back = () => mails.updateMany({ ...mine, batch, status: "sending" }, { $set: { status: "queued" }, $unset: { batch: 1, sentAt: 1 } });
  if (answer.status >= 500) throw new Error(`mail provider answered ${answer.status}`); // the same group again, a minute later
  if (answer.status === 429) { await back(); return /quota/.test(said?.name ?? "") ? { full: true, nextAt: later(3_600_000) } : { nextAt: later(10_000) }; }
  // 409: this group did go out, but something in it has changed since. What became of it comes from the webhook.
  if (!answer.ok && answer.status !== 409) { await back(); return { status: "paused", why: "provider", detail: `${answer.status} ${said?.name ?? ""} ${said?.message ?? ""}`.trim().slice(0, 300), nextAt: null }; }
  const wrong = new Map((said?.errors ?? []).map((e) => [e.index, e.message ?? ""]));
  const ids = [...(said?.data ?? [])];
  const now = new Date();
  await mails.bulkWrite(jobs.map(({ row }, i) => {
    if (wrong.has(i)) return { updateOne: { filter: { _id: row._id }, update: { $set: { status: "failed" as const, why: "notSent" as const, detail: wrong.get(i)!.slice(0, 300), changedAt: now } } } };
    const id = ids.shift()?.id;
    // Resend's own news may have been faster than its answer: that status stays.
    return { updateOne: { filter: { _id: row._id }, update: [{ $set: { via: "resend", ...(id ? { providerId: { $literal: id }, checkAt: { $cond: [{ $in: ["$status", ["sending", "sent", "delayed"]] }, firstCheck(), null] } } : {}), status: { $cond: [{ $eq: ["$status", "sending"] }, "sent", "$status"] } } }] } };
  }));
  soon(firstCheck().getTime() - Date.now());
  return { full: false, nextAt: later(PAUSE_MS) };
};
