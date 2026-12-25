"use client";
/** Writes "What's new": the text in both languages, a film or picture, and a look at the window before anyone else sees it. */
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { newsUpload, saveNews } from "@/app/(admin)/actions";
import type { Media, NewsItem, Reach, Way } from "@/server/core/news";
import type { Text } from "@/text";
import type { AdminText } from "@/text/admin";
import { fill } from "@/text/fill";
import { sure } from "../dialog";
import { type Outcome, Told, notSent } from "../form";
import { Icon } from "../icon";
import NewsWindow from "../news-window";
import { working } from "../working";
import { say } from "./act";
import { openFilm, openImage, picture, putFile } from "./send-file";

type Now = { key: string; id: string; titleAr: string; bodyAr: string; titleEn: string; bodyEn: string; media: Media | null; live: boolean; maxMb: number; to: Reach; sent: string[]; mails: { people: Record<keyof Reach, number>; perDay: number } };
const GROUPS = ["students", "admins"] as const;
export function NewsForm({ now, t, words, lang }: { now: Now; t: AdminText["news"]; words: Text["news"]; lang: "ar" | "en" }) {
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const [media, setMedia] = useState(now.media);
  const [to, setTo] = useState(now.to);
  const [sent, setSent] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>({});
  const [shown, setShown] = useState<NewsItem | null>(null);
  const read = () => { const data = new FormData(form.current!); const value = (name: string) => String(data.get(name) ?? ""); return { titleAr: value("titleAr"), bodyAr: value("bodyAr"), titleEn: value("titleEn"), bodyEn: value("bodyEn"), media, to }; };
  const aim = (group: keyof Reach, way: Partial<Way>) => setTo((all) => ({ ...all, [group]: { ...all[group], ...way } }));
  /** What pressing the button sends out: an e-mail cannot be taken back. */
  const leaves = (again: boolean) => GROUPS.flatMap((group) => (["notify", "mail"] as const).filter((way) => to[group].on && to[group][way] && (again || !now.sent.includes(`${group}.${way}`))).map((way) => fill(way === "mail" ? t.sendsMail : t.sendsNotify, { who: t[group], n: now.mails.people[group] })));
  const wrong = (text: string) => setOutcome({ errors: [text] });
  const upload = async (chosen: File) => {
    setOutcome({});
    if (chosen.size > now.maxMb * 1024 * 1024) return wrong(fill(t.tooLarge, { max: now.maxMb }));
    const film = chosen.type.startsWith("video/");
    setSent(0);
    try {
      const source = film ? await openFilm(chosen) : await openImage(chosen);
      const [width, height] = source instanceof HTMLVideoElement ? [source.videoWidth, source.videoHeight] : [source.naturalWidth, source.naturalHeight];
      if (!width || !height) throw new Error("no size");
      const still = film || chosen.type === "image/gif" ? await picture(source, width, height, 1280) : null;
      const ready = await newsUpload(chosen.type, chosen.size, still && { type: still.type, size: still.size });
      if (!ready.files) return setOutcome(ready);
      const [main, second] = ready.files;
      if (still) await putFile(second!, still);
      await putFile(main!, chosen, setSent);
      setMedia({ name: main!.name, still: second?.name ?? null, width, height });
    } catch (error) {
      if (error instanceof Error && /cut|^\d{3}$/.test(error.message)) wrong(t.cut); else setOutcome(error instanceof Error && /^(no|not) /.test(error.message) ? { errors: [t.badFile] } : notSent(error));
    } finally { setSent(null); }
  };
  const act = async (action: "publish" | "save" | "stop") => {
    if (action !== "stop" && !form.current!.reportValidity()) return;
    if (action !== "stop") {
      const seen = GROUPS.filter((group) => to[group].on);
      if (!seen.length) return wrong(t.nobody);
      const sends = leaves(action === "publish");
      const shows = fill(t.shows, { who: seen.map((group) => t[group]).join(t.and) });
      if ((action === "publish" || sends.length) && !(await sure({ title: action === "publish" ? t.publishSure : t.sendSure, body: [...(action === "publish" ? [shows] : []), ...sends].join(" · "), yes: action === "publish" ? t.publish : t.save, danger: false }))) return;
    }
    setBusy(true);
    const answer = await working.during(saveNews(action, now.key, read())).catch((error: unknown) => notSent(error));
    setBusy(false);
    setOutcome({ errors: answer.errors });
    if (!answer.note) return;
    say(answer.note);
    if (!now.key) router.push("/admin/news");
  };
  const preview = () => { const { titleAr, bodyAr, titleEn, bodyEn } = read(); const en = lang === "en" && titleEn; setShown({ id: "", title: (en ? titleEn : titleAr) || t.noTitle, body: en ? bodyEn : bodyAr, media }); };
  const text = (name: "titleAr" | "bodyAr" | "titleEn" | "bodyEn", label: string, dir: "rtl" | "ltr", required = false) => (
    <div className="field"><label htmlFor={name}>{label}</label>{name.startsWith("title") ? <input id={name} name={name} className="input" dir={dir} maxLength={100} required={required} defaultValue={now[name]} /> : <textarea id={name} name={name} className="textarea" dir={dir} rows={6} maxLength={2000} required={required} defaultValue={now[name]} aria-describedby="news-marks" />}</div>
  );
  return (
    <form ref={form} className="form" onSubmit={(e) => { e.preventDefault(); void act(now.live ? "save" : "publish"); }}>
      <Told outcome={outcome} />
      <div className="field">
        <span className="label">{t.media}</span>
        {media && <div className="news-film" style={{ aspectRatio: `${media.width} / ${media.height}` }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`/news/${media.still ?? media.name}`} alt="" width={media.width} height={media.height} />
        </div>}
        <input ref={file} type="file" hidden aria-label={t.choose} accept="video/mp4,video/webm,image/gif,image/webp,image/png,image/jpeg" onChange={(e) => { const chosen = e.target.files?.[0]; e.target.value = ""; if (chosen) void upload(chosen); }} />
        {sent !== null && <div className="meter" role="progressbar" aria-label={t.sending} aria-valuenow={Math.round(sent * 100)} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${sent * 100}%` }} /></div>}
        <div className="cluster"><button type="button" className="btn btn-sm btn-quiet" disabled={sent !== null} aria-busy={sent !== null || undefined} onClick={() => file.current!.click()}><Icon name="upload" />{media ? t.change : t.choose}</button>{media && <button type="button" className="btn btn-sm btn-line" onClick={() => setMedia(null)}>{t.without}</button>}</div>
        <span className="hint">{fill(t.mediaHint, { max: now.maxMb })}</span>
      </div>
      {text("titleAr", t.titleAr, "rtl", true)}
      {text("bodyAr", t.bodyAr, "rtl", true)}
      <span className="hint" id="news-marks">{t.marks}</span>
      {text("titleEn", t.titleEn, "ltr")}
      {text("bodyEn", t.bodyEn, "ltr")}
      <fieldset className="field plain" id="news-to">
        <legend className="label">{t.to}</legend>
        {GROUPS.map((group) => (
          <div className="field" key={group}>
            <label className="check"><input type="checkbox" className="switch" name={`${group}On`} checked={to[group].on} onChange={(e) => aim(group, { on: e.target.checked })} />{t[group]}</label>
            <div className="field" style={{ paddingInlineStart: "1.5rem" }}>
              {(["notify", "mail"] as const).map((way) => <label className="check" key={way}><input type="checkbox" className="switch" name={`${group}${way === "mail" ? "Mail" : "Notify"}`} disabled={!to[group].on} checked={to[group].on && to[group][way]} onChange={(e) => aim(group, { [way]: e.target.checked })} />{way === "mail" ? fill(t.mail, { n: now.mails.people[group] }) : t.notify}{now.live && now.sent.includes(`${group}.${way}`) && <span className="badge">{t.sent}</span>}</label>)}
            </div>
          </div>
        ))}
        <span className="hint">{fill(t.toHint, { n: now.mails.perDay })}</span>
      </fieldset>
      <div className="cluster">
        <button type="submit" className="btn" disabled={sent !== null} aria-busy={busy || undefined}><Icon name="check" />{now.live ? t.save : t.publish}</button>
        <button type="button" className="btn btn-quiet" onClick={preview}><Icon name="eye" />{t.preview}</button>
        {now.live && <><button type="button" className="btn btn-line" disabled={busy} onClick={() => void act("publish")}>{t.again}</button><button type="button" className="btn btn-danger" disabled={busy} onClick={() => void act("stop")}>{t.stop}</button></>}
      </div>
      {shown && <NewsWindow item={shown} t={words} close={() => setShown(null)} />}
    </form>
  );
}
