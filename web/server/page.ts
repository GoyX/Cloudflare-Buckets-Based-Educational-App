import "server-only";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import type { Splash } from "@/splash/look";
import { text } from "@/text";
import { type Value, ask } from "./ask";
import type { Core, Name } from "./core";
import type { Ctx } from "./core/session";
import { COOKIE, DEVICE_COOKIE, WEEK, readToken } from "./core/tokens";
import { env } from "./core/env";

/** Who is asking, as the front door wrote it down. The address cannot be sent by the visitor: the door removes such headers. */
export const context = cache(async (): Promise<Ctx> => {
  const [head, jar] = await Promise.all([headers(), cookies()]);
  return { token: jar.get(COOKIE)?.value, device: jar.get(DEVICE_COOKIE)?.value, ip: head.get("x-ohs-ip") ?? "", ua: head.get("user-agent") ?? "", lang: jar.get("lang")?.value === "en" ? "en" : "ar" };
});
export const words = cache(async () => { const { lang } = await context(); return { lang, t: text(lang) }; });
/** The super admin's own icon for the site and the splash screen. What is drawn around a page never waits long for them, nor fails without them. */
export const around = cache(async (): Promise<{ icon: string | null; splash: Splash | null }> => {
  const late = new Promise<null>((resolve) => setTimeout(resolve, 1000, null));
  const answer = await Promise.race([ask("appearance", await context()), late]);
  return answer && "value" in answer ? answer.value : { icon: null, splash: null };
});
export const siteIcon = async () => (await around()).icon;
/** For drawing the menu only. It grants nothing: each page and action asks the core, which looks in the database. */
export const looks = cache(async () => { const claims = readToken((await context()).token); return { signedIn: !!claims, admin: claims?.admin === true }; });

type Rest<F> = F extends (ctx: never, ...rest: infer R) => unknown ? R : [];
export class Unavailable extends Error { constructor() { super("The service could not answer"); this.name = "Unavailable"; } }
/** Asks the core for a page or a form. Someone who may not see it is sent away; a failure is a failure, never "not found". */
export const get = async <N extends Name>(name: N, ...args: Rest<Core[N]>): Promise<Value<N>> => {
  const answer = await ask(name, await context(), ...args);
  if ("value" in answer) return answer.value;
  if ("refused" in answer) redirect({ signin: "/login", revoked: "/login", student: "/", super: "/dashboard" }[answer.refused]);
  throw new Unavailable();
};

const base = { httpOnly: true, sameSite: "lax", path: "/" } as const;
export const keepSession = async (token: string, device: string) => {
  const jar = await cookies();
  const secure = env().production;
  jar.set(COOKIE, token, { ...base, secure, maxAge: WEEK });
  jar.set(DEVICE_COOKIE, device, { ...base, secure, maxAge: 400 * 86_400 });
};
export const dropSession = async () => { (await cookies()).delete(COOKIE); };
export const keepLanguage = async (lang: "ar" | "en") => { (await cookies()).set("lang", lang, { ...base, secure: env().production, maxAge: 400 * 86_400 }); };

/** The light or dark colours someone chose for this device; without a choice the app follows the device. */
export type Look = "light" | "dark" | "device";
export const look = cache(async (): Promise<Look> => { const kept = (await cookies()).get("theme")?.value; return kept === "light" || kept === "dark" ? kept : "device"; });
export const keepTheme = async (theme: Look) => { const jar = await cookies(); if (theme === "device") jar.delete("theme"); else jar.set("theme", theme, { ...base, secure: env().production, maxAge: 400 * 86_400 }); };

/**
 * For the layout above a `loading.tsx`. A page opened by its address must answer with the right code ("404", or a
 * redirect to sign-in), which has to be known before the first byte. Moving inside the app shows the skeleton
 * at once instead. Either way the page itself asks again: this only decides what is sent first.
 */
export const first = async (check: () => Promise<unknown>) => { if ((await headers()).get("x-ohs-visit") !== "inside") await check(); };
