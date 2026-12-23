"use client";
/*
 * The charts of the analytics pages: one line, drawn as today's app draws it. Point at, tap or arrow through one to
 * read a value. Days run in the direction of the page, places inside a lecture from left to right like the player.
 */
import { useEffect, useRef, useState } from "react";
import type { AdminText } from "@/text/admin";
import { fill } from "@/text/fill";
import { type Lang, number, spent } from "./when";

const HEIGHT = 220;
const PAD = { side: 40, far: 8, top: 10, bottom: 26 };
/** A round number at or above `max`, and the step between the lines. */
const scaleFor = (max: number) => {
  if (max <= 0) return { top: 4, step: 1 };
  const rough = max / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  let step = [1, 2, 2.5, 5, 10].map((f) => f * power).find((s) => s >= rough) ?? 10 * power;
  if (max >= 4) step = Math.max(1, Math.ceil(step));
  return { top: Math.ceil(max / step) * step, step };
};

export function Chart({ values, labels, unit, title, head, rtl, lang, t }: { values: number[]; labels: string[]; unit: string; title: string; head: string; rtl: boolean; lang: Lang; t: Pick<AdminText["reports"], "numbers" | "arrows"> }) {
  const plot = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [at, setAt] = useState(-1);
  useEffect(() => {
    const watch = new ResizeObserver(([box]) => setWidth(Math.max(240, Math.round(box!.contentRect.width))));
    watch.observe(plot.current!);
    return () => watch.disconnect();
  }, []);
  useEffect(() => setAt(-1), [values]);
  const last = values.length - 1;
  const scale = scaleFor(Math.max(0, ...values));
  const inner = width - PAD.side - PAD.far;
  const floor = HEIGHT - PAD.bottom;
  const x = (i: number) => { const ratio = last > 0 ? i / last : 0.5; return rtl ? PAD.far + inner * (1 - ratio) : PAD.side + inner * ratio; };
  const y = (v: number) => floor - (v / scale.top) * (floor - PAD.top);
  const read = (v: number) => `${number(v, lang)}${unit ? ` ${unit}` : ""}`;
  const line = values.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join("");
  const ticks = Array.from({ length: Math.round(scale.top / scale.step) + 1 }, (_, i) => i * scale.step);
  const point = (event: React.PointerEvent<SVGSVGElement>) => {
    const ratio = (event.clientX - event.currentTarget.getBoundingClientRect().left - (rtl ? PAD.far : PAD.side)) / inner;
    setAt(Math.max(0, Math.min(last, Math.round((rtl ? 1 - ratio : ratio) * last))));
  };
  const key = (event: React.KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!step) return;
    event.preventDefault();
    setAt((now) => (now < 0 ? last : Math.max(0, Math.min(last, now + (rtl ? -step : step)))));
  };
  const marks = last > 1 ? [0, Math.floor(last / 2), last] : values.map((_, i) => i);
  const shown = at >= 0 && at <= last;
  return (
    <div className="chart">
      <div className="chart-plot" dir="ltr" ref={plot} style={{ minHeight: HEIGHT }}>
        {width > 0 && (
          <svg className="chart-svg" width={width} height={HEIGHT} viewBox={`0 0 ${width} ${HEIGHT}`} role="img" aria-label={`${title}. ${t.arrows}`} tabIndex={0} onPointerMove={point} onPointerDown={point} onPointerLeave={(e) => e.pointerType === "mouse" && setAt(-1)} onBlur={() => setAt(-1)} onKeyDown={key}>
            {ticks.map((v) => <g key={v}><line className="chart-grid" x1={rtl ? PAD.far : PAD.side} x2={rtl ? width - PAD.side : width - PAD.far} y1={y(v)} y2={y(v)} /><text className="chart-tick" x={rtl ? width - 4 : 4} y={y(v) + 4} textAnchor={rtl ? "end" : "start"}>{number(v, lang)}</text></g>)}
            {/* Anchored inwards at both ends so that the first and last stay inside. */}
            {marks.map((i) => <text key={i} className="chart-tick" x={x(i)} y={HEIGHT - 6} textAnchor={x(i) < width * 0.2 ? "start" : x(i) > width * 0.8 ? "end" : "middle"}>{labels[i]}</text>)}
            {last >= 0 && <><path className="chart-area" d={`${line}L${x(last).toFixed(1)} ${floor}L${x(0).toFixed(1)} ${floor}Z`} /><path className="chart-line" d={line} /></>}
            {last === 0 && <circle className="chart-dot" cx={x(0)} cy={y(values[0]!)} r={4} />}
            {shown && <><line className="chart-cross" x1={x(at)} x2={x(at)} y1={PAD.top} y2={floor} /><circle className="chart-dot" cx={x(at)} cy={y(values[at]!)} r={4.5} /></>}
          </svg>
        )}
        {shown && <div className="chart-tip" dir={lang === "ar" ? "rtl" : "ltr"} aria-live="polite" ref={(tip) => { if (tip) { tip.style.left = `${Math.max(0, Math.min(width - tip.offsetWidth, x(at) - tip.offsetWidth / 2))}px`; tip.style.top = `${Math.max(0, y(values[at]!) - tip.offsetHeight - 12)}px`; } }}><strong className="num">{read(values[at]!)}</strong><span>{labels[at]}</span></div>}
      </div>
      <details className="chart-data"><summary className="small faint">{t.numbers}</summary><table><thead><tr><th scope="col">{head}</th><th scope="col">{title}</th></tr></thead><tbody>{values.map((v, i) => <tr key={i}><td>{labels[i]}</td><td className="num">{read(v)}</td></tr>)}</tbody></table></details>
    </div>
  );
}

type Totals = Record<keyof AdminText["reports"]["stats"], number>;
export type Trend = Pick<AdminText["reports"], "span" | "summary" | "dayByDay" | "what" | "numbers" | "arrows" | "day" | "noCompare" | "compare" | "under" | "hm" | "m" | "stats" | "measures">;
/** Everything that follows the chosen number of days: the totals, if there are any, and the chart. */
export function Trends({ days, series, show, totals, title, lang, t, dayForms }: { days: string[]; series: Record<string, number[] | undefined>; show: string[]; totals?: Record<number, Totals & { before: Totals }>; title?: string; lang: Lang; t: Trend; dayForms: AdminText["days"] }) {
  const [span, setSpan] = useState(30);
  const [measure, setMeasure] = useState(show[0]!);
  const [, name, unit] = t.measures[measure]!;
  const text = new Intl.DateTimeFormat(lang === "ar" ? "ar-IQ-u-nu-latn" : "en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  const now = totals?.[span];
  return (
    <>
      <fieldset className="seg range"><legend className="sr-only">{t.span}</legend>{[7, 30, 90].map((n) => <label key={n}><input type="radio" name="range" value={n} checked={n === span} onChange={() => setSpan(n)} />{fill(n < 11 ? dayForms.few : dayForms.many, { n })}</label>)}</fieldset>
      {now && (
        <section className="stats" aria-label={t.summary} aria-live="polite">
          {(Object.keys(t.stats) as (keyof Trend["stats"])[]).map((key) => {
            const value = now[key] ?? 0;
            const before: number | undefined = now.before[key];
            const change = before ? Math.round(((value - before) / before) * 100) : null;
            return <div className="stat" key={key}><p className="stat-label">{t.stats[key]}</p><p className="stat-value">{key === "watchSeconds" ? spent(value, t) : number(value, lang)}</p><p className="stat-change" data-trend={change === null || !change ? "same" : change > 0 ? "up" : "down"}>{change === null ? t.noCompare : `${change > 0 ? "▲ " : change < 0 ? "▼ " : ""}${fill(t.compare, { n: Math.abs(change) })}`}</p></div>;
          })}
        </section>
      )}
      <section className="panel stack" aria-labelledby="trend-title">
        <h2 className="panel-title" id="trend-title">{title ?? t.dayByDay}</h2>
        <fieldset className="seg seg-small"><legend className="sr-only">{t.what}</legend>{show.map((key) => <label key={key}><input type="radio" name="measure" value={key} checked={key === measure} onChange={() => setMeasure(key)} />{t.measures[key]![0]}</label>)}</fieldset>
        <Chart values={(series[measure] ?? []).slice(-span)} labels={days.slice(-span).map((day) => text.format(new Date(`${day}T00:00:00Z`)))} unit={unit} title={name} head={t.day} rtl={lang === "ar"} lang={lang} t={t} />
      </section>
    </>
  );
}
