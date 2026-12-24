/**
 * Full screen always means our own player, with the student's number and our messages in it. iPhones, and the browsers
 * inside other apps, do not let a page fill the screen and offer Apple's or the app's video player instead, where nothing
 * of ours can be shown. There the player fills the window itself; to the player's own buttons it looks like the real thing.
 */
import { diary } from "./diary";

type Presented = HTMLVideoElement & { webkitPresentationMode?: string; webkitSetPresentationMode?: (mode: string) => void; webkitDisplayingFullscreen?: boolean; webkitExitFullscreen?: () => void };
type OldDocument = Document & { webkitFullscreenEnabled?: boolean };
let ours = false;
let full: { element: Element; box: Element } | null = null;

const changed = () => document.dispatchEvent(new Event("fullscreenchange"));
const leave = () => {
  if (!full) return;
  full.box.classList.remove("is-full");
  document.documentElement.classList.remove("has-full");
  full = null;
  changed();
};
/** The player's own box asks from inside the shadow tree of <video-skin>. */
const boxOf = (element: Element): Element | null => { const root = element.getRootNode(); return element.closest(".player") ?? (root instanceof ShadowRoot ? boxOf(root.host) : null); };
const enter = (element: Element) => {
  const box = boxOf(element);
  if (!box) throw new TypeError("only the player can fill the window");
  if (full?.element === element) return;
  leave();
  full = { element, box };
  box.classList.add("is-full");
  document.documentElement.classList.add("has-full");
  changed();
};
/** Before the player starts, because it looks only once at what the browser can do. */
export const fillWindow = () => {
  if (ours || document.fullscreenEnabled || (document as OldDocument).webkitFullscreenEnabled) return;
  ours = true;
  Object.defineProperties(document, {
    fullscreenEnabled: { configurable: true, get: () => true },
    fullscreenElement: { configurable: true, get: () => full?.element ?? null },
    exitFullscreen: { configurable: true, value: async () => leave() },
  });
  Object.defineProperty(HTMLElement.prototype, "requestFullscreen", { configurable: true, writable: true, value: async function (this: HTMLElement) { enter(this); } });
  document.addEventListener("keydown", (event) => { if (event.key === "Escape") leave(); });
};
/** A player that got into the system's one all the same, by a gesture for example, comes back into ours. */
export const keepOurPlayer = (video: HTMLVideoElement, skin: HTMLElement, marked: boolean, signal: AbortSignal) => {
  const inner = video as Presented;
  if (marked) {
    // The small floating window shows the bare picture, so it goes together with the number.
    inner.disablePictureInPicture = true;
    for (const button of skin.shadowRoot?.querySelectorAll<HTMLElement>("media-pip-button") ?? []) button.style.setProperty("display", "none", "important");
  }
  let wasPlaying = false;
  const back = () => {
    const mode = inner.webkitPresentationMode ?? (inner.webkitDisplayingFullscreen ? "fullscreen" : "inline");
    if (mode === "inline" || (mode === "picture-in-picture" && !marked)) return;
    wasPlaying ||= !inner.paused;
    diary.note("info", `back from the system's player (${mode})`);
    if (inner.webkitSetPresentationMode) inner.webkitSetPresentationMode("inline"); else inner.webkitExitFullscreen?.();
    if (mode === "fullscreen" && ours) enter(skin.shadowRoot?.querySelector("media-container") ?? skin);
  };
  // An iPhone stops the video when it leaves the system's player.
  const goOn = () => { if (wasPlaying) { wasPlaying = false; void inner.play().catch(() => {}); } };
  inner.addEventListener("webkitbeginfullscreen", back, { signal });
  inner.addEventListener("webkitpresentationmodechanged", () => { back(); if (inner.webkitPresentationMode === "inline") goOn(); }, { signal });
  inner.addEventListener("webkitendfullscreen", goOn, { signal });
  signal.addEventListener("abort", () => { if (full?.box.contains(skin)) leave(); }, { once: true });
};
