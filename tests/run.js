// Cross-platform test runner: explicit file list (no shell globbing, works on Windows).
const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const files = fs.readdirSync(__dirname).filter((f) => /\.test\.m?js$/.test(f)).sort().map((f) => path.join(__dirname, f));
const result = spawnSync(process.execPath, ["--test", "--test-concurrency=1", "--test-timeout=60000", ...files], { stdio: "inherit" });
process.exit(result.status === null ? 1 : result.status);
