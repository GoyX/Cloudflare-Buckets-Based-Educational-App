require("dotenv").config();
const { getConfig } = require("./config");
const logger = require("./utils/logger.js");

let config;
try {
  config = getConfig();
} catch (error) {
  // Unsafe or missing configuration is a deploy-time bug: refuse to start.
  process.stderr.write(`${error.message}\n`);
  process.exit(1);
}

const connectDB = require("./utils/db.js");
const counter = require("./utils/viewsCounter.js");
const mongoose = require("mongoose");
const { createApp } = require("./app.js");

const SHUTDOWN_GRACE_MS = 15000;

async function main() {
  for (const warning of config.warnings) logger.warn("config.warning", { warning });

  const conn = await connectDB();
  if (!conn) {
    logger.error("startup.mongo_unavailable");
    process.exit(1);
  }

  const server = createApp({ config }).listen(config.port, "0.0.0.0", () => {
    logger.info("server.listening", { port: config.port, env: config.nodeEnv });
  });
  // Stay above typical load-balancer idle timeouts (60-65s) so keep-alive connections
  // are not torn down under the proxy (which surfaces as sporadic 502s).
  server.keepAliveTimeout = 65000;
  server.headersTimeout = 66000;
  counter.start();

  let closing = false;
  const shutdown = async (signal, exitCode = 0) => {
    if (closing) return;
    closing = true;
    logger.info("server.shutting_down", { signal });
    setTimeout(() => process.exit(exitCode || 1), SHUTDOWN_GRACE_MS).unref();
    server.close(async () => {
      await counter.stop().catch(() => {});
      await mongoose.disconnect().catch(() => {});
      process.exit(exitCode);
    });
    server.closeIdleConnections && server.closeIdleConnections();
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("uncaughtException", (err) => {
    logger.error("process.uncaught_exception", { err });
    shutdown("uncaughtException", 1);
  });
  // Handlers are wrapped, so a stray rejection is a bug in background work: record it, keep serving.
  process.on("unhandledRejection", (reason) => logger.error("process.unhandled_rejection", { err: reason instanceof Error ? reason : new Error(String(reason)) }));
}

main().catch((err) => {
  logger.error("startup.failed", { err });
  process.exit(1);
});
