const crypto = require("crypto");
const SessionGroup = require("../models/session.js");
const Block = require("../models/block.js");
const connectDB = require("./db.js");
const { getConfig } = require("../config");
const { TtlCache } = require("./ttlCache.js");
const logger = require("./logger.js");

const QUERY_TIMEOUT_MS = 8000;
const MAX_SESSIONS = 1;
const DEVICE_COOKIE = "deviceId";
const DEVICE_COOKIE_MAX_AGE = 365 * 24 * 60 * 60 * 1000;
const LAST_SEEN_WRITE_INTERVAL_MS = 5 * 60 * 1000;

/**
 * Every authenticated request (and every HLS segment) validates the session:
 * 1 query for the session group + 1 for IP/device blocks. A short positive/negative
 * cache removes most of that load. Staleness is bounded by SESSION_CACHE_TTL_MS
 * (default 10s) and local revocations/blocks purge the cache immediately.
 * Multi-instance deployments see remote revocations within one TTL.
 */
let validationCache = null;
const cache = () => {
  if (!validationCache) {
    validationCache = new TtlCache({ ttlMs: getConfig().cache.sessionTtlMs, maxEntries: 5000 });
  }
  return validationCache;
};
const invalidateCache = () => validationCache && validationCache.clear();
const resetForTests = () => {
  validationCache = null;
};

const requireDb = async () => {
  const connect = await connectDB();
  if (!connect) throw new Error("Database unavailable");
};

const getOrCreateDeviceId = (req, res) => {
  let deviceId = req.cookies && req.cookies[DEVICE_COOKIE];
  if (!deviceId) {
    deviceId = crypto.randomUUID();
    res.cookie(DEVICE_COOKIE, deviceId, {
      httpOnly: true,
      sameSite: "lax",
      maxAge: DEVICE_COOKIE_MAX_AGE,
      secure: getConfig().isProd,
    });
  }
  return deviceId;
};

const getClientIp = (req) => req.ip || (req.socket && req.socket.remoteAddress) || "";

const isBlocked = async ({ ip, deviceId }) => {
  const orConditions = [];
  if (ip) orConditions.push({ type: "ip", value: ip });
  if (deviceId) orConditions.push({ type: "device", value: deviceId });
  if (orConditions.length === 0) return false;
  await requireDb();
  const hit = await Block.findOne({ $or: orConditions }).lean().maxTimeMS(QUERY_TIMEOUT_MS);
  return !!hit;
};

const createSession = async ({ userId, ip, deviceId, userAgent, exempt }) => {
  await requireDb();
  const sessionId = crypto.randomUUID();
  const entry = {
    sessionId,
    ip,
    deviceId,
    userAgent: (userAgent || "").slice(0, 512),
    createdAt: new Date(),
    lastSeenAt: new Date(),
  };
  const pushClause = exempt ? entry : { $each: [entry], $slice: -MAX_SESSIONS };
  await SessionGroup.updateOne({ userId }, { $push: { sessions: pushClause } }, { upsert: true });
  // A new login evicts the previous session when exempt=false; drop stale cache hits.
  invalidateCache();
  return sessionId;
};

const lookupSession = async (sessionId, currentIp) => {
  await requireDb();
  const group = await SessionGroup.findOne({ "sessions.sessionId": sessionId }).maxTimeMS(QUERY_TIMEOUT_MS);
  if (!group) return null;
  const session = group.sessions.find((s) => s.sessionId === sessionId);
  if (!session) return null;

  if (await isBlocked({ ip: currentIp, deviceId: session.deviceId })) {
    await SessionGroup.updateOne({ userId: group.userId }, { $pull: { sessions: { sessionId } } });
    logger.audit("session.blocked_revoked", { sessionId, ip: currentIp, outcome: "denied" });
    return null;
  }

  if (Date.now() - new Date(session.lastSeenAt).getTime() > LAST_SEEN_WRITE_INTERVAL_MS) {
    SessionGroup.updateOne(
      { userId: group.userId, "sessions.sessionId": sessionId },
      { $set: { "sessions.$.lastSeenAt": new Date() } },
    ).catch((err) => logger.warn("session.last_seen_update_failed", { err }));
  }
  return { sessionId: session.sessionId, userId: group.userId };
};

/**
 * Resolves to the session or null. THROWS when the database is unavailable so that
 * callers fail closed (the old middleware logged and let the request through).
 */
const validateSession = async (sessionId, currentIp) => {
  if (!sessionId || typeof sessionId !== "string") return null;
  const key = `${sessionId}|${currentIp}`;
  const hit = cache().get(key);
  if (hit !== undefined) return hit;
  const session = await lookupSession(sessionId, currentIp);
  cache().set(key, session);
  return session;
};

const revokeSession = async (sessionId) => {
  await requireDb();
  await SessionGroup.updateOne({ "sessions.sessionId": sessionId }, { $pull: { sessions: { sessionId } } });
  cache().deleteWhere((k) => k.startsWith(`${sessionId}|`));
};

const revokeAllSessions = async (userId) => {
  await requireDb();
  await SessionGroup.updateOne({ userId }, { $set: { sessions: [] } });
  invalidateCache();
};

const getActiveSessions = async (userId) => {
  await requireDb();
  const group = await SessionGroup.findOne({ userId }).lean().maxTimeMS(QUERY_TIMEOUT_MS);
  if (!group) return [];
  return group.sessions.slice().sort((a, b) => new Date(b.lastSeenAt) - new Date(a.lastSeenAt));
};

module.exports = {
  MAX_SESSIONS,
  getOrCreateDeviceId,
  getClientIp,
  isBlocked,
  createSession,
  validateSession,
  revokeSession,
  revokeAllSessions,
  getActiveSessions,
  invalidateCache,
  resetForTests,
};
