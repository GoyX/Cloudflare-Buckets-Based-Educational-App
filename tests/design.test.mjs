/**
 * The visual lock. The look of the app is its ohs.css: nothing else may bring in a colour, font, radius or shadow.
 * To change the look on purpose, change the token there after the owner agreed. Run: npm test
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

const root = path.join(import.meta.dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const files = (dir, ending) => fs.readdirSync(path.join(root, dir), { recursive: true }).filter((f) => ending.test(f)).map((f) => path.join(dir, f));
const bare = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");
const tokens = (css) => Object.fromEntries([...bare(css).matchAll(/(--[\w-]+)\s*:\s*([^;}]+)[;}]/g)].map(([, name, value]) => [name, value.trim().replace(/\s+/g, " ")]));
/** The same names are set again for dark mode and for the player, so each is compared with all its values. */
const allTokens = (css) => [...bare(css).matchAll(/(--[\w-]+)\s*:\s*([^;}]+)[;}]/g)].map(([, name, value]) => `${name}: ${value.trim().replace(/\s+/g, " ")}`).sort();

test("every token has the value it has in today's app, in both colour modes", () => {
  assert.deepEqual(allTokens(read("web/ui/styles/ohs.css")), allTokens(read("src/public/css/ohs.css")));
  assert.equal(tokens(read("web/ui/styles/ohs.css"))["--brand-text"] !== undefined, true);
});

const COLOUR = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab|lab|lch|color)\(|\b(?:linear|radial|conic)-gradient\(/i;
const named = /(?:^|[\s:(,])(?:white|black|red|green|blue|gray|grey|orange|yellow|purple|pink)(?=[\s;,)]|$)/i;
const ALLOWED = { "font-family": /var\(--f-/, "border-radius": /^(var\(--r-|999px|50%|inherit|0)/, "box-shadow": /^(var\(--shadow|inset 0 0 0 [12]px var\(--|none|0 1px 0 var\(--|0 -1px 0 var\(--)/, "backdrop-filter": /^none$/, filter: /^none$/ };
const inspect = (declarations, where) => {
  const wrong = [];
  for (const [, name, value] of declarations) {
    const clean = value.trim().replace(/ ?!important/, "");
    if (COLOUR.test(clean) || named.test(` ${clean} `)) wrong.push(`${where}: ${name}: ${clean}`);
    if (ALLOWED[name] && !ALLOWED[name].test(clean)) wrong.push(`${where}: ${name}: ${clean}`);
    if (name === "font" && !/var\(--f-|inherit/.test(clean)) wrong.push(`${where}: ${name}: ${clean}`);
  }
  return wrong;
};
test("styles added for the new app use only the tokens", () => {
  const css = bare(read("web/ui/styles/app.css"));
  assert.deepEqual(inspect(css.matchAll(/(?:^|[{;\s])([a-z-]+)\s*:\s*([^;{}]+)(?=[;}])/g), "app.css"), []);
});
test("no component brings its own colours, fonts, radii or shadows", () => {
  const wrong = [];
  for (const file of [...files("web/ui", /\.tsx$/), ...files("web/app", /\.tsx$/)]) {
    const code = read(file).replace(/\/\*[\s\S]*?\*\/|(?<!:)\/\/[^\n]*/g, "");
    for (const [, body] of code.matchAll(/style=\{\{([\s\S]*?)\}\}/g)) wrong.push(...inspect([...body.matchAll(/(\w+):\s*["'`]([^"'`]*)["'`]/g)].map(([a, name, value]) => [a, name.replace(/[A-Z]/g, (ch) => `-${ch.toLowerCase()}`), value]), file));
    for (const [, name, value] of code.matchAll(/\b(fill|stroke|color)="([^"]+)"/g)) if (!/^(none|currentColor|var\()/.test(value)) wrong.push(`${file}: ${name}="${value}"`);
  }
  assert.deepEqual(wrong, []);
});
test("messages to many start from the app's own colours", () => {
  const css = bare(read("web/ui/styles/ohs.css"));
  const block = (start) => tokens(css.slice(css.indexOf(start)).match(/\{([^{}]*)\}/)[0]);
  const [light, dark] = [block(":root {"), { ...block(":root {"), ...block('body[data-mode="theatre"] {') }];
  const code = read("web/server/core/mail-design.ts");
  const of = (theme) => Object.fromEntries([...new RegExp(`\\b${theme}: \\{([^}]*)\\}`).exec(code)[1].matchAll(/(\w+): "(#[0-9a-f]{6})"/g)].map(([, name, value]) => [name, value]));
  const wanted = (t) => ({ back: t["--bg"], card: t["--surface"], ink: t["--ink"], soft: t["--ink-2"], link: t["--brand-text"], button: t["--brand"], onButton: t["--brand-ink"] });
  assert.deepEqual([of("light"), of("dark")], [wanted(light), wanted(dark)]);
});
test("fonts are the two of the brand and nothing is loaded from elsewhere", () => {
  const css = read("web/ui/styles/ohs.css") + files("web/app", /\.css$/).map(read).join("");
  assert.deepEqual([...new Set([...bare(css).matchAll(/@font-face\s*\{[^}]*font-family:\s*["']?([^"';]+)/g)].map(([, name]) => name.trim()))].filter((name) => !/^(Readex Pro|IBM Plex Sans Arabic)( Fallback)?$/.test(name)), []);
  assert.doesNotMatch(css, /url\(["']?https?:|@import/);
});
