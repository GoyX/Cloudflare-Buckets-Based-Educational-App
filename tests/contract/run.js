const { spawnSync } = require("child_process");
const app = process.argv[2] || "express";
const files = ["contract.js", "video.js", "admin.js", "backup.js", "mail.js", "letters.js"].map((name) => require("path").join(__dirname, name)); // each has its own database, so they run side by side
const result = spawnSync(process.execPath, ["--test", "--test-timeout=60000", ...files], { stdio: "inherit", env: { ...process.env, CONTRACT_APP: app } });
process.exit(result.status === null ? 1 : result.status);
