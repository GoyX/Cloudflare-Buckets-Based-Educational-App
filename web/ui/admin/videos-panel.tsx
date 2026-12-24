"use client";
/** Every new lecture with its progress, on every page of the admin area. */
import { useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import type { AdminText } from "@/text/admin";
import { clock, fill } from "@/text/fill";
import { sure } from "../dialog";
import { Icon } from "../icon";
import { Name } from "../name";
import { chooseFiles } from "./video-add";
import { type Row, videos } from "./video-queue";

type T = AdminText["newVideos"];
export function VideosPanel({ t }: { t: T }) {
  const rows = useSyncExternalStore(videos.subscribe, videos.now, videos.none);
  const [closed, setClosed] = useState(false);
  const router = useRouter();
  const count = rows.length;
  useEffect(() => { if (count) setClosed(false); }, [count]);
  useEffect(() => { void videos.load(); return videos.onDone(() => router.refresh()); }, [router]);
  return (
    <>
      {/* Only the steps are read out, not every percent. */}
      <p className="sr-only" role="status" aria-live="polite">{rows.map((x) => `${x.title}: ${stateOf(x, t)}`).join("، ")}</p>
      {count > 0 && (
        <section className="downloads videos-panel" aria-label={fill(t.panel, { n: count })} data-collapsed={closed ? "" : undefined}>
          <button type="button" className="downloads-head" aria-expanded={!closed} onClick={() => setClosed(!closed)}><Icon name="upload" /><span>{fill(t.panel, { n: count })}</span><Icon name="chevron-down" /></button>
          <ul className="downloads-list">{rows.map((x) => <Line key={x.id} x={x} t={t} />)}</ul>
        </section>
      )}
    </>
  );
}
const percent = (n: number) => Math.floor(Math.min(1, n) * 100);
/** Kept together and read from left to right inside an Arabic line. */
const shown = (n: number) => `\u2066${percent(n)}%\u2069`;
const stateOf = (x: Row, t: T) => (x.state === "working" ? (x.news!.copied || x.news!.encoded >= 1 ? t.uploading : t.encoding).replace(" {n}", "") : t.states[x.state]);
/** The colours of the bar and the line under it are those of the downloads: one look for one meaning. */
const LOOK: Partial<Record<Row["state"], string>> = { done: "completed", failed: "failed", open: "interrupted" };
function Line({ x, t }: { x: Row; t: T }) {
  const { state, news } = x;
  const working = state === "working" && !!news;
  const busy = state === "preparing" || state === "publishing";
  const done = state === "done";
  // Encoding and uploading each fill half of the bar; a video that is only copied has no first half.
  const share = done ? 1 : news ? (news.copied ? news.sent : (news.encoded + news.sent) / 2) : 0;
  const parts = !working ? [] : [
    ...(news.copied || news.encoded >= 1 ? [] : [`${fill(t.encoding, { n: shown(news.encoded) })} ${news.gpu ? t.gpu : news.gpu === false ? t.cpu : ""}`.trim()]),
    fill(t.uploading, { n: shown(news.sent) }),
    ...(news.secondsLeft && !news.offline ? [fill(t.left, { time: `\u2066${clock(news.secondsLeft)}\u2069` })] : []),
  ];
  const line = state === "failed" && news?.trouble ? `${fill(t.troubles[news.trouble], { max: news.max ?? "" })}${x.soon ? ` ${t.bySelf}` : ""}`
    : state === "open" ? `${t.states.open}. ${x.remembered ? t.openHint : fill(t.chooseHint, { name: x.name })}`
      : working ? parts.join(" · ") : t.states[state as Exclude<Row["state"], "working">];
  const chooseAgain = async () => { const [picked] = await chooseFiles(false); if (!picked) return; if (state === "open") videos.goOnWith(x.id, picked.file); else videos.again(x.id, picked.file); };
  const remove = async () => { if (done || await sure({ title: fill(t.removeSure, { title: x.title }), yes: t.remove })) videos.remove(x.id); };
  const Act = ({ label, run }: { label: string; run: () => void }) => <button type="button" className="dl-act is-text" onClick={run}>{label}</button>;
  const wrongFile = news?.trouble === "fileGone" || news?.trouble === "fileOther";
  return (
    <li className="dl" data-state={news?.offline ? "interrupted" : LOOK[state] ?? "downloading"} data-step={state}>
      <div className="dl-top">
        <p className="dl-name" title={x.name}><Name>{x.title}</Name></p>
        <div className="dl-actions">
          {(news?.signedOut || (state === "failed" && news?.trouble === "signedOut")) && <a className="dl-act is-text" href="/login" target="_blank" rel="noopener">{t.signIn}</a>}
          {state === "failed" && news?.again && (wrongFile ? <Act label={t.chooseAgain} run={() => void chooseAgain()} /> : <Act label={t.again} run={() => videos.again(x.id)} />)}
          {state === "open" && (x.remembered ? <Act label={t.goOn} run={() => void videos.goOn(x.id)} /> : <Act label={t.chooseAgain} run={() => void chooseAgain()} />)}
          {state !== "elsewhere" && <button type="button" className="dl-act" aria-label={`${done ? t.hide : t.remove}: ${x.title}`} title={done ? t.hide : t.remove} onClick={() => void remove()}><Icon name="x" /></button>}
        </div>
      </div>
      <div className="dl-bar" role="progressbar" aria-label={x.title} aria-valuemin={0} aria-valuemax={100} aria-valuenow={busy ? undefined : percent(share)} data-indeterminate={busy ? "" : undefined} hidden={state === "open" || state === "elsewhere"}><span style={{ width: busy ? undefined : `${percent(share)}%` }} /></div>
      <p className="dl-status"><span>{line}</span>{news?.offline && state !== "failed" && <> <span>{news.signedOut ? t.signedOut : t.offline}</span></>}</p>
    </li>
  );
}
