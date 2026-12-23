/**
 * Which accounts never verified their e-mail and are safe to delete, and a way to do it
 * from inside the running app (for a host with no shell and no lasting disk).
 *
 * Set CLEANUP_UNVERIFIED on the server, restart, and read the "[cleanup]" log lines:
 *   preview                 lists what would go; full e-mails go to `cleanup_preview`
 *   delete:<count>:<code>   the value the preview printed: backs up, then deletes
 *   restore:<stamp>         the value the deletion printed: puts the accounts back
 * Backups are `backup_<stamp>_*` collections. They hold password hashes: drop them
 * once they are no longer needed.
 */
const crypto = require("node:crypto");
const mongoose = require("mongoose");

const nameOf = (model) => require(`../models/${model}.js`).collection.name;
const C = Object.fromEntries(
  ["user", "otp", "session", "signIn", "activityDay", "lectureProgress", "fileDownload", "notification", "pushSubscription", "supportTicket", "adminAction"]
    .map((model) => [model, nameOf(model)]),
);
const GRACE_MS = 24 * 60 * 60 * 1000;
// Admin history written before it stored `targetId` names the student instead.
const NAMED_ACTIONS = ["enrolled", "unenrolled", "device_limit_on", "device_limit_off", "session_ended"];

/** Removed together with an account. */
const LEFTOVERS = [[C.otp, "otpUser"], [C.notification, "userId"], [C.pushSubscription, "userId"]];

/** Checked again by the delete itself, so an account that changes meanwhile survives. */
const stillDeletable = (_id) => ({ _id, verified: false, admin: { $ne: true }, "courses.0": { $exists: false }, deactivatedAt: null });

const lower = (value) => String(value || "").trim().toLowerCase();
const idSet = async (db, collection, field, filter = {}) =>
  new Set((await db.collection(collection).find(filter, { projection: { [field]: 1 } }).toArray()).map((d) => String(d[field])));

const plan = async (db) => {
  const supers = new Set(String(process.env.SUPER_ADMIN_EMAILS || "").split(",").map(lower).filter(Boolean));
  const users = db.collection(C.user);
  const [total, verified, others] = await Promise.all([
    users.countDocuments(),
    users.countDocuments({ verified: true }),
    users.find({ verified: { $ne: true } }, { projection: { password: 0 } }).toArray(),
  ]);
  if (!verified) throw new Error("No verified account found. This is probably the wrong database, so nothing was done.");

  const signedIn = await idSet(db, C.signIn, "userId");
  const sessions = await idSet(db, C.session, "userId", { "sessions.0": { $exists: true } });
  const studied = new Set();
  for (const collection of [C.activityDay, C.lectureProgress, C.fileDownload]) {
    for (const id of await idSet(db, collection, "userId")) studied.add(id);
  }
  const history = await db.collection(C.adminAction).find({}, { projection: { targetId: 1, target: 1, action: 1 } }).toArray();
  const actedOn = new Set(history.map((a) => String(a.targetId)));
  const actedOnByName = new Set(history.filter((a) => !a.targetId && NAMED_ACTIONS.includes(a.action)).map((a) => a.target));
  const tickets = await db.collection(C.supportTicket).find({}, { projection: { sender: 1, email: 1, guestContact: 1 } }).toArray();
  const senders = new Set(tickets.map((t) => String(t.sender)));
  const contacts = tickets.flatMap((t) => [lower(t.email), lower(t.guestContact)]).filter(Boolean);

  const reasonToKeep = (u) => {
    const id = String(u._id);
    const email = lower(u.email);
    if (u.verified !== false) return "no verification status recorded";
    if (u.admin === true || supers.has(email)) return "admin";
    if (u.courses && u.courses.length) return "enrolled in a course";
    if (u.deactivatedAt) return "deactivated by an admin";
    if (Date.now() - new Date(u.createdAt || u._id.getTimestamp()) < GRACE_MS) return "signed up in the last 24 hours";
    if (signedIn.has(id) || sessions.has(id) || studied.has(id)) return "has signed in or used the app";
    if (actedOn.has(id) || actedOnByName.has(u.userName)) return "appears in the admin history";
    if (senders.has(id) || (email && contacts.some((c) => c.includes(email)))) return "contacted support";
    return null;
  };

  const remove = [];
  const keep = [];
  for (const u of others) {
    const reason = reasonToKeep(u);
    if (reason) keep.push({ user: u, reason });
    else remove.push(u);
  }
  return { total, verified, remove, keep };
};

const mask = (email) => String(email).replace(/^(.{0,2})[^@]*/, "$1***");
const signedUp = (u) => new Date(u.createdAt || u._id.getTimestamp()).toISOString().slice(0, 10);
/** Ties a delete to the exact set of accounts that was previewed. */
const commandFor = (remove) => {
  const ids = remove.map((u) => String(u._id)).sort().join(",");
  return `delete:${remove.length}:${crypto.createHash("sha256").update(ids).digest("hex").slice(0, 12)}`;
};

const insertAll = async (db, name, docs) => {
  await db.createCollection(name);
  for (let at = 0; at < docs.length; at += 500) await db.collection(name).insertMany(docs.slice(at, at + 500));
  const saved = await db.collection(name).countDocuments();
  if (saved !== docs.length) throw new Error(`${name} is incomplete (${saved} of ${docs.length}). Nothing was deleted.`);
};

/** The collections a deletion touches, and the field that points at the account. */
const TOUCHED = [[C.user, "_id"], ...LEFTOVERS];

const preview = async (db, log) => {
  const { total, verified, remove, keep } = await plan(db);
  const rows = [
    ...remove.map((u) => ({ action: "delete", email: u.email, signedUp: signedUp(u) })),
    ...keep.map(({ user, reason }) => ({ action: "keep", email: user.email, signedUp: signedUp(user), reason })),
  ];
  await db.collection("cleanup_preview").deleteMany({});
  if (rows.length) await db.collection("cleanup_preview").insertMany(rows);
  for (const r of rows) log(`${r.action} ${mask(r.email)} (signed up ${r.signedUp})${r.reason ? `: ${r.reason}` : ""}`);
  log(`database "${db.databaseName}": ${total} accounts, ${verified} verified (untouched), ${keep.length} unverified but kept, ${remove.length} to delete`);
  if (remove.length) log(`to delete these, set CLEANUP_UNVERIFIED=${commandFor(remove)}`);
};

const destroy = async (db, command, log) => {
  const { remove } = await plan(db);
  if (!remove.length || command !== commandFor(remove)) {
    return log(`${command} does not match the accounts found now (${remove.length}). Nothing was deleted; run preview again.`);
  }
  const stamp = Date.now();
  const ids = remove.map((u) => u._id);
  for (const [collection] of TOUCHED) {
    const docs = await db.collection(collection).find().toArray();
    await insertAll(db, `backup_${stamp}_${collection}`, docs);
    log(`backed up ${collection}: ${docs.length}`);
  }
  await insertAll(db, `backup_${stamp}_deleted`, ids.map((_id) => ({ _id })));

  const deleted = [];
  for (const _id of ids) {
    if ((await db.collection(C.user).deleteOne(stillDeletable(_id))).deletedCount === 1) deleted.push(_id);
  }
  for (const [collection, field] of LEFTOVERS) await db.collection(collection).deleteMany({ [field]: { $in: deleted } });
  log(`Deleted ${deleted.length} of ${ids.length} accounts. To undo, set CLEANUP_UNVERIFIED=restore:${stamp}`);
};

const restore = async (db, stamp, log) => {
  const ids = (await db.collection(`backup_${stamp}_deleted`).find().toArray()).map((d) => d._id);
  if (!ids.length) return log(`no backup with stamp ${stamp}`);
  for (const [collection, field] of TOUCHED) {
    let restored = 0;
    for (const doc of await db.collection(`backup_${stamp}_${collection}`).find({ [field]: { $in: ids } }).toArray()) {
      try {
        await db.collection(collection).insertOne(doc);
        restored++;
      } catch (error) {
        // Already there, or the e-mail has signed up again since.
        if (error.code !== 11000) throw error;
      }
    }
    log(`restored ${collection}: ${restored}`);
  }
};

/** Runs what CLEANUP_UNVERIFIED asks for. Never throws: the app must keep serving. */
const runFromEnv = async (connect, log = (line) => console.log(`[cleanup] ${line}`)) => {
  const command = String(process.env.CLEANUP_UNVERIFIED || "").trim();
  if (!command) return;
  try {
    if (!(await connect())) throw new Error("no database connection");
    const { db } = mongoose.connection;
    if (command === "preview") await preview(db, log);
    else if (command.startsWith("delete:")) await destroy(db, command, log);
    else if (/^restore:\d+$/.test(command)) await restore(db, command.slice("restore:".length), log);
    else log(`"${command}" not understood`);
  } catch (error) {
    log(`failed: ${error.message}`);
  }
};

module.exports = { C, LEFTOVERS, plan, stillDeletable, runFromEnv };
