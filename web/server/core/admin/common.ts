/** What the admin functions share. Every one of them starts with mustAdmin or mustSuper. */
import type { AdminSay } from "@/text/admin";
import { confirm } from "../account";
import { type User, c } from "../db";
import type { Ctx, Me } from "../session";

/** A sentence for the admin: its key, and what goes into its gaps. */
export type Said = [key: AdminSay, values?: Record<string, string | number>];
export interface Did { problems?: Said[]; note?: AdminSay; redirect?: string }
export const no = (key: AdminSay, values?: Record<string, string | number>): Did => ({ problems: [[key, values]] });

/** The password again, before anything that cannot be undone. */
export const again = async (ctx: Ctx, me: Me, password: string): Promise<Did | null> => {
  const wrong = await confirm(ctx, me.email, password);
  return wrong && no(wrong.problem === "triesMany" ? "triesMany" : "confirmWrong", { minutes: wrong.minutes ?? 0 });
};
export const byNumber = async (number: unknown) => {
  const n = typeof number === "string" && /^\d{1,9}$/.test(number) ? Number(number) : number;
  return Number.isInteger(n) ? ((await (await c("users")).findOne({ userId: n as number }, { projection: { password: 0, mfa: 0 } })) as User | null) : null;
};
export const PAGE = 50;
export const pageOf = (value: unknown) => Math.min(1000, Math.max(1, Math.floor(Number(value)) || 1));
/** Typed words as a pattern that means exactly those characters. */
export const literally = (value: string) => new RegExp(value.trim().slice(0, 80).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
