/** The headers of every answer. Scripts run only from this site and only with this answer's nonce: never add 'unsafe-inline' to them. */
import { env } from "../core/env";

const PERMISSIONS = "accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=(), fullscreen=(self), picture-in-picture=(self)";
const origins = () => [env().r2.endpoint, env().r2.publicUrl].filter(Boolean).map((url) => new URL(url).origin).join(" ");
export const policy = (nonce: string | null, development = false) =>
  [
    "default-src 'self'",
    `script-src 'self'${nonce ? ` 'nonce-${nonce}' 'strict-dynamic'` : ""}${development ? " 'unsafe-eval'" : ""}`,
    "script-src-attr 'none'",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self' data:",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    `connect-src 'self' ${env().baseUrl.replace(/^http/, "ws")} ${origins()}`, // older Safari does not count the open connection as 'self'
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    `frame-src ${env().turnstile.siteKey ? "https://challenges.cloudflare.com" : "'none'"}`,
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "report-uri /csp-report",
    ...(env().production ? ["upgrade-insecure-requests"] : []),
  ].join("; ");

/**
 * The encoder runs in a worker of its own, which has rules of its own. Only there may WebAssembly run (the sound encoder, for
 * browsers without one). Pages never get this. On Workers the same line stands in public/_headers.
 */
const ENCODER = /^\/encoder\//;
const encoderPolicy = () => `default-src 'none'; script-src 'self' blob: 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self' ${origins()}`;
/** Pages whose address contains a secret must never leak it to another site. */
const SECRET_PAGE = /^\/(verify|reset-password|unsubscribe)\//;
export const securityHeaders = (path: string, nonce: string | null, development = false): Record<string, string> => ({
  "content-security-policy": ENCODER.test(path) ? encoderPolicy() : policy(nonce, development),
  "permissions-policy": PERMISSIONS,
  "referrer-policy": SECRET_PAGE.test(path) ? "no-referrer" : "strict-origin-when-cross-origin",
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-resource-policy": "same-origin",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "x-dns-prefetch-control": "off",
  "origin-agent-cluster": "?1",
  ...(env().production ? { "strict-transport-security": "max-age=31536000; includeSubDomains" } : {}),
});

/** A form or script on another site must not be able to act for a signed-in student. */
export const isSameSite = (request: Request) => {
  const site = request.headers.get("sec-fetch-site");
  if (site) return site === "same-origin" || site === "none";
  const origin = request.headers.get("origin");
  if (!origin) return true; // not a browser, or a very old one, whose cookies are SameSite=Lax anyway
  if (!URL.canParse(origin)) return false;
  const { host } = new URL(origin);
  return host === (request.headers.get("host") ?? new URL(request.url).host) || host === new URL(env().baseUrl).host;
};

/** Floods only, per server and in memory. What must be exact is counted in the database (core/limits). */
const buckets = new Map<string, { n: number; until: number }>();
export const flooded = (name: string, key: string, max: number, windowMs = 60_000) => {
  if (!env().rateLimits || !key) return 0;
  const now = Date.now();
  if (buckets.size > 20_000) for (const [k, b] of buckets) if (b.until <= now) buckets.delete(k);
  const id = `${name}|${key}`;
  let bucket = buckets.get(id);
  if (!bucket || bucket.until <= now) buckets.set(id, (bucket = { n: 0, until: now + windowMs }));
  return ++bucket.n > max ? Math.max(1, Math.ceil((bucket.until - now) / 1000)) : 0;
};
