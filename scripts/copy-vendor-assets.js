#!/usr/bin/env node
/**
 * Self-hosts the Video.js player (pinned in package.json as @videojs/cdn) so the
 * app never executes third-party script from a CDN at runtime
 * (ASVS 3.6.1 / 15.2.4, CSP script-src 'self').
 *
 * The package is ~42 MB (every provider, dev builds, source maps). We copy only
 * the ES-module import closure of the entry points we actually use, and write a
 * SHA-256 manifest so a tampered vendor file is detectable.
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const ROOT = path.join(__dirname, "..");
const SRC_DIR = path.join(ROOT, "node_modules", "@videojs", "cdn");
const DEST_DIR = path.join(ROOT, "src", "public", "js", "vendor", "videojs");

// <hlsjs-video> inside <video-player>/<video-skin> (see views/watch.ejs).
const ENTRY_POINTS = ["video.js", "media/hlsjs-video.js", "global.css"];

// Matches: import "x", import a from "x", export * from "x", import("x")
const SPECIFIER_RE = /(?:\bfrom\s*|\bimport\s*\(?\s*)["'](\.{1,2}\/[^"']+)["']/g;

function collectClosure(entries, srcDir) {
  const seen = new Set();
  const queue = [...entries];
  while (queue.length > 0) {
    const rel = queue.pop();
    if (seen.has(rel)) continue;
    const abs = path.join(srcDir, rel);
    if (!fs.existsSync(abs)) {
      throw new Error(`[copy-vendor-assets] missing in package: ${rel}`);
    }
    seen.add(rel);
    if (!rel.endsWith(".js")) continue;
    const code = fs.readFileSync(abs, "utf8");
    for (const match of code.matchAll(SPECIFIER_RE)) {
      const resolved = path.posix.normalize(
        path.posix.join(path.posix.dirname(rel), match[1]),
      );
      // Never walk out of the package directory.
      if (!resolved.startsWith("..")) queue.push(resolved);
    }
  }
  return [...seen].sort();
}

function main() {
  if (!fs.existsSync(SRC_DIR)) {
    console.warn(`[copy-vendor-assets] Skipping — not installed: ${SRC_DIR}`);
    return;
  }

  const files = collectClosure(ENTRY_POINTS, SRC_DIR);
  fs.rmSync(DEST_DIR, { recursive: true, force: true });

  const manifest = {};
  let bytes = 0;
  for (const rel of files) {
    const dest = path.join(DEST_DIR, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(SRC_DIR, rel), dest);
    const buf = fs.readFileSync(dest);
    bytes += buf.length;
    manifest[rel] = crypto.createHash("sha256").update(buf).digest("hex");
  }

  const pkg = JSON.parse(
    fs.readFileSync(path.join(SRC_DIR, "package.json"), "utf8"),
  );
  fs.writeFileSync(
    path.join(DEST_DIR, "MANIFEST.json"),
    JSON.stringify({ package: pkg.name, version: pkg.version, files: manifest }, null, 2),
  );

  console.log(
    `[copy-vendor-assets] ${pkg.name}@${pkg.version}: ${files.length} files, ` +
      `${(bytes / 1024).toFixed(0)} KiB -> src/public/js/vendor/videojs/`,
  );
}

main();
