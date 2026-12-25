/** Runs the app on a normal Node server (Render, or your own computer): `node dist/node.mjs`, or with `--dev` while developing. */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import next from "next";
import { type WebSocket, WebSocketServer } from "ws";
import { run } from "../server/core";
import { closeDb, db } from "../server/core/db";
import { env } from "../server/core/env";
import { housekeeping } from "../server/core/housekeeping";
import { log, settled } from "../server/core/log";
import { onSoon } from "../server/core/later";
import { ENDED, type Wire, useWires } from "../server/core/live";
import { MAX_BYTES, enter, greet, heard, left, sweep } from "../server/core/lines";
import { LIVE, front, liveCookie, liveDoor } from "../server/http/front";
import { clientIp } from "./client-ip";

const dev = process.argv.includes("--dev");
if (!dev) (process.env as Record<string, string>).NODE_ENV = "production";
env(); // a wrong setting stops the start, not the first student
globalThis.__ohsRun = run;

const port = Number(process.env.PORT) || 3000;
const app = next({ dev, dir: process.env.WEB_DIR || process.cwd(), port, hostname: "localhost" });
await app.prepare();
const pages = app.getRequestHandler();

const asRequest = (req: IncomingMessage, res: ServerResponse) => {
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) if (value !== undefined && !name.startsWith("x-ohs-") && !name.startsWith(":")) headers.set(name, Array.isArray(value) ? value.join(", ") : value);
  const gone = new AbortController();
  res.once("close", () => { if (!res.writableFinished) gone.abort(); });
  // The body is handed over only if one of our own endpoints reads it; Next.js reads the original.
  return { headers, signal: gone.signal };
};
const OWN_BODY = /^\/(api\/vitals|csp-report|analytics\/watch|search\/miss|news\/seen|webhooks\/resend|mail\/unsubscribe\/|notifications\/(un)?subscribe|lectures\/finished|admin\/videos\/|admin\/documents\/|admin\/chat\/(sync|send|older|remove|lock|read|clear)$)/;
const reply = async (response: Response, res: ServerResponse) => {
  res.statusCode = response.status;
  response.headers.forEach((value, name) => { if (name !== "set-cookie") res.setHeader(name, value); });
  const cookies = response.headers.getSetCookie();
  if (cookies.length) res.setHeader("set-cookie", cookies);
  if (!response.body) return void res.end();
  // A viewer who leaves in the middle is normal: the pipeline closes both sides.
  await pipeline(Readable.fromWeb(response.body as never), res).catch(() => {});
};

const server = createServer(async (req, res) => {
  try {
    const url = `http://${req.headers.host ?? "localhost"}${req.url?.startsWith("/") ? req.url : "/"}`;
    if (!URL.canParse(url)) return void res.writeHead(400).end();
    const { pathname } = new URL(url);
    if (pathname.startsWith("/_next/")) return void (await pages(req, res));
    const { headers, signal } = asRequest(req, res);
    const hasBody = !["GET", "HEAD"].includes(req.method ?? "GET") && OWN_BODY.test(pathname);
    const request = new Request(url, { method: req.method, headers, signal, ...(hasBody ? { body: Readable.toWeb(req) as never, duplex: "half" } : {}) } as RequestInit);
    const outcome = await front(request, clientIp(req), dev);
    if ("response" in outcome) return void (await reply(outcome.response, res));
    for (const name of Object.keys(req.headers)) if (name.startsWith("x-ohs-")) delete req.headers[name];
    Object.assign(req.headers, outcome.page.request);
    for (const [name, value] of Object.entries(outcome.page.response)) res.setHeader(name, value);
    await pages(req, res);
  } catch (err) {
    log.error("http.crashed", { err });
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
});
server.keepAliveTimeout = 65_000;
server.headersTimeout = 70_000;

/* ---------- the open connections (core/live.ts) ---------- */
const lines = new Map<WebSocket, Wire>();
useWires(() => lines.values());
const sockets = new WebSocketServer({ noServer: true, maxPayload: MAX_BYTES, perMessageDeflate: false });
const upgrade = dev ? app.getUpgradeHandler() : null;
server.on("upgrade", (req, socket, head) => {
  socket.on("error", () => socket.destroy());
  const url = `http://${req.headers.host ?? "localhost"}${req.url?.startsWith("/") ? req.url : "/"}`;
  if (!URL.canParse(url) || new URL(url).pathname !== LIVE) return void (upgrade ? upgrade(req, socket, head) : socket.destroy());
  const headers = new Headers(Object.entries(req.headers).flatMap(([name, value]) => (value === undefined ? [] : [[name, String(value)] as [string, string]])));
  const door = liveDoor(new Request(url, { headers }), clientIp(req));
  if ("response" in door) return void socket.end(`HTTP/1.1 ${door.response.status} \r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  void enter(door.ctx).then((entry) => {
    // Only for this one connection: it is taken off again even when the browser's request turns out to be wrong.
    const renew = (head_: string[]) => { if (entry?.token) head_.push(`Set-Cookie: ${liveCookie(entry.token)}`); };
    sockets.on("headers", renew);
    sockets.handleUpgrade(req, socket, head, (ws) => {
      if (!entry) return ws.close(ENDED.out);
      let at = Date.now();
      const wire: Wire = { who: entry.who, keep: () => {}, send: (message) => ws.send(message), close: (code) => { lines.delete(ws); ws.close(code); setTimeout(() => ws.terminate(), 5000).unref(); }, silent: () => Date.now() - at };
      lines.set(ws, wire);
      ws.on("message", (data, binary) => { at = Date.now(); const text = binary ? "" : String(data); if (text === "ping") ws.send("pong"); else void heard(wire, text); });
      ws.on("close", () => { lines.delete(ws); left(wire.who); });
      ws.on("error", () => ws.terminate());
      void greet(wire).catch((err) => log.warn("live.greet_failed", { err }));
    });
    sockets.off("headers", renew);
  }).catch((err) => { log.warn("live.enter_failed", { err }); socket.destroy(); });
});
setInterval(sweep, 30_000).unref();

// Announcements a few seconds after the last change; everything else once an hour.
let next1: NodeJS.Timeout | undefined;
let due = Infinity;
const keepHouse = () => { due = Infinity; void housekeeping().then((again) => { if (again) soon(20_000); }).catch((err) => log.warn("housekeeping.failed", { err })); };
const soon = (ms: number) => { if (due <= Date.now() + ms) return; due = Date.now() + ms; clearTimeout(next1); next1 = setTimeout(keepHouse, ms); next1.unref(); };
onSoon(soon);
setInterval(keepHouse, 60 * 60_000).unref();
soon(5000);

db().catch((err) => log.error("db.not_reachable_at_start", { err }));
server.listen(port, () => log.info("ready", { port }));

// A new version: finish what is running, take nothing new, then leave.
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => {
    log.info("stopping");
    setTimeout(() => process.exit(0), 25_000).unref();
    server.close(async () => { await settled(); await closeDb(); process.exit(0); });
    for (const wire of lines.values()) wire.close(ENDED.again);
    server.closeIdleConnections();
  });
}
