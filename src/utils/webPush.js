/**
 * Web Push: the signing keys, the list of push services we will talk to, and one send.
 *
 * Keys (VAPID) are derived from PRIVATE_KEY, so nothing has to be configured and they
 * survive restarts. VAPID_PUBLIC_KEY + VAPID_PRIVATE_KEY override them. Either way, a
 * change of keys invalidates every subscription; browsers re-subscribe on their next visit.
 */
const crypto = require("crypto");
const webpush = require("web-push");
const { getConfig } = require("../config");

// The endpoint comes from the browser and the SERVER will POST to it, so only the push
// services of real browsers are accepted (no requests to internal or arbitrary hosts).
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/, // Chrome, Android, Samsung Internet, Opera, Brave
  /^jmt\d{1,3}\.google\.com$/, // newer Chrome endpoints
  /^([a-z0-9-]+\.)*push\.services\.mozilla\.com$/, // Firefox
  /^([a-z0-9-]+\.)*push\.apple\.com$/, // Safari, iOS
  /^([a-z0-9-]+\.)*notify\.windows\.com$/, // Edge
];

const isAllowedEndpoint = (value) => {
  if (typeof value !== "string" || value.length > 2048) return false;
  let url;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.port || url.username || url.password) return false;
  return PUSH_HOSTS.some((host) => host.test(url.hostname));
};

const BASE64URL = /^[A-Za-z0-9_-]+={0,2}$/;
const decodedLength = (value) => (typeof value === "string" && value.length <= 200 && BASE64URL.test(value) ? Buffer.from(value, "base64url").length : 0);
/** A browser subscription's keys: an uncompressed P-256 point and 16 random bytes. */
const areValidKeys = (keys) => !!keys && decodedLength(keys.p256dh) === 65 && decodedLength(keys.auth) === 16;

const deriveKeys = (secret) => {
  for (let attempt = 0; ; attempt++) {
    const scalar = Buffer.from(crypto.hkdfSync("sha256", secret, "ohs-web-push", `vapid-p256-${attempt}`, 32));
    try {
      const ecdh = crypto.createECDH("prime256v1");
      ecdh.setPrivateKey(scalar); // throws in the astronomically rare out-of-range case
      return { publicKey: ecdh.getPublicKey().toString("base64url"), privateKey: scalar.toString("base64url") };
    } catch (error) {
      if (attempt > 8) throw error;
    }
  }
};

let cached = null;
const vapid = () => {
  if (cached) return cached;
  const { privateKey: secret, baseUrl } = getConfig();
  const keys =
    process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY
      ? { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY }
      : deriveKeys(secret || "development-only");
  // Push services want a contact: the site's own https address will do.
  const subject = process.env.VAPID_SUBJECT || (baseUrl.startsWith("https://") ? baseUrl : "mailto:admin@example.com");
  cached = { ...keys, subject };
  return cached;
};

const publicKey = () => vapid().publicKey;

const DAY = 24 * 60 * 60;
const deliver = (subscription, payload, options) => webpush.sendNotification(subscription, payload, options);
let sender = deliver;

/**
 * Sends one message to one subscription.
 * @returns {Promise<"sent"|"gone"|"failed">} "gone" means the subscription is dead: delete it.
 */
const send = async (record, message) => {
  // Re-checked at send time: a record must never turn the server into an open POST tool.
  if (!isAllowedEndpoint(record.endpoint)) return "gone";
  const { subject, publicKey: pub, privateKey } = vapid();
  // Same topic = the push service replaces an undelivered older message of the same kind.
  const topic = crypto.createHash("sha256").update(String(message.tag || "ohs")).digest("base64url").slice(0, 32);
  try {
    await sender({ endpoint: record.endpoint, keys: { p256dh: record.p256dh, auth: record.auth } }, JSON.stringify(message), {
      vapidDetails: { subject, publicKey: pub, privateKey },
      TTL: 3 * DAY,
      urgency: "high",
      topic,
      timeout: 10000,
    });
    return "sent";
  } catch (error) {
    // 404/410: unsubscribed. 403: made for a different key pair, so it can never work again.
    if ([403, 404, 410].includes(error && error.statusCode)) return "gone";
    error.pushStatus = error && error.statusCode;
    throw error;
  }
};

module.exports = {
  isAllowedEndpoint,
  areValidKeys,
  publicKey,
  send,
  /** Tests replace the network call. */
  __setSender: (fn) => {
    sender = fn || deliver;
  },
  __resetKeys: () => {
    cached = null;
  },
};
