/**
 * The student's number over the picture. Nothing in a browser can stop a camera or a screen recorder; this makes every
 * copy say whose it is. It lies inside the player, so it is there in full screen too. How it looks and moves is the super
 * admin's choice (mark/look.ts).
 */
import type { Look } from "@/mark/look";

/** Where on the picture it stands, in percent of the free room: 0 touches one edge and 100 the other, whatever its size. */
type Spot = [x: number, y: number];
const between = (from: number, to: number) => from + Math.random() * (to - from);
const CORNERS: Spot[] = [[4, 5], [96, 5], [96, 84], [4, 84]];
const FIXED: Partial<Record<Look["place"], Spot>> = { center: [50, 45], top: [50, 5], bottom: [50, 84], topLeft: CORNERS[0]!, topRight: CORNERS[1]!, bottomRight: CORNERS[2]!, bottomLeft: CORNERS[3]! };

const one = (player: HTMLElement, number: string, look: Look, index: number, video: HTMLVideoElement | null) => {
  const mark = document.createElement("span");
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const motion = calm && look.motion !== "none" ? "fade" : look.motion;
  const strength = look.opacity / 100;
  const ms = look.speed * 1000;
  const wait = (seconds: number) => seconds * 1000 * (look.uneven ? between(0.6, 1.4) : 1);
  let turn = index;
  let spot: Spot = [50, 50];
  let shown = false;
  let drifts = false;

  const said = () => {
    const now = look.show === "time" ? ` · ${new Date().toLocaleString("en-GB", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).replace(", ", " ")}` : "";
    return look.show === "text" ? look.text : [look.text, number + now].filter(Boolean).join(" ");
  };
  const at = ([x, y]: Spot) => `translate(${-x}%, ${-y}%) rotate(${look.angle}deg)`;
  const nextSpot = (): Spot => {
    if (look.place === "corners") return CORNERS[turn++ % 4]!;
    const fixed = FIXED[look.place];
    // Several copies at one fixed place stand below each other.
    if (fixed) return [fixed[0], (fixed[1] + index * 16) % 90];
    // Several copies share the height, so that they never lie on each other.
    return [between(3, 97), between(5 + (index * 80) / look.copies, 5 + ((index + 1) * 80) / look.copies)];
  };
  /** The picture itself, without the black beside or above it: a number out there would be cut off with it. From where the mark's own zero is. */
  const picture = () => {
    const all = (video ?? player).getBoundingClientRect();
    mark.style.cssText = "left:0;top:0";
    const zero = mark.getBoundingClientRect();
    const scale = video?.videoWidth && video.videoHeight ? Math.min(all.width / video.videoWidth, all.height / video.videoHeight) : 0;
    const [width, height] = scale ? [video!.videoWidth * scale, video!.videoHeight * scale] : [all.width, all.height];
    return { x: all.left - zero.left + (all.width - width) / 2, y: all.top - zero.top + (all.height - height) / 2, width, height };
  };
  let on = { x: 0, y: 0, width: 0, height: 0 };
  /** Writes everything again: somebody who hides or changes it gets it back. */
  const draw = () => {
    mark.className = "video-mark num";
    mark.setAttribute("aria-hidden", "true");
    mark.removeAttribute("hidden");
    mark.textContent = said();
    if (mark.parentElement !== player) player.append(mark);
    on = picture();
    mark.style.cssText = `left:${on.x + (spot[0] / 100) * on.width}px;top:${on.y + (spot[1] / 100) * on.height}px;transform:${at(spot)};opacity:${shown ? strength : 0};font-size:${look.size}px;font-weight:${look.weight}${look.colour === "own" ? `;color:${look.tint};mix-blend-mode:normal` : ""}`;
    watch.takeRecords(); // our own writing is not somebody else's
  };
  const appear = () => {
    const from: Keyframe = { opacity: 0 }, to: Keyframe = { opacity: strength };
    if (motion === "slide") { from.transform = `translateX(${spot[0] < 50 ? -120 : 120}px) ${at(spot)}`; to.transform = at(spot); }
    if (motion === "zoom") { from.transform = `${at(spot)} scale(0.2)`; to.transform = `${at(spot)} scale(1)`; }
    return [from, to];
  };
  const show = () => { spot = nextSpot(); shown = true; present(); };
  const present = () => {
    for (const old of mark.getAnimations?.() ?? []) old.cancel();
    draw();
    drifts = motion === "drift";
    if (motion === "none" || !mark.animate) return;
    if (motion === "blink") return void mark.animate([{ opacity: strength }, { opacity: strength * 0.15 }], { duration: ms, iterations: Infinity, direction: "alternate", easing: "ease-in-out" });
    if (drifts) {
      const to = look.place === "random" || look.place === "corners" ? nextSpot() : [spot[0] > 50 ? 4 : 96, spot[1]] as Spot;
      const move = `translate(${((to[0] - spot[0]) / 100) * (on.width - mark.offsetWidth)}px, ${((to[1] - spot[1]) / 100) * (on.height - mark.offsetHeight)}px)`;
      mark.animate([{ transform: at(spot) }, { transform: `${move} ${at(spot)}` }], { duration: (look.rhythm === "always" ? look.every : look.stay) * 1000, iterations: Infinity, direction: "alternate", easing: "ease-in-out" });
      return void mark.animate([{ opacity: 0 }, { opacity: strength }], { duration: Math.min(ms, 1000) });
    }
    mark.animate(appear(), { duration: ms, easing: "ease-out" });
  };
  const hide = (then: () => void) => {
    const end = () => { shown = false; for (const old of mark.getAnimations?.() ?? []) old.cancel(); draw(); then(); };
    if (motion === "none" || motion === "blink" || !mark.animate) return end();
    const frames = drifts ? [{ opacity: strength }, { opacity: 0 }] : appear().reverse();
    mark.animate(frames, { duration: Math.min(ms, 1000), easing: "ease-in", fill: "forwards" });
    timer = setTimeout(end, Math.min(ms, 1000));
  };
  let timer: ReturnType<typeof setTimeout>;
  let mend: ReturnType<typeof setTimeout> | undefined;
  const run = () => {
    show();
    const every = wait(look.every);
    if (look.rhythm === "always") timer = setTimeout(() => hide(run), every);
    else {
      const stay = Math.min(wait(look.stay), every);
      timer = setTimeout(() => hide(() => { timer = setTimeout(run, every - stay); }), stay);
    }
  };
  const mended = () => (shown ? present() : draw());
  // Taken away: back at once. Changed: back a moment later, so that two sides never race each other.
  const watch = new MutationObserver(() => { if (mark.parentElement !== player) mended(); else mend ??= setTimeout(() => { mend = undefined; mended(); }, 250); });
  watch.observe(player, { childList: true });
  watch.observe(mark, { attributes: true, childList: true, characterData: true, subtree: true });
  run();
  // Full screen, a turned phone, or a film whose shape has just become known: the same place on the new picture.
  const again = () => { if (shown) present(); };
  const sized = new ResizeObserver(again);
  sized.observe(video ?? player);
  video?.addEventListener("resize", again);
  document.addEventListener("fullscreenchange", again);
  return () => { sized.disconnect(); video?.removeEventListener("resize", again); document.removeEventListener("fullscreenchange", again); clearTimeout(timer); clearTimeout(mend); watch.disconnect(); mark.remove(); };
};
export const videoMark = (player: HTMLElement, number: string, look: Look, video: HTMLVideoElement | null = null) => {
  const all = Array.from({ length: look.copies }, (_, i) => one(player, number, look, i, video));
  return () => { for (const end of all) end(); };
};
