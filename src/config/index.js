/**
 * Central, validated configuration (ASVS 13.1 config documentation, 13.3 secrets).
 * Fails fast in production on unsafe/missing values instead of failing later at
 * request time. Pure function of `env` so it is trivially testable.
 */
const path = require("path");
const { trustKnownProxies } = require("./trustedProxies.js");

const MIN_KEY_LENGTH = 32;

const toInt = (value, fallback) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const toBool = (value, fallback) => {
  if (value === undefined || value === "") return fallback;
  return ["1", "true", "yes", "on"].includes(String(value).toLowerCase());
};

// Express "trust proxy": "auto" (known proxies only), number of hops, boolean, or a named subnet.
const parseTrustProxy = (value) => {
  if (value === undefined || value === "" || value === "auto") return trustKnownProxies;
  if (/^\d+$/.test(value)) return Number(value);
  if (value === "true") return true;
  if (value === "false") return false;
  return value;
};

function loadConfig(env = process.env) {
  const nodeEnv = env.NODE_ENV || "development";
  const isProd = nodeEnv === "production";
  const isTest = nodeEnv === "test";
  const port = toInt(env.PORT, 3000);
  const baseUrl = (env.BASE_URL || `http://localhost:${port}`).replace(/\/+$/, "");

  const r2AccountId = env.R2_ACCOUNT_ID || "";
  const r2Endpoint =
    env.R2_ENDPOINT ||
    (r2AccountId ? `https://${r2AccountId}.r2.cloudflarestorage.com` : "");

  // Optional CDN origin for HLS segments (an R2 custom domain). Must be https.
  // Anything else is ignored so a typo can never break playback: segments then
  // simply keep flowing through this server.
  let r2PublicBaseUrl = "";
  if (env.R2_PUBLIC_BASE_URL) {
    try {
      const u = new URL(env.R2_PUBLIC_BASE_URL.trim());
      if (u.protocol === "https:" && !u.username && !u.password) {
        r2PublicBaseUrl = `${u.origin}${u.pathname.replace(/\/+$/, "")}`;
      }
    } catch {
      /* ignored on purpose */
    }
  }

  // Course documents. Video segments may be published through an R2 custom domain, and such a
  // domain exposes the WHOLE bucket. Documents are not encrypted, so they must never share it.
  const documentsBucket = env.R2_DOCUMENTS_BUCKET || env.R2_BUCKET || "";
  const videoBucketIsPublic = !!(env.R2_PUBLIC_BASE_URL || "").trim();
  // A bucket name on the end of R2_ENDPOINT puts every object in that one bucket (see videoDelivery.js),
  // so a separate documents bucket would not be separate at all.
  let endpointHasPath = false;
  try {
    endpointHasPath = !!env.R2_ENDPOINT && new URL(env.R2_ENDPOINT).pathname.replace(/\//g, "") !== "";
  } catch {
    /* an unusable endpoint fails on first use */
  }
  const documentsBucketIsPrivate = !(videoBucketIsPublic && (endpointHasPath || documentsBucket === (env.R2_BUCKET || "")));

  const errors = [];
  const warnings = [];
  if (endpointHasPath) {
    warnings.push("R2_ENDPOINT: ends with a path (usually the bucket name). The app allows for it; do not change it while files are stored, or they will no longer be found");
  }
  if (!documentsBucketIsPrivate) {
    warnings.push("R2_DOCUMENTS_BUCKET: R2_PUBLIC_BASE_URL makes the video bucket public, so course document uploads are disabled until R2_DOCUMENTS_BUCKET names a separate private bucket");
  }
  const require_ = (name, ok, msg) => {
    if (ok) return;
    (isProd ? errors : warnings).push(`${name}: ${msg}`);
  };

  require_("MONGO_URI", !!env.MONGO_URI, "is required");
  require_(
    "PRIVATE_KEY",
    typeof env.PRIVATE_KEY === "string" && env.PRIVATE_KEY.length >= MIN_KEY_LENGTH,
    `must be a random secret of at least ${MIN_KEY_LENGTH} characters (try: node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))")`,
  );
  require_("BASE_URL", baseUrl.startsWith("https://"), "must be an https:// URL in production");
  for (const key of ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET"]) {
    require_(key, !!env[key], "is required for video upload/playback");
  }
  require_("RESEND_API_KEY", !!env.RESEND_API_KEY, "is required to send verification/reset email");
  if (!String(env.SUPER_ADMIN_EMAILS || "").trim()) {
    warnings.push("SUPER_ADMIN_EMAILS: not set, so nobody can manage admins, delete courses or students, block devices or change settings");
  }

  if (errors.length > 0) {
    throw new Error(`Invalid configuration:\n - ${errors.join("\n - ")}`);
  }

  return Object.freeze({
    nodeEnv,
    isProd,
    isTest,
    port,
    baseUrl,
    trustProxy: parseTrustProxy(env.TRUST_PROXY),
    mongoUri: env.MONGO_URI || "",
    privateKey: env.PRIVATE_KEY || "",
    // Comma separated account e-mails. See utils/roles.js.
    superAdminEmails: Object.freeze(
      String(env.SUPER_ADMIN_EMAILS || "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean),
    ),
    bcryptRounds: toInt(env.BCRYPT_ROUNDS, 12),
    logLevel: env.LOG_LEVEL || (isTest ? "silent" : "info"),
    uploadDir: env.UPLOAD_DIR
      ? path.resolve(env.UPLOAD_DIR)
      : path.join(__dirname, "..", "public", "uploads"),
    // Where course thumbnails live. Hosts with an ephemeral disk (Render free tier,
    // most PaaS) lose local files on every restart, so production defaults to R2.
    // THUMBNAIL_STORAGE=disk forces the local folder (UPLOAD_DIR).
    thumbnailStorage:
      env.THUMBNAIL_STORAGE === "disk" || env.THUMBNAIL_STORAGE === "r2"
        ? env.THUMBNAIL_STORAGE
        : isProd && env.R2_BUCKET
          ? "r2"
          : "disk",
    supportTelegramUrl: env.SUPPORT_TELEGRAM_URL || "https://t.me/",
    r2: Object.freeze({
      accountId: r2AccountId,
      accessKeyId: env.R2_ACCESS_KEY_ID || "",
      secretAccessKey: env.R2_SECRET_ACCESS_KEY || "",
      bucket: env.R2_BUCKET || "",
      endpoint: r2Endpoint,
      publicBaseUrl: r2PublicBaseUrl,
      uploadUrlTtlSeconds: toInt(env.R2_UPLOAD_URL_TTL_SECONDS, 7200),
    }),
    documents: Object.freeze({
      bucket: documentsBucket,
      bucketIsPrivate: documentsBucketIsPrivate,
      maxBytes: Math.max(1, toInt(env.DOCUMENT_MAX_MB, 100)) * 1024 * 1024,
      uploadUrlTtlSeconds: toInt(env.DOCUMENT_UPLOAD_URL_TTL_SECONDS, 900),
      pendingTtlMs: Math.max(10, toInt(env.DOCUMENT_PENDING_TTL_MINUTES, 360)) * 60 * 1000,
      disabledTypes: Object.freeze(
        String(env.DOCUMENT_DISABLED_TYPES || "").toLowerCase().split(",").map((t) => t.trim()).filter(Boolean),
      ),
      clamavHost: env.CLAMAV_HOST || "",
      clamavPort: toInt(env.CLAMAV_PORT, 3310),
      scanRequired: toBool(env.DOCUMENT_SCAN_REQUIRED, false),
      sweepOrphans: toBool(env.DOCUMENT_SWEEP_ORPHANS, false),
    }),
    mail: Object.freeze({
      resendApiKey: env.RESEND_API_KEY || "",
      from: env.MAIL_FROM || "OHS Academy <onboarding@resend.dev>",
      timeoutMs: toInt(env.MAIL_TIMEOUT_MS, 10000),
    }),
    security: Object.freeze({
      // Enforce by default; set CSP_REPORT_ONLY=true to roll out safely.
      cspReportOnly: toBool(env.CSP_REPORT_ONLY, false),
      hstsIncludeSubDomains: toBool(env.HSTS_INCLUDE_SUBDOMAINS, true),
      rateLimitEnabled: toBool(env.RATE_LIMIT_ENABLED, !isTest),
      loginMaxFailures: toInt(env.LOGIN_MAX_FAILURES, 5),
      loginLockMinutes: toInt(env.LOGIN_LOCK_MINUTES, 15),
      tokenTtlMinutes: toInt(env.TOKEN_TTL_MINUTES, 30),
    }),
    cache: Object.freeze({
      sessionTtlMs: toInt(env.SESSION_CACHE_TTL_MS, 10000),
      ownershipTtlMs: toInt(env.OWNERSHIP_CACHE_TTL_MS, 30000),
      catalogTtlMs: toInt(env.CATALOG_CACHE_TTL_MS, 30000),
    }),
    warnings: Object.freeze(warnings),
  });
}

let cached = null;
const getConfig = () => (cached = cached || loadConfig());
const resetConfig = () => {
  cached = null;
};

module.exports = { loadConfig, getConfig, resetConfig, MIN_KEY_LENGTH };
