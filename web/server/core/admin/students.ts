/** One student: facts, devices, courses, and the end of an account. */
import { forgetChats } from "../chat";
import { issueLink } from "../account";
import { adminDid } from "../activity";
import { courseChanged } from "../courses";
import { type Course, type User, c, isId, oid, same } from "../db";
import { env } from "../env";
import { changed as tellChanged } from "../live";
import { background, log } from "../log";
import { forgetDevice, paymentAnswered } from "../notify";
import { type Ctx, type Me, isAdmin, isStudent, isSuper, mayManage, mustAdmin, mustSuper, revoke, revokeAll } from "../session";
import { deskChanged } from "../shell";
import { covers } from "../site";
import { type Did, again, byNumber, no } from "./common";

const iso = (date?: Date | null) => (date ? new Date(date).toISOString() : null);
export const student = async (ctx: Ctx, number: string) => {
  const me = await mustAdmin(ctx);
  const user = await byNumber(number);
  if (!user) return null;
  const [cover, group, courses, requests] = await Promise.all([
    covers(),
    c("sessiongroups").then((g) => g.findOne({ userId: user._id })),
    c("courses").then((x) => x.find({}, { projection: { title: 1, price: 1, thumbnail: 1 } }).sort({ _id: 1 }).toArray()),
    c("paymentrequests").then((p) => p.find({ userId: user._id, status: "waiting" }, { projection: { courseId: 1 } }).toArray()),
  ]);
  return {
    number: user.userId ?? 0, name: user.userName, email: user.email, verified: !!user.verified, stoppedAt: iso(user.deactivatedAt), joinedAt: iso(user.createdAt), role: isSuper(user) ? ("super" as const) : isAdmin(user) ? ("admin" as const) : ("student" as const), exempt: !!user.sessionLimitExempt,
    mayManage: mayManage(me, user), mayEnd: me.superAdmin && isStudent(user),
    sessions: (group?.sessions ?? []).map((s) => ({ id: s.sessionId, ip: s.ip ?? "", device: (s.deviceId ?? "").slice(0, 8), userAgent: s.userAgent ?? "", at: iso(s.lastSeenAt), mine: s.sessionId === me.sessionId })),
    courses: courses.map((x) => ({ id: String(x._id), title: x.title, price: x.price, cover: cover(x.thumbnail), active: user.courses.some((id) => same(id, x._id)), asked: requests.some((r) => same(r.courseId, x._id)) })),
  };
};

const target = async (ctx: Ctx, number: string, superOnly = false): Promise<{ me: Me; user: User } | { me: Me; stop: Did }> => {
  const me = superOnly ? await mustSuper(ctx) : await mustAdmin(ctx);
  const user = await byNumber(number);
  if (!user) return { me, stop: no("studentMissing") };
  if (superOnly ? !isStudent(user) : !mayManage(me, user)) return { me, stop: no(superOnly ? "notAStudent" : "notYours") };
  return { me, user };
};

/** Turns a course on or off for a student. The number of students changes only when this did. */
export const enrol = async (me: Me, user: User, course: Pick<Course, "_id" | "title">, on: boolean) => {
  const [users, courses, requests] = await Promise.all([c("users"), c("courses"), c("paymentrequests")]);
  const changed = await users.updateOne(on ? { _id: user._id, courses: { $ne: course._id } } : { _id: user._id, courses: course._id }, { ...(on ? { $addToSet: { courses: course._id } } : { $pull: { courses: course._id } }), $set: { updatedAt: new Date() } });
  if (changed.modifiedCount === 1) {
    await courses.updateOne(on ? { _id: course._id } : { _id: course._id, students: { $gt: 0 } }, { $inc: { students: on ? 1 : -1 } });
    courseChanged(course._id);
    tellChanged("course", (who) => who.id === String(user._id));
    background("adminDid", () => adminDid(me, on ? "enrolled" : "unenrolled", { target: user.userName, targetId: user._id, courseId: course._id }));
  }
  if (!on) return;
  // Whoever was waiting for this is told, whichever page the admin did it from.
  const asked = await requests.updateOne({ userId: user._id, courseId: course._id, status: "waiting" }, { $set: { status: "active", answeredAt: new Date(), answeredBy: me.userName } });
  if (asked.modifiedCount) deskChanged();
  if (asked.modifiedCount) background("paymentAnswered", () => paymentAnswered(user._id, course, true));
};
export const setCourse = async (ctx: Ctx, number: string, courseId: string, on: boolean): Promise<Did> => {
  const at = await target(ctx, number);
  if ("stop" in at) return at.stop;
  const course = isId(courseId) ? await (await c("courses")).findOne({ _id: oid(courseId) }, { projection: { title: 1 } }) : null;
  if (!course) return no("courseMissing");
  await enrol(at.me, at.user, course, on);
  return { note: on ? "activated" : "removed" };
};
export const setExempt = async (ctx: Ctx, number: string, exempt: boolean): Promise<Did> => {
  const at = await target(ctx, number);
  if ("stop" in at) return at.stop;
  if (isAdmin(at.user)) return no("notAStudent");
  const changed = await (await c("users")).updateOne({ _id: at.user._id, sessionLimitExempt: { $ne: exempt } }, { $set: { sessionLimitExempt: exempt, updatedAt: new Date() } });
  if (changed.modifiedCount) background("adminDid", () => adminDid(at.me, exempt ? "device_limit_off" : "device_limit_on", { target: at.user.userName, targetId: at.user._id }));
  return { note: "saved" };
};
export const endSession = async (ctx: Ctx, number: string, sessionId: string): Promise<Did> => {
  const at = await target(ctx, number);
  if ("stop" in at) return at.stop;
  const group = await (await c("sessiongroups")).findOne({ userId: at.user._id, "sessions.sessionId": sessionId }, { projection: { _id: 1 } });
  if (group) {
    await revoke(sessionId);
    await forgetDevice(sessionId);
    background("adminDid", () => adminDid(at.me, "session_ended", { target: at.user.userName, targetId: at.user._id }));
  }
  return { note: "sessionEnded" };
};

export const stopStudent = async (ctx: Ctx, number: string, password: string): Promise<Did> => {
  const at = await target(ctx, number, true);
  if ("stop" in at) return at.stop;
  const wrong = await again(ctx, at.me, password);
  if (wrong) return wrong;
  await (await c("users")).updateOne({ _id: at.user._id }, { $set: { deactivatedAt: new Date(), updatedAt: new Date() } });
  await revokeAll(at.user._id);
  await (await c("pushsubscriptions")).deleteMany({ userId: at.user._id });
  background("adminDid", () => adminDid(at.me, "student_deactivated", { target: at.user.userName, targetId: at.user._id }));
  return { note: "stopped" };
};
export const reviveStudent = async (ctx: Ctx, number: string): Promise<Did> => {
  const at = await target(ctx, number, true);
  if ("stop" in at) return at.stop;
  const changed = await (await c("users")).updateOne({ _id: at.user._id, deactivatedAt: { $ne: null } }, { $unset: { deactivatedAt: 1 }, $set: { updatedAt: new Date() } });
  if (changed.modifiedCount) background("adminDid", () => adminDid(at.me, "student_reactivated", { target: at.user.userName, targetId: at.user._id }));
  return { note: "revived" };
};

/** For a student whose confirmation mail never arrives. The admin has spoken to them, which proves as much as the link would. */
export const verifyStudent = async (ctx: Ctx, number: string): Promise<Did> => {
  const at = await target(ctx, number);
  if ("stop" in at) return at.stop;
  const changed = await (await c("users")).updateOne({ _id: at.user._id, verified: { $ne: true } }, { $set: { verified: true, updatedAt: new Date() } });
  if (changed.modifiedCount) background("adminDid", () => adminDid(at.me, "student_verified", { target: at.user.userName, targetId: at.user._id }));
  return { note: "verified" };
};
export const LINK_MINUTES = 60;
/** A link to a new password, to be passed on by hand. Whoever has it can enter the account: super admins only, students only, and it is written down. */
export const makeResetLink = async (ctx: Ctx, number: string, password: string): Promise<Did & { link?: string }> => {
  const at = await target(ctx, number, true);
  if ("stop" in at) return at.stop;
  const wrong = await again(ctx, at.me, password);
  if (wrong) return wrong;
  const token = await issueLink(at.user._id, LINK_MINUTES - 10);
  background("adminDid", () => adminDid(at.me, "reset_link", { target: at.user.userName, targetId: at.user._id }));
  return { link: `${env().baseUrl}/reset-password/${encodeURIComponent(at.user.email)}/${token}` };
};

// History lines that are older than `targetId` carry only the student's name.
const NAMED = ["enrolled", "unenrolled", "device_limit_on", "device_limit_off", "session_ended"];
/** The history stays, the name goes. */
const blankHistory = async (user: User) => {
  const [history, users] = await Promise.all([c("adminactions"), c("users")]);
  const target = `طالب محذوف #${user.userId}`;
  await history.updateMany({ targetId: user._id }, { $set: { target } });
  // Only when nobody else has that name, or a namesake's lines would be rewritten.
  if ((await users.countDocuments({ userName: user.userName }, { limit: 2 })) === 1) await history.updateMany({ targetId: null, action: { $in: NAMED }, target: user.userName }, { $set: { target } });
};
/** Everything held about a student goes first and the account last, so a run that fails half way can be repeated. */
export const eraseStudent = async (ctx: Ctx, number: string, password: string): Promise<Did> => {
  const at = await target(ctx, number, true);
  if ("stop" in at) return at.stop;
  const { me, user } = at;
  if (!user.deactivatedAt) return no("stopFirst");
  const wrong = await again(ctx, me, password);
  if (wrong) return wrong;
  const [users, courses] = await Promise.all([c("users"), c("courses")]);
  await revokeAll(user._id);
  for (const courseId of user.courses ?? []) {
    const pulled = await users.updateOne({ _id: user._id, courses: courseId }, { $pull: { courses: courseId } });
    if (pulled.modifiedCount) await courses.updateOne({ _id: courseId, students: { $gt: 0 } }, { $inc: { students: -1 } });
    courseChanged(courseId);
  }
  await Promise.all([
    ...["sessiongroups", "notifications", "pushsubscriptions", "signins", "activitydays", "lectureprogresses", "filedownloads", "paymentrequests"].map(async (name) => (await c(name)).deleteMany({ userId: user._id })),
    forgetChats(user._id),
    c("otps").then((o) => o.deleteMany({ otpUser: user._id })),
    c("mails").then((m) => m.deleteMany({ $or: [{ userId: user._id }, { to: user.email }] })),
    c("mailcampaigns").then((m) => m.updateMany({ "audience.people.number": user.userId }, { $pull: { "audience.people": { number: user.userId } } } as never)),
    c("supporttickets").then((t) => t.deleteMany({ $or: [{ sender: user._id }, { email: user.email }, { guestContact: user.email }] })),
  ]);
  await blankHistory(user);
  await users.deleteOne({ _id: user._id });
  log.info("admin.student_erased", { admin: me.id });
  await adminDid(me, "student_erased", { target: `#${user.userId}` });
  return { redirect: "/dashboard?done=erased" };
};
