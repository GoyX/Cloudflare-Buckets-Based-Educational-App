"use client";
import { Name } from "@/ui/name";
import { useEffect, useState, useSyncExternalStore } from "react";
import type { Text } from "@/text";
import { bytes, fill } from "@/text/fill";
import { Go } from "./go";
import { Icon, type IconName } from "./icon";
import * as d from "./downloads";

const MOVING: d.DownloadState[] = ["preparing", "queued", "checking", "connecting", "saving"];
export function DownloadsPanel({ t }: { t: Text["downloads"] }) {
  const list = useSyncExternalStore(d.subscribe, d.downloads, d.none);
  const [closed, setClosed] = useState(false);
  const count = list.length;
  useEffect(() => { if (count) setClosed(false); }, [count]);
  useEffect(() => {
    const leave = (e: BeforeUnloadEvent) => { if (d.busy()) e.preventDefault(); };
    addEventListener("beforeunload", leave);
    addEventListener("ohs:signed-out", d.expireAll);
    return () => { removeEventListener("beforeunload", leave); removeEventListener("ohs:signed-out", d.expireAll); };
  }, []);
  const said = list.map((x) => `${x.name}: ${t.states[x.state]}`).join("، ");
  return (
    <>
      {/* Only the steps are read out, not every percent. */}
      <p className="sr-only" role="status" aria-live="polite">{said}</p>
      {count > 0 && (
        <section className="downloads" aria-label={t.label} data-collapsed={closed ? "" : undefined}>
          <button type="button" className="downloads-head" aria-expanded={!closed} onClick={() => setClosed(!closed)}><Icon name="download" /><span>{fill(t.title, { n: count })}</span><Icon name="chevron-down" /></button>
          <ul className="downloads-list">{list.map((x) => <Row key={x.id} x={x} t={t} />)}</ul>
        </section>
      )}
    </>
  );
}
function Row({ x, t }: { x: d.Download; t: Text["downloads"] }) {
  const measuring = ["downloading", "paused", "interrupted", "unavailable"].includes(x.state) && x.loaded > 0;
  const waiting = MOVING.includes(x.state);
  const done = x.state === "completed";
  const percent = done ? 100 : x.size ? Math.floor((x.loaded / x.size) * 100) : 0;
  const note = x.note === "again" ? fill(t.again, { n: x.tries, total: d.WAITS.length }) : x.note ? t[x.note] : x.state === "revoked" ? x.serverText : "";
  const Act = ({ label, icon, run }: { label: string; icon?: IconName; run: () => void }) => <button type="button" className={icon ? "dl-act" : "dl-act is-text"} aria-label={icon ? label : undefined} title={icon ? label : undefined} onClick={run}>{icon ? <Icon name={icon} /> : label}</button>;
  return (
    <li className="dl" data-state={x.state}>
      <div className="dl-top">
        <p className="dl-name" title={x.name}><Name>{x.name}</Name></p>
        <div className="dl-actions">
          {(x.state === "connecting" || x.state === "downloading") && <Act label={t.pause} icon="pause" run={() => d.pause(x.id)} />}
          {x.state === "paused" && <Act label={t.resume} icon="play" run={() => d.retry(x.id)} />}
          {(x.state === "interrupted" || x.state === "unavailable" || (x.state === "failed" && x.canRetry)) && <Act label={t.retry} run={() => d.retry(x.id)} />}
          {done && x.canSave && <Act label={t.saveFile} run={() => void d.save(x.id)} />}
          {x.state === "expired" && <Go className="dl-act is-text" href="/login">{t.login}</Go>}
          {waiting || measuring || x.state === "interrupted" || x.state === "unavailable" ? <Act label={t.cancel} icon="x" run={() => d.cancel(x.id)} /> : <Act label={t.hide} icon="x" run={() => d.remove(x.id)} />}
        </div>
      </div>
      <div className="dl-bar" role="progressbar" aria-label={x.name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={waiting ? undefined : percent} data-indeterminate={waiting ? "" : undefined} hidden={!(measuring || waiting || done)}><span style={{ width: measuring || done ? `${percent}%` : undefined }} /></div>
      <p className="dl-status"><span>{note ? `${t.states[x.state]}: ${note}` : t.states[x.state]}</span> <span className="num">{measuring ? `${percent}% · ${bytes(x.loaded)} / ${bytes(x.size)}` : done ? bytes(x.size) : ""}</span></p>
    </li>
  );
}
