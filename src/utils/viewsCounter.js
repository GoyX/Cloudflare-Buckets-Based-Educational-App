const Counter = require("../models/counter.js");
const logger = require("./logger.js");

/**
 * Page-view counter. The old version did a findOneAndUpdate (upsert) on ONE hot
 * document for every GET - a write per page view that serialises on a single
 * document. Now counts in memory and flushes one $inc every few seconds.
 */
const FLUSH_INTERVAL_MS = 15000;
let pending = 0;
let timer = null;
let flushing = false;

const flush = async () => {
  if (flushing || pending === 0) return;
  flushing = true;
  const batch = pending;
  pending = 0;
  try {
    await Counter.updateOne({}, { $inc: { count: batch } }, { upsert: true });
  } catch (err) {
    pending += batch; // keep the counts, try again next tick
    logger.warn("views_counter.flush_failed", { err });
  } finally {
    flushing = false;
  }
};

const start = () => {
  if (timer) return;
  timer = setInterval(flush, FLUSH_INTERVAL_MS);
  timer.unref();
};

const stop = async () => {
  if (timer) clearInterval(timer);
  timer = null;
  await flush();
};

const count = (req, res, next) => {
  if (req.method === "GET" && !req.path.startsWith("/stream/") && !/\.[a-z0-9]+$/i.test(req.path)) {
    pending += 1;
  }
  next();
};

module.exports = { count, start, stop, flush, _pending: () => pending };
