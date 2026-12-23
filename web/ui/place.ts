/**
 * Scrolls to where the reader was, also when the page still shows its short loading outline: it waits until the page is
 * long enough, or until the reader moves by themselves.
 */
const MOVES = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
let stop = () => {};
export const returnTo = (y: number) => {
  stop();
  const until = performance.now() + 8000;
  let frame = 0;
  stop = () => { cancelAnimationFrame(frame); for (const name of MOVES) removeEventListener(name, stop); };
  const attempt = () => {
    scrollTo(0, y);
    if (document.documentElement.scrollHeight - innerHeight >= y || performance.now() > until) return stop();
    frame = requestAnimationFrame(attempt);
  };
  for (const name of MOVES) addEventListener(name, stop, { passive: true });
  attempt();
};
