/**
 * How the player gets a video. The encrypted pieces come straight from the storage, by addresses signed for a few hours;
 * where a network does not let the storage through, or an address has run out, the same piece comes through the app. The
 * lists and the key arrive locked for this page alone and are opened in memory, so whoever reads the traffic finds
 * neither a playlist nor a key.
 */
import { diary } from "./diary";

interface Loading { keyInfo?: unknown; url: string; responseType?: string }
interface Answered { data?: ArrayBuffer | string | object; url: string }
interface Callbacks { onSuccess: (response: Answered, stats: unknown, context: Loading, details: unknown) => void; onError: (error: { code: number; text: string }, context: Loading, details: unknown, stats: unknown) => void }
interface Loader { load: (context: Loading, config: unknown, callbacks: Callbacks) => void }
type LoaderClass = new (config: unknown) => Loader;
interface Engine { constructor: { DefaultConfig: { loader: LoaderClass } } }
export type VideoElement = HTMLVideoElement & { engine?: Engine | null; source: unknown };

const curve = { name: "ECDH", namedCurve: "P-256" };
const encoded = (bytes: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const PIECE = /\/hls\/([0-9a-f-]{36}\/[\w-]+\/[\w.-]+\.ts)$/i;
const LIST = /\/(?:master|playlist)\.m3u8$/;
/** After trouble with the direct way the app's own way is used, and the direct one is tried again later. */
const REST_MS = 5 * 60_000;
/** Signed addresses last six hours (server/core/video.ts). */
const LASTS_MS = 5.5 * 3_600_000;
const FIRST_BYTE_MS = 5000;
const TRIES = 8;
let restUntil = 0;
let refused = 0;

export const videoSource = (video: VideoElement, videoId: string) => {
  const pair = crypto.subtle.generateKey(curve, false, ["deriveKey", "deriveBits"]) as Promise<CryptoKeyPair>;
  const publicKey = pair.then(async (keys) => encoded(await crypto.subtle.exportKey("raw", keys.publicKey)));
  pair.catch(() => {}); publicKey.catch(() => {}); // told where they are used
  const opened = Date.now();

  const unlock = async (answer: ArrayBuffer, what: "key" | "list") => {
    const ours = (await pair).privateKey;
    const theirs = await crypto.subtle.importKey("raw", answer.slice(0, 65), curve, false, []);
    const shared = await crypto.subtle.importKey("raw", await crypto.subtle.deriveBits({ name: "ECDH", public: theirs }, ours, 256), "HKDF", false, ["deriveKey"]);
    const lock = await crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(), info: new TextEncoder().encode(`ohs-video-${what} ${videoId}`) }, shared, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
    const opened = await crypto.subtle.decrypt({ name: "AES-GCM", iv: answer.slice(65, 77) }, lock, answer.slice(77));
    return what === "key" ? opened : new Response(new Blob([opened]).stream().pipeThrough(new DecompressionStream("gzip"))).text();
  };

  /** Runs before every request, also before a repeated one, and decides which way it takes. */
  const xhrSetup = async (xhr: XMLHttpRequest, address: string) => {
    const url = new URL(address, location.href);
    if (url.origin === location.origin) {
      // hls.js goes on calling a list by its usual name; the address that is asked is another one.
      if (/\/key$/.test(url.pathname) || LIST.test(url.pathname)) { const mine = await publicKey; xhr.open("GET", url.pathname.replace(LIST, "/list"), true); xhr.setRequestHeader("x-video-key", mine); }
      return;
    }
    const piece = PIECE.exec(url.pathname)?.[1];
    if (!piece) return;
    if (Date.now() < restUntil || Date.now() - opened > LASTS_MS) return xhr.open("GET", `/stream/${piece}`, true);
    // A network that swallows requests to the storage must not cost the player's whole patience.
    let answered = false, slow = false;
    const timer = setTimeout(() => { if (!answered) { slow = true; xhr.abort(); } }, FIRST_BYTE_MS);
    let left = false; // the player changed its mind
    xhr.addEventListener("readystatechange", () => { if (xhr.readyState === 2) answered = true; });
    xhr.addEventListener("abort", () => { left = !slow; });
    xhr.addEventListener("loadend", () => {
      clearTimeout(timer);
      if (xhr.status >= 200 && xhr.status < 300) { refused = 0; return; }
      if (left || !navigator.onLine) return; // without a connection no way would have worked
      restUntil = Date.now() + REST_MS * Math.min(12, ++refused);
      diary.note("warn", `storage did not answer (${slow ? "slow" : xhr.status}): pieces come through the app`);
    });
  };
  /** Also when a request ended without any answer, or the storage refused: the next one may take the other way. An app that says "no" is believed. */
  const shouldRetry = (_: unknown, count: number, __: boolean, response: { code?: number; url?: string } | undefined, usual: boolean) =>
    usual || (count < TRIES && (response?.code === 0 || (!!response?.code && Date.now() >= restUntil && PIECE.test((response.url ?? "").split("?")[0]!))));

  /** hls.js's own loader; only the lists and the key are opened before they are passed on. */
  const loader = function (config: unknown) {
    const Base = video.engine!.constructor.DefaultConfig.loader;
    const own = new Base(config);
    const load = own.load.bind(own);
    own.load = (context, settings, callbacks) => {
      const what = context.keyInfo ? "key" : LIST.test(context.url) ? "list" : null;
      if (!what) return load(context, settings, callbacks);
      context.responseType = "arraybuffer";
      load(context, settings, {
        ...callbacks,
        onSuccess: (response, stats, about, details) => { unlock(response.data as ArrayBuffer, what).then((data) => callbacks.onSuccess({ ...response, url: context.url, data }, stats, about, details), () => callbacks.onError({ code: 0, text: `the ${what} did not open` }, about, details, stats)); },
      });
    };
    return own;
  };
  const retry = (maxNumRetry: number, retryDelayMs: number, maxRetryDelayMs: number) => ({ maxNumRetry, retryDelayMs, maxRetryDelayMs, backoff: "exponential" as const, shouldRetry });
  const patient = (first: number, whole: number) => ({ default: { maxTimeToFirstByteMs: first, maxLoadTimeMs: whole, timeoutRetry: retry(4, 0, 0), errorRetry: retry(TRIES, 400, 8000) } });
  return {
    src: `/stream/${videoId}/master.m3u8`,
    engine: { hlsJs: {
      loader, xhrSetup,
      // Three minutes ahead carry a student over a lost connection. Ten, the player's own choice, are often paid for and never watched.
      maxBufferLength: 60, maxMaxBufferLength: 180,
      manifestLoadPolicy: patient(10_000, 20_000), playlistLoadPolicy: patient(10_000, 20_000), keyLoadPolicy: patient(8000, 20_000), fragLoadPolicy: patient(8000, 120_000),
    } },
  };
};
