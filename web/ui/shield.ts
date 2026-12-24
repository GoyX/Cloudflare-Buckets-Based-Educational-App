/**
 * Keeps out browser extensions that record a player. They replace the browser's own functions (the one a player hands its
 * picture to, for example) by copies that write everything down. An empty frame in which no script may run, theirs
 * included, still has the original functions: whatever was replaced is put back and then fixed in place. Extensions that read the traffic find no playlist and no key
 * (video-source.ts); this is for the ones that listen inside the page.
 */
import { diary } from "./diary";

type Realm = Window & typeof globalThis;
const FUNCTIONS: [owner: string, name: string][] = [
  ["MediaSource", "addSourceBuffer"], ["ManagedMediaSource", "addSourceBuffer"], ["SourceBuffer", "appendBuffer"], ["Worker", "postMessage"],
  ["SubtleCrypto", "importKey"], ["SubtleCrypto", "decrypt"], ["SubtleCrypto", "deriveKey"], ["SubtleCrypto", "deriveBits"], ["SubtleCrypto", "generateKey"],
];
const CLASSES = ["MediaSource", "ManagedMediaSource", "SourceBuffer", "SubtleCrypto", "Worker"];
let clean: Realm | null = null;

/** False when something still listens and could not be removed. */
export const shield = (): boolean => {
  if (!clean) {
    const frame = document.createElement("iframe");
    frame.hidden = true;
    frame.setAttribute("sandbox", "allow-same-origin"); // without "allow-scripts" extensions cannot get in before us (e2e: protection)
    frame.setAttribute("aria-hidden", "true");
    document.documentElement.append(frame); // stays: functions of a frame that is gone stop working
    clean = frame.contentWindow as Realm | null;
  }
  if (!clean) return true; // a browser without frames is not a reason to refuse anybody
  const ours = window as unknown as Record<string, { prototype: object } | undefined>;
  const fresh = clean as unknown as Record<string, { prototype: object } | undefined>;
  const written = (fn: unknown) => { try { return clean!.Function.prototype.toString.call(fn); } catch { return ""; } };
  const own = (fn: unknown) => written(fn).includes("[native code]");
  let safe = true;
  const found: string[] = [];
  // A class put in place of the browser's: the real one is behind it, as the parent of the copy or of its prototype.
  for (const name of CLASSES) {
    const now = ours[name];
    if (!now || !fresh[name] || written(now) === written(fresh[name]) || !own(fresh[name])) continue;
    found.push(name);
    const candidates: unknown[] = [];
    for (let x: object | null = now; x && candidates.length < 12; x = Object.getPrototypeOf(x) as object | null) candidates.push(x);
    for (let x: object | null = now.prototype; x && candidates.length < 24; x = Object.getPrototypeOf(x) as object | null) candidates.push(Object.getOwnPropertyDescriptor(x, "constructor")?.value);
    const real = candidates.find((x) => typeof x === "function" && written(x) === written(fresh[name]));
    try { Object.defineProperty(window, name, { value: real, writable: true, configurable: true, enumerable: false }); } catch { /* looked at again below */ }
    if (!real || (ours[name] as unknown) !== real) safe = false;
  }
  for (const [owner, name] of FUNCTIONS) {
    const place = ours[owner]?.prototype;
    const original = Object.getOwnPropertyDescriptor(fresh[owner]?.prototype ?? {}, name)?.value as unknown;
    const now = place && (Object.getOwnPropertyDescriptor(place, name)?.value as unknown);
    if (!place || !original) continue;
    if (!own(original)) { if (!own(now)) { found.push(`${owner}.${name}`); safe = false; } continue; }
    const changed = written(now) !== written(original);
    if (changed) found.push(`${owner}.${name}`);
    try { Object.defineProperty(place, name, { value: changed ? original : now, writable: false, configurable: false, enumerable: true }); } catch { if (changed) safe = false; }
  }
  if (found.length) diary.note("warn", `an extension listens to the player (${found.join(", ")}): ${safe ? "removed" : "could not be removed"}`);
  return safe;
};

/**
 * Chrome lets an extension copy what a <video> shows while it plays, except for protected players. An empty set of keys of
 * the kind every browser has makes ours one; the video itself needs none. Computers only: phones have no such extensions.
 */
export const noCapture = async (video: HTMLVideoElement) => {
  if (!("captureStream" in HTMLMediaElement.prototype) || /Android/.test(navigator.userAgent) || video.mediaKeys) return;
  try {
    const kind = await navigator.requestMediaKeySystemAccess("org.w3.clearkey", [{ initDataTypes: ["keyids"], videoCapabilities: [{ contentType: 'video/mp4; codecs="avc1.42E01E"' }] }]);
    await video.setMediaKeys(await kind.createMediaKeys());
  } catch (error) { diary.note("warn", `player not protected from copying: ${(error as Error).message}`); }
};
