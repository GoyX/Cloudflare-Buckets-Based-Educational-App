const { spawnSync } = require("child_process");
const app = process.argv[2] || "express";
const result = spawnSync(process.execPath, ["--test", "--test-timeout=60000", require("path").join(__dirname, "contract.js")], { stdio: "inherit", env: { ...process.env, CONTRACT_APP: app } });
process.exit(result.status === null ? 1 : result.status);
