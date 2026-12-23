/** Text as an admin types it: "# " starts a heading, "- " a point of a list, an empty line a new paragraph. Never HTML. */
import type { ReactNode } from "react";

type Block = { kind: "text"; lines: string[] } | { kind: "list"; lines: string[] };
interface Part { title: string; blocks: Block[] }
const read = (text: string): Part[] => {
  const parts: Part[] = [{ title: "", blocks: [] }];
  let gap = true;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    const part = parts.at(-1)!;
    const [, title] = /^#+\s*(.+)$/.exec(line) ?? [];
    const [, point] = /^[-*•]\s*(.+)$/.exec(line) ?? [];
    if (title) { parts.push({ title, blocks: [] }); gap = true; } else if (!line) gap = true;
    else {
      const kind: Block["kind"] = point ? "list" : "text";
      const last = part.blocks.at(-1);
      if (gap || last?.kind !== kind) part.blocks.push({ kind, lines: [point ?? line] }); else last.lines.push(point ?? line);
      gap = false;
    }
  }
  return parts.filter((part) => part.title || part.blocks.length);
};
const Blocks = ({ blocks }: { blocks: Block[] }) => blocks.map((block, i) => (block.kind === "list" ? <ul key={i}>{block.lines.map((line, n) => <li key={n} dir="auto">{line}</li>)}</ul> : <p key={i} dir="auto">{block.lines.map((line, n) => <span key={n}>{n > 0 && <br />}{line}</span>)}</p>));
export const Rich = ({ text }: { text: string }): ReactNode => <div className="rich">{read(text).map((part, i) => <div key={i} className="rich">{part.title && <h3 dir="auto">{part.title}</h3>}<Blocks blocks={part.blocks} /></div>)}</div>;
/** Every heading with its own card, as on the page about privacy. */
export const RichSections = ({ text }: { text: string }): ReactNode => read(text).map((part, i) => (
  <section key={i} className="rich-part">{part.title && <h2 className="section-title" dir="auto">{part.title}</h2>}{part.blocks.length > 0 && <div className="panel rich"><Blocks blocks={part.blocks} /></div>}</section>
));
