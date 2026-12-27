/**
 * Liquid glass for the tab bar: the bending of what is behind the rim, and the lens that slides and follows a finger.
 * Only Chromium can bend a backdrop (an SVG filter in backdrop-filter). Elsewhere the glass is frosted, from the CSS alone.
 */

/** A displacement map for a capsule of this size: red moves sideways, green up and down, 128 stays. */
function map(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const draw = canvas.getContext("2d")!;
  const image = draw.createImageData(width, height);
  const radius = height / 2;
  const bezel = Math.min(22, radius);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    // From the nearest point of the capsule's middle line: the direction is the rim's normal.
    const dx = x + 0.5 - Math.min(Math.max(x + 0.5, radius), width - radius);
    const dy = y + 0.5 - radius;
    const away = Math.hypot(dx, dy) || 1;
    const depth = Math.max(0, Math.min(1, (radius - away) / bezel)); // 0 at the edge, 1 where the glass is flat
    const bend = (1 - depth) ** 2; // a rounded rim: steepest at the very edge
    const i = (y * width + x) * 4;
    image.data[i] = 128 - (dx / away) * bend * 127; // inwards, as a convex lens does
    image.data[i + 1] = 128 - (dy / away) * bend * 127;
    image.data[i + 2] = 128;
    image.data[i + 3] = 255;
  }
  draw.putImageData(image, 0, 0);
  return canvas.toDataURL();
}

/** Keeps the map of one piece of glass the size of that piece. */
export function refract(glass: HTMLElement, filter: SVGFilterElement) {
  if (!("userAgentData" in navigator)) return () => {}; // Safari and Firefox would drop the whole blur
  const image = filter.querySelector("feImage")!;
  const watch = new ResizeObserver(() => {
    const { offsetWidth: width, offsetHeight: height } = glass;
    if (!width || !height) return;
    image.setAttribute("width", String(width));
    image.setAttribute("height", String(height));
    image.setAttribute("href", map(width, height));
    glass.dataset.refract = "";
  });
  watch.observe(glass);
  return () => watch.disconnect();
}

/** The lens rests under the tab of the current page. A finger can take it and leave it on another tab. */
export function lens(bar: HTMLElement) {
  const tabs = () => [...bar.querySelectorAll<HTMLAnchorElement>("a.tab")];
  const put = (x: number, width: number) => { bar.style.setProperty("--x", `${x}px`); bar.style.setProperty("--w", `${width}px`); };
  const rest = () => {
    const on = bar.querySelector<HTMLElement>('a.tab[aria-current="page"]');
    if (!on?.offsetWidth) return void delete bar.dataset.lens;
    put(on.getBoundingClientRect().left - bar.getBoundingClientRect().left, on.offsetWidth);
    bar.dataset.lens = "";
  };
  let from: number | null = null;
  let dragged = false;
  const nearest = (x: number) => tabs().reduce((best, tab) => {
    const middle = (el: Element) => { const r = el.getBoundingClientRect(); return Math.abs(x - (r.left + r.width / 2)); };
    return middle(tab) < middle(best) ? tab : best;
  });
  const down = (e: PointerEvent) => { if (!e.button && (e.target as Element).closest("a.tab")) { from = e.clientX; dragged = false; bar.dataset.held = ""; } };
  const move = (e: PointerEvent) => {
    if (from === null || (!dragged && Math.abs(e.clientX - from) < 8)) return;
    if (!dragged) { dragged = true; bar.setPointerCapture(e.pointerId); bar.dataset.drag = ""; bar.dataset.lens = ""; }
    const box = bar.getBoundingClientRect();
    const width = tabs()[0]!.offsetWidth;
    put(Math.max(0, Math.min(box.width - width, e.clientX - box.left - width / 2)), width);
  };
  const up = (e: PointerEvent) => {
    if (from === null) return;
    const chosen = dragged && e.type === "pointerup" ? nearest(e.clientX) : null;
    from = null;
    delete bar.dataset.held;
    delete bar.dataset.drag;
    if (chosen) chosen.click();
    rest();
  };
  const current = new MutationObserver(rest);
  current.observe(bar, { subtree: true, childList: true, attributeFilter: ["aria-current"] });
  const size = new ResizeObserver(rest);
  size.observe(bar);
  bar.addEventListener("pointerdown", down);
  bar.addEventListener("pointermove", move);
  bar.addEventListener("pointerup", up);
  bar.addEventListener("pointercancel", up);
  return () => { current.disconnect(); size.disconnect(); bar.removeEventListener("pointerdown", down); bar.removeEventListener("pointermove", move); bar.removeEventListener("pointerup", up); bar.removeEventListener("pointercancel", up); };
}
