/**
 * R2 connectivity diagnostics, run FROM the server that serves the videos.
 *
 * Hosts without a shell (free PaaS tiers) cannot run scripts/r2-diagnose.js; this
 * measures the same things from inside the running app: DNS, TCP+TLS connect time,
 * a real R2 request, and (when configured) the CDN origin used for segments.
 * Nothing here returns credentials; error text is clipped and the page escapes it.
 */
const dns = require("dns").promises;
const tls = require("tls");
const { getConfig } = require("../config");
const delivery = require("./videoDelivery.js");

const CONNECT_ROUNDS = 5;
const CONNECT_TIMEOUT_MS = 8000;
const SLOW_CONNECT_MS = 1500;

const clip = (v) => String(v && (v.message || v.name || v)).slice(0, 200);

const timed = async (fn) => {
  const t0 = process.hrtime.bigint();
  try {
    await fn();
    return { ms: Number(process.hrtime.bigint() - t0) / 1e6, error: null };
  } catch (err) {
    return { ms: null, error: clip(err) };
  }
};

const round = (r) => ({ ...r, ms: r.ms === null ? null : Math.round(r.ms) });

// A fresh TCP+TLS handshake each time (no keep-alive reuse), like a cold socket.
const connectOnce = (host) =>
  timed(
    () =>
      new Promise((resolve, reject) => {
        const socket = tls.connect({ host, port: 443, servername: host, timeout: CONNECT_TIMEOUT_MS }, () => {
          socket.end();
          resolve();
        });
        socket.on("timeout", () => {
          socket.destroy();
          reject(new Error(`no connection within ${CONNECT_TIMEOUT_MS}ms`));
        });
        socket.on("error", reject);
      }),
  );

const checkCdn = async (publicBaseUrl, siteOrigin) => {
  const url = `${publicBaseUrl}/hls/__diagnostic__/probe.ts`;
  const t0 = Date.now();
  try {
    const res = await fetch(url, {
      headers: { Origin: siteOrigin },
      signal: AbortSignal.timeout(CONNECT_TIMEOUT_MS),
    });
    return {
      url,
      ms: Date.now() - t0,
      status: res.status,
      allowOrigin: res.headers.get("access-control-allow-origin"),
      cfCache: res.headers.get("cf-cache-status"),
      error: null,
    };
  } catch (err) {
    return { url, ms: null, status: null, allowOrigin: null, cfCache: null, error: clip(err) };
  }
};

const run = async () => {
  const config = getConfig();
  const host = config.r2.endpoint ? new URL(config.r2.endpoint).hostname : "";
  const mem = process.memoryUsage();

  const result = {
    generatedAt: new Date().toISOString(),
    runtime: {
      node: process.version,
      uptimeSec: Math.round(process.uptime()),
      rssMb: Math.round(mem.rss / 1048576),
    },
    dns: { host, ms: null, addresses: [], error: null },
    connects: [],
    r2: [],
    cdn: null,
  };

  if (!host) {
    result.dns.error = "R2 endpoint is not configured";
    return result;
  }

  let addresses = [];
  const d = await timed(async () => {
    addresses = await dns.lookup(host, { all: true });
  });
  result.dns = { host, ...round(d), addresses: addresses.map((a) => `${a.address} (v${a.family})`) };

  for (let i = 0; i < CONNECT_ROUNDS; i++) result.connects.push(round(await connectOnce(host)));
  for (let i = 0; i < 3; i++) result.r2.push({ op: "head", ...round(await timed(() => delivery.probeR2())) });

  if (config.r2.publicBaseUrl) {
    result.cdn = await checkCdn(config.r2.publicBaseUrl, new URL(config.baseUrl).origin);
  }
  return result;
};

/** Plain-language reading of a result, so the admin does not have to interpret numbers. */
const summarise = (r) => {
  const lines = [];
  if (r.dns && r.dns.error) lines.push(`DNS lookup of R2 failed: ${r.dns.error}. The host cannot resolve Cloudflare names reliably.`);
  else if (r.dns && r.dns.ms > 500) lines.push(`DNS is slow (${r.dns.ms}ms). Every new connection to R2 pays this.`);

  const connects = r.connects || [];
  const failed = connects.filter((c) => c.error);
  const NETWORK_RE = /no connection within|timed? ?out|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|EAI_AGAIN|socket hang up/i;
  const netFailed = failed.filter((c) => NETWORK_RE.test(c.error)).length;
  const otherFailed = failed.length - netFailed;
  const slow = connects.filter((c) => !c.error && c.ms > SLOW_CONNECT_MS).length;
  if (netFailed) lines.push(`${netFailed} of ${connects.length} connections to R2 timed out or were reset. This host's network path to Cloudflare is unreliable: this matches the video timeouts.`);
  if (otherFailed) lines.push(`${otherFailed} of ${connects.length} connections failed for a reason that is not a plain timeout (${(failed.find((c) => !NETWORK_RE.test(c.error)) || {}).error}). Check R2_ACCOUNT_ID / R2_ENDPOINT.`);
  if (slow) lines.push(`${slow} of ${connects.length} connections to R2 were slow (over ${SLOW_CONNECT_MS}ms). Expect stalls while the host is busy.`);

  const r2Failed = (r.r2 || []).filter((x) => x.error).length;
  if (r2Failed) lines.push(`${r2Failed} R2 requests failed: ${(r.r2.find((x) => x.error) || {}).error}.`);

  if (r.cdn) {
    if (r.cdn.error) lines.push(`The CDN domain is unreachable: ${r.cdn.error}.`);
    else if (!r.cdn.allowOrigin) lines.push("The CDN domain answers but sends no CORS header for this site: browsers will block segments. Add this site's origin to the bucket CORS rules.");
  }

  if (lines.length === 0 && !(r.dns && r.dns.error) && connects.length) lines.push("Connectivity to R2 looks healthy from this server right now. Run it again a few times; the fault is intermittent.");
  return lines;
};

module.exports = { run, summarise };
