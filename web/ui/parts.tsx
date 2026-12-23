import { Name } from "@/ui/name";
import type { ReactNode } from "react";
import type { FileItem } from "@/server/core/courses";
import type { Text } from "@/text";
import { bytes, fill } from "@/text/fill";
import { CoverImage } from "./cover-image";
import { Icon, type IconName } from "./icon";
import { DownloadLink } from "./download-link";

/** The stored name is `<32 letters>.webp` (or .jpg); a small one next to it saves most of the bytes on phones. */
export const Cover = ({ name, sizes, first, children }: { name?: string | null; sizes?: string; first?: boolean; children?: ReactNode }) => {
  if (name === undefined) return null; // covers are turned off
  const good = name && /^[a-f0-9]{32}\.(webp|jpg)$/.test(name);
  const src = good ? `/uploads/${name}` : name && /^[a-f0-9]{32}\.(jpe?g|png|gif)$/i.test(name) ? `/uploads/${name}` : "/images/course-cover.svg";
  return (
    <div className="cover">
      <Icon name="book" className="cover-ph" />
      <CoverImage src={src} srcSet={good && sizes ? `/uploads/${name.replace(".", "-480.")} 480w, /uploads/${name} 1280w` : undefined} sizes={sizes} first={first} />
      {children}
    </div>
  );
};
export const Notice = ({ kind, children, role }: { kind?: "error" | "ok"; children: ReactNode; role?: string }) => (
  <div className={`notice${kind ? ` notice-${kind}` : ""}`} role={role ?? (kind === "error" ? "alert" : kind ? "status" : undefined)}>
    <Icon name={kind === "error" ? "alert" : kind === "ok" ? "check-circle" : "info"} />{typeof children === "string" ? <span>{children}</span> : children}
  </div>
);
export const Empty = ({ icon, title, body, panel, children }: { icon: IconName; title: string; body?: string; panel?: boolean; children?: ReactNode }) => (
  <div className={panel ? "empty panel" : "empty"}><Icon name={icon} size="xl" /><h2>{title}</h2>{body && <p>{body}</p>}{children}</div>
);
export const Stitch = ({ done, total, label }: { done: number; total: number; label: string }) => (
  <div className="stitch" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} aria-valuetext={label}><span style={{ width: total && done ? `${Math.round((done / total) * 100)}%` : 0 }} /></div>
);
export const Ring = ({ share }: { share: number }) => (
  <span className="ring" style={{ "--p": share } as React.CSSProperties}>
    <svg className="ring-svg" viewBox="0 0 48 48" aria-hidden="true"><circle className="track" cx="24" cy="24" r="20" /><circle className="fill" cx="24" cy="24" r="20" /></svg>
    <Icon name="play" />
  </span>
);
/** Files of a course. A locked one has no id and no link, only its reason. */
export const FileList = ({ files, t }: { files: FileItem[]; t: Text["files"] }) => (
  <ul className="docs">
    {files.map((file, i) => (
      <li className="doc" key={file.id ?? i} data-locked={file.locked ? "" : undefined}>
        <span className="doc-icon" data-kind={file.kind}><Icon name={file.kind === "file" ? "file" : (`file-${file.kind}` as IconName)} size="lg" /></span>
        <div className="doc-text">
          <p className="doc-title"><Name>{file.title}</Name></p>
          <p className="doc-meta"><span className="num">{file.ext.toUpperCase()}</span><span aria-hidden="true">·</span><span className="num">{bytes(file.size)}</span></p>
          {file.description && <p className="doc-desc"><Name>{file.description}</Name></p>}
          {file.locked && <p className="doc-why">{t.reasons[file.locked as keyof typeof t.reasons]}</p>}
        </div>
        {file.id ? (
          <DownloadLink file={{ id: file.id, name: `${file.title}.${file.ext}`, size: file.size }} label={fill(t.downloadName, { name: file.title })}><Icon name="download" /><span>{t.download}</span></DownloadLink>
        ) : (
          <span className="badge doc-state"><Icon name="lock" size="sm" />{t.locked}</span>
        )}
      </li>
    ))}
  </ul>
);
/** Something is wrong or missing, with a way on. */
export const State = ({ icon, error, title, body, children }: { icon: IconName; error?: boolean; title: string; body: string; children?: ReactNode }) => (
  <main id="main" className="wrap-form auth">
    <div className="panel auth-card" style={{ justifyItems: "center", textAlign: "center" }}>
      <div className={error ? "state-icon is-error" : "state-icon"}><Icon name={icon} /></div>
      <div style={{ display: "grid", gap: ".375rem" }}><h1 style={{ fontSize: "1.25rem" }}>{title}</h1><p className="muted">{body}</p></div>
      <div className="cluster" style={{ justifyContent: "center" }}>{children}</div>
    </div>
  </main>
);
const Bone = ({ w = "100%", h = "1rem", r }: { w?: string; h?: string; r?: boolean }) => <span className="bone" style={{ width: w, height: h, borderRadius: r ? "var(--r-md)" : undefined }} />;
/** The shape of a page that is on its way. */
export const Bones = ({ kind, label, covers }: { kind: "grid" | "list" | "course" | "form" | "home"; label: string; covers: boolean }) => (
  <main id="main" className={kind === "list" || kind === "form" ? "wrap-narrow bones" : "wrap bones"} aria-busy="true">
    <span className="sr-only" role="status">{label}</span>
    {kind === "course" ? (
      <div className="detail" aria-hidden="true"><div className="detail-head">{covers && <div className="cover bone" style={{ borderRadius: "var(--r-lg)" }} />}<Bone h="2rem" w="70%" /><Bone w="50%" /></div><div className="buy panel"><Bone h="2.75rem" r /></div><div className="detail-body"><Bone h="6rem" r /></div></div>
    ) : kind === "form" ? (
      <div className="stack" aria-hidden="true"><div className="page-head"><Bone h="2.125rem" w="9rem" /></div><div className="panel stack"><Bone h="1.25rem" w="45%" /><Bone w="80%" /><Bone h="2.75rem" r /><Bone h="2.75rem" r /></div></div>
    ) : (
      <div className="stack" aria-hidden="true">
        <div className="page-head"><Bone h="2.125rem" w="9rem" /></div>
        {kind === "home" && <div className="resume resume-big"><Bone w="3.5rem" h="3.5rem" /><span className="grow stack" style={{ gap: ".5rem" }}><Bone w="40%" /><Bone h="1.25rem" w="75%" /></span></div>}
        <div className={kind === "list" ? "stack" : "grid"}>
          {[1, 2, 3].map((i) => (kind === "list" ? <div className="mine" key={i}>{covers && <Bone w="5.25rem" h="4rem" r />}<span className="grow stack" style={{ gap: ".5rem" }}><Bone w="70%" /><Bone w="40%" /></span></div> : <div className="plate" key={i}>{covers && <div className="cover bone" />}<div className="plate-body"><Bone h="1.5rem" w="80%" /><Bone w="60%" /></div></div>))}
        </div>
      </div>
    )}
  </main>
);
