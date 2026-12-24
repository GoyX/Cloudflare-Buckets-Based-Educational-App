/** Sign-up, e-mail confirmation, sign-in, passwords and sign-out. Problems are returned as keys; the page puts them into words. */
import { randomUUID } from "node:crypto";
import isEmail from "validator/es/lib/isEmail";
import normalizeEmail from "validator/es/lib/normalizeEmail";
import { ObjectId, type User, c, isDuplicate, isId, oid } from "./db";
import * as activity from "./activity";
import { isHuman } from "./human";
import { forget, hit, lockedFor, minutes, throttle } from "./limits";
import { background, log } from "./log";
import { passwordChangedMail, resetMail, verifyMail } from "./mail";
import { adminNeedsCode, checkCode } from "./mfa";
import { forgetDevice } from "./notify";
import { checkPassword, hashPassword, passwordProblem, pretendToCheck } from "./passwords";
import { type Ctx, identify, isBlocked, isSuper, must, openSession, revoke, revokeAll } from "./session";
import { privacy, settings } from "./site";
import { randomInt, randomToken, readToken, safeEqual, sha256Hex, sign, signToken } from "./tokens";
import type { ar } from "@/text/ar";

export type Say = keyof typeof ar.say;
export interface Told { problem?: Say; problems?: Say[]; note?: Say; minutes?: number }
type Fields = Record<string, string | undefined>;

const TOKEN = /^[A-Za-z0-9_-]{43}$/; // 32 random bytes
const TEN_MINUTES = 10 * 60_000;
const NO_KEYS = { projection: { mfa: 0 } } as const;

/** The same rules today's app stores addresses by, or people with dots in a Gmail address could not sign in any more. */
const readEmail = (value = ""): { email: string; problem?: Say } => {
  const typed = value.trim();
  if (!typed) return { email: "", problem: "emailMissing" };
  if (typed.length > 254 || !isEmail(typed)) return { email: "", problem: "emailWrong" };
  return { email: normalizeEmail(typed) || typed.toLowerCase() };
};
/** Slips that have bounced here before. Nobody has a mailbox there, and every bounce makes the others less welcome. */
const SLIPS = new Set([
  ..."gamil gmial gmai gmal gmali gmeil gmaill gmaiil gnail gmil gmailc hotmial hotmal hotmil yaho yahooo outlok outloo iclod icoud".split(" ").map((name) => `${name}.com`),
  ...["gmail", "hotmail", "yahoo", "outlook", "icloud"].flatMap((name) => ["con", "cm", "om", "comm", "vom"].map((end) => `${name}.${end}`)), "gmail.co",
]);
const isSlip = (email: string) => SLIPS.has(email.split("@").at(-1)!);
const problems = (...found: (Say | null | undefined)[]) => found.filter((p): p is Say => !!p);

/** One link per account at a time, stored only as a hash, valid for ten minutes (the collection's own expiry) and used once. A link that a person passes on by hand gets `minutesMore`. */
export const issueLink = async (user: ObjectId, minutesMore = 0) => {
  const token = randomToken();
  const otps = await c("otps");
  await otps.deleteMany({ otpUser: user });
  await otps.insertOne({ otp: sha256Hex(token), otpUser: user, createdAt: new Date(Date.now() + minutesMore * 60_000), __v: 0 });
  return token;
};
const liveLink = async (user: ObjectId) => (await c("otps")).findOne({ otpUser: user, createdAt: { $gt: new Date(Date.now() - TEN_MINUTES) } });
const matches = (row: Record<string, unknown> | null, token: string) => TOKEN.test(token) && safeEqual(String(row?.otp ?? ""), sha256Hex(token));

export const signup = async (ctx: Ctx, fields: Fields): Promise<Told> => {
  if (!(await settings()).signupsOpen) return { problem: "signupsClosed" };
  const userName = (fields.userName ?? "").trim();
  const { email, problem } = readEmail(fields.email);
  const password = fields.password ?? "";
  const wrong = problems(!userName ? "nameMissing" : userName.length < 3 ? "nameShort" : userName.length > 30 ? "nameLong" : null, problem ?? (email.length > 100 ? "emailWrong" : isSlip(email) ? "emailSlip" : null), passwordProblem(password, { email, userName }));
  if (wrong.length) return { problems: wrong };
  if (await throttle("signup-ip", ctx.ip, 60, 60 * 60_000)) return { problem: "signupBusy" };
  if (!(await isHuman(fields.human, ctx.ip))) return { problem: "notHuman" };

  const users = await c("users");
  if (await users.findOne({ email }, { projection: { _id: 1 } })) return { problem: "emailTaken" };
  const hash = await hashPassword(password);
  const now = new Date();
  let id: ObjectId | null = null;
  for (let attempt = 0; attempt < 8 && !id; attempt++) {
    try {
      const row = { _id: new ObjectId(), userName, email, password: hash, courses: [], verified: false, admin: false, sessionLimitExempt: false, userId: randomInt(100_000, 1_000_000), lang: ctx.lang, createdAt: now, updatedAt: now, __v: 0 };
      await users.insertOne(row);
      id = row._id;
    } catch (error) {
      if (!isDuplicate(error)) throw error;
      if ((error as { keyPattern?: object }).keyPattern && "email" in (error as { keyPattern: object }).keyPattern) return { problem: "emailTaken" };
    }
  }
  if (!id) throw new Error("no free student number was found");
  log.info("auth.signup", { user: String(id) });
  try {
    await verifyMail(ctx.lang, email, String(id), await issueLink(id));
  } catch (err) {
    log.error("mail.verify_failed", { err });
    await Promise.all([users.deleteOne({ _id: id, verified: false }), (await c("otps")).deleteMany({ otpUser: id })]);
    return { problem: "verifyMailFailed" };
  }
  return { note: "signedUp" };
};

export const verify = async (_: Ctx, id: string, token: string): Promise<Told & { again?: string }> => {
  if (!isId(id)) return { problem: "verifyNobody" };
  const users = await c("users");
  const user = await users.findOne({ _id: oid(id) }, { projection: { verified: 1 } });
  if (!user) return { problem: "verifyNobody" };
  if (user.verified) return { problem: "verifiedAlready" };
  const link = await liveLink(user._id);
  if (!link) return { problem: "verifyExpired", again: id };
  if (!matches(link, token)) return { problem: "verifyWrong", again: id };
  if (!(await (await c("otps")).findOneAndDelete({ _id: link._id, otp: link.otp }))) return { problem: "verifyWrong", again: id };
  await users.updateOne({ _id: user._id }, { $set: { verified: true, updatedAt: new Date() } });
  log.info("auth.email_verified", { user: id });
  return { note: "verified" };
};

export const verifyAgain = async (ctx: Ctx, id: string): Promise<Told> => {
  const user = isId(id) ? await (await c("users")).findOne({ _id: oid(id) }, { projection: { verified: 1, email: 1, lang: 1 } }) : null;
  if (!user) return { problem: "nobody" };
  if (user.verified) return { problem: "verifiedAlready" };
  const wait = await throttle("verify-mail", id, 3, TEN_MINUTES);
  if (wait) return { problem: "mailsRecently", minutes: minutes(wait) };
  try {
    await verifyMail(ctx.lang, user.email, id, await issueLink(user._id));
  } catch (err) {
    log.error("mail.verify_failed", { err });
    return { problem: "verifyMailFailed" };
  }
  return { note: "verifySent" };
};

export interface SignedIn { token: string; device: string }
/** `half` stands for "the password was right": it is good for five minutes and for the code step only. */
const halfFor = (user: ObjectId) => { const until = Date.now() + 5 * 60_000; const body = `${user}.${until}`; return `${body}.${sign("mfa-step", body)}`; };
const readHalf = (half: string) => {
  const [id, until, signature] = half.split(".");
  return isId(id) && Number(until) > Date.now() && signature && safeEqual(signature, sign("mfa-step", `${id}.${until}`)) ? oid(id) : null;
};

const enter = async (ctx: Ctx, user: User): Promise<Told & Partial<SignedIn>> => {
  const device = ctx.device || randomUUID();
  const superAdmin = isSuper(user);
  if (!superAdmin && (await isBlocked(ctx.ip, device))) return { problem: "blocked" };
  if (superAdmin && !user.admin) await (await c("users")).updateOne({ _id: user._id }, { $set: { admin: true } });
  const admin = !!user.admin || superAdmin;
  const sessionId = await openSession(user, ctx, device);
  background("signedIn", () => activity.signedIn(user._id, ctx));
  log.info("auth.login", { user: String(user._id), admin });
  return { token: signToken({ data: user.email, admin, sessionId }), device };
};

export const login = async (ctx: Ctx, fields: Fields): Promise<Told & Partial<SignedIn> & { half?: string }> => {
  const { email, problem } = readEmail(fields.email);
  const password = fields.password ?? "";
  const wrong = problems(problem, !password ? "passwordMissing" : password.length > 128 ? "passwordLong" : null);
  if (wrong.length) return { problems: wrong };

  const { loginMaxFailures, loginLockMinutes } = await settings();
  const key = `${ctx.ip}|${email}`;
  const locked = await lockedFor("login-fail", key, loginMaxFailures);
  if (locked) return { problem: "loginLocked", minutes: minutes(locked) };
  const user = await (await c("users")).findOne({ email });
  const right = user ? await checkPassword(password, user.password) : (await pretendToCheck(password), false);
  if (!user || !right) {
    await hit("login-fail", key, loginLockMinutes * 60_000);
    log.info("auth.login_failed", { user: user ? String(user._id) : undefined });
    return { problem: "loginWrong" };
  }
  if (!user.verified) return { problem: "notVerified" };
  await forget("login-fail", key);
  if (user.deactivatedAt) return { problem: "stopped" };
  if (adminNeedsCode(user)) return { half: halfFor(user._id) };
  return enter(ctx, user);
};
export const loginCode = async (ctx: Ctx, half: string, code: string): Promise<Told & Partial<SignedIn> & { startOver?: boolean }> => {
  const id = readHalf(half);
  if (!id) return { problem: "codeExpired", startOver: true };
  if (await throttle("mfa-code", String(id), 6, 15 * 60_000)) return { problem: "codeLocked", startOver: true };
  const user = await (await c("users")).findOne({ _id: id });
  if (!user || user.deactivatedAt) return { problem: "codeExpired", startOver: true };
  if (!(await checkCode(user, code))) return { problem: "codeWrong" };
  await forget("mfa-code", String(id));
  return enter(ctx, user);
};

export const forgot = async (ctx: Ctx, fields: Fields): Promise<Told> => {
  const { email, problem } = readEmail(fields.email);
  if (problem) return { problems: [problem] };
  if (!(await isHuman(fields.human, ctx.ip))) return { problem: "notHuman" };
  // The same answer in every case, so nobody can find out who has an account.
  if (!(await throttle("reset-mail", email, 3, TEN_MINUTES))) {
    const user = await (await c("users")).findOne({ email, verified: true }, NO_KEYS);
    if (user) {
      const token = await issueLink(user._id);
      log.info("auth.reset_requested", { user: String(user._id) });
      background("resetMail", () => resetMail(ctx.lang, user.email, user._id, token));
    }
  }
  return { note: "resetSent" };
};

const resetTarget = async (address: string, token: string): Promise<{ user?: User; link?: { _id: unknown; otp: string }; problem?: Say }> => {
  const email = address.toLowerCase();
  const user = await (await c("users")).findOne({ email }, NO_KEYS);
  if (!user) return { problem: "resetWrong" };
  const link = await liveLink(user._id);
  if (!link) return { problem: "resetExpired" };
  return matches(link, token) ? { user, link: link as never } : { problem: "resetWrong" };
};
export const resetCheck = async (_: Ctx, address: string, token: string): Promise<Told> => ({ problem: (await resetTarget(address, token)).problem });
export const reset = async (ctx: Ctx, address: string, token: string, fields: Fields): Promise<Told & { done?: boolean }> => {
  const wait = await throttle("reset-submit", `${ctx.ip}|${address.toLowerCase()}`, 10, TEN_MINUTES);
  if (wait) return { problem: "triesMany", minutes: minutes(wait) };
  const { user, link, problem } = await resetTarget(address, token);
  if (!user || !link) return { problem };
  const password = fields.password ?? "";
  const wrong = passwordProblem(password, user);
  if (wrong) return { problems: [wrong] };
  if (!(await (await c("otps")).findOneAndDelete({ _id: link._id as never, otp: link.otp }))) return { problem: "resetWrong" };
  const hash = await hashPassword(password);
  await (await c("users")).updateOne({ _id: user._id }, { $set: { password: hash, updatedAt: new Date() } });
  await revokeAll(user._id);
  log.info("auth.password_reset", { user: String(user._id) });
  background("changedMail", () => passwordChangedMail(ctx.lang, user.email, user._id));
  return { note: "resetDone", done: true };
};

export const changePassword = async (ctx: Ctx, fields: Fields): Promise<Told & { done?: boolean }> => {
  const me = await must(ctx);
  const old = fields.oldPassword ?? "";
  const next = fields.newPassword ?? "";
  const wrong = problems(!old ? "oldPasswordMissing" : null, passwordProblem(next, me));
  if (wrong.length) return { problems: wrong };
  const wait = await throttle("change-password", me.id, 10, 15 * 60_000);
  if (wait) return { problem: "triesMany", minutes: minutes(wait) };
  const users = await c("users");
  const row = await users.findOne({ _id: me._id }, { projection: { password: 1 } });
  if (!row || !(await checkPassword(old, row.password))) return { problem: "oldPasswordWrong" };
  if (old === next) return { problem: "passwordSame" };
  const hash = await hashPassword(next);
  await users.updateOne({ _id: me._id }, { $set: { password: hash, updatedAt: new Date() } });
  await revokeAll(me._id, me.sessionId);
  log.info("auth.password_changed", { user: me.id });
  background("changedMail", () => passwordChangedMail(ctx.lang, me.email, me._id));
  return { note: "passwordChanged", done: true };
};

export const logout = async (ctx: Ctx) => {
  const claims = readToken(ctx.token);
  if (!claims) return;
  await revoke(claims.sessionId);
  await forgetDevice(claims.sessionId);
  log.info("auth.logout");
};
/** For pages only a visitor needs, such as sign-in. */
export const signedIn = async (ctx: Ctx) => !!(await identify(ctx));
export const signupState = async () => { const [{ signupsOpen }, notes] = await Promise.all([settings(), privacy()]); return { open: signupsOpen, privacy: !!(notes.ar || notes.en) }; };

/** Asked again before anything that cannot be undone. */
export const confirm = async (ctx: Ctx, email: string, password: string): Promise<Told | null> => {
  const locked = await lockedFor("confirm-fail", email, 5);
  if (locked) return { problem: "triesMany", minutes: minutes(locked) };
  const user = await (await c("users")).findOne({ email }, { projection: { password: 1 } });
  if (!password || !user || !(await checkPassword(password, user.password))) {
    await hit("confirm-fail", email, 15 * 60_000);
    return { problem: "confirmWrong" };
  }
  await forget("confirm-fail", email);
  return null;
};
export const setLanguage = async (ctx: Ctx, lang: "ar" | "en") => {
  const me = await identify(ctx);
  if (me) await (await c("users")).updateOne({ _id: me._id }, { $set: { lang } });
};
