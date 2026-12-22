const Counter = require("../models/counter.js");

// Counts page views. Runs on every GET, so it must never slow a request down.
//
// Before: one database write per page view, all hitting the same single
// document. Under exam-season traffic that document becomes a write hotspot
// and every write competes with real work (logins, course loads).
//
// Now: views are tallied in memory and flushed as ONE $inc every few seconds.
// The total is identical; at most FLUSH_INTERVAL_MS of counts can be lost if
// the process is killed hard (a graceful shutdown flushes first, see app.js).
const FLUSH_INTERVAL_MS = 10 * 1000;

let pending = 0;
let flushing = false;

const flush = async () => {
  if (flushing || pending === 0) return;
  flushing = true;
  const amount = pending;
  pending = 0;
  try {
    await Counter.updateOne({}, { $inc: { count: amount } }, { upsert: true });
  } catch (err) {
    pending += amount; // keep the counts and try again next tick
    console.error("viewsCounter flush error:", err.message);
  } finally {
    flushing = false;
  }
};

const timer = setInterval(flush, FLUSH_INTERVAL_MS);
timer.unref();

const count = (req, res, next) => {
  if (
    req.method === "GET" &&
    !req.path.startsWith("/stream/") &&
    !req.path.startsWith("/documents/") &&
    !req.path.match(/\.[a-z0-9]+$/i)
  ) {
    pending += 1;
  }
  next();
};

module.exports = { count, flush };
