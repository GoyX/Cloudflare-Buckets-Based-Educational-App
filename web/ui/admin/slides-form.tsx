"use client";
/** Writes the slides of the home page: their pictures, words, links and order, and how the row behaves. */
import { useEffect, useMemo, useRef, useState } from "react";
import { saveSlides, slideUpload } from "@/app/(admin)/actions";
import type { ShownSlide, Slide, Slides as All } from "@/server/core/slides";
import type { Text } from "@/text";
import type { AdminText } from "@/text/admin";
import { fill } from "@/text/fill";
import { sure } from "../dialog";
import { type Outcome, Told, notSent } from "../form";
import { Icon } from "../icon";
import { Slides } from "../slides";
import { working } from "../working";
import { say } from "./act";
import { openImage, picture, putFile } from "./send-file";

type Words = "title" | "titleEn" | "text" | "textEn" | "alt" | "altEn" | "link" | "button" | "buttonEn";
const LENGTHS: Record<Words, number> = { title: 100, titleEn: 100, text: 400, textEn: 400, alt: 160, altEn: 160, link: 500, button: 40, buttonEn: 40 };
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(10)), (n) => (n % 36).toString(36)).join("");

export function SlidesForm({ now, t, words, lang }: { now: All & { max: number; maxMb: number }; t: AdminText["slides"]; words: Text["home"]["slides"]; lang: "ar" | "en" }) {
  const [items, setItems] = useState(now.items);
  const [look, setLook] = useState(now.look);
  const [on, setOn] = useState(now.on);
  const [saved, setSaved] = useState(() => JSON.stringify([now.items, now.look, now.on]));
  const [sending, setSending] = useState<{ id: string; share: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>({});
  const [preview, setPreview] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const forId = useRef("");
  const changed = saved !== JSON.stringify([items, look, on]);
  useEffect(() => {
    if (!changed) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener("beforeunload", warn);
    return () => removeEventListener("beforeunload", warn);
  }, [changed]);

  const change = (id: string, values: Partial<Slide>) => setItems((all) => all.map((s) => (s.id === id ? { ...s, ...values } : s)));
  const wrong = (text: string) => setOutcome({ errors: [text] });
  const pick = (id: string) => { forId.current = id; input.current!.click(); };
  const upload = async (file: File, id: string) => {
    setOutcome({});
    if (file.size > now.maxMb * 1024 * 1024 && file.type === "image/gif") return wrong(fill(t.tooLarge, { max: now.maxMb }));
    setSending({ id: id || "new", share: 0 });
    try {
      const image = await openImage(file);
      const { naturalWidth: width, naturalHeight: height } = image;
      if (!width || !height) throw new Error("not a picture");
      // A photo straight from a phone is made small here; a moving picture stays as it is and gets a still beside it.
      const small = await picture(image, width, height, 1600);
      const moving = file.type === "image/gif";
      const main = moving ? file : small;
      const ready = await working.during(slideUpload(main.type, main.size, moving ? { type: small.type, size: small.size } : null));
      if (!ready.files) return setOutcome(ready);
      const [first, still] = ready.files;
      if (still) await putFile(still, small);
      await putFile(first!, main, (share) => setSending({ id: id || "new", share }));
      const values = { image: first!.name, still: still?.name ?? null, width, height };
      if (id) change(id, values);
      else setItems((all) => [...all, { id: newId(), on: true, ...values, alt: "", altEn: "", title: "", titleEn: "", text: "", textEn: "", showTitle: false, showText: false, link: "", showButton: false, button: "", buttonEn: "" }]);
    } catch (error) {
      if (error instanceof Error && /^(cut|\d{3})$/.test(error.message)) wrong(t.cut); else setOutcome(error instanceof Error && /^(no|not) /.test(error.message) ? { errors: [t.badFile] } : notSent(error));
    } finally { setSending(null); }
  };
  const move = (at: number, by: -1 | 1) => setItems((all) => { const next = [...all]; const [one] = next.splice(at, 1); next.splice(at + by, 0, one!); return next; });
  const save = async () => {
    setBusy(true);
    const answer = await working.during(saveSlides({ on, items, look })).catch((error: unknown) => notSent(error));
    setBusy(false);
    setOutcome({ errors: answer.errors });
    if (answer.note) { say(answer.note); setSaved(JSON.stringify([items, look, on])); }
  };
  const shown = useMemo<ShownSlide[]>(() => {
    const pickOne = (own: string, english: string) => (lang === "en" && english) || own;
    return items.filter((s) => s.on).map((s) => ({ id: s.id, image: s.image, still: s.still, width: s.width, height: s.height, alt: pickOne(s.alt, s.altEn), title: s.showTitle ? pickOne(s.title, s.titleEn) : "", text: s.showText ? pickOne(s.text, s.textEn) : "", link: "", button: s.showButton ? pickOne(s.button, s.buttonEn) : "" }));
  }, [items, lang]);
  const meter = (id: string) => sending?.id === id && <div className="meter" role="progressbar" aria-label={t.sending} aria-valuenow={Math.round(sending.share * 100)} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${sending.share * 100}%` }} /></div>;
  const field = (s: Slide, name: Words, label: string, dir: "rtl" | "ltr", required = false) => {
    const id = `${s.id}-${name}`;
    const props = { id, className: name.startsWith("text") ? "textarea" : "input", dir, maxLength: LENGTHS[name], required, value: s[name], onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => change(s.id, { [name]: e.target.value }) };
    return <div className="field"><label htmlFor={id}>{label}</label>{name.startsWith("text") ? <textarea {...props} rows={3} /> : <input {...props} />}{name === "link" && <span className="hint">{t.linkHint}</span>}</div>;
  };
  const toggle = (label: string, checked: boolean, set: (on: boolean) => void, name?: string) => <label className="check"><input type="checkbox" className="switch" name={name} checked={checked} onChange={(e) => set(e.target.checked)} />{label}</label>;
  return (
    <form className="form slides-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <Told outcome={outcome} />
      <input ref={input} type="file" hidden aria-label={t.picture} accept="image/png,image/jpeg,image/webp,image/gif" onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void upload(file, forId.current); }} />
      {toggle(t.on, on, setOn, "slidesOn")}
      {!items.length && <p className="muted">{t.none}</p>}
      {items.map((s, i) => (
        <section className="panel stack slide-edit" key={s.id} aria-label={fill(t.slide, { n: i + 1 })}>
          <div className="between">
            <h2 className="panel-title">{fill(t.slide, { n: i + 1 })}</h2>
            <span className="doc-tools">
              <button type="button" className="doc-tool" aria-label={fill(t.up, { n: i + 1 })} disabled={!i} onClick={() => move(i, -1)}><Icon name="arrow-up" /></button>
              <button type="button" className="doc-tool" aria-label={fill(t.down, { n: i + 1 })} disabled={i === items.length - 1} onClick={() => move(i, 1)}><Icon name="arrow-down" /></button>
              <button type="button" className="doc-tool is-danger" aria-label={`${t.remove}: ${fill(t.slide, { n: i + 1 })}`} onClick={() => void sure({ title: t.removeSure, yes: t.remove }).then((yes) => { if (yes) setItems((all) => all.filter((x) => x.id !== s.id)); })}><Icon name="trash" /></button>
            </span>
          </div>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="slide-thumb" src={`/slides/${s.image}`} alt={s.alt} width={s.width} height={s.height} loading="lazy" />
          {meter(s.id)}
          <div className="between">{toggle(s.on ? t.shown : t.hidden, s.on, (x) => change(s.id, { on: x }))}<button type="button" className="btn btn-sm btn-quiet" disabled={!!sending} onClick={() => pick(s.id)}><Icon name="upload" />{t.change}</button></div>
          {field(s, "alt", t.altAr, "rtl")}
          {field(s, "altEn", t.altEn, "ltr")}
          {toggle(t.showTitle, s.showTitle, (x) => change(s.id, { showTitle: x }))}
          {s.showTitle && <>{field(s, "title", t.titleAr, "rtl", true)}{field(s, "titleEn", t.titleEn, "ltr")}</>}
          {toggle(t.showText, s.showText, (x) => change(s.id, { showText: x }))}
          {s.showText && <>{field(s, "text", t.textAr, "rtl", true)}{field(s, "textEn", t.textEn, "ltr")}</>}
          {field(s, "link", t.link, "ltr", s.showButton)}
          {toggle(t.showButton, s.showButton, (x) => change(s.id, { showButton: x }))}
          {s.showButton && <>{field(s, "button", t.buttonAr, "rtl", true)}{field(s, "buttonEn", t.buttonEn, "ltr")}</>}
        </section>
      ))}
      {items.length < now.max && <div className="field"><button type="button" className="btn btn-quiet" disabled={!!sending} aria-busy={sending?.id === "new" || undefined} onClick={() => pick("")}><Icon name="plus" />{t.add}</button>{meter("new")}<span className="hint">{fill(t.pictureHint, { max: now.maxMb })}</span></div>}
      <section className="panel stack" aria-labelledby="behaviour">
        <h2 className="panel-title" id="behaviour">{t.behaviour}</h2>
        {toggle(t.auto, look.auto, (auto) => setLook({ ...look, auto }), "auto")}
        <p className="muted small">{t.autoHint}</p>
        <div className="field"><label htmlFor="seconds">{t.seconds}</label><input id="seconds" name="seconds" type="number" className="input" required step={1} min={3} max={60} inputMode="numeric" value={look.seconds || ""} onChange={(e) => setLook({ ...look, seconds: e.target.valueAsNumber || 0 })} /></div>
        {toggle(t.loop, look.loop, (loop) => setLook({ ...look, loop }), "loop")}
        {toggle(t.arrows, look.arrows, (arrows) => setLook({ ...look, arrows }), "arrows")}
        {toggle(t.dots, look.dots, (dots) => setLook({ ...look, dots }), "dots")}
        <fieldset className="field plain"><legend className="label">{t.shape}</legend><div className="seg">{(["wide", "normal"] as const).map((shape) => <label key={shape}><input type="radio" name="shape" checked={look.shape === shape} onChange={() => setLook({ ...look, shape })} />{t.shapes[shape]}</label>)}</div></fieldset>
      </section>
      <div className="cluster">
        <button type="submit" className="btn" disabled={!!sending} aria-busy={busy || undefined}><Icon name="check" />{t.save}</button>
        {shown.length > 0 && <button type="button" className="btn btn-quiet" aria-expanded={preview} onClick={() => setPreview(!preview)}><Icon name="eye" />{t.preview}</button>}
        {changed && <span className="muted small" role="status">{t.unsaved}</span>}
      </div>
      {preview && shown.length > 0 && <Slides key={JSON.stringify(look)} items={shown} look={look} t={words} />}
    </form>
  );
}
