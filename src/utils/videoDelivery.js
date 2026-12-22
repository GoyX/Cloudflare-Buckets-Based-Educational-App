const {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  DeleteObjectCommand,
  CopyObjectCommand,
  ListObjectsV2Command,
} = require("@aws-sdk/client-s3");
const { getSignedUrl } = require("@aws-sdk/s3-request-presigner");
const { NodeHttpHandler } = require("@smithy/node-http-handler");
const https = require("https");

for (const key of [
  "R2_ACCOUNT_ID",
  "R2_ACCESS_KEY_ID",
  "R2_SECRET_ACCESS_KEY",
  "R2_BUCKET",
]) {
  if (!process.env[key]) {
    console.warn(
      `[videoDelivery] Missing env var ${key} — video upload/playback will fail until it's set in .env`,
    );
  }
}

// ---------------------------------------------------------------------------
// Tunables
// ---------------------------------------------------------------------------
// A healthy connect to R2 takes well under a second. Waiting 8s per attempt
// meant 2-3 attempts took 16-24s, longer than the player waits (hls.js gives up
// on a manifest after 10s and on a segment after 20s), so viewers saw a black
// screen even when the next attempt would have worked. Fail fast, retry more.
// 8 s by default. A 3 s limit failed requests on a path that was merely slow to connect (your support
// ticket: "did not establish a connection ... within the configured timeout of 3000 ms"), and every
// retry then waited another 3 s. Tune with R2_CONNECT_TIMEOUT_MS (e.g. 3000 restores the old value).
const CONNECTION_TIMEOUT_MS = Number(process.env.R2_CONNECT_TIMEOUT_MS) || 8000; // time allowed to open a socket to R2
const REQUEST_TIMEOUT_MS = Number(process.env.R2_REQUEST_TIMEOUT_MS) || 30000; // idle-socket timeout while talking to R2

// Our own retry loop (the SDK's built-in one is disabled below, see maxAttempts).
const MAX_ATTEMPTS = 4;
const RETRY_BASE_DELAY_MS = 150;
const RETRY_MAX_DELAY_MS = 800;
// Total time before giving up. Must stay below the player's own timeouts so the
// player receives a clean 502/504 (and retries) instead of timing out blind.
const RETRY_BUDGET_MS = 12000;

// Playlists are tiny and shared by every viewer of a video, so they are kept
// in memory. Segments are NOT cached (too big) — they are streamed.
// Playlists of a published video never change (a new upload gets a new videoId),
// so a long TTL is safe; expired copies are still served instantly while a
// background refresh runs (stale-while-revalidate).
let playlistTtlMs = 30 * 60 * 1000; // treated as fresh this long
const PLAYLIST_STALE_MAX_MS = 24 * 60 * 60 * 1000; // serve a stale copy up to this old
const PLAYLIST_CACHE_MAX_ENTRIES = 1000;

// ---------------------------------------------------------------------------
// R2 client (one shared instance)
// ---------------------------------------------------------------------------
let makeClient = () =>
  new S3Client({
  region: "auto",
  endpoint:
    process.env.R2_ENDPOINT ||
    `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
  credentials: {
    accessKeyId: process.env.R2_ACCESS_KEY_ID,
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY,
  },
  forcePathStyle: true,
  // The SDK's standard retry strategy has a shared "retry quota". During a
  // burst of failures the quota runs dry and every request then fails with
  // `attempts: 1` (exactly what your log shows). We retry ourselves instead,
  // so retries are predictable and never starved.
  maxAttempts: 1,
  requestHandler: new NodeHttpHandler({
    httpsAgent: new https.Agent({
      maxSockets: 500,
      keepAlive: true,
      keepAliveMsecs: 30000,
      // Reuse the most recently used socket first, so idle sockets that R2 or
      // a middlebox has silently closed age out instead of being picked.
      scheduling: "lifo",
    }),
    connectionTimeout: CONNECTION_TIMEOUT_MS,
    requestTimeout: REQUEST_TIMEOUT_MS,
  }),
  });
// `let`, because it is REPLACED when the connection pool looks broken (see "Self-healing" below).
// Every use reads this binding at call time, so a rebuilt client is picked up immediately.
let r2 = makeClient();

const BUCKET = process.env.R2_BUCKET;

// ---------------------------------------------------------------------------
// Self-healing
// ---------------------------------------------------------------------------
// Before, one client and one connection pool lived for the whole process: if that pool went bad the
// only cure was a restart. After a run of CONNECTION failures (timeouts, resets, DNS errors) we throw
// the client and its pool away and build a fresh one. R2 answering with an HTTP error (404/5xx) does
// NOT count: that means the connection works.
const HEAL_AFTER_FAILURES = Number(process.env.R2_HEAL_AFTER_FAILURES) || 5;
const HEAL_WINDOW_MS = 30000;
const HEAL_COOLDOWN_MS = 20000;
const OLD_CLIENT_GRACE_MS = 30000; // let in-flight streams on the old pool finish before closing it
const health = { failures: [], resets: 0, lastResetAt: 0, lastFailureAt: 0, lastSuccessAt: 0 };

const isConnectivityError = (error) =>
  !!error && statusOf(error) === undefined && (error.name === "TimeoutError" || TRANSIENT_CODES.has(error.code));

const resetClient = (reason) => {
  const old = r2;
  r2 = makeClient();
  health.resets += 1;
  health.lastResetAt = Date.now();
  health.failures = [];
  console.warn(`[r2] rebuilt the R2 client and connection pool (${reason}); reset #${health.resets}`);
  const timer = setTimeout(() => {
    try {
      old.destroy();
    } catch (error) {
      console.warn("[r2] closing the old client failed:", error.message);
    }
  }, OLD_CLIENT_GRACE_MS);
  if (timer.unref) timer.unref();
};

const noteFailure = (error) => {
  if (!isConnectivityError(error)) return;
  const now = Date.now();
  health.lastFailureAt = now;
  health.failures = health.failures.filter((t) => now - t < HEAL_WINDOW_MS);
  health.failures.push(now);
  if (health.failures.length >= HEAL_AFTER_FAILURES && now - health.lastResetAt > HEAL_COOLDOWN_MS) {
    resetClient(`${health.failures.length} connection failures in ${HEAL_WINDOW_MS / 1000}s`);
  }
};

const noteSuccess = () => {
  health.lastSuccessAt = Date.now();
  health.failures = [];
};

/** For /healthz and diagnostics. */
const getHealth = () => ({
  resets: health.resets,
  recentFailures: health.failures.length,
  lastFailureAt: health.lastFailureAt || null,
  lastSuccessAt: health.lastSuccessAt || null,
  lastResetAt: health.lastResetAt || null,
  connectTimeoutMs: CONNECTION_TIMEOUT_MS,
});

// Every R2 call goes through here so tests can swap the network out.
let send = (command) => r2.send(command);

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
    const attemptStartedAt = Date.now();
    try {
      const result = await fn();
      noteSuccess();
      return result;
    } catch (error) {
      lastError = error;
      noteFailure(error);

      const outOfAttempts = attempt === MAX_ATTEMPTS;
      const outOfBudget = Date.now() - startedAt >= RETRY_BUDGET_MS;
      if (outOfAttempts || outOfBudget || !isTransientError(error)) break;

      const delay =
        Math.min(RETRY_BASE_DELAY_MS * 2 ** (attempt - 1), RETRY_MAX_DELAY_MS) +
        Math.random() * 150;
      console.warn(
        `[r2] ${label} failed (${error.name || error.code}) after ${Date.now() - attemptStartedAt}ms; retry ${attempt}/${MAX_ATTEMPTS - 1} in ${Math.round(delay)}ms`,
      );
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
const getUploadUrl = async (videoId, relativePath, expiresIn = 21600) => {
  const key = videoObjectKey(videoId, relativePath);
  const command = new PutObjectCommand({ Bucket: BUCKET, Key: key });
  return getSignedUrl(r2, command, { expiresIn });
};

const fetchObjectBuffer = (key) =>
  withRetry(`GET ${key}`, async () => {
    const obj = await send(
      new GetObjectCommand({ Bucket: BUCKET, Key: key }),
    );
    const chunks = [];
    for await (const chunk of obj.Body) chunks.push(chunk);
    return Buffer.concat(chunks);
  });

let objectFetcher = fetchObjectBuffer; // swappable so tests need no network
const getObjectBuffer = (key) => objectFetcher(key);

// Only the "open the connection and get the headers" part is retried here.
// Once the body starts flowing to the viewer it can't be restarted.
// `range` is an HTTP Range value ("bytes=0-1023"); `bucket` defaults to the video bucket.
const getObjectStream = (key, { bucket = BUCKET, range } = {}) =>
  withRetry(`STREAM ${key}`, async () => {
    const obj = await send(
      new GetObjectCommand({ Bucket: bucket, Key: key, ...(range ? { Range: range } : {}) }),
    );
    return { stream: obj.Body, contentLength: obj.ContentLength };
  });

// Small immutable objects written by the server itself (course thumbnails).
const putObject = (key, body, contentType, cacheControl) =>
  withRetry(`PUT ${key}`, () =>
    send(
      new PutObjectCommand({
        Bucket: BUCKET,
        Key: key,
        Body: body,
        ContentType: contentType,
        CacheControl: cacheControl,
      }),
    ),
  );

const deleteObject = (key, bucket = BUCKET) =>
  withRetry(`DELETE ${key}`, () =>
    send(new DeleteObjectCommand({ Bucket: bucket, Key: key })),
  );

const headObject = (key, bucket = BUCKET) =>
  withRetry(`HEAD ${key}`, () => send(new HeadObjectCommand({ Bucket: bucket, Key: key })));

// The Cloudflare dashboard shows a bucket's S3 address with the bucket name on the end, and it is often
// pasted into R2_ENDPOINT like that. Every request then goes to THAT bucket, with "<bucket>/<key>" as the
// object's name. Reads and writes agree with each other, so videos play, and correcting the setting now
// would lose track of every stored file. Only a copy's source and a listing have to be told.
const endpointPath = () =>
  new URL(process.env.R2_ENDPOINT || `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`).pathname
    .split("/")
    .filter(Boolean);

// Server-side copy inside one bucket. Keys here are generated by the server (URL-safe).
const copyObject = (from, to, bucket = BUCKET) =>
  withRetry(`COPY ${to}`, () =>
    send(new CopyObjectCommand({ Bucket: bucket, Key: to, CopySource: [...endpointPath(), bucket, from].join("/") })),
  );

const listObjects = (prefix, bucket = BUCKET, continuationToken) =>
  withRetry(`LIST ${prefix}`, async () => {
    const path = endpointPath();
    const [realBucket, ...above] = [...path, bucket];
    const base = above.map((part) => `${part}/`).join("");
    const command = new ListObjectsV2Command({ Bucket: realBucket, Prefix: base + prefix, ContinuationToken: continuationToken });
    if (!path.length) return send(command);
    // A listing is addressed to a bucket itself, so the endpoint's path comes off the URL.
    command.middlewareStack.add(
      (next) => (args) => {
        args.request.path = args.request.path.slice(`/${path.join("/")}`.length);
        return next(args);
      },
      { step: "build", name: "listAtBucketLevel" },
    );
    const page = await send(command);
    return { ...page, Contents: (page.Contents || []).map((object) => ({ ...object, Key: object.Key.slice(base.length) })) };
  });

// Signing is local (no network). A separate client because newer SDKs otherwise bake the
// CRC32 of an EMPTY body into the presigned URL.
let presigner = null;
const getPresignedPutUrl = (key, { bucket = BUCKET, contentType, contentLength, expiresIn }) => {
  presigner =
    presigner ||
    new S3Client({
      region: "auto",
      endpoint: process.env.R2_ENDPOINT || `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
      credentials: { accessKeyId: process.env.R2_ACCESS_KEY_ID, secretAccessKey: process.env.R2_SECRET_ACCESS_KEY },
      forcePathStyle: true,
      requestChecksumCalculation: "WHEN_REQUIRED",
    });
  // Signing content-length and content-type means R2 refuses any other size or type.
  return getSignedUrl(
    presigner,
    new PutObjectCommand({ Bucket: bucket, Key: key, ContentType: contentType, ContentLength: contentLength }),
    { expiresIn, signableHeaders: new Set(["content-type", "content-length"]) },
  );
};

// Diagnostics: ONE request, no retries, so timings are what a viewer's request
// really experiences. A 404 still proves R2 was reached, so it counts as success.
const probeR2 = async () => {
  try {
    await send(
      new HeadObjectCommand({ Bucket: BUCKET, Key: "hls/__diagnostic__/probe" }),
    );
  } catch (error) {
    if (!isNotFoundError(error)) throw error;
  }
};

const objectExists = async (key) => {
  try {
    await send(new HeadObjectCommand({ Bucket: BUCKET, Key: key }));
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

const refreshPlaylist = (key) => {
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
  return pending;
};

const getPlaylistBuffer = async (key) => {
  const now = Date.now();
  const cached = playlistCache.get(key);

  if (cached && now - cached.fetchedAt < playlistTtlMs) return cached.buf;

  // Expired but still usable: answer immediately, refresh behind the scenes.
  // The viewer never waits on R2 for something we already hold.
  if (cached && now - cached.fetchedAt < PLAYLIST_STALE_MAX_MS) {
    refreshPlaylist(key).catch((error) => {
      console.warn(
        `[r2] background refresh of ${key} failed (${error.name || error.code}); keeping cached copy`,
      );
    });
    return cached.buf;
  }

  return refreshPlaylist(key);
};

// Call this if you ever overwrite playlists of an existing videoId.
const invalidatePlaylistCache = (videoId) => {
  const prefix = videoObjectKey(videoId, "");
  for (const key of playlistCache.keys()) {
    if (key.startsWith(prefix)) playlistCache.delete(key);
  }
};

module.exports = {
  getHealth,
  resetClient,
  _setClientFactoryForTests: (factory) => {
    makeClient = factory;
    r2 = factory();
    send = (command) => r2.send(command);
    health.failures = [];
    health.resets = 0;
    health.lastResetAt = 0;
  },
  videoObjectKey,
  sanitizeRelativePath,
  getUploadUrl,
  getObjectBuffer,
  getObjectStream,
  getPlaylistBuffer,
  invalidatePlaylistCache,
  probeR2,
  putObject,
  deleteObject,
  headObject,
  copyObject,
  listObjects,
  getPresignedPutUrl,
  __setSend: (fn) => {
    send = fn || ((command) => r2.send(command));
  },
  __setObjectFetcher: (fn) => {
    objectFetcher = fn || fetchObjectBuffer;
    playlistCache.clear();
    playlistInFlight.clear();
  },
  __setPlaylistTtl: (ms) => {
    playlistTtlMs = ms;
  },
  objectExists,
  isNotFoundError,
  isTransientError,
  isTimeoutError,
};
