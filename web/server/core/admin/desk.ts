/** The admin's first page: what is waiting, the notice to all students, finding a student, and payments. */
import { unreadChats } from "../chat";
import { adminDid } from "../activity";
import { courseChanged } from "../courses";
import { type User, c, isId, oid } from "../db";
import { background } from "../log";
import { paymentAnswered, statusPublished } from "../notify";
import { type Ctx, mustAdmin } from "../session";
import { deskChanged } from "../shell";
import { changed as tellChanged } from "../live";
import { LEVELS, saveStatus, status } from "../site";
import { type Did, PAGE, literally, no, pageOf } from "./common";
import { enrol } from "./students";

export const desk = async (ctx: Ctx) => {
  const me = await mustAdmin(ctx);
  const [now, chats, tickets, payments, misses] = await Promise.all([status(), unreadChats(me).catch(() => 0), c("supporttickets").then((t) => t.countDocuments({ status: "open" })), c("paymentrequests").then((p) => p.countDocuments({ status: "waiting" })), c("searchmisses").then((m) => m.countDocuments({}, { limit: 100 }))]);
  return { superAdmin: me.superAdmin, status: now, chats, tickets, payments, misses };
};
/** By number, name or e-mail. */
export const findStudents = async (ctx: Ctx, typed: string) => {
  await mustAdmin(ctx);
  const q = typed.trim();
  if (q.length < 2) return [];
  const words = literally(q);
  const rows = await (await c("users")).find(/^\d+$/.test(q) ? { userId: Number(q) } : { $or: [{ userName: words }, { email: words }] }, { projection: { userName: 1, email: 1, userId: 1, admin: 1, verified: 1, deactivatedAt: 1, courses: 1 } }).limit(10).toArray();
  return rows.map((u) => ({ number: u.userId ?? null, name: u.userName, email: u.email, admin: !!u.admin, stopped: !!u.deactivatedAt, verified: u.verified, courses: u.courses?.length ?? 0 }));
};

export const setStatus = async (ctx: Ctx, clear: boolean, level: string, typed: string, notify: boolean): Promise<Did> => {
  const me = await mustAdmin(ctx);
  const before = await status();
  if (clear) {
    if (before.active) { await saveStatus({ active: false }); tellChanged("status"); background("adminDid", () => adminDid(me, "status_cleared", { target: before.message })); }
    return { note: "statusCleared" };
  }
  const message = typed.trim();
  if (!LEVELS.includes(level as never)) return no("statusLevel");
  if (!message || message.length > 400) return no("statusMessage");
  const changed = !before.active || before.message !== message || before.level !== level;
  // The same text is told once: publishing it again with the box ticked tells it only if that has not happened yet.
  const tell = notify && (changed || !before.notified);
  if (changed || tell) {
    await saveStatus({ active: true, level: level as (typeof LEVELS)[number], message, notified: changed ? tell : true });
    if (changed) tellChanged("status");
    background("adminDid", () => adminDid(me, "status_published", { target: message }));
    if (tell) background("statusPublished", () => statusPublished(me, message));
  }
  return { note: "statusPublished" };
};

/** "I have paid": the longest wait first. */
export const payments = async (ctx: Ctx, which: string, page: unknown) => {
  await mustAdmin(ctx);
  const requests = await c("paymentrequests");
  const now = pageOf(page);
  const filter = which === "done" ? { status: { $in: ["active", "declined"] } } : { status: "waiting" };
  const [rows, waiting] = await Promise.all([
    requests.aggregate([
      { $match: filter }, { $sort: which === "done" ? { answeredAt: -1 } : { at: 1 } }, { $skip: (now - 1) * PAGE }, { $limit: PAGE + 1 },
      { $lookup: { from: "users", localField: "userId", foreignField: "_id", as: "user", pipeline: [{ $project: { userName: 1, userId: 1, email: 1 } }] } },
      { $lookup: { from: "courses", localField: "courseId", foreignField: "_id", as: "course", pipeline: [{ $project: { title: 1, price: 1 } }] } },
    ]).toArray(),
    requests.countDocuments({ status: "waiting" }),
  ]);
  return {
    waiting, page: now, more: rows.length > PAGE,
    items: rows.slice(0, PAGE).filter((r) => r.user[0] && r.course[0]).map((r) => ({ id: String(r._id), status: r.status as "waiting" | "active" | "declined", at: r.at.toISOString() as string, answeredAt: (r.answeredAt?.toISOString() ?? null) as string | null, answeredBy: (r.answeredBy ?? "") as string, student: { name: r.user[0].userName as string, number: r.user[0].userId as number, email: r.user[0].email as string }, course: { id: String(r.course[0]._id), title: r.course[0].title as string, price: r.course[0].price as number } })),
  };
};
export const answerPayment = async (ctx: Ctx, id: string, activate: boolean): Promise<Did> => {
  const me = await mustAdmin(ctx);
  const requests = await c("paymentrequests");
  const request = isId(id) ? await requests.findOne({ _id: oid(id), status: "waiting" }) : null;
  if (!request) return no("requestGone");
  const [student, course] = await Promise.all([c("users").then((u) => u.findOne({ _id: request.userId }, { projection: { password: 0, mfa: 0 } })) as Promise<User | null>, c("courses").then((x) => x.findOne({ _id: request.courseId }, { projection: { title: 1 } }))]);
  if (!student || !course) { await requests.deleteOne({ _id: request._id }); return no("requestGone"); }
  if (activate) return enrol(me, student, course, true).then(() => ({ note: "activated" }));
  await requests.updateOne({ _id: request._id, status: "waiting" }, { $set: { status: "declined", answeredAt: new Date(), answeredBy: me.userName } });
  background("adminDid", () => adminDid(me, "payment_declined", { target: student.userName, targetId: student._id, courseId: course._id }));
  deskChanged();
  background("paymentAnswered", () => paymentAnswered(student._id, course, false));
  courseChanged(course._id);
  return { note: "declined" };
};
