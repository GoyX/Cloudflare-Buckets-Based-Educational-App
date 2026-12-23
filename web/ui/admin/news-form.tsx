"use client";
/** Writes "What's new": the text in both languages, a film or picture, and a look at the window before anyone else sees it. */
import { useRef, useState } from "react";
import { newsUpload, saveNews } from "@/app/(admin)/actions";
import type { Media, NewsItem } from "@/server/core/news";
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

type Now = { id: string; titleAr: string; bodyAr: string; titleEn: string; bodyEn: string; media: Media | null; live: boolean; maxMb: number };
export function NewsForm({ now, t, words, lang }: { now: Now; t: AdminText["news"]; words: Text["news"]; lang: "ar" | "en" }) {
  const form = useRef<HTMLFormElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const [media, setMedia] = useState(now.media);
  const [sent, setSent] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>({});
  const [shown, setShown] = useState<NewsItem | null>(null);
  const read = () => { const data = new FormData(form.current!); const value = (name: string) => String(data.get(name) ?? ""); return { titleAr: value("titleAr"), bodyAr: value("bodyAr"), titleEn: value("titleEn"), bodyEn: value("bodyEn"), media }; };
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
    if (action === "publish" && !(await sure({ title: t.publishSure, yes: t.publish, danger: false }))) return;
    setBusy(true);
    const answer = await working.during(saveNews(action, read())).catch((error: unknown) => notSent(error));
    setBusy(false);
    setOutcome({ errors: answer.errors });
    if (answer.note) say(answer.note);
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
      <div className="cluster">
        <button type="submit" className="btn" disabled={sent !== null} aria-busy={busy || undefined}><Icon name="check" />{now.live ? t.save : t.publish}</button>
        <button type="button" className="btn btn-quiet" onClick={preview}><Icon name="eye" />{t.preview}</button>
        {now.live && <><button type="button" className="btn btn-line" disabled={busy} onClick={() => void act("publish")}>{t.again}</button><button type="button" className="btn btn-danger" disabled={busy} onClick={() => void act("stop")}>{t.stop}</button></>}
      </div>
      {shown && <NewsWindow item={shown} t={words} close={() => setShown(null)} />}
    </form>
  );
}
