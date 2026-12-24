/**
 * The student's number over the picture, faint and somewhere else every quarter of a minute. Nothing in a browser can stop
 * a camera or a screen recorder; this makes every copy say whose it is. It lies inside the player, so it is there in full screen too.
 */
const MOVE_MS = 15_000;
export const videoMark = (player: Element, text: string) => {
  const mark = document.createElement("span");
  const place = () => {
    // Somebody who takes it away or hides it gets it back.
    mark.className = "video-mark num";
    mark.setAttribute("aria-hidden", "true");
    mark.removeAttribute("hidden");
    mark.textContent = text;
    mark.style.cssText = `inset-inline-start:${Math.round(5 + Math.random() * 70)}%;inset-block-start:${Math.round(8 + Math.random() * 66)}%`;
    if (mark.parentElement !== player) player.append(mark);
  };
  place();
  const timer = setInterval(place, MOVE_MS);
  const watch = new MutationObserver(() => { if (mark.parentElement !== player) place(); });
  watch.observe(player, { childList: true });
  return () => { clearInterval(timer); watch.disconnect(); mark.remove(); };
};
