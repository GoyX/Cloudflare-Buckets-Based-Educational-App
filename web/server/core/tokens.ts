import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { env } from "./env";

export { randomInt };
export const sha256Hex = (value: string) => createHash("sha256").update(value).digest("hex");
export const randomHex = (bytes: number) => randomBytes(bytes).toString("hex");
export const randomToken = (bytes = 32) => randomBytes(bytes).toString("base64url");
export const safeEqual = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};
/** A signature for one purpose only, so a value signed for one use is worthless for another. */
export const sign = (purpose: string, value: string) => createHmac("sha256", env().privateKey).update(`${purpose}\n${value}`).digest("base64url");

/**
 * The sign-in cookie: a JWT signed with HS256, exactly as today's app writes and reads it, so nobody is
 * signed out by the move. Only this one algorithm is ever accepted.
 */
export interface Claims { data: string; admin: boolean; sessionId: string; iat: number; exp: number }
export const COOKIE = "toJtkn";
export const DEVICE_COOKIE = "deviceId";
export const WEEK = 7 * 24 * 60 * 60;
const HEADER = Buffer.from('{"alg":"HS256","typ":"JWT"}').toString("base64url");
const mac = (body: string) => createHmac("sha256", env().privateKey).update(body).digest("base64url");

export const signToken = (claims: Pick<Claims, "data" | "admin" | "sessionId">) => {
  const iat = Math.floor(Date.now() / 1000);
  const body = `${HEADER}.${Buffer.from(JSON.stringify({ data: claims.data, admin: claims.admin, sessionId: claims.sessionId, iat, exp: iat + WEEK })).toString("base64url")}`;
  return `${body}.${mac(body)}`;
};
export const readToken = (token: string | undefined): Claims | null => {
  if (!token || token.length > 2000) return null;
  const [header, payload, signature, ...rest] = token.split(".");
  if (!header || !payload || !signature || rest.length || !safeEqual(mac(`${header}.${payload}`), signature)) return null;
  try {
    const { alg } = JSON.parse(Buffer.from(header, "base64url").toString());
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString()) as Claims;
    const valid = alg === "HS256" && typeof claims.data === "string" && typeof claims.sessionId === "string" && claims.exp > Date.now() / 1000;
    return valid ? claims : null;
  } catch {
    return null;
  }
};
