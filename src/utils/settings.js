/**
 * The settings a super admin can change while the app runs. Anything never changed keeps
 * the server's value, so an empty database behaves exactly as before.
 *
 * Read often (every page), changed rarely: kept in memory and refreshed every 15 s. If the
 * database cannot be read the last known values stay in force.
 */
const Settings = require("../models/settings.js");
const connectDB = require("./db.js");
const logger = require("./logger.js");
const { getConfig } = require("../config");

const TTL_MS = 15 * 1000;
const KEYS = ["signupsOpen", "oneDeviceLimit", "supportTelegramUrl", "maxUploadMb", "disabledFileTypes", "loginMaxFailures", "loginLockMinutes"];

const defaults = () => {
  const config = getConfig();
  return {
    signupsOpen: true,
    oneDeviceLimit: true,
    supportTelegramUrl: process.env.TELEGRAM_URL || config.supportTelegramUrl,
    maxUploadMb: Math.round(config.documents.maxBytes / (1024 * 1024)),
    disabledFileTypes: [...config.documents.disabledTypes],
    loginMaxFailures: 10, // wrong passwords per account and network ...
    loginLockMinutes: 15, // ... within this many minutes
  };
};

let stored = {};
let expiresAt = 0;

const pick = (doc) => Object.fromEntries(KEYS.filter((key) => doc && doc[key] !== undefined && doc[key] !== null).map((key) => [key, doc[key]]));

/** The values in force right now, without waiting for the database. */
const current = () => ({ ...defaults(), ...stored });

/** `current()`, after re-reading the database if the copy in memory is old. */
const load = async () => {
  if (expiresAt > Date.now()) return current();
  expiresAt = Date.now() + TTL_MS; // one reader per period, also while the database is down
  try {
    if (await connectDB()) stored = pick(await Settings.findOne({ key: "main" }).lean().maxTimeMS(3000));
  } catch (err) {
    logger.warn("settings.read_failed", { err });
  }
  return current();
};

const save = async (values) => {
  await Settings.updateOne({ key: "main" }, { $set: pick(values) }, { upsert: true });
  stored = { ...stored, ...pick(values) };
  expiresAt = Date.now() + TTL_MS;
};

const _reset = () => {
  stored = {};
  expiresAt = 0;
};

module.exports = { load, current, save, _reset };
