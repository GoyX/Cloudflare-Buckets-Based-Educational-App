"use client";
import { useEffect, useRef, useState } from "react";
import type { NewsItem } from "@/server/core/news";
import type { Text } from "@/text";
import { Icon } from "./icon";
import { Rich } from "./rich";

const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches || !!(navigator as { connection?: { saveData?: boolean } }).connection?.saveData;
/** The moving picture: silent, repeating, and it can be stopped. It starts by itself only where motion and traffic are welcome. */
function Film({ media, t }: { media: NonNullable<NewsItem["media"]>; t: Text["news"] }) {
  const film = /\.(mp4|webm)$/.test(media.name);
  const moves = film || (media.name.endsWith(".gif") && !!media.still);
  const [on, setOn] = useState(() => !calm());
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => { if (!film) return; if (on) void video.current?.play().catch(() => setOn(false)); else video.current?.pause(); }, [on, film]);
  const src = `/news/${media.name}`;
  const still = media.still ? `/news/${media.still}` : undefined;
  return (
    <div className="news-film" style={{ aspectRatio: `${media.width} / ${media.height}` }}>
      {film ? <video ref={video} src={src} poster={still} muted loop playsInline disableRemotePlayback preload={on ? "auto" : "none"} width={media.width} height={media.height} aria-hidden="true" tabIndex={-1} />
        // eslint-disable-next-line @next/next/no-img-element
        : <img src={!moves || on ? src : still} width={media.width} height={media.height} alt="" />}
      {moves && <button type="button" className="news-toggle" aria-label={on ? t.pause : t.play} onClick={() => setOn(!on)}><Icon name={on ? "pause" : "play"} /></button>}
    </div>
  );
}
export default function NewsWindow({ item, t, close }: { item: NewsItem; t: Text["news"]; close: () => void }) {
  const box = useRef<HTMLDialogElement>(null);
  const began = useRef(false);
  useEffect(() => { const it = box.current!; if (!it.open) it.showModal(); it.scrollTop = 0; }, []);
  // The cross, the button, Escape, "back" on Android and a tap beside it all end here.
  return (
    <dialog ref={box} className="window window-news" aria-labelledby="news-title" onClose={close} onPointerDown={(e) => { began.current = e.target === e.currentTarget; }} onClick={(e) => { if (began.current && e.target === e.currentTarget) box.current!.close(); }}>
      <div className="news-in">
        <button type="button" className="window-x news-x" aria-label={t.close} onClick={() => box.current!.close()}><Icon name="x" /></button>
        {item.media && <Film media={item.media} t={t} />}
        <div className="news-text">
          <h2 id="news-title" dir="auto" className={item.media ? undefined : "news-alone"}>{item.title}</h2>
          <Rich text={item.body} />
        </div>
        <div className="news-foot"><button type="button" className="btn btn-block" autoFocus onClick={() => box.current!.close()}>{t.go}</button></div>
      </div>
    </dialog>
  );
}
