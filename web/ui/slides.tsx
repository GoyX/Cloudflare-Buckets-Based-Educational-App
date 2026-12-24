"use client";
/**
 * The slides at the top of the home page. They lie side by side in a row that is scrolled, so a finger moves them as it
 * moves anything else, in both writing directions and without a script. The script adds the arrows, the dots and the clock.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { ShownSlide, SlideLook } from "@/server/core/slides";
import type { Text } from "@/text";
import { fill } from "@/text/fill";
import { Go } from "./go";
import { Icon } from "./icon";

const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
export function Slides({ items, look, t }: { items: ShownSlide[]; look: SlideLook; t: Text["home"]["slides"] }) {
  const row = useRef<HTMLUListElement>(null);
  const [at, setAt] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [resting, setResting] = useState(false);
  const many = items.length > 1;
  const go = useCallback((to: number) => {
    const box = row.current;
    const slide = box?.children[to] as HTMLElement | undefined;
    if (!box || !slide) return;
    // Measured, not counted: in Arabic the row runs the other way and its numbers are negative.
    box.scrollBy({ left: slide.getBoundingClientRect().left - box.getBoundingClientRect().left, behavior: still() ? "instant" : "smooth" });
  }, []);
  useEffect(() => { if (look.auto && many && !still()) setPlaying(true); }, [look.auto, many]);
  useEffect(() => {
    const box = row.current;
    if (!box || !many) return;
    const seen = new IntersectionObserver((all) => { for (const x of all) if (x.isIntersecting) setAt([...box.children].indexOf(x.target)); }, { root: box, threshold: 0.6 });
    for (const slide of box.children) seen.observe(slide);
    return () => seen.disconnect();
  }, [many, items]);
  useEffect(() => {
    if (!playing || resting) return;
    const last = at === items.length - 1;
    if (last && !look.loop) return setPlaying(false);
    const timer = setInterval(() => { if (document.visibilityState === "visible") go(last ? 0 : at + 1); }, look.seconds * 1000);
    return () => clearInterval(timer);
  }, [playing, resting, at, items.length, look.loop, look.seconds, go]);

  const first = at === 0, last = at === items.length - 1;
  const step = (by: 1 | -1) => go((at + by + items.length) % items.length);
  return (
    <section className="slides" data-shape={look.shape} aria-roledescription="carousel" aria-label={t.label} onPointerEnter={() => setResting(true)} onPointerLeave={() => setResting(false)} onFocus={(e) => { if (e.target.matches(":focus-visible")) setResting(true); }} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setResting(false); }} onTouchStart={() => setResting(true)} onTouchEnd={() => setTimeout(() => setResting(false), 4000)}>
      <ul ref={row} className="slides-row" tabIndex={many ? 0 : undefined} aria-label={many ? t.label : undefined}>
        {items.map((s, i) => <li key={s.id} className="slide" aria-label={many ? fill(t.slide, { n: i + 1, total: items.length }) : undefined}><Slide slide={s} first={i === 0} t={t} /></li>)}
      </ul>
      {many && (look.arrows || look.dots || look.auto) && (
        <div className="slides-bar">
          {look.auto && <button type="button" className="doc-tool" aria-label={playing ? t.pause : t.play} onClick={() => { setPlaying(!playing); setResting(false); }}><Icon name={playing ? "pause" : "play"} size="sm" /></button>}
          {look.dots && <span className="slides-dots">{items.map((s, i) => <button key={s.id} type="button" aria-label={fill(t.slide, { n: i + 1, total: items.length })} aria-current={i === at ? "true" : undefined} onClick={() => go(i)} />)}</span>}
          {look.arrows && <span className="slides-arrows"><button type="button" className="doc-tool" aria-label={t.previous} disabled={first && !look.loop} onClick={() => step(-1)}><Icon name="arrow" className="i-back" /></button><button type="button" className="doc-tool" aria-label={t.next} disabled={last && !look.loop} onClick={() => step(1)}><Icon name="arrow" flip /></button></span>}
        </div>
      )}
    </section>
  );
}
function Slide({ slide: s, first, t }: { slide: ShownSlide; first: boolean; t: Text["home"]["slides"] }) {
  const away = /^https:/.test(s.link);
  const said = !!(s.title || s.text || s.button);
  const inside = (
    <>
      <span className="slide-picture">
        <picture>
          {s.still && <source media="(prefers-reduced-motion: reduce)" srcSet={`/slides/${s.still}`} />}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`/slides/${s.image}`} alt={s.alt} width={s.width} height={s.height} loading={first ? "eager" : "lazy"} fetchPriority={first ? "high" : undefined} decoding="async" draggable={false} />
        </picture>
      </span>
      {said && (
        <span className="slide-text">
          {s.title && <strong className="slide-title" dir="auto">{s.title}</strong>}
          {s.text && <span className="slide-body" dir="auto">{s.text}</span>}
          {s.button && <span className="btn btn-sm">{s.button}<Icon name="arrow" flip /></span>}
        </span>
      )}
      {away && <span className="sr-only">({t.newTab})</span>}
    </>
  );
  // One link for the whole slide: the button on it is a picture of a button, or there would be two links to the same place.
  return !s.link ? <div className="slide-in">{inside}</div> : away ? <a className="slide-in" href={s.link} target="_blank" rel="noopener noreferrer" draggable={false}>{inside}</a> : <Go className="slide-in" href={s.link} draggable={false}>{inside}</Go>;
}
