"use client";
import { Name } from "@/ui/name";
import { useRouter } from "next/navigation";
import { type ReactNode, createContext, useEffect, useRef, useState } from "react";
import type { Text } from "@/text";
import { clock, fill } from "@/text/fill";
import { diary } from "./diary";
import { busy } from "./downloads";
import { PLAYER_CSS, PLAYER_JS } from "./generated";
import { Go, playWanted } from "./go";
import { Icon } from "./icon";
import { PLACES } from "./places";
import { store } from "./store";
import { type VideoElement, videoSource } from "./video-source";
import { videoMark } from "./video-mark";
import { fillWindow, keepOurPlayer } from "./fullscreen";
import { noCapture, shield } from "./shield";
import type { Look } from "@/mark/look";
import { measure } from "./vitals";
import { watching } from "./watching";

declare module "react" { namespace JSX { interface IntrinsicElements { "video-player": React.HTMLAttributes<HTMLElement> & React.Attributes; "video-skin": React.HTMLAttributes<HTMLElement>; "hlsjs-video": React.HTMLAttributes<HTMLElement> & { src?: string; playsInline?: boolean; ref?: React.Ref<HTMLVideoElement> } } } }
type Neighbour = { id: string; title: string } | null;
interface Lecture { id: string; courseId: string; videoId: string; title: string; course: string; position: number; positionAt: number; previous: Neighbour; next: Neighbour; mark: { number: string; look: Look } | null; guard: boolean }
/** Whether the next lecture starts by itself; null after the last one. The menu under the video shows it (ui/watch-more.tsx). */
export const AutoNext = createContext<{ on: boolean; set: (on: boolean) => void } | null>(null);
export type Words = Pick<Text["watch"], "resumed" | "restart" | "nextLecture" | "startsIn" | "playNow" | "cancel" | "signedOutTitle" | "signedOutBody" | "failedTitle" | "failedBody" | "blockedTitle" | "blockedBody" | "retry"> & { login: string };

const AUTO = "ohs:v1:autonext";
/** The account's copy of a place wins unless the one on this device is newer. */
export { PLACES };
type Places = Record<string, { t: number; at: number }>;
const DONE_AT = 0.92;
const RETRIES = [1000, 3000, 8000, 20_000];
/** How often the app hears what was watched. The place is written down on this device far more often, which costs nothing. */
const TELL_SECONDS = 120;
const NOTE_MS = 10_000;
/** A short pause is not told; one that lasts is, so that another device finds the place. */
const PAUSE_MS = 15_000;

/** The browser's own element inside the player's. */
const innerOf = (video: Element) => video.querySelector("video") ?? video.shadowRoot?.querySelector("video") ?? null;

export function Player({ lecture: given, t, children }: { lecture: Lecture; t: Words; children: ReactNode }) {
  const [lecture] = useState(given); // the page may be drawn again around it; that must never touch a running video
  const router = useRouter();
  const box = useRef<HTMLDivElement>(null);
  const media = useRef<HTMLVideoElement>(null);
  const place = useRef({ t: 0, wasPlaying: false, resumed: false });
  const [attempt, setAttempt] = useState(0); // a new number builds the player anew, at the same place
  const tries = useRef(0);
  const [resumedAt, setResumedAt] = useState<number | null>(null);
  const [left, setLeft] = useState<number | null>(null);
  const [trouble, setTrouble] = useState<"signedOut" | "failed" | "blocked" | null>(null);
  const [auto, setAuto] = useState(true);
  useEffect(() => setAuto(store.get<boolean>(AUTO) ?? true), []);
  const autoNow = useRef(auto);
  useEffect(() => { autoNow.current = auto; }, [auto]);
  useEffect(() => { watching.open(lecture.id); return () => watching.open(null); }, [lecture.id]);

  useEffect(() => {
    const video = media.current;
    if (!video) return;
    const off = new AbortController();
    const on = (names: string, fn: (e: Event) => void, target: EventTarget = video) => { for (const name of names.split(" ")) target.addEventListener(name, fn, { signal: off.signal }); };
    const opened = performance.now();
    const wanted = playWanted.now || place.current.wasPlaying;
    playWanted.now = false;
    let known = 0; // when the page is left, the video is gone before the last report is written
    const length = () => (known = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : known);
    fillWindow();
    const loading = import(/* webpackIgnore: true */ /* turbopackIgnore: true */ PLAYER_JS).catch((e: Error) => { diary.note("error", `player did not load: ${e.message}`); if (!off.signal.aborted) setTrouble("failed"); });

    /* ---------- shape and place ---------- */
    const fit = () => { const inner = video.videoWidth ? video : innerOf(video); if (inner?.videoWidth && inner.videoHeight) box.current?.style.setProperty("--ar", String(Math.round((inner.videoWidth / inner.videoHeight) * 1000) / 1000)); };
    on("loadedmetadata loadeddata resize canplay", fit);
    const resume = () => {
      if (place.current.resumed || !length()) return;
      place.current.resumed = true;
      const here = store.get<Places>(PLACES)?.[lecture.id];
      const from = place.current.t || (here && here.at > lecture.positionAt ? here.t : lecture.position);
      if (from > 5 && from < length() - 10) { video.currentTime = from; if (!place.current.t) { setResumedAt(from); setTimeout(() => setResumedAt(null), 8000); } }
      if (wanted) void video.play()?.catch(() => {}); // a browser may still want a tap: then the play button waits
    };
    on("loadedmetadata durationchange canplay", resume);
    void loading.then(() => customElements.whenDefined("hlsjs-video")).then(() => { if (off.signal.aborted) return; const inner = innerOf(video); if (inner) keepOurPlayer(inner, video.parentElement!, !!lecture.mark, off.signal); if (lecture.guard) { if (!shield()) return setTrouble("blocked"); if (inner) void noCapture(inner); } (video as VideoElement).source = videoSource(video as VideoElement, lecture.videoId); fit(); resume(); });
    on("playing", () => { measure.VIDEO ??= performance.now() - opened; tries.current = 0; setTrouble(null); });

    /* ---------- what was watched: told every two minutes, at a longer pause, at the end and when leaving ---------- */
    let ranges: [number, number][] = [];
    let before: number | null = null;
    let heard = 0;
    let toldAt = Date.now();
    let first = attempt === 0;
    let notedAt = Date.now();
    let pausing: ReturnType<typeof setTimeout> | undefined;
    const note = (t: number) => { notedAt = Date.now(); store.set(PLACES, Object.fromEntries([...Object.entries(store.get<Places>(PLACES) ?? {}).filter(([id]) => id !== lecture.id).slice(-50), [lecture.id, { t, at: notedAt }]])); };
    const tell = (ended = false) => {
      const at = Date.now();
      if (!length() || (!ranges.length && !ended)) return;
      const position = ended ? 0 : place.current.t;
      note(position);
      clearTimeout(pausing);
      const told = { ranges, start: first, heard };
      const body = JSON.stringify({ courseId: lecture.courseId, lectureId: lecture.id, ranges, duration: length(), start: first, position, at, ended });
      first = false; ranges = []; heard = 0; toldAt = at;
      const keep = () => { if (off.signal.aborted || told.heard > TELL_SECONDS) return; ranges = [...told.ranges, ...ranges].slice(0, 50); heard += told.heard; first ||= told.start; }; // told again with the next report
      fetch("/analytics/watch", { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true }).then((r) => {
        if (off.signal.aborted) return;
        // The pieces come from the storage, which knows nobody: here it is noticed that this device was signed out or the course taken away.
        if (r.status === 401 || r.status === 403) { video.pause(); setTrouble(r.status === 401 ? "signedOut" : "failed"); }
        else if (r.status >= 500) keep();
      }, keep);
    };
    on("timeupdate", () => {
      const now = video.currentTime;
      const from = before;
      before = now;
      place.current.t = now;
      if (length()) watching.share(lecture.id, now / length() >= DONE_AT ? 100 : Math.min(99, Math.round((now / length()) * 100)));
      if (video.paused || video.seeking || from === null || now <= from || now - from > 5) return;
      const last = ranges.at(-1);
      if (last && Math.abs(last[1] - from) < 0.5) last[1] = now; else ranges.push([from, now]);
      heard += now - from;
      if (heard >= TELL_SECONDS || Date.now() - toldAt >= TELL_SECONDS * 1000 || ranges.length >= 20) tell();
      else if (Date.now() - notedAt >= NOTE_MS) note(now);
    });
    on("seeking", () => { before = null; setLeft(null); });
    on("play", () => { clearTimeout(pausing); place.current.wasPlaying = true; setLeft(null); });
    on("playing", () => { before = video.currentTime; });
    on("pause", () => { place.current.wasPlaying = false; if (heard >= 5) { note(place.current.t); clearTimeout(pausing); pausing = setTimeout(tell, PAUSE_MS); } });
    on("ended", () => { watching.share(lecture.id, 100); tell(true); if (lecture.next && autoNow.current && !busy()) setLeft(5); });
    on("visibilitychange", () => { if (document.visibilityState === "hidden") tell(); }, document);
    on("pagehide", () => tell(), window);

    /* ---------- trouble: find out what it is, try again from the same place ---------- */
    let waitedAt = 0;
    on("waiting stalled", (e) => { if (Date.now() - waitedAt > 10_000) { waitedAt = Date.now(); diary.note("warn", `player ${e.type} at ${Math.round(video.currentTime)}s`); } });
    on("ohs:signed-out", () => { video.pause(); setTrouble("signedOut"); }, window);
    on("loadedmetadata", () => diary.note("info", `video ready ${video.videoWidth}x${video.videoHeight}, ${Math.round(length())}s`));
    on("error", async () => {
      diary.note("error", `player error code=${video.error?.code ?? "?"} ${video.error?.message ?? ""}`);
      const session = await fetch("/notifications/unread-count").catch(() => null);
      if (off.signal.aborted) return;
      if (session?.status === 401) return setTrouble("signedOut");
      const again = () => { if (off.signal.aborted) return; place.current.resumed = false; setAttempt((n) => n + 1); };
      if (!navigator.onLine) { setTrouble("failed"); return on("online", again, window); }
      const wait = RETRIES[tries.current++];
      if (wait === undefined) setTrouble("failed"); else setTimeout(again, wait);
    });

    /* ---------- the screen stays on while something plays ---------- */
    let awake: WakeLockSentinel | null = null;
    const stayAwake = async () => { if (awake && !awake.released) return; try { const lock = await navigator.wakeLock?.request("screen"); if (video.paused || off.signal.aborted) void lock?.release(); else awake = lock ?? null; } catch { /* saving power, or not supported */ } };
    const mayDim = () => { void awake?.release().catch(() => {}); awake = null; };
    on("playing", () => void stayAwake());
    on("pause ended", mayDim);
    on("visibilitychange", () => { if (document.visibilityState === "visible" && !video.paused) void stayAwake(); }, document); // the browser lets go of it when the page is hidden

    /* ---------- lock screen and headset buttons ---------- */
    const session = navigator.mediaSession;
    if (session) {
      session.metadata = new MediaMetadata({ title: lecture.title, artist: lecture.course, album: "OHS Academy", artwork: [{ src: document.querySelector<HTMLLinkElement>('link[rel="apple-touch-icon"]')?.href ?? "/icons/512.png", type: "image/png" }] });
      const go = (to: Neighbour) => (to ? () => { playWanted.now = true; router.push(`/watch/${lecture.courseId}/${to.id}`); } : null);
      const jump = (by: number) => () => { video.currentTime = Math.max(0, Math.min(length(), video.currentTime + by)); };
      for (const [name, act] of [["previoustrack", go(lecture.previous)], ["nexttrack", go(lecture.next)], ["seekbackward", jump(-10)], ["seekforward", jump(10)]] as const) { try { session.setActionHandler(name, act); } catch { /* not every browser has every button */ } }
    }
    return () => {
      tell();
      clearTimeout(pausing);
      off.abort();
      mayDim();
      video.pause?.(); // nothing goes on playing behind another page
      if (session) session.metadata = null;
    };
  }, [attempt, lecture, router]);

  useEffect(() => {
    const player = media.current;
    if (!lecture.mark || !player) return;
    const { number, look } = lecture.mark;
    let end: (() => void) | undefined, gone = false;
    // The picture's own element is there once the player's script is; nothing plays before that.
    void customElements.whenDefined("hlsjs-video").then(() => { if (!gone) end = videoMark(player.parentElement!, number, look, innerOf(player)); });
    return () => { gone = true; end?.(); };
  }, [attempt, lecture]);

  useEffect(() => {
    if (left === null) return;
    if (left <= 0) { playWanted.now = true; router.push(`/watch/${lecture.courseId}/${lecture.next!.id}`); return; }
    const timer = setTimeout(() => setLeft(left - 1), 1000);
    return () => clearTimeout(timer);
  }, [left, lecture, router]);

  const again = () => { tries.current = 0; setTrouble(null); place.current.resumed = false; place.current.wasPlaying = true; setAttempt((n) => n + 1); };
  const next = lecture.next && `/watch/${lecture.courseId}/${lecture.next.id}`;
  return (
    <>
      <link rel="stylesheet" href={PLAYER_CSS} precedence="default" />
      <div className="player" ref={box}>
        <video-player key={attempt} suppressHydrationWarning><video-skin suppressHydrationWarning><hlsjs-video ref={media} playsInline suppressHydrationWarning /></video-skin></video-player>
        {resumedAt !== null && !trouble && <div className="resume-toast" role="status"><span>{fill(t.resumed, { time: clock(resumedAt) })}</span><button type="button" onClick={() => { media.current!.currentTime = 0; setResumedAt(null); }}>{t.restart}</button></div>}
        {left !== null && next && !trouble && (
          <div className="player-overlay" role="alert">
            <p className="small">{t.nextLecture}</p><strong><Name>{lecture.next!.title}</Name></strong><p className="small">{fill(t.startsIn, { n: Math.max(left, 0) })}</p>
            <div className="cluster" style={{ justifyContent: "center", marginTop: ".5rem" }}><Go href={next} play now className="btn btn-sm">{t.playNow}</Go><button type="button" className="btn btn-sm btn-line" onClick={() => setLeft(null)}>{t.cancel}</button></div>
          </div>
        )}
        {trouble && (
          <div className="player-overlay" role="alert">
            <strong>{t[`${trouble}Title`]}</strong><p className="small">{t[`${trouble}Body`]}</p>
            {trouble === "signedOut" ? <Go className="btn btn-sm" href={`/login?next=/watch/${lecture.courseId}/${lecture.id}`}>{t.login}</Go> : <button type="button" className="btn btn-sm" onClick={trouble === "blocked" ? () => location.reload() /* the only one in the app: an extension that was turned off is gone from a new page only */ : again}><Icon name="refresh" />{t.retry}</button>}
          </div>
        )}
      </div>
      <AutoNext value={next ? { on: auto, set: (on) => { setAuto(on); store.set(AUTO, on); } } : null}>{children}</AutoNext>
    </>
  );
}
