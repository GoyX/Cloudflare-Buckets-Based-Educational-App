/** How fast the app is for real visitors: numbers and the kind of page, nothing about the person. Sent once, when they leave. */
let started = false;
export const measure: Record<string, number> = {};
export const vitals = () => {
  if (started || !("PerformanceObserver" in window) || /^\/(reset-password|verify)\//.test(location.pathname)) return;
  started = true;
  const page = location.pathname;
  const watch = (type: string, read: (entries: PerformanceEntry[]) => void, more = {}) => { try { new PerformanceObserver((list) => read(list.getEntries())).observe({ type, buffered: true, ...more }); } catch { /* not in this browser */ } };
  watch("largest-contentful-paint", (e) => { measure.LCP = e.at(-1)!.startTime; });
  watch("paint", (e) => { for (const x of e) if (x.name === "first-contentful-paint") measure.FCP = x.startTime; });
  let value = 0, first = 0, last = 0;
  watch("layout-shift", (e) => {
    for (const x of e as (PerformanceEntry & { hadRecentInput: boolean; value: number })[]) {
      if (x.hadRecentInput) continue;
      if (value && x.startTime - last < 1000 && x.startTime - first < 5000) value += x.value; else { value = x.value; first = x.startTime; }
      last = x.startTime;
      measure.CLS = Math.max(measure.CLS ?? 0, value);
    }
  });
  const taps = new Map<number, number>();
  watch("event", (e) => { for (const x of e as (PerformanceEntry & { interactionId?: number })[]) if (x.interactionId) taps.set(x.interactionId, Math.max(taps.get(x.interactionId) ?? 0, x.duration)); }, { durationThreshold: 40 });
  const [open] = performance.getEntriesByType("navigation") as PerformanceNavigationTiming[];
  if (open?.responseStart) measure.TTFB = open.responseStart;
  let sent = false;
  document.addEventListener("visibilitychange", () => {
    if (sent || document.visibilityState !== "hidden") return;
    sent = true;
    const slowest = [...taps.values()].sort((a, b) => b - a);
    if (slowest.length) measure.INP = slowest[Math.min(slowest.length - 1, Math.floor(slowest.length / 50))]!;
    navigator.sendBeacon?.("/api/vitals", new Blob([JSON.stringify({ path: page, values: measure })], { type: "application/json" }));
  });
};
