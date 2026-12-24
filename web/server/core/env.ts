/** Settings from the server's environment, read once. Names are the same as in today's app, so the values can be copied over unchanged. */
const text = (name: string, fallback = "") => (process.env[name] ?? "").trim() || fallback;
const int = (name: string, fallback: number) => {
  const value = Number.parseInt(text(name), 10);
  return Number.isFinite(value) ? value : fallback;
};
const list = (name: string) => text(name).toLowerCase().split(",").map((v) => v.trim()).filter(Boolean);
const yes = (name: string) => ["1", "true", "yes", "on"].includes(text(name).toLowerCase());

const read = () => {
  const production = process.env.NODE_ENV === "production" && !text("LOCAL_TEST");
  const endpoint = text("R2_ENDPOINT") || `https://${text("R2_ACCOUNT_ID")}.r2.cloudflarestorage.com`;
  const bucket = text("R2_BUCKET");
  const env = {
    production,
    baseUrl: text("BASE_URL", "http://localhost:3000").replace(/\/+$/, ""),
    mongoUri: text("MONGO_URI"),
    privateKey: process.env.PRIVATE_KEY ?? "",
    superAdmins: list("SUPER_ADMIN_EMAILS"),
    bcryptRounds: int("BCRYPT_ROUNDS", 12),
    rateLimits: text("RATE_LIMIT_ENABLED") !== "false",
    logLevel: text("LOG_LEVEL", "info"),
    backups: text("BACKUPS_ENABLED") !== "false",
    telegramUrl: text("TELEGRAM_URL") || text("SUPPORT_TELEGRAM_URL", "https://t.me/"),
    supportNotify: list("SUPPORT_NOTIFY_EMAIL"),
    mail: { key: text("RESEND_API_KEY"), from: text("MAIL_FROM", "OHS Academy <onboarding@resend.dev>"), url: text("RESEND_BASE_URL", "https://api.resend.com"),
      /** Signs what Resend tells us about a message ("whsec_…"). Without it the app asks Resend itself, a little later. */
      hookSecret: text("RESEND_WEBHOOK_SECRET"),
      /** Messages to many people can leave from an address of their own, so that they never harm the one for passwords. */
      bulkFrom: text("MAIL_BULK_FROM") },
    /** A Gmail account that sends what Resend could not deliver, with an "app password". Google refuses mail from domains it does not trust. */
    gmail: { user: text("GMAIL_USER"), password: text("GMAIL_APP_PASSWORD").replace(/\s/g, ""), host: text("GMAIL_HOST", "smtp.gmail.com"), port: int("GMAIL_PORT", 465) },
    /** Cloudflare Turnstile: keeps programs from signing up with strangers' addresses. Off without its two keys. */
    turnstile: { siteKey: text("TURNSTILE_SITE_KEY"), secret: text("TURNSTILE_SECRET"), url: text("TURNSTILE_URL", "https://challenges.cloudflare.com/turnstile/v0/siteverify") },
    // The endpoint may end with the bucket's name. Stored files depend on it: do not "tidy" it.
    r2: { endpoint: endpoint.replace(/\/+$/, ""), bucket, documentsBucket: text("R2_DOCUMENTS_BUCKET", bucket), keyId: text("R2_ACCESS_KEY_ID"), secret: text("R2_SECRET_ACCESS_KEY"), publicUrl: text("R2_PUBLIC_BASE_URL").replace(/\/+$/, "") },
    video: {
      /** The player reads the encrypted pieces straight from R2, by addresses signed for a few hours. "off" sends every piece through the app again. */
      direct: text("VIDEO_DIRECT").toLowerCase() !== "off",
      /** The student's number, faint and moving, over the picture. */
      mark: text("VIDEO_MARK").toLowerCase() !== "off",
      /** Different lectures one student may open: a person never gets there, a copying program does at once. */
      perHour: int("VIDEO_PER_HOUR", 40), perDay: int("VIDEO_PER_DAY", 150),
    },
    documents: {
      maxMb: Math.max(1, int("DOCUMENT_MAX_MB", 100)), disabledTypes: list("DOCUMENT_DISABLED_TYPES"), uploadSeconds: int("DOCUMENT_UPLOAD_URL_TTL_SECONDS", 900), pendingMinutes: Math.max(10, int("DOCUMENT_PENDING_TTL_MINUTES", 360)),
      // A public address for the videos exposes their whole bucket, and files are not encrypted: they must never share it.
      private: !(text("R2_PUBLIC_BASE_URL") && (new URL(endpoint).pathname.replace(/\//g, "") !== "" || text("R2_DOCUMENTS_BUCKET", bucket) === bucket)),
      scanHost: text("CLAMAV_HOST"), scanPort: int("CLAMAV_PORT", 3310), scanRequired: yes("DOCUMENT_SCAN_REQUIRED"), sweepAll: yes("DOCUMENT_SWEEP_ORPHANS"),
    },
    ai: { url: text("AI_URL"), token: text("AI_TOKEN") },
    vapid: { publicKey: text("VAPID_PUBLIC_KEY"), privateKey: text("VAPID_PRIVATE_KEY"), subject: text("VAPID_SUBJECT") },
  };
  if (env.privateKey.length < 32) throw new Error("PRIVATE_KEY must be the app's secret (at least 32 characters)");
  if (!env.mongoUri) throw new Error("MONGO_URI is required");
  if (production && !env.baseUrl.startsWith("https://")) throw new Error("BASE_URL must be an https:// address in production");
  return env;
};
let cached: ReturnType<typeof read> | null = null;
export const env = () => (cached ??= read());
