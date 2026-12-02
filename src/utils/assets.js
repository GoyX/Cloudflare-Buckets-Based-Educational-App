const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PUBLIC_DIR = path.join(__dirname, "..", "public");
const memo = new Map();

/**
 * Content-hash cache busting: `/styles/build.css?v=3fa9c2d1`. A versioned URL can be
 * cached "immutable" for a year (performance), and a deploy that changes the file
 * changes the URL. In development the hash follows the file's mtime.
 */
const assetUrl = (urlPath, { isProd = false } = {}) => {
  if (typeof urlPath !== "string" || !urlPath.startsWith("/") || urlPath.includes("..")) return urlPath;
  const file = path.join(PUBLIC_DIR, urlPath);
  try {
    const { mtimeMs } = fs.statSync(file);
    const hit = memo.get(urlPath);
    if (hit && (isProd || hit.mtimeMs === mtimeMs)) return hit.url;
    const hash = crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex").slice(0, 10);
    const url = `${urlPath}?v=${hash}`;
    memo.set(urlPath, { url, mtimeMs });
    return url;
  } catch {
    return urlPath;
  }
};

/** One id for the whole static bundle; the service worker uses it to version its caches. */
const buildId = (urls, opts) =>
  crypto.createHash("sha256").update(urls.map((u) => assetUrl(u, opts)).join("|")).digest("hex").slice(0, 10);

module.exports = { assetUrl, buildId, PUBLIC_DIR };
