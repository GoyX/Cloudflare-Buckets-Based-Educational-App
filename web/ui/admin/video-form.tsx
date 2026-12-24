"use client";
import { LADDER, OVER, RULE_LIMITS, TOPS, type VideoRules } from "@/encoder/rules";
import type { AdminText } from "@/text/admin";
import { fill } from "@/text/fill";
import type { Action } from "../form";
import { Ask, Press } from "./act";

/** What new videos may be, and which versions of them are stored. */
export function VideoForm({ action, rules, t }: { action: Action; rules: VideoRules; t: AdminText["settings"]["video"] }) {
  const amount = (name: keyof typeof RULE_LIMITS, label: string) => <div className="field" key={name}><label htmlFor={`video-${name}`}>{label}</label><input type="number" name={name} id={`video-${name}`} className="input" required step={1} min={RULE_LIMITS[name][0]} max={RULE_LIMITS[name][1]} defaultValue={rules[name]} inputMode="numeric" /></div>;
  return (
    <Ask action={action}>
      <div className="form">
        <p className="muted small">{t.about}</p>
        <div className="pair">
          {amount("maxGb", t.maxGb)}
          <div className="field"><label htmlFor="video-maxHeight">{t.maxHeight}</label><select name="maxHeight" id="video-maxHeight" className="input select" defaultValue={rules.maxHeight}>{TOPS.map((n) => <option key={n} value={n}>{t.heights[n]}</option>)}</select></div>
          <div className="field"><label htmlFor="video-over">{t.over}</label><select name="over" id="video-over" className="input select" defaultValue={rules.over}>{OVER.map((x) => <option key={x} value={x}>{t.overs[x]}</option>)}</select></div>
        </div>
        <fieldset className="plain stack" aria-describedby="video-versions-hint">
          <legend className="label">{t.versions}</legend>
          <label className="check"><input type="checkbox" name="original" className="switch" defaultChecked={rules.original} aria-describedby="video-original-hint" />{t.original}</label>
          <p className="muted small" id="video-original-hint">{t.originalHint}</p>
          {LADDER.map((n) => <label className="check" key={n}><input type="checkbox" name={`q${n}`} className="switch" defaultChecked={rules[`q${n}`]} />{fill(t.rung, { n })}</label>)}
          <p className="muted small" id="video-versions-hint">{t.versionsHint}</p>
        </fieldset>
        <div className="pair">{LADDER.map((n) => amount(`kbps${n}`, fill(t.kbps, { n })))}</div>
        <Press className="btn btn-block">{t.save}</Press>
      </div>
    </Ask>
  );
}
