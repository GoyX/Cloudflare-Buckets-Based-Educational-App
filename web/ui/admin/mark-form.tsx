"use client";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { CHOICES, LIMITS, type Look, TEXT_MAX, lookOf } from "@/mark/look";
import type { AdminText } from "@/text/admin";
import type { Action } from "../form";
import { videoMark } from "../video-mark";
import { Ask, Press } from "./act";

type Words = AdminText["settings"]["mark"];
/** The number over the videos: every control changes the preview at once, and students only after saving. */
export function MarkForm({ action, look, t }: { action: Action; look: Look; t: Words }) {
  const form = useRef<HTMLDivElement>(null);
  const screen = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(look);
  useEffect(() => { if (now.on && screen.current) return videoMark(screen.current, "1042", now); }, [now]);
  const read = () => {
    const data = new FormData(form.current!.closest("form")!);
    const on = (name: string) => data.get(name) !== null;
    const { look: next, wrong } = lookOf({ ...Object.fromEntries(data), on: on("on"), guard: on("guard"), uneven: on("uneven") });
    if (!wrong.length) setNow(next); // half a number is not shown
  };
  const Tick = ({ name, hint }: { name: "on" | "guard" | "uneven"; hint?: string }) => <><label className="check"><input type="checkbox" name={name} className="switch" defaultChecked={look[name]} aria-describedby={hint && `mark-${name}-hint`} />{t[name]}</label>{hint && <p className="muted small" id={`mark-${name}-hint`}>{hint}</p>}</>;
  const Pick = ({ name, words }: { name: keyof typeof CHOICES; words: Record<string, string> }) => <div className="field"><label htmlFor={`mark-${name}`}>{t[name]}</label><select name={name} id={`mark-${name}`} className="input select" defaultValue={look[name]}>{CHOICES[name].map((x) => <option key={x} value={x}>{words[x]}</option>)}</select></div>;
  const Amount = ({ name, hint }: { name: keyof typeof LIMITS; hint?: string }) => <div className="field"><label htmlFor={`mark-${name}`}>{t[name]}</label><input type="number" name={name} id={`mark-${name}`} className="input" required step={name === "speed" ? 0.1 : 1} min={LIMITS[name][0]} max={LIMITS[name][1]} defaultValue={look[name]} inputMode={name === "angle" ? undefined : name === "speed" ? "decimal" : "numeric"} aria-describedby={hint && `mark-${name}-hint`} />{hint && <span className="hint" id={`mark-${name}-hint`}>{hint}</span>}</div>;
  const Part = ({ title, children }: { title: string; children: ReactNode }) => <fieldset className="plain stack"><legend className="label">{title}</legend>{children}</fieldset>;
  return (
    <Ask action={action}>
      <div className="form" ref={form} onChange={read}>
        <p className="muted small">{t.about}</p>
        {Tick({ name: "guard", hint: t.guardHint })}
        {Tick({ name: "on" })}
        <div className="player mark-preview" ref={screen} role="img" aria-label={t.preview} dir="ltr" />
        {Part({ title: t.content, children: <>
          {Pick({ name: "show", words: t.shows })}
          <div className="field"><label htmlFor="mark-text">{t.text}</label><input name="text" id="mark-text" className="input" dir="auto" maxLength={TEXT_MAX} defaultValue={look.text} aria-describedby="mark-text-hint" /><span className="hint" id="mark-text-hint">{t.textHint}</span></div>
        </> })}
        {Part({ title: t.look, children: <div className="pair">
          {Pick({ name: "colour", words: t.colours })}
          <div className="field"><label htmlFor="mark-tint">{t.tint}</label><input type="color" name="tint" id="mark-tint" className="input" defaultValue={look.tint} /></div>
          {Amount({ name: "opacity" })}{Amount({ name: "size" })}{Pick({ name: "weight", words: t.weights })}{Amount({ name: "angle" })}{Amount({ name: "copies" })}
        </div> })}
        {Part({ title: t.movement, children: <>
          <div className="pair">{Pick({ name: "place", words: t.places })}{Pick({ name: "motion", words: t.motions })}{Amount({ name: "speed" })}{Pick({ name: "rhythm", words: t.rhythms })}{Amount({ name: "every" })}{Amount({ name: "stay", hint: t.stayHint })}</div>
          {Tick({ name: "uneven", hint: t.unevenHint })}
          <p className="muted small">{t.calm}</p>
        </> })}
      </div>
      <Press className="btn btn-block">{t.save}</Press>
    </Ask>
  );
}
