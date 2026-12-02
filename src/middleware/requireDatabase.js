const mongoose = require("mongoose");
const connectDB = require("../utils/db.js");
const { renderError } = require("../utils/respond.js");

/**
 * One gate instead of the ~35 copy-pasted `connectDB()` blocks in controllers.
 * 503 (not 200) when the database is unreachable.
 */
const requireDatabase = async (req, res, next) => {
  if (mongoose.connection.readyState === 1) return next();
  const conn = await connectDB().catch(() => null);
  if (conn) return next();
  res.set("Retry-After", "5");
  return renderError(req, res, { status: 503, back: req.originalUrl });
};

module.exports = { requireDatabase };
