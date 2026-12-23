/**
 * Web Push without a library that needs Node's sockets, so it runs on both hosts: VAPID (RFC 8292) and
 * message encryption (RFC 8291). The keys are derived from PRIVATE_KEY exactly as before, so every phone
 * that already receives notifications keeps receiving them.
 */
import { createECDH, createHash, createHmac, hkdfSync, randomBytes, webcrypto } from "node:crypto";
import { env } from "./env";
import { log } from "./log";

// The address comes from a browser and this server posts to it, so only real push services are accepted.
const HOSTS = [/^fcm\.googleapis\.com$/, /^jmt\d{1,3}\.google\.com$/, /^([a-z0-9-]+\.)*push\.services\.mozilla\.com$/, /^([a-z0-9-]+\.)*push\.apple\.com$/, /^([a-z0-9-]+\.)*notify\.windows\.com$/];
export const isPushService = (value: unknown): value is string => {
  if (typeof value !== "string" || value.length > 2048 || !URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === "https:" && !url.port && !url.username && !url.password && HOSTS.some((host) => host.test(url.hostname));
};
const BASE64URL = /^[A-Za-z0-9_-]+={0,2}$/;
const lengthOf = (value: unknown) => (typeof value === "string" && value.length <= 200 && BASE64URL.test(value) ? Buffer.from(value, "base64url").length : 0);
export const areKeys = (keys: unknown): keys is { p256dh: string; auth: string } => !!keys && lengthOf((keys as { p256dh: unknown }).p256dh) === 65 && lengthOf((keys as { auth: unknown }).auth) === 16;

const derive = (secret: string) => {
  for (let attempt = 0; ; attempt++) {
    const scalar = Buffer.from(hkdfSync("sha256", secret, "ohs-web-push", `vapid-p256-${attempt}`, 32));
    try {
      const ecdh = createECDH("prime256v1");
      ecdh.setPrivateKey(scalar);
      return { publicKey: ecdh.getPublicKey().toString("base64url"), privateKey: scalar.toString("base64url") };
    } catch (error) {
      if (attempt > 8) throw error; // out of range: about once in 2^32
    }
  }
};
let cached: { publicKey: string; privateKey: string } | null = null;
const vapid = () => (cached ??= env().vapid.publicKey && env().vapid.privateKey ? env().vapid : derive(env().privateKey));
export const pushPublicKey = () => vapid().publicKey;

const b64 = (value: Buffer | string) => Buffer.from(value).toString("base64url");
const tokens = new Map<string, { value: string; until: number }>();
const authorization = async (audience: string) => {
  const known = tokens.get(audience);
  if (known && known.until > Date.now()) return known.value;
  const { publicKey, privateKey } = vapid();
  const point = Buffer.from(publicKey, "base64url");
  const key = await webcrypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: b64(point.subarray(1, 33)), y: b64(point.subarray(33, 65)), d: privateKey }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const subject = env().vapid.subject || (env().baseUrl.startsWith("https://") ? env().baseUrl : "mailto:admin@example.com");
  const body = `${b64('{"typ":"JWT","alg":"ES256"}')}.${b64(JSON.stringify({ aud: audience, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject }))}`;
  const signature = Buffer.from(await webcrypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, Buffer.from(body)));
  const value = `vapid t=${body}.${b64(signature)}, k=${publicKey}`;
  tokens.set(audience, { value, until: Date.now() + 6 * 3_600_000 });
  return value;
};

const hmac = (key: Buffer, ...parts: (Buffer | string)[]) => { const mac = createHmac("sha256", key); for (const part of parts) mac.update(part); return mac.digest(); };
const expand = (secret: Buffer, info: string, length: number) => hmac(secret, `Content-Encoding: ${info}\0`, Buffer.from([1])).subarray(0, length);
export const encrypt = async (message: string, keys: { p256dh: string; auth: string }) => {
  const receiver = Buffer.from(keys.p256dh, "base64url");
  const ecdh = createECDH("prime256v1");
  const sender = ecdh.generateKeys();
  const salt = randomBytes(16);
  const seed = hmac(hmac(Buffer.from(keys.auth, "base64url"), ecdh.computeSecret(receiver)), "WebPush: info\0", receiver, sender, Buffer.from([1]));
  const secret = hmac(salt, seed);
  const key = await webcrypto.subtle.importKey("raw", expand(secret, "aes128gcm", 16), "AES-GCM", false, ["encrypt"]);
  const body = await webcrypto.subtle.encrypt({ name: "AES-GCM", iv: expand(secret, "nonce", 12) }, key, Buffer.concat([Buffer.from(message), Buffer.from([2])]));
  const size = Buffer.alloc(4);
  size.writeUInt32BE(4096);
  return Buffer.concat([salt, size, Buffer.from([sender.length]), sender, Buffer.from(body)]);
};

/** "gone" means the subscription is dead and can be deleted. */
const sendPush = async (to: { endpoint: string; p256dh: string; auth: string }, message: { tag: string }): Promise<"sent" | "gone"> => {
  if (!isPushService(to.endpoint)) return "gone";
  const response = await fetch(to.endpoint, {
    method: "POST",
    headers: { authorization: await authorization(new URL(to.endpoint).origin), "content-encoding": "aes128gcm", "content-type": "application/octet-stream", ttl: String(3 * 24 * 3600), urgency: "high", topic: createHash("sha256").update(message.tag).digest("base64url").slice(0, 32) },
    body: new Uint8Array(await encrypt(JSON.stringify(message), to)),
    redirect: "manual",
    signal: AbortSignal.timeout(10_000),
  });
  await response.body?.cancel();
  if ([403, 404, 410].includes(response.status)) return "gone";
  if (!response.ok) throw new Error(`push service answered ${response.status}`);
  return "sent";
};

export interface PushJob { to: { endpoint: string; p256dh: string; auth: string }; message: { tag: string } & Record<string, unknown> }
export type PushResult = "sent" | "gone" | "failed";
/** Sends a batch, five at a time; one that fails does not stop the others. */
export const sendBatch = async (jobs: PushJob[]): Promise<PushResult[]> => {
  const results: PushResult[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(5, jobs.length) }, async () => {
    while (next < jobs.length) {
      const i = next++;
      try { results[i] = await sendPush(jobs[i]!.to, jobs[i]!.message); } catch (err) { results[i] = "failed"; log.warn("push.failed", { host: new URL(jobs[i]!.to.endpoint).hostname, err }); }
    }
  }));
  return results;
};
/** On Workers one call may only contact fifty addresses, so there each batch is sent by an object of its own. */
const BATCH = 40;
let deliver: (jobs: PushJob[], batch: number) => Promise<PushResult[]> = sendBatch;
export const useDelivery = (other: typeof deliver) => { deliver = other; };
export const sendAll = async (jobs: PushJob[]) => {
  const results: PushResult[] = [];
  for (let at = 0; at < jobs.length; at += BATCH) results.push(...await deliver(jobs.slice(at, at + BATCH), at / BATCH));
  return results;
};
