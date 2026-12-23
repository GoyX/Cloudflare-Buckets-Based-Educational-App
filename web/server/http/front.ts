/**
 * The door of the app, the same on both hosts. It answers everything that is not a page (video, files, covers,
 * beacons, push) and passes pages on to Next.js with a fresh nonce. Pages and actions still check access themselves.
 */
import { randomBytes } from "node:crypto";
import { ask } from "../ask";
import { log } from "../core/log";
import { pushPublicKey } from "../core/push";
import { COOKIE, WEEK } from "../core/tokens";
import { env } from "../core/env";
import { contextOf, cookie, empty, json } from "./context";
import { documents } from "./documents";
import { flooded, isSameSite, securityHeaders } from "./security";
import { StorageError, openObject, storageAnswers } from "./storage";
import { stream } from "./stream";
import { serviceWorker } from "./service-worker";
import type { Ctx } from "../core/session";

export type Next = { page: { request: Record<string, string>; response: Record<string, string> } } | { response: Response };

const COVER = /^\/uploads\/([a-f0-9]{32}(-480)?\.(webp|jpe?g|png|gif))$/i;
const cover = async (name: string) => {
  try {
    if (/\.webp$/.test(name)) return new Response((await openObject(`thumbs/${name}`)).body, { headers: { "content-type": "image/webp", "cache-control": "public, max-age=31536000, immutable" } });
  } catch (error) {
    if (!(error instanceof StorageError && error.status === 404)) return empty(502, { "retry-after": "2" });
  }
  // A cover that no longer exists: the built-in one instead of a broken picture.
  return new Response(null, { status: 302, headers: { location: "/images/course-cover.svg", "cache-control": "public, max-age=300" } });
};

const METRICS: Record<string, number> = { LCP: 60_000, FCP: 60_000, TTFB: 60_000, INP: 60_000, NAV: 60_000, VIDEO: 120_000, CLS: 10 };
/** An address without anything that could point to a person or open something. */
export const metricPath = (path: unknown) => {
  if (typeof path !== "string" || !/^\/[A-Za-z0-9/_.:-]{0,100}$/.test(path)) return "other";
  const parts = path.split("/");
  if (/^(reset-password|verify)$/.test(parts[1] ?? "") && parts.length > 2) return `/${parts[1]}/:token`;
  return parts.map((p) => (/^[0-9a-f]{24}$/i.test(p) || /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(p) ? ":id" : /^\d+$/.test(p) ? ":n" : /^[A-Za-z0-9_-]{32,}$/.test(p) ? ":token" : p)).join("/");
};
const readJson = async (request: Request, max: number): Promise<Record<string, unknown> | null> => {
  const body = await request.text();
  if (body.length > max) return null;
  try { const parsed = JSON.parse(body); return parsed && typeof parsed === "object" ? parsed : null; } catch { return null; }
};
const vitals = async (request: Request) => {
  const body = await readJson(request, 2000);
  const values = body && (typeof body.name === "string" ? { [body.name]: body.value } : (body.values as Record<string, unknown>));
  const good = Object.entries(values ?? {}).filter(([name, v]) => METRICS[name] !== undefined && typeof v === "number" && v >= 0 && v <= METRICS[name]!);
  if (!good.length) return empty(400);
  log.info("web_vitals", { path: metricPath(body!.path), ...Object.fromEntries(good.map(([k, v]) => [k, Math.round((v as number) * 1000) / 1000])) });
  return empty(204);
};
const cspReport = async (request: Request) => {
  const report = ((await readJson(request, 8000))?.["csp-report"] ?? {}) as Record<string, unknown>;
  const clip = (v: unknown) => (typeof v === "string" ? v.slice(0, 200) : undefined);
  log.warn("csp.violation", { directive: clip(report["violated-directive"]), blocked: clip(report["blocked-uri"])?.split("?")[0], page: metricPath(URL.canParse(String(report["document-uri"])) ? new URL(String(report["document-uri"])).pathname : "") });
  return empty(204);
};

const failed = () => json({ error: "unavailable" }, 503, { "retry-after": "2" });
const signedOut = (ctx: Ctx, reason: string) => json({ error: "signed_out", reason }, 401, ctx.token && reason === "revoked" ? { "set-cookie": cookie(COOKIE, "", 0, "/", env().production) } : {});
/** JSON endpoints of the signed-in app. */
const api: Record<string, (request: Request, ctx: Ctx) => Promise<Response>> = {
  "GET /notifications/unread-count": async (_, ctx) => {
    const answer = await ask("pulse", ctx);
    if (!("value" in answer)) return failed();
    if (!answer.value) return signedOut(ctx, ctx.token ? "revoked" : "anonymous");
    const { unread, token } = answer.value;
    return json({ count: unread }, 200, token ? { "set-cookie": cookie(COOKIE, token, WEEK, "/", env().production) } : {});
  },
  // Public by design: it only lets a browser recognise messages from this server.
  "GET /notifications/key": async () => json({ key: pushPublicKey() }),
  "POST /analytics/watch": async (request, ctx) => {
    const body = await readJson(request, 20_000);
    if (!body) return empty(400);
    const answer = await ask("watchReport", ctx, body);
    return "value" in answer ? (answer.value === 401 ? signedOut(ctx, ctx.token ? "revoked" : "anonymous") : empty(answer.value)) : failed();
  },
  "GET /search/index": async (request, ctx) => {
    const answer = await ask("searchIndex", ctx, new URL(request.url).searchParams.get("v") ?? "");
    return "value" in answer ? (answer.value === "same" ? empty(204) : json(answer.value)) : failed();
  },
  "POST /search/miss": async (request, ctx) => { const q = (await readJson(request, 500))?.q; if (typeof q === "string") await ask("searchMiss", ctx, q); return empty(204); },
  "POST /notifications/subscribe": async (request, ctx) => {
    const answer = await ask("subscribe", ctx, ((await readJson(request, 8000))?.subscription ?? {}) as object);
    if ("refused" in answer) return signedOut(ctx, ctx.token ? "revoked" : "anonymous");
    return "value" in answer ? (answer.value ? json({ ok: true }) : json({ error: "unsupported" }, 400)) : failed();
  },
  "POST /notifications/unsubscribe": async (request, ctx) => {
    const answer = await ask("unsubscribe", ctx, (await readJson(request, 8000))?.endpoint);
    if ("refused" in answer) return signedOut(ctx, ctx.token ? "revoked" : "anonymous");
    return "value" in answer ? json({ ok: true }) : failed();
  },
};
const PER_MINUTE: Record<string, number> = { "/notifications/unread-count": 120, "/analytics/watch": 60, "/notifications/subscribe": 30, "/notifications/unsubscribe": 30 };

const OUR_FILES = /^\/(fonts|icons|images|player)\/|^\/(manifest\.json|robots\.txt|sitemap\.xml)$/;

const answer = async (request: Request, path: string, ctx: Ctx): Promise<Response | null> => {
  const read = request.method === "GET" || request.method === "HEAD";
  if (path === "/healthz") {
    if (!read) return empty(405);
    const [r2, database] = await Promise.all([storageAnswers(), ask("signupState", ctx).then((a) => "value" in a)]);
    return json({ success: database ? "true" : "false", r2: r2 ? "ok" : "unreachable" }, database ? 200 : 503);
  }
  if (path === "/sw.js" && read) return new Response(serviceWorker(), { headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-cache" } });
  const image = COVER.exec(path);
  if (image && read) return cover(image[1]!);
  if (path.startsWith("/uploads/")) return empty(404);
  if (path.startsWith("/stream/")) return read ? stream(request, path, ctx) : empty(405);
  if (path.startsWith("/documents/")) return read ? documents(request, path, ctx) : empty(405);
  if (request.method === "POST" && (path === "/api/vitals" || path === "/csp-report")) {
    if (flooded("beacon", ctx.ip, 60)) return empty(429);
    return path === "/csp-report" ? cspReport(request) : vitals(request);
  }
  const wait = flooded("all", ctx.ip, 600);
  if (wait) return json({ error: "too_many_requests" }, 429, { "retry-after": String(wait) });
  const endpoint = Object.hasOwn(api, `${request.method} ${path}`) ? api[`${request.method} ${path}`] : undefined;
  // "/wp-login.php", "/.env": scanners ask for files all day. They get a bare "no", not a drawn page.
  if (!endpoint) return read && /\.[a-z0-9]{2,5}$/i.test(path) && !OUR_FILES.test(path) ? empty(404) : null;
  const busy = flooded(path, ctx.token ?? ctx.ip, PER_MINUTE[path] ?? 60);
  return busy ? json({ error: "too_many_requests" }, 429, { "retry-after": String(busy) }) : endpoint(request, ctx);
};

export const front = async (request: Request, ip: string, development = false): Promise<Next> => {
  const path = new URL(request.url).pathname;
  const ctx = contextOf(request, ip);
  if (!["GET", "HEAD", "OPTIONS"].includes(request.method) && !isSameSite(request)) {
    log.info("csrf.rejected", { path: metricPath(path) });
    return { response: withHeaders(json({ error: "cross_site" }, 403), path) };
  }
  const own = await answer(request, path, ctx).catch((err) => { log.error("http.failed", { path: metricPath(path), err }); return empty(500); });
  if (own) return { response: withHeaders(own, path) };
  const nonce = randomBytes(16).toString("base64");
  const headers = securityHeaders(path, nonce, development);
  return { page: { request: { "content-security-policy": headers["content-security-policy"]!, "x-ohs-ip": ip, "x-ohs-path": path, "x-ohs-nonce": nonce, "x-ohs-visit": request.headers.has("rsc") ? "inside" : "new" }, response: headers } };
};
const withHeaders = (response: Response, path: string) => { for (const [name, value] of Object.entries(securityHeaders(path, null))) if (!response.headers.has(name)) response.headers.set(name, value); return response; };
