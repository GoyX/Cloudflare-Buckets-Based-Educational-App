/**
 * The door of the app, the same on both hosts. It answers everything that is not a page (video, files, covers,
 * beacons, push) and passes pages on to Next.js with a fresh nonce. Pages and actions still check access themselves.
 */
import { randomBytes } from "node:crypto";
import { adminText } from "@/text/admin";
import { DETOUR_BYTES } from "@/encoder/rules";
import { ask } from "../ask";
import type { Answer } from "../core";
import { log } from "../core/log";
import { mailType } from "../core/campaigns";
import { MAIL_FILE } from "../core/mail-design";
import { NEWS_FILE, newsType } from "../core/news";
import { ICON_FILE, SLIDE_FILE, pictureType } from "../core/public-files";
import { pushPublicKey } from "../core/push";
import manifest from "@/public/manifest.json";
import { APP_ICON } from "@/ui/generated";
import { iconAt } from "@/ui/site-icon";
import { COOKIE, WEEK } from "../core/tokens";
import { env } from "../core/env";
import { contextOf, cookie, empty, json } from "./context";
import { documents } from "./documents";
import { flooded, isSameSite, securityHeaders } from "./security";
import { StorageError, openObject, send as sendObject, storageAnswers } from "./storage";
import { stream } from "./stream";
import { pushOnly, serviceWorker } from "./service-worker";
import type { Ctx } from "../core/session";

export type Next = { page: { request: Record<string, string>; response: Record<string, string> } } | { response: Response };

const COVER = /^\/uploads\/([a-f0-9]{32}(-480)?\.(webp|jpe?g|png|gif))$/i;
const cover = async (name: string) => {
  try {
    if (/\.(webp|jpg)$/.test(name)) return new Response((await openObject(`thumbs/${name}`)).body, { headers: { "content-type": name.endsWith("jpg") ? "image/jpeg" : "image/webp", "cache-control": "public, max-age=31536000, immutable" } });
  } catch (error) {
    if (!(error instanceof StorageError && error.status === 404)) return empty(502, { "retry-after": "2" });
  }
  // A cover that no longer exists: the built-in one instead of a broken picture.
  return new Response(null, { status: 302, headers: { location: "/images/course-cover.svg", "cache-control": "public, max-age=300" } });
};

/** The moving picture of "What's new". Its name is random and never used twice, and there is nothing private in it. */
const newsMedia = async (request: Request, name: string) => {
  const range = /^bytes=\d*-\d*$/.exec(request.headers.get("range") ?? "")?.[0];
  try {
    const file = await openObject(`news/${name}`, { range, signal: request.signal });
    const kept = ["content-length", "content-range", "etag"].flatMap((header) => { const value = file.headers.get(header); return value ? [[header, value] as const] : []; });
    return new Response(file.body, { status: file.status, headers: { ...Object.fromEntries(kept), "content-type": newsType(name), "accept-ranges": "bytes", "cache-control": "public, max-age=31536000, immutable" } });
  } catch (error) {
    return error instanceof StorageError && error.status === 404 ? empty(404) : empty(502, { "retry-after": "2" });
  }
};

/** The site's own icon, the slides and the splash screen's picture: public, chosen by a super admin, under names that are never used twice. */
const picture = async (request: Request, key: string, type: string) => {
  try {
    const file = await openObject(key, { signal: request.signal });
    const size = file.headers.get("content-length");
    return new Response(file.body, { headers: { ...(size ? { "content-length": size } : {}), "content-type": type, "cache-control": "public, max-age=31536000, immutable" } });
  } catch (error) {
    return error instanceof StorageError && error.status === 404 ? empty(404) : empty(502, { "retry-after": "2" });
  }
};
/** The pictures of the splash screen as text, because without a connection there is nowhere to fetch them from. Names are never used twice. */
const inlined = new Map<string, string>();
const inline = async (key: string, type: string) => {
  const kept = inlined.get(key);
  if (kept) return kept;
  const data = `data:${type};base64,${Buffer.from(await (await openObject(key)).arrayBuffer()).toString("base64")}`;
  if (inlined.size > 3) inlined.clear();
  inlined.set(key, data);
  return data;
};
const offlineSplash = async (ctx: Ctx) => {
  const answer = await ask("appearance", ctx);
  if (!("value" in answer)) return null;
  const { icon, splash } = answer.value;
  try {
    const [logo, below] = await Promise.all([icon ? inline(`icon/${icon}-192.png`, "image/png") : APP_ICON, splash.kind === "picture" && splash.picture ? inline(`splash/${splash.picture}`, pictureType(splash.picture)) : null]);
    return { look: splash, logo, below };
  } catch (error) { if (error instanceof StorageError) return null; throw error; }
};
/** The installed app's description with the site's own icon in it. Its `id` stays what it was, or phones would take it for another app. */
const ownManifest = async (ctx: Ctx) => {
  const answer = await ask("appearance", ctx);
  const icon = "value" in answer ? answer.value.icon : null;
  const own = { ...manifest, icons: [["192", "192x192", "any"], ["512", "512x512", "any"], ["maskable", "512x512", "maskable"]].map(([size, sizes, purpose]) => ({ src: iconAt(icon, size as "192"), type: "image/png", sizes, purpose })), shortcuts: manifest.shortcuts.map((x) => ({ ...x, icons: [{ src: iconAt(icon, "192"), sizes: "192x192" }] })) };
  return new Response(JSON.stringify(own), { headers: { "content-type": "application/manifest+json; charset=utf-8", "cache-control": "no-cache" } });
};

/** A picture in a message to many. Mail programs show it inside their own pages, so other sites may load it. */
const mailPicture = async (request: Request, name: string) => {
  try {
    const file = await openObject(`mail/${name}`, { signal: request.signal });
    const size = file.headers.get("content-length");
    return new Response(file.body, { headers: { ...(size ? { "content-length": size } : {}), "content-type": mailType(name), "cache-control": "public, max-age=31536000, immutable", "cross-origin-resource-policy": "cross-origin" } });
  } catch (error) {
    return error instanceof StorageError && error.status === 404 ? empty(404) : empty(502, { "retry-after": "2" });
  }
};
/** What Resend reports about mail it sent for us. The signature is over the exact bytes, so they are passed on as they came. */
const mailNews = async (request: Request, ctx: Ctx) => {
  const body = await request.text();
  if (body.length > 200_000) return empty(413);
  const head = (name: string) => (request.headers.get(`svix-${name}`) ?? request.headers.get(`webhook-${name}`) ?? "").slice(0, 1000);
  const answer = await ask("mailHook", ctx, head("id"), head("timestamp"), head("signature"), body);
  return empty("value" in answer ? answer.value : 503); // "503" makes Resend try again later
};
/** The "unsubscribe" button that mail programs draw themselves (RFC 8058). People who follow the link get a page instead. */
const LEAVE = /^\/mail\/unsubscribe\/([0-9a-f]{24})\/([A-Za-z0-9_-]{43})$/;

const METRICS: Record<string, number> = { LCP: 60_000, FCP: 60_000, TTFB: 60_000, INP: 60_000, NAV: 60_000, VIDEO: 120_000, CLS: 10 };
/** An address without anything that could point to a person or open something. */
export const metricPath = (path: unknown) => {
  if (typeof path !== "string" || !/^\/[A-Za-z0-9/_.:-]{0,100}$/.test(path)) return "other";
  const parts = path.split("/");
  if (/^(reset-password|verify|unsubscribe)$/.test(parts[1] ?? "") && parts.length > 2) return `/${parts[1]}/:token`;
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
    const { unread, news, chats, desk, token } = answer.value;
    return json({ count: unread, ...(chats ? { chats } : {}), ...(desk ? { desk } : {}), ...(news ? { news } : {}) }, 200, token ? { "set-cookie": cookie(COOKIE, token, WEEK, "/", env().production) } : {});
  },
  // Public by design: it only lets a browser recognise messages from this server.
  "GET /notifications/key": async () => json({ key: pushPublicKey() }),
  "POST /analytics/watch": async (request, ctx) => {
    const body = await readJson(request, 20_000);
    if (!body) return empty(400);
    const answer = await ask("watchReport", ctx, body);
    return "value" in answer ? (answer.value === 401 ? signedOut(ctx, ctx.token ? "revoked" : "anonymous") : empty(answer.value)) : failed();
  },
  "POST /lectures/finished": async (request, ctx) => {
    const body = await readJson(request, 40_000);
    if (!body) return empty(400);
    const answer = await ask("setFinished", ctx, body);
    if (!("value" in answer)) return failed();
    const { status, shares } = answer.value;
    return status === 401 ? signedOut(ctx, ctx.token ? "revoked" : "anonymous") : status === 200 ? json({ shares }) : empty(status);
  },
  "GET /search/index": async (request, ctx) => {
    const answer = await ask("searchIndex", ctx, new URL(request.url).searchParams.get("v") ?? "");
    return "value" in answer ? (answer.value === "same" ? empty(204) : json(answer.value)) : failed();
  },
  "GET /search/meaning": async (request, ctx) => { const answer = await ask("searchMeaning", ctx, (new URL(request.url).searchParams.get("q") ?? "").slice(0, 80)); return json("value" in answer ? answer.value : []); },
  "GET /news": async (request, ctx) => {
    const answer = await ask("news", ctx, new URL(request.url).searchParams.get("id") ?? undefined);
    if ("refused" in answer) return signedOut(ctx, ctx.token ? "revoked" : "anonymous");
    return "value" in answer ? (answer.value ? json(answer.value) : empty(204)) : failed();
  },
  "POST /news/seen": async (request, ctx) => { const answer = await ask("newsSeen", ctx, (await readJson(request, 200))?.id); return "value" in answer ? empty(answer.value ? 204 : 400) : "refused" in answer ? signedOut(ctx, ctx.token ? "revoked" : "anonymous") : failed(); },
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
/** The admin area's own endpoints: the file manager, the addresses videos are uploaded to, and a student's data as a file. */
/** What the open chat asks for; its pages lie beside it, under the id of a person. */
const CHAT = /^\/admin\/chat\/(sync|send|older|remove|lock|read|clear)$/;
const admin = async (request: Request, path: string, ctx: Ctx): Promise<Response | null> => {
  const answered = <T>(answer: Answer<T>, then: (value: T) => Response) => ("value" in answer ? then(answer.value) : "refused" in answer ? (answer.refused === "student" || answer.refused === "super" ? json({ error: "forbidden" }, 403) : signedOut(ctx, answer.refused === "revoked" ? "revoked" : "anonymous")) : failed());
  const send = request.method === "POST" ? await readJson(request, 200_000) : {};
  if (!send) return empty(400);
  if (request.method === "POST" && path === "/admin/videos/upload-urls") {
    return answered(await ask("videoUploadUrls", ctx, send), (value) => ("problem" in value ? json({ error: adminText(ctx.lang).video[value.problem], code: value.problem }, 400) : json(value)));
  }
  const [, , , first = "", second = ""] = path.split("/");
  if (path.startsWith("/admin/videos/")) return request.method === "POST" && first !== "detour" && !second ? answered(await ask("adminVideos", ctx, first, send), ({ status, body }) => json(body, status)) : null;
  if (CHAT.test(path)) return request.method === "POST" ? answered(await ask("adminChat", ctx, first, send), ({ status, body }) => json(body, status)) : null;
  const call = async (what: string, id: string) => answered(await ask("adminFiles", ctx, what, id, send), ({ status, body }) => json(body, status));
  if (request.method === "GET") return first === "course" && second ? call("list", second) : null;
  if (request.method !== "POST") return null;
  if (["uploads", "reorder", "locks"].includes(first) && !second) return call(first, "");
  return ["complete", "update", "delete"].includes(second) ? call(second, first) : null;
};
/** One finished piece of a new video that comes through the app, because this network does not let the storage through. */
const PIECE = /^\/admin\/videos\/piece\/([0-9a-f-]{36})\/(\w{1,10})\/(\d{1,5})$/;
const videoPiece = async (request: Request, [, videoId, q, n]: RegExpExecArray, ctx: Ctx): Promise<Response> => {
  const size = Number(request.headers.get("content-length"));
  if (!Number.isInteger(size) || size < 16 || size > DETOUR_BYTES) return empty(413);
  const answer = await ask("adminVideos", ctx, "detour", { videoId, q, n: Number(n), size });
  if ("refused" in answer) return answer.refused === "student" ? json({ error: "forbidden" }, 403) : signedOut(ctx, answer.refused === "revoked" ? "revoked" : "anonymous");
  if (!("value" in answer)) return failed();
  if (answer.value.status !== 200) return json(answer.value.body, answer.value.status);
  const body = await request.arrayBuffer();
  if (body.byteLength !== size) return empty(400);
  try { await sendObject("PUT", String(answer.value.body.key), { body }); return empty(204); } catch { return failed(); }
};
const EXPORT = /^\/admin\/analytics\/users\/(\d{1,9})\/export$/;
const exported = async (number: string, ctx: Ctx): Promise<Response | null> => {
  const answer = await ask("exportStudent", ctx, number);
  // A page someone opened by its address: turned away the same way as from any other page.
  if ("refused" in answer) return new Response(null, { status: 302, headers: { location: { signin: "/login", revoked: "/login", student: "/", super: "/dashboard" }[answer.refused], "cache-control": "no-store" } });
  if (!("value" in answer)) return failed();
  return answer.value && new Response(JSON.stringify(answer.value, null, 2), { headers: { "content-type": "application/json; charset=utf-8", "content-disposition": `attachment; filename="student-${number}.json"`, "cache-control": "no-store" } });
};
const PER_MINUTE: Record<string, number> = { "/notifications/unread-count": 120, "/analytics/watch": 60, "/search/meaning": 30, "/notifications/subscribe": 30, "/notifications/unsubscribe": 30 };

const OUR_FILES = /^\/(fonts|icons|images|player|encoder)\/|^\/(manifest\.json|robots\.txt|sitemap\.xml)$/;

const answer = async (request: Request, path: string, ctx: Ctx): Promise<Response | null> => {
  const read = request.method === "GET" || request.method === "HEAD";
  if (path === "/healthz") {
    if (!read) return empty(405);
    const [r2, database] = await Promise.all([storageAnswers(), ask("signupState", ctx).then((a) => "value" in a)]);
    return json({ success: database ? "true" : "false", r2: r2 ? "ok" : "unreachable" }, database ? 200 : 503);
  }
  if (path === "/sw.js" && read) {
    const splash = pushOnly() ? null : await offlineSplash(ctx);
    // Better no answer than one without the splash screen: browsers then keep the service worker they have.
    if (!splash && !pushOnly()) return empty(503, { "retry-after": "30" });
    return new Response(serviceWorker(splash), { headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "public, max-age=3600" } });
  }
  const image = COVER.exec(path);
  if (image && read) return cover(image[1]!);
  if (path.startsWith("/uploads/")) return empty(404);
  if (path.startsWith("/news/") && NEWS_FILE.test(path.slice(6)) && read) return newsMedia(request, path.slice(6));
  if (path.startsWith("/site-icon/")) return read && ICON_FILE.test(path.slice(11)) ? picture(request, `icon/${path.slice(11)}`, "image/png") : empty(404);
  if (path.startsWith("/slides/")) return read && SLIDE_FILE.test(path.slice(8)) ? picture(request, `slides/${path.slice(8)}`, pictureType(path)) : empty(404);
  if (path.startsWith("/splash/")) return read && SLIDE_FILE.test(path.slice(8)) ? picture(request, `splash/${path.slice(8)}`, pictureType(path)) : empty(404);
  if (path === "/site.webmanifest" && read) return ownManifest(ctx);
  if (path.startsWith("/stream/")) return read ? stream(request, path, ctx) : empty(405);
  if (path.startsWith("/documents/")) return read ? documents(request, path, ctx) : empty(405);
  if (request.method === "POST" && (path === "/api/vitals" || path === "/csp-report")) {
    if (flooded("beacon", ctx.ip, 60)) return empty(429);
    return path === "/csp-report" ? cspReport(request) : vitals(request);
  }
  if (path === LIVE) return empty(426, { upgrade: "websocket" });
  const wait = flooded("all", ctx.ip, 600);
  if (wait) return json({ error: "too_many_requests" }, 429, { "retry-after": String(wait) });
  if (path.startsWith("/mail/")) {
    const leave = LEAVE.exec(path);
    if (leave && request.method === "POST") { const done = await ask("setMailChoice", ctx, leave[1]!, leave[2]!, true); return empty("value" in done ? (done.value ? 200 : 404) : 503); }
    if (leave && read) return new Response(null, { status: 302, headers: { location: path.slice("/mail".length), "cache-control": "no-store" } });
    return read && MAIL_FILE.test(path.slice(6)) ? mailPicture(request, path.slice(6)) : empty(404);
  }
  if (path === "/webhooks/resend") return request.method === "POST" ? mailNews(request, ctx) : empty(405);
  const file = EXPORT.exec(path);
  if (file && read) return exported(file[1]!, ctx);
  if (path.startsWith("/admin/videos/") || path.startsWith("/admin/documents/") || CHAT.test(path)) {
    const piece = PIECE.exec(path);
    const busy = flooded("admin", ctx.token ?? ctx.ip, 600);
    return busy ? json({ error: "too_many_requests" }, 429, { "retry-after": String(busy) }) : piece && request.method === "PUT" ? videoPiece(request, piece, ctx) : ((await admin(request, path, ctx)) ?? json({ error: "not_found" }, 404));
  }
  const endpoint = Object.hasOwn(api, `${request.method} ${path}`) ? api[`${request.method} ${path}`] : undefined;
  // "/wp-login.php", "/.env": scanners ask for files all day. They get a bare "no", not a drawn page.
  if (!endpoint) return read && /\.[a-z0-9]{2,5}$/i.test(path) && !OUR_FILES.test(path) ? empty(404) : null;
  const busy = flooded(path, ctx.token ?? ctx.ip, PER_MINUTE[path] ?? 60);
  return busy ? json({ error: "too_many_requests" }, 429, { "retry-after": String(busy) }) : endpoint(request, ctx);
};

/**
 * The door of the open connection (core/live.ts). Browsers send the cookie with it from any site and allow no check of their own,
 * so the page asking must be one of ours. Whoever is let in is still asked for in the database.
 */
export const LIVE = "/live";
export const liveDoor = (request: Request, ip: string): { ctx: Ctx } | { response: Response } => {
  const refuse = (response: Response) => ({ response: withHeaders(response, LIVE) });
  if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") return refuse(empty(426, { upgrade: "websocket" }));
  if (!request.headers.get("origin") || !isSameSite(request)) { log.info("csrf.rejected", { path: LIVE }); return refuse(empty(403)); }
  const ctx = contextOf(request, ip);
  if (!ctx.token) return refuse(empty(401));
  const wait = flooded("all", ip, 600) || flooded(LIVE, ctx.token, 40);
  return wait ? refuse(empty(429, { "retry-after": String(wait) })) : { ctx };
};
/** A student who keeps using the app stays signed in: the renewed cookie comes with the connection. */
export const liveCookie = (token: string) => cookie(COOKIE, token, WEEK, "/", env().production);

export const front = async (request: Request, ip: string, development = false): Promise<Next> => {
  const { host, pathname: path, search } = new URL(request.url);
  // One address for the app, as today: a sign-in on "www" would not be known on the other.
  if (host === `www.${new URL(env().baseUrl).host}`) return { response: new Response(null, { status: request.method === "GET" || request.method === "HEAD" ? 301 : 308, headers: { location: `${env().baseUrl}${path}${search}` } }) };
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
