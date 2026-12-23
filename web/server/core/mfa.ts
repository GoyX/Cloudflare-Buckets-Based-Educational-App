/**
 * The second step for admins: the six digits of an authenticator app (RFC 6238), or one of ten one-time codes.
 * The secret is stored encrypted, so a copy of the database alone is not enough to make codes.
 */
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import { type User, c } from "./db";
import { env } from "./env";
import { type Me, isAdmin } from "./session";
import { safeEqual, sha256Hex, sign } from "./tokens";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const base32 = (bytes: Buffer) => { let bits = ""; for (const b of bytes) bits += b.toString(2).padStart(8, "0"); return bits.match(/.{1,5}/g)!.map((b) => ALPHABET[Number.parseInt(b.padEnd(5, "0"), 2)]).join(""); };
const sealKey = () => createHmac("sha256", env().privateKey).update("mfa-secret").digest();
const seal = (value: Buffer) => { const iv = randomBytes(12); const cipher = createCipheriv("aes-256-gcm", sealKey(), iv); const body = Buffer.concat([cipher.update(value), cipher.final()]); return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url"); };
const unseal = (value: string) => { const all = Buffer.from(value, "base64url"); const open = createDecipheriv("aes-256-gcm", sealKey(), all.subarray(0, 12)); open.setAuthTag(all.subarray(12, 28)); return Buffer.concat([open.update(all.subarray(28)), open.final()]); };

export const codeAt = (secret: Buffer, step: number) => {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac("sha1", secret).update(counter).digest();
  const at = mac[19]! & 15;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, "0");
};
const now = () => Math.floor(Date.now() / 30_000);
/** One step early or late is accepted, for clocks that are a little off. */
const stepOf = (secret: Buffer, code: string) => [0, -1, 1].map((d) => now() + d).find((step) => safeEqual(codeAt(secret, step), code)) ?? null;

export const adminNeedsCode = (user: User) => !!user.mfa?.on && isAdmin(user);
export const checkCode = async (user: User, typed: string) => {
  if (!user.mfa) return false;
  const users = await c("users");
  const code = typed.replace(/[\s-]/g, "").toLowerCase();
  if (/^\d{6}$/.test(code)) {
    const step = stepOf(unseal(user.mfa.secret), code);
    if (step === null) return false;
    // Each code works once, also when two requests bring it at the same moment.
    const used = await users.updateOne({ _id: user._id, $or: [{ "mfa.lastStep": { $lt: step } }, { "mfa.lastStep": { $exists: false } }] }, { $set: { "mfa.lastStep": step } });
    return used.modifiedCount === 1;
  }
  const spent = await users.updateOne({ _id: user._id, "mfa.codes": sha256Hex(code) }, { $pull: { "mfa.codes": sha256Hex(code) } });
  return spent.modifiedCount === 1;
};

export const mfaState = async (me: Me) => { const user = await (await c("users")).findOne({ _id: me._id }, { projection: { mfa: 1 } }); return { on: !!user?.mfa?.on, codesLeft: user?.mfa?.codes.length ?? 0 }; };
/** The secret travels to the page and back signed, and is stored only once a first code has proved that it works. */
export const mfaBegin = (me: Me) => {
  const secret = randomBytes(20);
  const key = base32(secret);
  const sealed = seal(secret);
  return { key, sealed: `${sealed}.${sign("mfa-setup", `${me.id}.${sealed}`)}`, link: `otpauth://totp/OHS%20Academy:${encodeURIComponent(me.userName)}?secret=${key}&issuer=OHS%20Academy` };
};
export const mfaFinish = async (me: Me, setup: string, code: string) => {
  const [sealed = "", signature = ""] = setup.split(".");
  if (!safeEqual(signature, sign("mfa-setup", `${me.id}.${sealed}`))) return null;
  const step = stepOf(unseal(sealed), code.replace(/\s/g, ""));
  if (step === null) return null;
  const codes = Array.from({ length: 10 }, () => randomBytes(5).toString("hex"));
  await (await c("users")).updateOne({ _id: me._id }, { $set: { mfa: { secret: sealed, on: true, codes: codes.map(sha256Hex), lastStep: step } } });
  return codes.map((code) => `${code.slice(0, 5)}-${code.slice(5)}`);
};
export const mfaOff = async (me: Me) => { await (await c("users")).updateOne({ _id: me._id }, { $unset: { mfa: 1 } }); };
