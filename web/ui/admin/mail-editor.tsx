"use client";
/** Writes a message to many: its parts, its colours, who gets it, and beside it how it will look. */
import { useRouter } from "next/navigation";
import { type ReactNode, useId, useRef, useState } from "react";
import { countAudience, findPeople, mailUpload, saveCampaign, startCampaign, testCampaign } from "@/app/(admin)/actions";
import type { Audience } from "@/server/core/campaigns";
import { type Align, BLOCKS, type Block, type Colours, type Design, THEMES } from "@/server/core/mail-design";
import type { AdminText } from "@/text/admin";
import { fill } from "@/text/fill";
import { sure } from "../dialog";
import { type Outcome, Told, notSent } from "../form";
import { Icon, type IconName } from "../icon";
import { Name } from "../name";
import { Notice } from "../parts";
import { working } from "../working";
import { say } from "./act";
import { type Foot, MailLook } from "./mail-look";
import { openImage, picture, putFile } from "./send-file";

type T = AdminText["campaign"];
type Part = Block & { key: number };
const KINDS: [Block["kind"], IconName][] = [["heading", "edit"], ["text", "list"], ["picture", "upload"], ["button", "send"], ["list", "check"], ["line", "sliders"]];
const FRESH: { [K in Block["kind"]]: Extract<Block, { kind: K }> } = {
  heading: { kind: "heading", text: "", align: "start" }, text: { kind: "text", text: "", align: "start", size: "normal" }, picture: { kind: "picture", file: "", width: 0, height: 0, alt: "", url: "", align: "center", half: false },
  button: { kind: "button", label: "", url: "", align: "start", wide: false }, list: { kind: "list", text: "", numbered: false }, line: { kind: "line" },
};
/** How far two colours are apart for the eye, from 1 to 21. */
const light = (hex: string) => { const [r, g, b] = [1, 3, 5].map((i) => { const v = parseInt(hex.slice(i, i + 2), 16) / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!; };
const apart = (a: string, b: string) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05); };
const hard = (c: Colours) => [[c.ink, c.card], [c.link, c.card], [c.soft, c.back], [c.onButton, c.button]].some(([a, b]) => apart(a!, b!) < 4);

export function MailEditor({ id: known, design: first, audience: people, courses, maxMb, t, foot }: { id: string; design: Design; audience: Audience; courses: { id: string; title: string }[]; maxMb: number; t: T; foot: Foot }) {
  const router = useRouter();
  const id = useRef(known);
  const keys = useRef(first.blocks.length);
  const [design, setDesign] = useState(() => { const { blocks: _, ...rest } = first; return rest; });
  const [parts, setParts] = useState<Part[]>(() => first.blocks.map((b, key) => ({ ...b, key })));
  const [who, setWho] = useState(people);
  const [changed, setChanged] = useState(false);
  const [busy, setBusy] = useState<"" | "save" | "test" | "start" | "count">("");
  const [outcome, setOutcome] = useState<Outcome>({});
  const [reached, setReached] = useState<{ n: number; left: number } | null>(null);

  const edit = (values: Partial<typeof design>) => { setDesign((d) => ({ ...d, ...values })); setChanged(true); };
  const aim = (values: Partial<Audience>) => { setWho((w) => ({ ...w, ...values })); setReached(null); setChanged(true); };
  const change = (key: number, values: object) => { setParts((all) => all.map((p) => (p.key === key ? { ...p, ...values } as Part : p))); setChanged(true); };
  const move = (from: number, by: number) => { setParts((all) => { const next = [...all]; next.splice(from + by, 0, ...next.splice(from, 1)); return next; }); setChanged(true); };
  const whole: Design = { ...design, blocks: parts.map(({ key: _, ...block }) => block) };

  /** One thing at a time; what goes wrong is told at the top of the form. */
  const during = async (what: typeof busy, work: () => Promise<Outcome | void>) => {
    if (busy) return;
    setBusy(what);
    setOutcome({});
    try {
      const answer = await working.during(work());
      if (answer?.errors) setOutcome({ errors: answer.errors });
      if (answer?.note) say(answer.note);
    } catch (error) { setOutcome(notSent(error)); } finally { setBusy(""); }
  };
  const save = async (): Promise<Outcome> => {
    const { id: made, ...answer } = await saveCampaign(id.current, whole, who);
    if (!made) return answer;
    setChanged(false);
    id.current = made;
    return {};
  };
  const saved = async () => { const answer = await save(); if (!answer.errors) { say(t.kept); if (!known) router.replace(`/admin/mail/write/${id.current}`, { scroll: false }); } return answer; };
  const start = async () => {
    const answer = await save();
    if (answer.errors) return answer;
    const count = await countAudience(who);
    setReached(count);
    if (count.n && !(await sure({ title: fill(t.startSure, { n: count.n }), yes: t.go, danger: false }))) { if (!known) router.replace(`/admin/mail/write/${id.current}`, { scroll: false }); return; }
    return startCampaign(id.current);
  };

  return (
    <div className="admin-cols">
      <form className="form" onSubmit={(e) => { e.preventDefault(); void during("save", saved); }}>
        <Told outcome={outcome} />
        <Box title={t.message}>
          <Choose label={t.lang} name="lang" value={design.lang} set={(lang) => edit({ lang })} options={[["ar", t.arabic], ["en", t.english]]} />
          <Line label={t.subject} value={design.subject} set={(subject) => edit({ subject })} max={150} name="subject" hint={t.nameHint} />
          <Line label={t.teaser} value={design.teaser} set={(teaser) => edit({ teaser })} max={200} hint={t.teaserHint} />
        </Box>
        <Box title={t.content}>
          {parts.length === 0 && <p className="muted small">{t.empty}</p>}
          {parts.map((part, i) => (
            <div className="mail-part" key={part.key} role="group" aria-label={fill(t.part, { kind: t.kinds[part.kind], n: i + 1 })}>
              <div className="between"><strong>{t.kinds[part.kind]}</strong><div className="cluster" style={{ gap: ".25rem" }}>
                <button type="button" className="btn btn-icon btn-line" aria-label={t.up} title={t.up} disabled={i === 0} onClick={() => move(i, -1)}><Icon name="arrow-up" /></button>
                <button type="button" className="btn btn-icon btn-line" aria-label={t.down} title={t.down} disabled={i === parts.length - 1} onClick={() => move(i, 1)}><Icon name="arrow-down" /></button>
                <button type="button" className="btn btn-icon btn-danger" aria-label={t.drop} title={t.drop} onClick={() => { setParts((all) => all.filter((p) => p.key !== part.key)); setChanged(true); }}><Icon name="trash" /></button>
              </div></div>
              <PartFields part={part} set={(values) => change(part.key, values)} t={t} maxMb={maxMb} wrong={(answer) => setOutcome(answer)} />
            </div>
          ))}
          {parts.length < BLOCKS && <div className="cluster" role="group" aria-label={t.add}>{KINDS.map(([kind, icon]) => <button key={kind} type="button" className="btn btn-sm btn-quiet" onClick={() => { setParts((all) => [...all, { ...FRESH[kind], key: keys.current++ }]); setChanged(true); }}><Icon name={icon} />{t.kinds[kind]}</button>)}</div>}
        </Box>
        <Box title={t.look}>
          <Choose label={t.usual} name="theme" value={design.theme} set={(theme) => edit({ theme, colours: { ...THEMES[theme] } })} options={[["light", t.light], ["dark", t.dark]]} />
          <div className="swatches">{(Object.keys(THEMES.light) as (keyof Colours)[]).map((name) => <label className="check" key={name}><input type="color" className="swatch" value={design.colours[name]} onChange={(e) => edit({ colours: { ...design.colours, [name]: e.target.value } })} />{t.colours[name]}</label>)}</div>
          {hard(design.colours) && <Notice>{t.hard}</Notice>}
          <button type="button" className="btn btn-sm btn-line" style={{ justifySelf: "start" }} onClick={() => edit({ colours: { ...THEMES[design.theme] } })}><Icon name="refresh" />{t.usual}</button>
        </Box>
        <Box title={t.people}>
          <Choose label={t.who} name="who" value={who.who} set={(x) => aim({ who: x })} options={[["all", t.allPeople], ["pick", t.pick], ["filter", t.byRules]]} />
          {who.who === "pick" && <People chosen={who.people} set={(all) => aim({ people: all })} t={t} />}
          {who.who === "filter" && <Rules who={who} aim={aim} courses={courses} t={t} />}
          <p className="small muted">{t.reachable}</p>
          <div className="cluster"><button type="button" className="btn btn-sm btn-quiet" aria-busy={busy === "count" || undefined} onClick={() => void during("count", async () => setReached(await countAudience(who)))}><Icon name="users" />{t.count}</button></div>
          <p role="status" className="small">{reached && fill(t.counted, reached)}</p>
        </Box>
        <div className="cluster">
          <button type="submit" className="btn btn-quiet" aria-busy={busy === "save" || undefined}><Icon name="check" />{t.saveDraft}</button>
          <button type="button" className="btn btn-line" aria-busy={busy === "test" || undefined} onClick={() => void during("test", () => testCampaign(whole))}><Icon name="mail" />{t.test}</button>
          <button type="button" className="btn" aria-busy={busy === "start" || undefined} onClick={() => void during("start", start)}><Icon name="send" />{t.go}</button>
        </div>
        {changed && <p className="hint">{t.unsaved}</p>}
      </form>
      <section className="panel stack mail-beside" aria-labelledby="mail-look"><h2 className="panel-title" id="mail-look">{t.preview}</h2><MailLook design={whole} foot={foot} name={t.previewName} title={t.preview} /></section>
    </div>
  );
}

function Box({ title, children }: { title: string; children: ReactNode }) { const id = useId(); return <section className="panel stack" aria-labelledby={id}><h2 className="panel-title" id={id}>{title}</h2>{children}</section>; }
function Line({ label, value, set, max, hint, link, name }: { label: string; value: string; set: (value: string) => void; max: number; hint?: string; link?: boolean; name?: string }) {
  const id = useId();
  return <div className="field"><label htmlFor={id}>{label}</label><input id={id} name={name} className="input" dir={link ? "ltr" : "auto"} inputMode={link ? "url" : undefined} autoCapitalize={link ? "none" : undefined} spellCheck={link ? false : undefined} placeholder={link ? "https://" : undefined} maxLength={max} value={value} onChange={(e) => set(e.target.value)} aria-describedby={hint ? `${id}-hint` : undefined} />{hint && <span className="hint" id={`${id}-hint`}>{hint}</span>}</div>;
}
function Area({ label, value, set, hint }: { label: string; value: string; set: (value: string) => void; hint: string }) {
  const id = useId();
  return <div className="field"><label htmlFor={id}>{label}</label><textarea id={id} className="textarea" dir="auto" rows={5} maxLength={5000} value={value} onChange={(e) => set(e.target.value)} aria-describedby={`${id}-hint`} /><span className="hint" id={`${id}-hint`}>{hint}</span></div>;
}
function Choose<V extends string>({ label, value, set, options, name }: { label: string; value: V; set: (value: V) => void; options: [V, string][]; name?: string }) {
  const group = useId();
  return <fieldset className="field plain"><legend className="label">{label}</legend><div className="seg">{options.map(([key, text]) => <label key={key}><input type="radio" name={name ?? group} value={key} checked={key === value} onChange={() => set(key)} />{text}</label>)}</div></fieldset>;
}
const Tick = ({ label, on, set }: { label: string; on: boolean; set: (on: boolean) => void }) => <label className="check"><input type="checkbox" className="switch" checked={on} onChange={(e) => set(e.target.checked)} />{label}</label>;

function PartFields({ part, set, t, maxMb, wrong }: { part: Block; set: (values: object) => void; t: T; maxMb: number; wrong: (outcome: Outcome) => void }) {
  const side = "align" in part && <Choose<Align> label={t.align} value={part.align} set={(align) => set({ align })} options={[["start", t.start], ["center", t.center], ["end", t.end]]} />;
  switch (part.kind) {
    case "heading": return <><Line label={t.text} value={part.text} set={(text) => set({ text })} max={200} />{side}</>;
    case "text": return <><Area label={t.text} value={part.text} set={(text) => set({ text })} hint={t.textHint} />{side}<Choose label={t.size} value={part.size} set={(size) => set({ size })} options={[["small", t.small], ["normal", t.normal], ["large", t.large]]} /></>;
    case "list": return <><Area label={t.text} value={part.text} set={(text) => set({ text })} hint={t.points} /><Tick label={t.numbered} on={part.numbered} set={(numbered) => set({ numbered })} /></>;
    case "button": return <><Line label={t.label} value={part.label} set={(label) => set({ label })} max={80} /><Line label={t.url} value={part.url} set={(url) => set({ url })} max={500} link />{side}<Tick label={t.wide} on={part.wide} set={(wide) => set({ wide })} /></>;
    case "picture": return <><Picture part={part} set={set} t={t} maxMb={maxMb} wrong={wrong} /><Line label={t.alt} value={part.alt} set={(alt) => set({ alt })} max={200} hint={t.altHint} /><Line label={t.urlOptional} value={part.url} set={(url) => set({ url })} max={500} link />{side}<Tick label={t.half} on={part.half} set={(half) => set({ half })} /></>;
    case "line": return null;
  }
}
function Picture({ part, set, t, maxMb, wrong }: { part: Extract<Block, { kind: "picture" }>; set: (values: object) => void; t: T; maxMb: number; wrong: (outcome: Outcome) => void }) {
  const file = useRef<HTMLInputElement>(null);
  const [sent, setSent] = useState<number | null>(null);
  const upload = async (chosen: File) => {
    wrong({});
    setSent(0);
    try {
      const source = await openImage(chosen);
      const [width, height] = [source.naturalWidth, source.naturalHeight];
      if (!width || !height) throw new Error("no size");
      // Drawn anew: small enough for slow phones, and without the place a phone writes into its photographs. A GIF would stop moving.
      const ready = chosen.type === "image/gif" ? chosen : await picture(source, width, height, 1200, undefined, [chosen.type === "image/png" ? "image/png" : "image/jpeg"]);
      const answer = await mailUpload(ready.type, ready.size);
      if (!answer.file) return wrong(answer);
      await putFile(answer.file, ready, setSent);
      set({ file: answer.file.name, width, height });
    } catch (error) {
      wrong(error instanceof Error && /cut|^\d{3}$/.test(error.message) ? { errors: [t.cut] } : error instanceof Error && /^(no|not) /.test(error.message) ? { errors: [t.badFile] } : notSent(error));
    } finally { setSent(null); }
  };
  return (
    <div className="field">
      <input ref={file} type="file" hidden aria-label={t.choose} accept="image/gif,image/png,image/jpeg" onChange={(e) => { const chosen = e.target.files?.[0]; e.target.value = ""; if (chosen) void upload(chosen); }} />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {part.file && <div className="news-film" style={{ aspectRatio: `${part.width} / ${part.height}` }}><img src={`/mail/${part.file}`} alt="" width={part.width} height={part.height} /></div>}
      {sent !== null && <div className="meter" role="progressbar" aria-label={t.sending} aria-valuenow={Math.round(sent * 100)} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${sent * 100}%` }} /></div>}
      <button type="button" className="btn btn-sm btn-quiet" style={{ justifySelf: "start" }} disabled={sent !== null} aria-busy={sent !== null || undefined} onClick={() => file.current!.click()}><Icon name="upload" />{part.file ? t.change : t.choose}</button>
      <span className="hint">{fill(t.pictureHint, { max: maxMb })}</span>
    </div>
  );
}

type Person = Audience["people"][number];
function People({ chosen, set, t }: { chosen: Person[]; set: (all: Person[]) => void; t: T }) {
  const id = useId();
  const [found, setFound] = useState<(Person & { email: string })[] | null>(null);
  const [busy, setBusy] = useState(false);
  const typed = useRef<HTMLInputElement>(null);
  const look = async () => { const q = typed.current!.value.trim(); if (q.length < 2) return; setBusy(true); try { setFound(await findPeople(q)); } catch { setFound(null); } finally { setBusy(false); } };
  return (
    <>
      {chosen.length > 0 && <ul className="cluster">{chosen.map((p) => <li key={p.number} className="badge"><Name>{p.name}</Name> <span className="num">#{p.number}</span><button type="button" className="btn btn-icon" aria-label={fill(t.dropPerson, { name: p.name })} onClick={() => set(chosen.filter((x) => x.number !== p.number))}><Icon name="x" size="sm" /></button></li>)}</ul>}
      <div className="field"><label htmlFor={id}>{t.pickLabel}</label><div className="cluster joined"><input ref={typed} id={id} type="search" className="input grow" maxLength={80} autoComplete="off" onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void look(); } }} /><button type="button" className="btn" aria-busy={busy || undefined} aria-label={t.pickLabel} onClick={() => void look()}><Icon name="search" /></button></div></div>
      {found?.length === 0 && <p className="muted small">{t.noneFound}</p>}
      {!!found?.length && <ul className="rows">{found.map((p) => <li key={p.number}><div className="grow" style={{ minWidth: 0 }}><p><Name>{p.name}</Name> <span className="num small faint">#{p.number}</span></p><p className="small muted"><bdi dir="ltr" className="anywhere">{p.email}</bdi></p></div><button type="button" className="btn btn-sm btn-quiet" aria-label={fill(t.addPerson, { name: p.name })} disabled={chosen.some((x) => x.number === p.number)} onClick={() => set([...chosen, { number: p.number, name: p.name }])}><Icon name="plus" />{t.add}</button></li>)}</ul>}
    </>
  );
}
function Rules({ who, aim, courses, t }: { who: Audience; aim: (values: Partial<Audience>) => void; courses: { id: string; title: string }[]; t: T }) {
  const id = useId();
  const day = (name: "joinedFrom" | "joinedTo") => <div className="field"><label htmlFor={`${id}${name}`}>{t[name]}</label><input type="date" id={`${id}${name}`} className="input" value={who[name]} onChange={(e) => aim({ [name]: e.target.value })} /></div>;
  return (
    <>
      <Choose label={t.role} value={who.role} set={(role) => aim({ role })} options={[["any", t.any], ["students", t.students], ["admins", t.admins]]} />
      <Choose label={t.enrolment} value={who.enrolment} set={(enrolment) => aim({ enrolment })} options={[["any", t.any], ["in", t.in], ["out", t.out], ["none", t.noCourse]]} />
      {(who.enrolment === "in" || who.enrolment === "out") && <fieldset className="field plain"><legend className="label">{t.which}</legend>{courses.map((x) => <label className="check" key={x.id}><input type="checkbox" checked={who.courses.includes(x.id)} onChange={(e) => aim({ courses: e.target.checked ? [...who.courses, x.id] : who.courses.filter((y) => y !== x.id) })} /><Name>{x.title}</Name></label>)}</fieldset>}
      <Choose label={t.audienceLang} value={who.lang} set={(lang) => aim({ lang })} options={[["any", t.any], ["ar", t.arabic], ["en", t.english]]} />
      <div className="form thirds" style={{ display: "grid" }}>{day("joinedFrom")}{day("joinedTo")}</div>
      <Choose label={t.activity} value={who.activity} set={(activity) => aim({ activity })} options={[["any", t.any], ["active", t.active], ["quiet", t.quiet]]} />
      {who.activity !== "any" && <div className="field"><label htmlFor={`${id}days`}>{t.days}</label><input type="number" id={`${id}days`} className="input" min={1} max={365} inputMode="numeric" value={who.days} onChange={(e) => aim({ days: Number(e.target.value) })} /></div>}
      <Tick label={t.waiting} on={who.waiting} set={(waiting) => aim({ waiting })} />
    </>
  );
}
