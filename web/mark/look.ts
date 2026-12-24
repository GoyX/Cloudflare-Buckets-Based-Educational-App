/**
 * How the student's number looks over a video, and how it moves. The super admin decides (Dashboard → App settings);
 * the server checks it, the player draws it, and the preview on the settings page is the same drawing.
 */
export const CHOICES = {
  show: ["number", "time", "text"],
  weight: ["400", "600", "700"],
  colour: ["auto", "own"],
  place: ["random", "corners", "center", "top", "bottom", "topLeft", "topRight", "bottomLeft", "bottomRight"],
  motion: ["none", "fade", "slide", "zoom", "blink", "drift"],
  rhythm: ["always", "sometimes"],
} as const;
export const LIMITS = { opacity: [5, 100], size: [8, 96], angle: [-90, 90], copies: [1, 6], speed: [0.1, 10], every: [2, 3600], stay: [1, 3600] } as const;
export const TEXT_MAX = 40;
type Choice = { [K in keyof typeof CHOICES]: (typeof CHOICES)[K][number] };
type Amount = Record<keyof typeof LIMITS, number>;
export interface Look extends Choice, Amount {
  on: boolean;
  /** Keep extensions that record the player out (ui/shield.ts). */
  guard: boolean;
  /** Words before the number, or alone. */
  text: string;
  /** Used when `colour` is "own". "auto" is always the opposite of the picture behind it. */
  tint: string;
  /** Times that vary by up to 40%, so that nobody can wait for the gap. */
  uneven: boolean;
}
export const LOOK: Look = { on: true, guard: true, show: "number", text: "", colour: "auto", tint: "#ffffff", opacity: 30, size: 14, weight: "600", angle: 0, copies: 1, place: "random", motion: "none", speed: 0.6, rhythm: "always", every: 15, stay: 5, uneven: false };

export type Wrong = keyof typeof LIMITS | "text" | "tint" | "stay";
/** Whatever arrives becomes a complete look; what was not acceptable is named and has its standard value. */
export const lookOf = (given: Record<string, unknown>): { look: Look; wrong: Wrong[] } => {
  const wrong: Wrong[] = [];
  const look: Record<string, unknown> = { ...LOOK };
  for (const name of ["on", "guard", "uneven"] as const) if (typeof given[name] === "boolean") look[name] = given[name];
  for (const [name, all] of Object.entries(CHOICES)) if ((all as readonly unknown[]).includes(given[name])) look[name] = given[name];
  for (const [name, [min, max]] of Object.entries(LIMITS) as [keyof typeof LIMITS, readonly [number, number]][]) {
    if (given[name] === undefined) continue;
    const n = typeof given[name] === "string" && given[name].trim() ? Number(given[name]) : given[name];
    if (typeof n === "number" && n >= min && n <= max && (name === "speed" || Number.isInteger(n))) look[name] = n; else wrong.push(name);
  }
  if (typeof given.text === "string") { const text = given.text.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, " ").trim(); if (text.length <= TEXT_MAX) look.text = text; else wrong.push("text"); }
  if (given.tint !== undefined) { if (typeof given.tint === "string" && /^#[0-9a-f]{6}$/i.test(given.tint)) look.tint = given.tint.toLowerCase(); else wrong.push("tint"); }
  // Words alone, without any, would be an empty mark.
  if (look.show === "text" && !look.text && !wrong.includes("text")) wrong.push("text");
  if (look.rhythm === "sometimes" && (look.stay as number) >= (look.every as number) && !wrong.includes("stay")) wrong.push("stay");
  return { look: look as unknown as Look, wrong };
};
