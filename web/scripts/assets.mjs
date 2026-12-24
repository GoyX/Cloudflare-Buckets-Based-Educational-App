/**
 * Prepares public files that carry their own fingerprint, so browsers keep them for a year and never ask again:
 * the icon sprite, the video player as one file instead of the 180 small ones it is published as, and the encoder for new videos.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const at = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const mark = (data) => createHash("sha256").update(data).digest("hex").slice(0, 10);

for (const file of readdirSync(at("public/icons"))) if (file.startsWith("sprite-")) rmSync(at(`public/icons/${file}`));
rmSync(at("public/player"), { recursive: true, force: true });
mkdirSync(at("public/player"), { recursive: true });

const icons = readFileSync(at("ui/icons.svg"), "utf8").replace(/>\s+</g, "><").trim();
const sprite = `/icons/sprite-${mark(icons)}.svg`;
writeFileSync(at(`public${sprite}`), icons);
const names = [...icons.matchAll(/id="i-([a-z-]+)"/g)].map((m) => m[1]);

const cdn = "@videojs/cdn";
const part = (file) => JSON.stringify(at(`node_modules/${cdn}/${file}`));
const result = await build({
  stdin: { contents: `import ${part("video.js")}; import ${part("media/hlsjs-video.js")};`, resolveDir: at(".") },
  // The player brings its words in 60 languages; the app speaks two, and English is built in.
  plugins: [{ name: "two-languages", setup: (b) => {
    b.onResolve({ filter: /^\.\/[a-z]{2,3}(-[A-Z][A-Za-z]+)?-[\w-]{8}\.js$/ }, (a) => (a.kind === "dynamic-import" && !/^\.\/ar-/.test(a.path) ? { path: a.path, namespace: "none" } : undefined));
    b.onLoad({ filter: /.*/, namespace: "none" }, () => ({ contents: "export default {}" }));
  } }],
  bundle: true, format: "esm", minify: true, write: false, target: "es2022", legalComments: "none",
});
const player = result.outputFiles[0].contents;
const playerFile = `/player/player-${mark(player)}.js`;
writeFileSync(at(`public${playerFile}`), player);
const css = readFileSync(at(`node_modules/${cdn}/global.css`));
const playerCss = `/player/player-${mark(css)}.css`;
writeFileSync(at(`public${playerCss}`), css);

// Runs in a thread of its own, and is loaded only when an admin adds a video.
const encoder = (await build({ entryPoints: [at("encoder/worker.ts")], bundle: true, format: "iife", minify: true, write: false, target: "es2022", legalComments: "none", tsconfigRaw: {}, banner: { js: "/* Contains Mediabunny, licence MPL-2.0, source: https://github.com/Vanilagy/mediabunny */" } })).outputFiles[0].contents;
const encoderFile = `/encoder/encoder-${mark(encoder)}.js`;
rmSync(at("public/encoder"), { recursive: true, force: true });
mkdirSync(at("public/encoder"), { recursive: true });
writeFileSync(at(`public${encoderFile}`), encoder);

// The offline page is kept inside the service worker, so it takes the colours from the one place they are written.
const design = readFileSync(at("ui/styles/ohs.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const light = /:root\s*\{[^}]*\}/.exec(design)[0];
const dark = /@media \(prefers-color-scheme: dark\)\s*\{\s*:root[^{]*\{[^}]*\}/.exec(design)[0] + "}";
const tokens = `${light}${dark}`.replace(/\s+/g, " ");

// So is the splash screen, with its own part of the styles and the icon the app comes with.
const splash = /\/\* splash:start[\s\S]*?\*\/([\s\S]*?)\/\* splash:end/.exec(readFileSync(at("ui/styles/app.css"), "utf8"))[1].replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ").trim();
const icon = `data:image/png;base64,${readFileSync(at("public/icons/192.png")).toString("base64")}`;

writeFileSync(at("ui/generated.ts"), `// Written by scripts/assets.mjs.\nexport const SPLASH_CSS = ${JSON.stringify(splash)};\nexport const APP_ICON = ${JSON.stringify(icon)};\nexport const SPRITE = ${JSON.stringify(sprite)};\nexport const PLAYER_JS = ${JSON.stringify(playerFile)};\nexport const PLAYER_CSS = ${JSON.stringify(playerCss)};\nexport const ENCODER_JS = ${JSON.stringify(encoderFile)};\nexport const TOKENS = ${JSON.stringify(tokens)};\nexport type IconName = ${names.map((n) => JSON.stringify(n)).join(" | ")};\n`);
console.log(`icons ${icons.length} B, player ${Math.round(player.length / 1024)} KB, encoder ${Math.round(encoder.length / 1024)} KB`);
