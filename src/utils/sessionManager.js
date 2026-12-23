const crypto = require("crypto");
const SessionGroup = require("../models/session.js");
const Block = require("../models/block.js");
const connectDB = require("./db.js");
const User = require("../models/user.js");
const roles = require("./roles.js");
const settings = require("./settings.js");

const QUERY_TIMEOUT_MS = 8000;

const requireDb = async () => {
  const connect = await connectDB();
  if (!connect) throw new Error("Database unavailable");
};

const MAX_SESSIONS = 1;
// With the limit switched off on the settings page a student keeps this many sign-ins.
const MAX_SESSIONS_UNLIMITED = 10;

// ---------------------------------------------------------------------------
// Short-lived cache of *successful* session validations.
//
// Every authenticated request (and every video segment, i.e. several per
// viewer every few seconds) used to cost two database queries just to answer
// "is this session still valid?". Valid answers are now remembered briefly.
//
// Safety properties:
//  - only positive results are cached; a missing/revoked session is always
//    re-checked against the database;
//  - the cache key includes the client IP, because blocks are IP-based;
//  - every local change that could invalidate a session (logout, admin
//    revoke, new login replacing the old session, a new block) evicts the
//    affected entries immediately, so on a single server nothing lags;
//  - on multiple servers a change made elsewhere is picked up within the TTL.
// Set SESSION_CACHE_TTL_MS=0 to turn the cache off completely.
// ---------------------------------------------------------------------------
const parsedTtl = Number(process.env.SESSION_CACHE_TTL_MS);
const SESSION_CACHE_TTL_MS = Number.isFinite(parsedTtl) && process.env.SESSION_CACHE_TTL_MS !== undefined && process.env.SESSION_CACHE_TTL_MS !== ""
  ? Math.max(0, parsedTtl)
  : 15 * 1000;
const SESSION_CACHE_MAX_ENTRIES = 5000;
const sessionCache = new Map(); // "sessionId|ip" -> { session, userId, expiresAt }

const readSessionCache = (key) => {
  const entry = sessionCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    sessionCache.delete(key);
    return null;
  }
  return entry.session;
};

const writeSessionCache = (key, session, userId) => {
  if (SESSION_CACHE_TTL_MS <= 0) return;
  sessionCache.delete(key);
  if (sessionCache.size >= SESSION_CACHE_MAX_ENTRIES) {
    sessionCache.delete(sessionCache.keys().next().value);
  }
  sessionCache.set(key, {
    session,
    userId: String(userId),
    expiresAt: Date.now() + SESSION_CACHE_TTL_MS,
  });
};

const evictWhere = (predicate) => {
  for (const [key, entry] of sessionCache) {
    if (predicate(key, entry)) sessionCache.delete(key);
  }
};

const invalidateSession = (sessionId) =>
  evictWhere((key) => key.startsWith(`${sessionId}|`));
const invalidateUser = (userId) =>
  evictWhere((key, entry) => entry.userId === String(userId));
const invalidateAllSessions = () => sessionCache.clear();

const DEVICE_COOKIE = "deviceId";
const DEVICE_COOKIE_MAX_AGE = 365 * 24 * 60 * 60 * 1000; // 1 year

const getOrCreateDeviceId = (req, res) => {
  let deviceId = req.cookies && req.cookies[DEVICE_COOKIE];
  if (!deviceId) {
    deviceId = crypto.randomUUID();
    res.cookie(DEVICE_COOKIE, deviceId, {
      httpOnly: true,
      sameSite: "lax",
      maxAge: DEVICE_COOKIE_MAX_AGE,
      secure: process.env.NODE_ENV === "production",
    });
  }
  return deviceId;
};

const getClientIp = (req) => (req.ip ? req.ip : req.connection && req.connection.remoteAddress ? req.connection.remoteAddress : "");

const isBlocked = async ({ ip, deviceId }) => {
  const orConditions = [];
  if (ip) orConditions.push({ type: "ip", value: ip });
  if (deviceId) orConditions.push({ type: "device", value: deviceId });
  if (orConditions.length === 0) return false;

  await requireDb();

  const hit = await Block.findOne({ $or: orConditions }).maxTimeMS(
    QUERY_TIMEOUT_MS,
  );
  return !!hit;
};

const createSession = async ({ userId, ip, deviceId, userAgent, exempt }) => {
  await requireDb();

  const sessionId = crypto.randomUUID();
  const entry = {
    sessionId,
    ip,
    deviceId,
    userAgent,
    createdAt: new Date(),
    lastSeenAt: new Date(),
  };

  const keep = settings.current().oneDeviceLimit ? MAX_SESSIONS : MAX_SESSIONS_UNLIMITED;
  const pushClause = exempt ? entry : { $each: [entry], $slice: -keep };

  await SessionGroup.updateOne(
    { userId },
    { $push: { sessions: pushClause } },
    { upsert: true },
  );

  // The $slice above may have just pushed this user's previous session out;
  // make sure a cached copy of it can't keep working.
  invalidateUser(userId);

  return sessionId;
};

const validateSession = async (sessionId, currentIp) => {
  if (!sessionId) return null;

  const cacheKey = `${sessionId}|${currentIp || ""}`;
  const cachedSession = readSessionCache(cacheKey);
  if (cachedSession) return cachedSession;

  await requireDb();

  const group = await SessionGroup.findOne({
    "sessions.sessionId": sessionId,
  }).maxTimeMS(QUERY_TIMEOUT_MS);
  if (!group) return null;

  const session = group.sessions.find((s) => s.sessionId === sessionId);
  if (!session) return null; // shouldn't happen given the query above, but defensive

  const blocked = await isBlocked({ ip: currentIp, deviceId: session.deviceId });
  // A block never locks out a super admin, or whoever set it could take over.
  if (blocked && !roles.isSuper(await User.findById(group.userId, roles.ROLE_FIELDS).lean())) {
    await SessionGroup.updateOne(
      { userId: group.userId },
      { $pull: { sessions: { sessionId } } },
    );
    invalidateSession(sessionId);
    return null;
  }

  const FIVE_MIN = 5 * 60 * 1000;
  if (Date.now() - new Date(session.lastSeenAt).getTime() > FIVE_MIN) {
    SessionGroup.updateOne(
      { userId: group.userId, "sessions.sessionId": sessionId },
      { $set: { "sessions.$.lastSeenAt": new Date() } },
    ).catch((err) => {
      console.error("Session lastSeenAt update failed:", err);
    });
  }

  writeSessionCache(cacheKey, session, group.userId);
  return session;
};

const revokeSession = async (sessionId) => {
  await requireDb();

  await SessionGroup.updateOne(
    { "sessions.sessionId": sessionId },
    { $pull: { sessions: { sessionId } } },
  );
  invalidateSession(sessionId);
};

const revokeAllSessions = async (userId) => {
  await requireDb();

  await SessionGroup.updateOne({ userId }, { $set: { sessions: [] } });
  invalidateUser(userId);
};

const getActiveSessions = async (userId) => {
  await requireDb();

  const group = await SessionGroup.findOne({ userId }).maxTimeMS(
    QUERY_TIMEOUT_MS,
  );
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
  invalidateAllSessions,
};