const Counter = require("../models/counter.js");

// Counts page views. Runs on every GET, so it must never slow a request down:
//  - HLS traffic (/stream/...) is skipped. The key endpoint has no file
//    extension, so it used to be counted as a "page view" on every playback.
//  - the database write is fire-and-forget instead of being awaited, so a
//    slow database can't hold up the response.
const count = (req, res, next) => {
  if (
    req.method === "GET" &&
    !req.path.startsWith("/stream/") &&
    !req.path.match(/\.[a-z0-9]+$/i)
  ) {
    Counter.findOneAndUpdate(
      {},
      { $inc: { count: 1 } },
      { upsert: true, new: true },
    ).catch((err) => {
      console.error("viewsCounter error:", err);
    });
  }
  next();
};

module.exports = { count };
