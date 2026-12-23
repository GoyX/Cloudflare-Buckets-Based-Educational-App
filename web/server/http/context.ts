import type { Ctx } from "../core/session";
import { COOKIE, DEVICE_COOKIE } from "../core/tokens";

export const cookiesOf = (header: string | null | undefined) => {
  const out: Record<string, string> = {};
  for (const part of (header ?? "").split(";")) {
    const at = part.indexOf("=");
    const name = part.slice(0, at).trim();
    if (at > 0 && !Object.hasOwn(out, name)) { try { out[name] = decodeURIComponent(part.slice(at + 1).trim()); } catch { /* not ours */ } }
  }
  return out;
};
export const contextOf = (request: Request, ip: string): Ctx => {
  const cookies = cookiesOf(request.headers.get("cookie"));
  return { token: cookies[COOKIE], device: cookies[DEVICE_COOKIE], ip, ua: request.headers.get("user-agent") ?? "", lang: cookies.lang === "en" ? "en" : "ar" };
};
export const cookie = (name: string, value: string, seconds: number, path = "/", secure = true) => `${name}=${encodeURIComponent(value)}; Path=${path}; Max-Age=${seconds}; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
export const PRIVATE = { "cache-control": "no-store, private" };
export const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => Response.json(body, { status, headers: { ...PRIVATE, ...headers } });
export const empty = (status: number, headers: Record<string, string> = {}) => new Response(null, { status, headers: { ...PRIVATE, ...headers } });
