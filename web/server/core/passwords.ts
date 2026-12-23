import bcrypt from "bcryptjs";
import { COMMON } from "./common-passwords";
import { env } from "./env";
import { randomToken } from "./tokens";

/** Hashing is slow on purpose. On Workers it runs in an object of its own (see host/worker.ts), so it never holds up anything else. */
export interface Hasher { hash(password: string, rounds: number): Promise<string>; compare(password: string, hash: string): Promise<boolean> }
let hasher: Hasher = { hash: (p, r) => bcrypt.hash(p, r), compare: (p, h) => bcrypt.compare(p, h) };
export const useHasher = (other: Hasher) => { hasher = other; };

export const hashPassword = (password: string) => hasher.hash(password, env().bcryptRounds);

/** Older versions of the app trimmed passwords before hashing them, so a trimmed copy is tried as well. */
export const checkPassword = async (password: string, hash: string) => {
  if (password.length > 128) return false;
  if (await hasher.compare(password, hash)) return true;
  const trimmed = password.trim();
  return trimmed !== password && hasher.compare(trimmed, hash);
};
/** Takes as long as a real check, so the answer's timing does not tell whether an account exists. */
let dummy: Promise<string> | null = null;
export const pretendToCheck = async (password: string) => { await hasher.compare(password, await (dummy ??= hasher.hash(randomToken(16), env().bcryptRounds))); };

export const passwordProblem = (password: string, { email = "", userName = "" }) => {
  if (!password) return "passwordMissing" as const;
  if (password.length < 8) return "passwordShort" as const;
  if (password.length > 128) return "passwordLong" as const;
  const lower = password.toLowerCase();
  if (COMMON.has(lower)) return "passwordCommon" as const;
  const words = [email.split("@")[0]!, userName].map((w) => w.toLowerCase()).filter((w) => w.length >= 4);
  return words.some((w) => lower.includes(w)) ? ("passwordPersonal" as const) : null;
};
