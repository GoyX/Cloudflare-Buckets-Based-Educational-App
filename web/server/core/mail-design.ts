/**
 * A message put together from blocks: read, checked and drawn. No server parts are used here, so the browser draws the
 * preview with the very same code that writes the mail. Whatever an admin types is text, never HTML.
 */
export type Align = "start" | "center" | "end";
export type Block =
  | { kind: "heading"; text: string; align: Align }
  | { kind: "text"; text: string; align: Align; size: "small" | "normal" | "large" }
  | { kind: "picture"; file: string; width: number; height: number; alt: string; url: string; align: Align; half: boolean }
  | { kind: "button"; label: string; url: string; align: Align; wide: boolean }
  | { kind: "list"; text: string; numbered: boolean }
  | { kind: "line" };
/** The colours of the app itself (web/ui/styles/ohs.css); tests/design.test.mjs compares them. */
export const THEMES = {
  light: { back: "#e9eef2", card: "#f8fafc", ink: "#0b1b2b", soft: "#33485c", link: "#0058d0", button: "#006ff8", onButton: "#ffffff" },
  dark: { back: "#050b12", card: "#0c1622", ink: "#e8eff7", soft: "#b1c0d0", link: "#78b4ff", button: "#3d8bff", onButton: "#031024" },
} as const;
export type Theme = keyof typeof THEMES;
export type Colours = Record<keyof (typeof THEMES)["light"], string>;
export interface Design { lang: "ar" | "en"; subject: string; teaser: string; theme: Theme; colours: Colours; blocks: Block[] }

export const BLOCKS = 40;
export const MAIL_FILE = /^[a-f0-9]{32}\.(gif|png|jpg)$/;
const plain = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/\r\n/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ").slice(0, max) : "");
const one = (value: unknown, max: number) => plain(value, max).replace(/\n/g, " ").trim();
export const isLink = (value: string) => /^(https?:\/\/[^\s/]|mailto:[^\s@]+@)[^\s<>"]*$/i.test(value);
const align = (value: unknown): Align => (value === "center" || value === "end" ? value : "start");
const whole = (value: unknown) => Math.min(10_000, Math.max(1, Math.round(Number(value)) || 1));

const readBlock = (raw: unknown): Block | null => {
  if (!raw || typeof raw !== "object") return null;
  const b = raw as Record<string, unknown>;
  switch (b.kind) {
    case "heading": return { kind: "heading", text: one(b.text, 200), align: align(b.align) };
    case "text": return { kind: "text", text: plain(b.text, 5000), align: align(b.align), size: b.size === "small" || b.size === "large" ? b.size : "normal" };
    case "picture": return { kind: "picture", file: typeof b.file === "string" && MAIL_FILE.test(b.file) ? b.file : "", width: whole(b.width), height: whole(b.height), alt: one(b.alt, 200), url: one(b.url, 500), align: align(b.align), half: b.half === true };
    case "button": return { kind: "button", label: one(b.label, 80), url: one(b.url, 500), align: align(b.align), wide: b.wide === true };
    case "list": return { kind: "list", text: plain(b.text, 5000), numbered: b.numbered === true };
    case "line": return { kind: "line" };
    default: return null;
  }
};
/** Whatever arrives becomes a design, with nothing in it that is not one of the shapes above. */
export const readDesign = (raw: unknown): Design => {
  const d = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const theme: Theme = d.theme === "dark" ? "dark" : "light";
  const given = (d.colours && typeof d.colours === "object" ? d.colours : {}) as Record<string, unknown>;
  const colours = Object.fromEntries(Object.entries(THEMES[theme]).map(([name, usual]) => { const own = given[name]; return [name, typeof own === "string" && /^#[0-9a-f]{6}$/i.test(own) ? own.toLowerCase() : usual]; })) as Colours;
  return { lang: d.lang === "en" ? "en" : "ar", subject: one(d.subject, 150), teaser: one(d.teaser, 200), theme, colours, blocks: (Array.isArray(d.blocks) ? d.blocks : []).slice(0, BLOCKS).map(readBlock).filter((b) => b !== null) };
};
const says = (block: Block) => (block.kind === "line" ? false : block.kind === "picture" ? !!block.file : block.kind === "button" ? !!block.label : !!block.text.trim());
/** What still has to be put right before it can go to anyone. */
export const lacks = (design: Design): "subject" | "content" | "link" | null => {
  if (!design.subject) return "subject";
  if (!design.blocks.some(says)) return "content";
  return design.blocks.some((b) => (b.kind === "button" && says(b) && !isLink(b.url)) || (b.kind === "picture" && !!b.url && !isLink(b.url))) ? "link" : null;
};

const html = (value: string) => value.replace(/[&<>"]/g, (ch) => `&#${ch.charCodeAt(0)};`);
const LINK = /\[([^[\]\n]{1,200})\]\(((?:https?:\/\/|mailto:)[^\s()<>]{1,500})\)/gi;
const BOLD = /\*\*([^*\n]+)\*\*/g;
export interface Around { base: string; name: string; reason: string; leave: string; leaveUrl: string }
/** The message for one reader. `base` is the address pictures are fetched from. */
export const draw = (design: Design, { base, name, reason, leave, leaveUrl }: Around) => {
  const { colours: c, lang } = design;
  const rtl = lang === "ar";
  const side = { start: rtl ? "right" : "left", center: "center", end: rtl ? "left" : "right" };
  // A name may not bring marks of its own.
  const who = name.replace(/[[\]()*]/g, "");
  const named = (value: string) => value.replaceAll("{name}", who);
  const rich = (value: string) => html(named(value)).replace(LINK, `<a href="$2" style="color:${c.link}">$1</a>`).replace(BOLD, "<strong>$1</strong>").replace(/\n/g, "<br>");
  const bare = (value: string) => named(value).replace(LINK, "$1 ($2)").replace(BOLD, "$1");
  const points = (value: string) => value.split("\n").map((line) => line.trim().replace(/^([-*•]|\d+[.)])\s+/, "")).filter(Boolean);
  const SIZE = { small: 14, normal: 16, large: 19 };
  const drawn = design.blocks.filter((b) => b.kind === "line" || says(b)).map((b): [string, string] => {
    switch (b.kind) {
      case "heading": return [`<h1 style="margin:0 0 16px;font-size:22px;line-height:1.5;color:${c.ink};text-align:${side[b.align]}">${html(named(b.text))}</h1>`, named(b.text)];
      case "text": return [b.text.trim().split(/\n{2,}/).map((p) => `<p style="margin:0 0 16px;font-size:${SIZE[b.size]}px;line-height:1.8;color:${c.ink};text-align:${side[b.align]}">${rich(p)}</p>`).join("\n"), bare(b.text.trim())];
      case "list": { const tag = b.numbered ? "ol" : "ul"; const all = points(b.text); return [`<${tag} style="margin:0 0 16px;padding:0 ${rtl ? "24px 0 0" : "0 0 24px"};font-size:16px;line-height:1.8;color:${c.ink};text-align:${side.start}">${all.map((p) => `<li style="margin:0 0 8px">${rich(p)}</li>`).join("")}</${tag}>`, all.map((p, i) => `${b.numbered ? `${i + 1}.` : "-"} ${bare(p)}`).join("\n")]; }
      case "button": return [`<p style="margin:24px 0;text-align:${side[b.align]}"><a href="${html(b.url)}" style="display:${b.wide ? "block" : "inline-block"};padding:14px 28px;background:${c.button};color:${c.onButton};text-align:center;text-decoration:none;border-radius:12px;font-weight:700">${html(named(b.label))}</a></p>`, `${named(b.label)}: ${b.url}`];
      case "picture": {
        const width = Math.min(b.width, b.half ? 232 : 464);
        const image = `<img src="${html(base)}/mail/${b.file}" width="${width}" alt="${html(b.alt)}" style="display:inline-block;width:${width}px;max-width:100%;height:auto;border:0;border-radius:12px;color:${c.soft}">`;
        return [`<p style="margin:0 0 16px;line-height:0;text-align:${side[b.align]}">${b.url ? `<a href="${html(b.url)}">${image}</a>` : image}</p>`, [b.alt, b.url].filter(Boolean).join(": ")];
      }
      case "line": return [`<hr style="margin:24px 0;border:0;border-top:1px dashed ${c.soft}">`, "---"];
    }
  });
  const foot = `margin:0 0 8px;font-size:13px;line-height:1.7;color:${c.soft};text-align:center`;
  return {
    subject: named(design.subject),
    html: `<!doctype html><html lang="${lang}" dir="${rtl ? "rtl" : "ltr"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="${design.theme}"><title>${html(named(design.subject))}</title></head><body style="margin:0;padding:0;background:${c.back}">
${design.teaser ? `<div style="display:none;max-height:0;overflow:hidden">${html(named(design.teaser))}</div>` : ""}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${c.back};font-family:'IBM Plex Sans Arabic',Tahoma,Arial,sans-serif"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" dir="${rtl ? "rtl" : "ltr"}" style="max-width:520px;background:${c.card};border-radius:20px"><tr><td style="padding:28px;text-align:${side.start}">
<p style="margin:0 0 20px;font-size:16px;font-weight:700;color:${c.link}">OHS Academy</p>
${drawn.map(([h]) => h).join("\n")}
</td></tr></table>
<div style="max-width:520px;padding:16px 12px 0"><p style="${foot}">${html(reason)}</p><p style="${foot}"><a href="${html(leaveUrl)}" style="color:${c.soft}">${html(leave)}</a></p></div>
</td></tr></table></body></html>`,
    text: [...drawn.map(([, t]) => t).filter(Boolean), "--", reason, `${leave}: ${leaveUrl}`].join("\n\n"),
  };
};
