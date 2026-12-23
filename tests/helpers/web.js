/** Loads a module of the new app (web/, TypeScript) into these tests, or null where web/ is not installed. */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const WEB = path.join(__dirname, "../../web");
exports.WEB = WEB;
exports.loadWeb = (entry) => {
  let esbuild;
  try { esbuild = require(path.join(WEB, "node_modules/esbuild")); } catch { return null; }
  const outfile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "ohs-web-")), "module.cjs");
  esbuild.buildSync({ entryPoints: [path.join(WEB, entry)], outfile, bundle: true, platform: "node", format: "cjs", logLevel: "error" });
  return require(outfile);
};
