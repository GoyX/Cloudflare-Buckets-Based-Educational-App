"use client";
/** The splash screen: when it plays, what stands at its bottom and where else that is shown. The preview is drawn by the same code as the real one. */
import { useRef, useState } from "react";
import { saveSplash, splashUpload } from "@/app/(admin)/actions";
import { KINDS, LIMITS, LINES_MAX, LINE_MAX, SCREENS, SIDES, SIZES, type Line, type Screen, type Splash, WHERE, splashHtml } from "@/splash/look";
import type { AdminText } from "@/text/admin";
import { fill } from "@/text/fill";
import { type Outcome, Told, notSent } from "../form";
import { Icon } from "../icon";
import { iconAt } from "../site-icon";
import { working } from "../working";
import { say } from "./act";
import { openImage, picture, putFile } from "./send-file";

export function SplashForm({ now, icon, t }: { now: Splash; icon: string | null; t: AdminText["settings"]["splash"] }) {
  const [look, setLook] = useState(now);
  const [lines, setLines] = useState<Line[]>(() => [...now.lines, ...Array<Line>(LINES_MAX).fill({ text: "", size: "normal" })].slice(0, LINES_MAX));
  const [busy, setBusy] = useState<"" | "save" | "send">("");
  const [outcome, setOutcome] = useState<Outcome>({});
  const [round, setRound] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const put = (values: Partial<Splash>) => setLook((old) => ({ ...old, ...values }));
  const filled = lines.filter((line) => line.text.trim());
  const shown: Splash = { ...look, lines: filled };
  const upload = async (file: File) => {
    setBusy("send"); setOutcome({});
    try {
      const image = await openImage(file);
      if (!image.naturalWidth || !image.naturalHeight) throw new Error("not a picture");
      // Twice as wide as it can be shown. A clear background stays clear: where the browser cannot write WebP it is a PNG.
      const small = await picture(image, image.naturalWidth, image.naturalHeight, LIMITS.wide[1] * 2, undefined, ["image/webp", "image/png"]);
      const ready = await working.during(splashUpload(small.type, small.size));
      if (!ready.file) return setOutcome(ready);
      await putFile(ready.file, small);
      put({ picture: ready.file.name });
    } catch (error) {
      const why = error instanceof Error ? error.message : "";
      setOutcome(/^(cut|\d{3})$/.test(why) ? { errors: [t.cut] } : /^(no|not) /.test(why) ? { errors: [t.badFile] } : notSent(error));
    } finally { setBusy(""); }
  };
  const save = async () => {
    setBusy("save");
    const answer = await working.during(saveSplash(shown)).catch((error: unknown) => notSent(error));
    setBusy("");
    setOutcome({ errors: answer.errors });
    if (answer.note) say(answer.note);
  };
  const choice = <T extends string>(name: string, label: string, all: readonly T[], words: Record<T, string>, value: T, set: (value: T) => void) => <fieldset className="field plain"><legend className="label">{label}</legend><div className="seg">{all.map((x) => <label key={x}><input type="radio" name={name} value={x} checked={value === x} onChange={() => set(x)} />{words[x]}</label>)}</div></fieldset>;
  const places = (name: string, chosen: Screen[], set: (screens: Screen[]) => void) => <fieldset className="field plain"><legend className="label">{t.chosen}</legend><div className="cluster" style={{ columnGap: "1.25rem" }}>{SCREENS.map((s) => <label className="check" key={s}><input type="checkbox" name={name} value={s} checked={chosen.includes(s)} onChange={(e) => set(SCREENS.filter((x) => (x === s ? e.target.checked : chosen.includes(x))))} />{t.screens[s]}</label>)}</div></fieldset>;
  const number = (name: keyof typeof LIMITS, label: string, step: number) => <div className="field"><label htmlFor={`splash-${name}`}>{label}</label><input id={`splash-${name}`} name={name} type="number" className="input" required inputMode="decimal" min={LIMITS[name][0]} max={LIMITS[name][1]} step={step} value={Number.isNaN(look[name]) ? "" : look[name]} onChange={(e) => put({ [name]: e.target.valueAsNumber })} /></div>;
  return (
    <form className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <Told outcome={outcome} />
      <p className="muted small">{t.about}</p>
      <label className="check"><input type="checkbox" name="splashOn" className="switch" checked={look.on} onChange={(e) => put({ on: e.target.checked })} />{t.on}</label>
      {look.on && <>
        {choice("splash-open", t.opens, ["some", "all"] as const, t.opensOn, look.everywhere ? "all" : "some", (x) => put({ everywhere: x === "all" }))}
        {!look.everywhere && places("screens", look.screens, (screens) => put({ screens }))}
        {number("seconds", t.seconds, 0.1)}
      </>}
      {choice("splash-kind", t.kind, KINDS, t.kinds, look.kind, (kind) => put({ kind }))}
      {look.kind === "text" && lines.map((line, i) => {
        const set = (values: Partial<Line>) => setLines((all) => all.map((x, n) => (n === i ? { ...x, ...values } : x)));
        return <div className="splash-line" key={i}><input className="input" name={`line${i}`} dir="auto" maxLength={LINE_MAX} aria-label={fill(t.line, { n: i + 1 })} placeholder={fill(t.line, { n: i + 1 })} value={line.text} onChange={(e) => set({ text: e.target.value })} /><select className="select" name={`size${i}`} aria-label={fill(t.size, { n: i + 1 })} value={line.size} onChange={(e) => set({ size: e.target.value as Line["size"] })}>{SIZES.map((s) => <option key={s} value={s}>{t.sizes[s]}</option>)}</select></div>;
      })}
      {look.kind === "picture" && <>
        <input ref={input} type="file" hidden aria-label={t.choose} accept="image/png,image/jpeg,image/webp" onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void upload(file); }} />
        <div className="field"><button type="button" className="btn btn-sm btn-quiet" disabled={!!busy} aria-busy={busy === "send" || undefined} onClick={() => input.current!.click()}><Icon name="upload" />{t.choose}</button><span className="hint">{t.pictureHint}</span></div>
        {number("wide", t.wide, 1)}
        <div className="field"><label htmlFor="splash-alt">{t.alt}</label><input id="splash-alt" name="alt" className="input" dir="auto" maxLength={100} value={look.alt} onChange={(e) => put({ alt: e.target.value })} /></div>
      </>}
      {look.kind !== "none" && <>
        {choice("splash-side", t.side, SIDES, t.sides, look.side, (side) => put({ side }))}
        {number("lift", t.lift, 1)}
        {choice("splash-where", t.where, WHERE, t.whereOn, look.where, (where) => put({ where }))}
        {look.where === "some" && places("whereScreens", look.whereScreens, (whereScreens) => put({ whereScreens }))}
      </>}
      <div className="field"><span className="label">{t.preview}</span><div key={round} className="splash splash-preview" dangerouslySetInnerHTML={{ __html: splashHtml(shown, iconAt(icon, 192)) }} /></div>
      <div className="cluster">
        <button type="submit" className="btn" disabled={!!busy} aria-busy={busy === "save" || undefined}><Icon name="check" />{t.save}</button>
        <button type="button" className="btn btn-quiet" onClick={() => setRound(round + 1)}><Icon name="play" />{t.again}</button>
      </div>
    </form>
  );
}
