const AppStatus = require("../models/appStatus.js");

const LEVELS = ["info", "warning", "maintenance"];
const MAX_MESSAGE = 400;

// The home page is the most visited page, so the notice is cached briefly
// instead of being read from the database on every request. Saving a new
// status updates the cache immediately.
const parsedTtl = Number(process.env.APP_STATUS_CACHE_MS);
const TTL_MS =
  Number.isFinite(parsedTtl) && process.env.APP_STATUS_CACHE_MS !== undefined && process.env.APP_STATUS_CACHE_MS !== ""
    ? parsedTtl
    : 15000;

let cached = null; // { value, expiresAt }

const toPlain = (doc) =>
  doc
    ? {
        active: !!doc.active,
        level: LEVELS.includes(doc.level) ? doc.level : "info",
        message: doc.message || "",
        updatedAt: doc.updatedAt || null,
      }
    : { active: false, level: "info", message: "", updatedAt: null };

/** The stored status exactly as saved (used by the dashboard). */
const getRaw = async () => {
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  try {
    const doc = await AppStatus.findOne({ key: "main" }).lean();
    const value = toPlain(doc);
    cached = { value, expiresAt: Date.now() + TTL_MS };
    return value;
  } catch (error) {
    console.error("appStatus read failed:", error.message);
    // Never break the page because of the notice: keep the last known value.
    return cached ? cached.value : toPlain(null);
  }
};

/** What visitors see: null unless a notice is switched on and has text. */
const getPublic = async () => {
  const status = await getRaw();
  return status.active && status.message ? status : null;
};

const save = async ({ active, level, message }) => {
  const update = { active: !!active };
  if (LEVELS.includes(level)) update.level = level;
  if (typeof message === "string") update.message = message.trim().slice(0, MAX_MESSAGE);

  const doc = await AppStatus.findOneAndUpdate(
    { key: "main" },
    { $set: update, $setOnInsert: { key: "main" } },
    { new: true, upsert: true, setDefaultsOnInsert: true },
  ).lean();

  const value = toPlain(doc);
  cached = { value, expiresAt: Date.now() + TTL_MS };
  return value;
};

module.exports = { LEVELS, MAX_MESSAGE, getRaw, getPublic, save };
