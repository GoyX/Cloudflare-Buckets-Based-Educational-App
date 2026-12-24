/**
 * What the super admin allows for new videos, and what follows from it for one file. Shared by the settings page, the
 * server and the encoder in the browser, so that all three always mean the same.
 */
export const LADDER = [480, 720, 1080] as const;
export type Rung = (typeof LADDER)[number];
export const TOPS = [720, 1080, 1440, 2160] as const;
export const OVER = ["shrink", "refuse"] as const;
export interface VideoRules { maxGb: number; maxHeight: number; over: (typeof OVER)[number]; original: boolean; q480: boolean; q720: boolean; q1080: boolean; kbps480: number; kbps720: number; kbps1080: number }
export const RULES: VideoRules = { maxGb: 20, maxHeight: 2160, over: "shrink", original: true, q480: true, q720: false, q1080: false, kbps480: 1200, kbps720: 2500, kbps1080: 4500 };
export const RULE_LIMITS = { maxGb: [1, 100], kbps480: [400, 4000], kbps720: [800, 8000], kbps1080: [1500, 16_000] } as const;
type Limited = keyof typeof RULE_LIMITS;
/** Settings as they were typed or stored. What is not allowed is named in `wrong`, and the usual value stands in for it. */
export const rulesOf = (row: Record<string, unknown>): { rules: VideoRules; wrong: (Limited | "maxHeight" | "over" | "none")[] } => {
  const rules = { ...RULES };
  const wrong: ReturnType<typeof rulesOf>["wrong"] = [];
  for (const name of Object.keys(RULE_LIMITS) as Limited[]) {
    if (row[name] === undefined) continue;
    const value = row[name] === "" ? NaN : Number(row[name]);
    const [min, max] = RULE_LIMITS[name];
    if (Number.isInteger(value) && value >= min && value <= max) rules[name] = value; else wrong.push(name);
  }
  if (row.maxHeight !== undefined) { if ((TOPS as readonly number[]).includes(Number(row.maxHeight))) rules.maxHeight = Number(row.maxHeight); else wrong.push("maxHeight"); }
  if (row.over !== undefined) { if ((OVER as readonly unknown[]).includes(row.over)) rules.over = row.over as VideoRules["over"]; else wrong.push("over"); }
  for (const name of ["original", "q480", "q720", "q1080"] as const) if (typeof row[name] === "boolean") rules[name] = row[name];
  if (!rules.original && !rules.q480 && !rules.q720 && !rules.q1080) wrong.push("none");
  return { rules, wrong };
};

export const GB = 1024 ** 3;
export const AUDIO_KBPS = 96;
/** What the encoder found out about a file. Width and height are as the picture is seen, after turning it upright. */
export interface Source { width: number; height: number; kbps: number; /** may be stored as it is */ copy: boolean }
export interface Rendition { label: string; width: number; height: number; kbps: number; copy: boolean }
const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
/** Enough for lectures at this height; between two known heights the larger one counts. */
const good = (short: number) => (short <= 480 ? 1500 : short <= 720 ? 2800 : short <= 1080 ? 5000 : short <= 1440 ? 9000 : 16_000);
/** "1080p" is the shorter side, so a video filmed upright counts like one filmed across. A few lines more are still the same size. */
export const tooTall = (width: number, height: number, maxHeight: number) => Math.min(width, height) > maxHeight * 1.02;
/** The versions to make of a file, the smallest first (the player starts with the first). Never larger than the file itself. */
export const renditionsOf = (source: Source, rules: VideoRules): Rendition[] | "refused" => {
  const short = Math.min(source.width, source.height);
  const big = tooTall(source.width, source.height, rules.maxHeight);
  if (big && rules.over === "refuse") return "refused";
  const at = (target: number) => ({ width: even((source.width * target) / short), height: even((source.height * target) / short) });
  const known = source.kbps > 0 ? source.kbps : Infinity;
  const made: Rendition[] = [];
  for (const rung of LADDER) {
    if (!rules[`q${rung}`] || rung > rules.maxHeight || rung > short * 1.02) continue;
    const kbps = rules[`kbps${rung}`];
    // The same size twice only helps when the second is clearly lighter.
    if (rules.original && !big && rung * 1.02 >= short && known <= kbps * 1.5) continue;
    made.push({ label: `${rung}p`, ...at(Math.min(rung, short)), kbps, copy: false });
  }
  if (rules.original && big) { if (!made.some((r) => r.label === `${rules.maxHeight}p`)) made.push({ label: `${rules.maxHeight}p`, ...at(rules.maxHeight), kbps: Math.min(good(rules.maxHeight), Math.ceil(known * 1.2)), copy: false }); }
  else if (rules.original) made.push({ label: "original", ...(source.copy ? { width: source.width, height: source.height } : at(short)), kbps: source.copy ? source.kbps : Math.min(good(short), Math.ceil(known * 1.5)), copy: source.copy });
  // Smaller than every version that is wanted: one version in its own size.
  if (!made.length) { const rung = LADDER.find((r) => rules[`q${r}`])!; made.push({ label: `${rung}p`, ...at(Math.min(short, rules.maxHeight)), kbps: rules[`kbps${rung}`], copy: false }); }
  return made;
};

/** Names and secrets of the pieces. The first 16 bytes of the hash of `ivText` are the piece's starting value: never the same twice, and nothing to keep or to lose. */
export const pieceName = (n: number) => `seg_${String(n).padStart(5, "0")}.ts`;
export const ivText = (keyHex: string, label: string, n: number) => `${keyHex}|${label}/${n}`;
export interface Plan { /** thousandths of a second */ durations: number[]; qualities: { label: string; width: number; height: number }[] }
/** Pieces up to this size can also go through the app, for networks that do not let the storage through. */
export const DETOUR_BYTES = 32 * 1024 ** 2;
