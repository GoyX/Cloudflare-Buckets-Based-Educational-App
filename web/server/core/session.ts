/** Who is asking. Every function of the core that shows or changes something private starts here. */
import { randomUUID } from "node:crypto";
import { type ObjectId, type Session, type User, c, oid, same } from "./db";
import { env } from "./env";
import { ENDED, type Who, end, wires } from "./live";
import { background, log } from "./log";
import { settings } from "./site";
import { type Claims, readToken, signToken } from "./tokens";

/** What a request carries. The host fills it in; nothing in it is trusted before it has been checked here. */
export interface Ctx { token?: string; device?: string; ip: string; ua: string; lang: "ar" | "en" }
export interface Me { _id: ObjectId; id: string; email: string; userName: string; userId: number | null; admin: boolean; superAdmin: boolean; courses: string[]; sessionId: string; lang: string | null; session: Session }

/** Raised by `mustBe…`, and turned into a redirect or a status code by whoever answers the request. */
export class Refusal extends Error {
  constructor(public reason: "signin" | "student" | "super" | "revoked") { super(reason); }
}

type Role = Pick<User, "email" | "admin" | "verified" | "deactivatedAt">;
const listed = (user: Role) => env().superAdmins.includes(String(user.email).toLowerCase());
/** Super admins come from the server's settings only: nothing in the database can make one. */
export const isSuper = (user: Role | null) => !!user && user.verified === true && !user.deactivatedAt && listed(user);
export const isAdmin = (user: Role | null) => !!user && !user.deactivatedAt && (user.admin === true || isSuper(user));
export const isStudent = (user: Role | null) => !!user && user.admin !== true && !listed(user);
export type Group = "students" | "admins";
export const GROUPS: readonly Group[] = ["students", "admins"];
/** The same two groups as a question to the database. Super admins count as admins. */
export const inGroup = (group: Group): object => (group === "admins" ? { $or: [{ admin: true }, { email: { $in: env().superAdmins } }] } : { admin: { $ne: true }, email: { $nin: env().superAdmins } });
/** Admins manage students, super admins also manage admins, and nobody manages a super admin but themselves. */
export const mayManage = (actor: Me, target: Role) => actor.email === target.email || !(actor.superAdmin ? isSuper(target) : isAdmin(target));

const REMEMBER_MS = 15_000;
const known = new Map<string, { session: Session; userId: string; until: number }>();
const forgetWhere = (test: (key: string, userId: string) => boolean) => { for (const [key, entry] of known) if (test(key, entry.userId)) known.delete(key); };
export const forgetAllSessions = () => {
  known.clear();
  for (const wire of wires()) void identifyWire(wire.who).then((me) => { if (!me) wire.close(ENDED.out); }).catch(() => {});
};

export const isBlocked = async (ip: string, deviceId?: string) => {
  const any = [...(ip ? [{ type: "ip", value: ip }] : []), ...(deviceId ? [{ type: "device", value: deviceId }] : [])];
  return any.length > 0 && !!(await (await c("blocks")).findOne({ $or: any }, { projection: { _id: 1 } }));
};

const MINUTE = 60_000;
const look = async (sessionId: string, ip: string, who: { email: string } | { _id: ObjectId }): Promise<Me | null> => {
  const [groups, users] = await Promise.all([c("sessiongroups"), c("users")]);
  const key = `${sessionId}|${ip}`;
  const hit = known.get(key);
  const fresh = hit && hit.until > Date.now() ? hit : null;
  const [group, user] = await Promise.all([
    fresh ? null : groups.findOne({ "sessions.sessionId": sessionId }),
    users.findOne(who, { projection: { password: 0, mfa: 0 } }),
  ]);
  const session = fresh?.session ?? group?.sessions.find((s) => s.sessionId === sessionId);
  if (!user || !session || user.deactivatedAt || !same(fresh?.userId ?? group?.userId, user._id)) return null;
  const superAdmin = isSuper(user);
  if (!fresh) {
    if (!superAdmin && (await isBlocked(ip, session.deviceId))) {
      await revoke(sessionId);
      return null;
    }
    if (known.size > 5000) known.clear();
    known.set(key, { session, userId: String(user._id), until: Date.now() + REMEMBER_MS });
    if (Date.now() - session.lastSeenAt.getTime() > 5 * MINUTE) {
      background("lastSeen", () => groups.updateOne({ userId: user._id, "sessions.sessionId": sessionId }, { $set: { "sessions.$.lastSeenAt": new Date() } }));
    }
  }
  return { _id: user._id, id: String(user._id), email: user.email, userName: user.userName, userId: user.userId ?? null, admin: isAdmin(user), superAdmin, courses: (user.courses ?? []).map(String), sessionId, lang: user.lang ?? null, session };
};
export const identify = async (ctx: Ctx): Promise<Me | null> => { const claims = readToken(ctx.token); return claims && look(claims.sessionId, ctx.ip, { email: claims.data }); };
/** The same for a connection that has been open for a while: whoever was signed out, stopped or blocked since then is nobody. */
export const identifyWire = async (who: Who): Promise<Me | null> => (who.until > Date.now() ? look(who.sid, who.ip, { _id: oid(who.id) }) : null);

export const must = async (ctx: Ctx) => { const me = await identify(ctx); if (!me) throw new Refusal(ctx.token ? "revoked" : "signin"); return me; };
export const mustAdmin = async (ctx: Ctx) => {
  const me = await must(ctx);
  if (!me.admin) { log.info("authz.denied", { reason: "not_admin", user: me.id }); throw new Refusal("student"); }
  return me;
};
export const mustSuper = async (ctx: Ctx) => {
  const me = await mustAdmin(ctx);
  if (!me.superAdmin) { log.info("authz.denied", { reason: "not_super_admin", user: me.id }); throw new Refusal("super"); }
  return me;
};

/** One device for a student: signing in somewhere new ends the older sign-in. Admins and exempt accounts have no limit. */
export const openSession = async (user: User, ctx: Ctx, device: string) => {
  const now = new Date();
  const entry: Session = { sessionId: randomUUID(), ip: ctx.ip, deviceId: device, userAgent: ctx.ua.slice(0, 400), createdAt: now, lastSeenAt: now };
  const unlimited = isAdmin(user) || !!user.sessionLimitExempt;
  const keep = (await settings()).oneDeviceLimit ? 1 : 10;
  await (await c("sessiongroups")).updateOne({ userId: user._id }, { $push: { sessions: unlimited ? entry : { $each: [entry], $slice: -keep } }, $setOnInsert: { __v: 0 } as never }, { upsert: true });
  forgetWhere((_, userId) => userId === String(user._id));
  if (!unlimited) {
    const left = new Set(((await (await c("sessiongroups")).findOne({ userId: user._id }))?.sessions ?? []).map((s) => s.sessionId));
    end((who) => who.id === String(user._id) && !left.has(who.sid), ENDED.out);
  }
  return entry.sessionId;
};
export const revoke = async (sessionId: string) => {
  await (await c("sessiongroups")).updateOne({ "sessions.sessionId": sessionId }, { $pull: { sessions: { sessionId } } });
  forgetWhere((key) => key.startsWith(`${sessionId}|`));
  end((who) => who.sid === sessionId, ENDED.out);
};
export const revokeAll = async (userId: ObjectId, except?: string) => {
  await (await c("sessiongroups")).updateOne({ userId }, except ? { $pull: { sessions: { sessionId: { $ne: except } } } } : { $set: { sessions: [] } });
  forgetWhere((key, id) => id === String(userId) && !(except && key.startsWith(`${except}|`)));
  end((who) => who.id === String(userId) && who.sid !== except, ENDED.out);
};

/**
 * A student who keeps using the app stays signed in: the cookie is renewed once a day, up to 90 days after
 * the sign-in. A week without a visit still signs out, and admins always sign in again after a week.
 */
const DAY = 24 * 60 * MINUTE;
export const renewed = (me: Me, claims: Claims | null) =>
  !me.admin && claims && Date.now() - claims.iat * 1000 > DAY && Date.now() - me.session.createdAt.getTime() < 90 * DAY
    ? signToken({ data: me.email, admin: claims.admin, sessionId: me.sessionId })
    : undefined;
