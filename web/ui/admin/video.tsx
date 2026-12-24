"use client";
/** Sends the folder made by the encoding script to the storage, piece by piece. A failed upload continues where it stopped. */
import { useEffect, useRef, useState } from "react";
import type { AdminText } from "@/text/admin";
import { fill } from "@/text/fill";
import { Icon } from "../icon";

type T = AdminText["video"];
export interface Video { videoId: string; keyHex: string; durationSeconds: number; qualities: unknown[]; title?: string }
// The key stays in the database, and the description on this computer.
const KEEP_OUT = /(^|\/)(manifest\.json|enc\.key|keyinfo\.txt|\.[^/]*|Thumbs\.db|desktop\.ini)$/i;
const AT_ONCE = 6;
const BATCH = 60;
class Problem extends Error {}
const pathOf = (file: File) => { const path = file.webkitRelativePath || file.name; return path.slice(path.indexOf("/") + 1); };

export const readFolder = async (files: File[], t: T): Promise<{ video: Video; pieces: File[] }> => {
  const manifest = files.filter((f) => f.name === "manifest.json").sort((a, b) => pathOf(a).length - pathOf(b).length)[0];
  if (!manifest) throw new Problem(t.noManifest);
  const read = await manifest.text().then(JSON.parse).catch(() => null);
  if (typeof read?.videoId !== "string" || typeof read.keyHex !== "string" || !Array.isArray(read.qualities) || !read.qualities.length || !Number.isFinite(Number(read.durationSeconds))) throw new Problem(t.badManifest);
  const pieces = files.filter((f) => !KEEP_OUT.test(pathOf(f)));
  if (!pieces.length) throw new Problem(t.badFiles);
  return { video: { videoId: read.videoId, keyHex: read.keyHex, durationSeconds: Number(read.durationSeconds), qualities: read.qualities, title: typeof read.title === "string" ? read.title : undefined }, pieces };
};
const addresses = async (videoId: string, paths: string[], t: T): Promise<Record<string, string>> => {
  const response = await fetch("/admin/videos/upload-urls", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ videoId, files: paths }) }).catch(() => { throw new Problem(t.noServer); });
  const body = await response.json().catch(() => null);
  if (response.ok && body?.urls) return body.urls;
  throw new Problem(response.status === 401 ? t.signedOut : response.status === 400 && body?.error ? body.error : t.noServer);
};
export const sendFolder = async (video: Video, pieces: File[], sent: Set<string>, t: T, onProgress: () => void, stopped: () => boolean) => {
  const left = pieces.filter((f) => !sent.has(pathOf(f)));
  const batches = new Map<number, Promise<Record<string, string>>>();
  // Asked for just before they are needed, so that they do not run out during a long upload.
  const addressOf = (i: number) => { const n = Math.floor(i / BATCH); if (!batches.has(n)) batches.set(n, addresses(video.videoId, left.slice(n * BATCH, (n + 1) * BATCH).map(pathOf), t)); return batches.get(n)!; };
  let next = 0;
  let failure: unknown = null;
  const one = async (i: number) => {
    const file = left[i]!;
    const path = pathOf(file);
    for (let attempt = 1; ; attempt++) {
      let problem: Problem;
      try {
        const url = (attempt === 1 ? await addressOf(i) : await addresses(video.videoId, [path], t))[path]!;
        if (!url) { sent.add(path); return onProgress(); } // there already: the same video in another course
        const answer = await fetch(url, { method: "PUT", body: file }).catch(() => null);
        if (answer?.ok) { sent.add(path); return onProgress(); }
        problem = new Problem(answer ? fill(t.refused, { file: path, status: answer.status }) : fill(t.blocked, { origin: location.origin }));
      } catch (error) { problem = error as Problem; }
      if (attempt >= 4 || stopped()) throw problem;
      await new Promise((done) => setTimeout(done, 1000 * 2 ** (attempt - 1)));
    }
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, left.length) }, async () => { while (failure === null && next < left.length && !stopped()) await one(next++).catch((error) => { failure ??= error; }); }));
  if (failure !== null) throw failure;
};

type State = { step: "idle" | "reading" | "done" } | { step: "sending"; done: number; total: number } | { step: "failed"; why: string; more: boolean };
export function VideoFolder({ id, label, hint, t, onVideo, onBusy }: { id: string; label: string; hint?: string; t: T; onVideo: (video: Video | null) => void; onBusy?: (busy: boolean) => void }) {
  const [state, setState] = useState<State>({ step: "idle" });
  const work = useRef<{ video: Video; pieces: File[]; sent: Set<string> } | null>(null);
  const turn = useRef(0);
  const busy = state.step === "sending" || state.step === "reading";
  useEffect(() => { onBusy?.(busy); }, [busy, onBusy]);
  useEffect(() => {
    if (!busy) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);
  useEffect(() => () => { turn.current++; }, []);
  const go = async () => {
    const mine = ++turn.current;
    const { video, pieces, sent } = work.current!;
    const show = () => { if (mine === turn.current) setState({ step: "sending", done: sent.size, total: pieces.length }); };
    show();
    try {
      await sendFolder(video, pieces, sent, t, show, () => mine !== turn.current);
      if (mine !== turn.current) return;
      setState({ step: "done" });
      onVideo(video);
    } catch (error) { if (mine === turn.current) setState({ step: "failed", why: (error as Error).message, more: true }); }
  };
  const choose = async (files: File[]) => {
    turn.current++;
    onVideo(null);
    if (!files.length) return setState({ step: "idle" });
    setState({ step: "reading" });
    try { work.current = { ...(await readFolder(files, t)), sent: new Set() }; } catch (error) { return setState({ step: "failed", why: (error as Error).message, more: false }); }
    await go();
  };
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input type="file" id={id} className="input" multiple aria-describedby={`${id}-state`} ref={(input) => { input?.setAttribute("webkitdirectory", ""); }} onChange={(e) => void choose([...(e.target.files ?? [])])} />
      {hint && <span className="hint">{hint}</span>}
      {state.step === "sending" && <div className="dl-bar" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={state.total} aria-valuenow={state.done}><span style={{ width: `${(state.done / state.total) * 100}%` }} /></div>}
      <p id={`${id}-state`} className={`upload-status${state.step === "done" ? " is-ok" : state.step === "failed" ? " is-error" : ""}`} role="status">{state.step === "reading" ? t.reading : state.step === "sending" ? fill(t.progress, { done: state.done, total: state.total }) : state.step === "done" ? fill(t.done, { n: work.current!.pieces.length }) : state.step === "failed" ? state.why : ""}</p>
      {state.step === "failed" && state.more && <button type="button" className="btn btn-sm btn-quiet" onClick={() => void go()}><Icon name="refresh" size="sm" />{t.retry}</button>}
    </div>
  );
}
