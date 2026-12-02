const {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
} = require("@aws-sdk/client-s3");
const { getSignedUrl } = require("@aws-sdk/s3-request-presigner");
const { NodeHttpHandler } = require("@smithy/node-http-handler");
const https = require("https");

const { getConfig } = require("../config");
const logger = require("./logger.js");

// ---------------------------------------------------------------------------
// Tunables
// ---------------------------------------------------------------------------
const CONNECTION_TIMEOUT_MS = 8000; // time allowed to open a socket to R2
const REQUEST_TIMEOUT_MS = 30000; // idle-socket timeout while talking to R2

// Our own retry loop (the SDK's built-in one is disabled below, see maxAttempts).
const MAX_ATTEMPTS = 3;
const RETRY_BASE_DELAY_MS = 250;
const RETRY_MAX_DELAY_MS = 2000;
const RETRY_BUDGET_MS = 15000; // never start another retry after this long

// Playlists are tiny and shared by every viewer of a video, so they are kept
// in memory. Segments are NOT cached (too big) — they are streamed.
const PLAYLIST_TTL_MS = 5 * 60 * 1000; // serve from memory this long
const PLAYLIST_STALE_MAX_MS = 6 * 60 * 60 * 1000; // if R2 fails, serve a stale copy up to this old
const PLAYLIST_CACHE_MAX_ENTRIES = 1000;

// ---------------------------------------------------------------------------
// R2 client (one shared instance)
// ---------------------------------------------------------------------------
let r2Client = null;
const r2 = () => {
  if (r2Client) return r2Client;
  const { r2: cfg } = getConfig();
  r2Client = new S3Client({
    region: "auto",
    endpoint: cfg.endpoint,
    credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
    forcePathStyle: true,
    // The SDK's standard retry strategy shares a "retry quota" that runs dry during a
    // burst of failures; we retry ourselves (see withRetry) so retries stay predictable.
    maxAttempts: 1,
    requestHandler: new NodeHttpHandler({
      httpsAgent: new https.Agent({
        maxSockets: 500,
        keepAlive: true,
        keepAliveMsecs: 30000,
        // Reuse the most recently used socket first so idle sockets that R2 or a
        // middlebox silently closed age out instead of being picked.
        scheduling: "lifo",
      }),
      connectionTimeout: CONNECTION_TIMEOUT_MS,
      requestTimeout: REQUEST_TIMEOUT_MS,
    }),
  });
  return r2Client;
};

const bucket = () => getConfig().r2.bucket;

// ---------------------------------------------------------------------------
// Error classification
// ---------------------------------------------------------------------------
const TRANSIENT_NAMES = new Set([
  "TimeoutError",
  "RequestTimeout",
  "RequestTimeoutException",
  "SlowDown",
  "ServiceUnavailable",
  "InternalError",
  "Throttling",
  "ThrottlingException",
]);

const TRANSIENT_CODES = new Set([
  "ECONNRESET",
  "ETIMEDOUT",
  "ECONNREFUSED",
  "ECONNABORTED",
  "EAI_AGAIN",
  "ENOTFOUND",
  "EPIPE",
  "EHOSTUNREACH",
  "ENETUNREACH",
]);

const statusOf = (error) =>
  error && error.$metadata ? error.$metadata.httpStatusCode : undefined;

// The object genuinely does not exist in the bucket.
const isNotFoundError = (error) =>
  !!error &&
  (error.name === "NoSuchKey" ||
    error.name === "NotFound" ||
    statusOf(error) === 404);

// The request could not reach R2, or R2 had a temporary problem. Retrying
// (or telling the player to retry) is the right reaction.
const isTransientError = (error) => {
  if (!error || isNotFoundError(error)) return false;
  if (TRANSIENT_NAMES.has(error.name)) return true;
  if (TRANSIENT_CODES.has(error.code)) return true;
  const status = statusOf(error);
  return status === 429 || (typeof status === "number" && status >= 500);
};

const isTimeoutError = (error) =>
  !!error &&
  (error.name === "TimeoutError" ||
    error.name === "RequestTimeout" ||
    error.code === "ETIMEDOUT");

// ---------------------------------------------------------------------------
// Retry helper
// ---------------------------------------------------------------------------
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const withRetry = async (label, fn) => {
  const startedAt = Date.now();
  let lastError;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;

      const outOfAttempts = attempt === MAX_ATTEMPTS;
      const outOfBudget = Date.now() - startedAt >= RETRY_BUDGET_MS;
      if (outOfAttempts || outOfBudget || !isTransientError(error)) break;

      const delay =
        Math.min(RETRY_BASE_DELAY_MS * 2 ** (attempt - 1), RETRY_MAX_DELAY_MS) +
        Math.random() * 150;
      logger.warn("r2.retry", { label, reason: error.name || error.code, attempt, delayMs: Math.round(delay) });
      await sleep(delay);
    }
  }

  throw lastError;
};

// ---------------------------------------------------------------------------
// Keys and paths
// ---------------------------------------------------------------------------
const videoObjectKey = (videoId, relativePath) =>
  `hls/${videoId}/${relativePath}`;

const sanitizeRelativePath = (relativePath) => {
  if (
    typeof relativePath !== "string" ||
    relativePath.length === 0 ||
    relativePath.length > 300
  ) {
    return null;
  }
  const normalized = relativePath.replace(/\\/g, "/");
  if (normalized.startsWith("/") || normalized.includes("..")) return null;
  if (!/^[a-zA-Z0-9_\-./]+$/.test(normalized)) return null;
  if (!/\.(m3u8|ts|jpg|jpeg|png)$/i.test(normalized)) return null;
  return normalized;
};

// ---------------------------------------------------------------------------
// R2 operations
// ---------------------------------------------------------------------------
const getUploadUrl = async (videoId, relativePath, expiresIn = getConfig().r2.uploadUrlTtlSeconds) => {
  const key = videoObjectKey(videoId, relativePath);
  const command = new PutObjectCommand({ Bucket: bucket(), Key: key });
  return getSignedUrl(r2(), command, { expiresIn });
};

const getObjectBuffer = (key) =>
  withRetry(`GET ${key}`, async () => {
    const obj = await r2().send(
      new GetObjectCommand({ Bucket: bucket(), Key: key }),
    );
    const chunks = [];
    for await (const chunk of obj.Body) chunks.push(chunk);
    return Buffer.concat(chunks);
  });

// Only the "open the connection and get the headers" part is retried here.
// Once the body starts flowing to the viewer it can't be restarted.
const getObjectStream = (key) =>
  withRetry(`STREAM ${key}`, async () => {
    const obj = await r2().send(
      new GetObjectCommand({ Bucket: bucket(), Key: key }),
    );
    return { stream: obj.Body, contentLength: obj.ContentLength };
  });

const objectExists = async (key) => {
  try {
    await r2().send(new HeadObjectCommand({ Bucket: bucket(), Key: key }));
    return true;
  } catch (error) {
    return false;
  }
};

// ---------------------------------------------------------------------------
// Playlist cache
//  - thousands of viewers of the same video share one R2 request
//  - simultaneous misses for the same playlist are merged into one request
//  - if R2 is unreachable, a previously fetched copy is served instead
// ---------------------------------------------------------------------------
const playlistCache = new Map(); // key -> { buf, fetchedAt }
const playlistInFlight = new Map(); // key -> Promise<Buffer>

const storePlaylist = (key, buf) => {
  playlistCache.delete(key); // re-insert so Map order == age order
  if (playlistCache.size >= PLAYLIST_CACHE_MAX_ENTRIES) {
    const oldest = playlistCache.keys().next().value;
    playlistCache.delete(oldest);
  }
  playlistCache.set(key, { buf, fetchedAt: Date.now() });
};

const getPlaylistBuffer = async (key) => {
  const now = Date.now();
  const cached = playlistCache.get(key);
  if (cached && now - cached.fetchedAt < PLAYLIST_TTL_MS) return cached.buf;

  let pending = playlistInFlight.get(key);
  if (!pending) {
    pending = getObjectBuffer(key)
      .then((buf) => {
        storePlaylist(key, buf);
        return buf;
      })
      .finally(() => playlistInFlight.delete(key));
    playlistInFlight.set(key, pending);
  }

  try {
    return await pending;
  } catch (error) {
    if (
      cached &&
      isTransientError(error) &&
      now - cached.fetchedAt < PLAYLIST_STALE_MAX_MS
    ) {
      logger.warn("r2.stale_playlist_served", { key, reason: error.name || error.code });
      return cached.buf;
    }
    throw error;
  }
};

// Call this if you ever overwrite playlists of an existing videoId.
const invalidatePlaylistCache = (videoId) => {
  const prefix = videoObjectKey(videoId, "");
  for (const key of playlistCache.keys()) {
    if (key.startsWith(prefix)) playlistCache.delete(key);
  }
};

module.exports = {
  _setClientForTests: (c) => {
    r2Client = c;
  },
  videoObjectKey,
  sanitizeRelativePath,
  getUploadUrl,
  getObjectBuffer,
  getObjectStream,
  getPlaylistBuffer,
  invalidatePlaylistCache,
  objectExists,
  isNotFoundError,
  isTransientError,
  isTimeoutError,
};
