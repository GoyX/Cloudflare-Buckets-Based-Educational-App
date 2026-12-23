/**
 * Deletes accounts that never verified their e-mail.
 *
 *   node scripts/delete-unverified-users.js                  preview, changes nothing
 *   node scripts/delete-unverified-users.js --delete         back up, ask, then delete
 *   node scripts/delete-unverified-users.js --restore <dir>  put the deleted accounts back
 *
 * Reads MONGO_URI and SUPER_ADMIN_EMAILS from the environment or .env.
 * Backups go to ./backups (or --backup-dir <dir>). They hold e-mails and password
 * hashes: keep them private and delete them once you no longer need them.
 */
const fs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline");

require("dotenv").config({ path: path.join(__dirname, "../.env") });
const mongoose = require("mongoose");

// Loading the models must not create collections or indexes.
mongoose.set("autoIndex", false);
mongoose.set("autoCreate", false);

const nameOf = (model) => require(`../src/models/${model}.js`).collection.name;
const C = Object.fromEntries(
  ["user", "otp", "session", "signIn", "activityDay", "lectureProgress", "fileDownload", "notification", "pushSubscription", "supportTicket", "adminAction"]
    .map((model) => [model, nameOf(model)]),
);
const { EJSON } = mongoose.mongo.BSON;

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

/** One document per line, in Extended JSON so ids, dates and numbers keep their types. */
const writeDocs = async (file, docs) => {
  const fd = fs.openSync(file, "wx", 0o600);
  let count = 0;
  try {
    for await (const doc of docs) {
      fs.writeSync(fd, `${EJSON.stringify(doc, { relaxed: false })}\n`);
      count++;
    }
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  return count;
};

async function* readDocs(file) {
  for await (const line of readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity })) {
    if (line) yield EJSON.parse(line, { relaxed: false });
  }
}

/** Copies every collection, then reads each file back before trusting it. */
const backUp = async (db, dir) => {
  fs.mkdirSync(path.join(dir, "full"), { recursive: true, mode: 0o700 });
  const collections = (await db.listCollections({}, { nameOnly: false }).toArray()).filter((c) => c.type === "collection" && !c.name.startsWith("system."));
  for (const { name } of collections) {
    const file = path.join(dir, "full", `${name}.ndjson`);
    const written = await writeDocs(file, db.collection(name).find());
    let readBack = 0;
    for await (const _ of readDocs(file)) readBack++;
    if (readBack !== written) throw new Error(`Backup of ${name} is incomplete (${readBack} of ${written}). Nothing was deleted.`);
    console.log(`  backed up ${name}: ${written}`);
  }
};

const ask = (question) =>
  new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.on("close", () => resolve(""));
    rl.question(question, (answer) => {
      resolve(answer);
      rl.close();
    });
  });

const destroy = async (db, remove, backupRoot) => {
  const dir = path.resolve(backupRoot, new Date().toISOString().replace(/[:.]/g, "-"));
  console.log(`\nBacking up the whole database to ${dir}`);
  await backUp(db, dir);

  // What is about to go, kept apart so that --restore can put back exactly this.
  const removedDir = path.join(dir, "removed");
  fs.mkdirSync(removedDir, { mode: 0o700 });
  const ids = remove.map((u) => u._id);
  await writeDocs(path.join(removedDir, `${C.user}.ndjson`), db.collection(C.user).find({ _id: { $in: ids } }));
  for (const [collection, field] of LEFTOVERS) {
    await writeDocs(path.join(removedDir, `${collection}.ndjson`), db.collection(collection).find({ [field]: { $in: ids } }));
  }

  const phrase = `DELETE ${remove.length}`;
  if ((await ask(`\nType "${phrase}" to delete these accounts: `)).trim() !== phrase) {
    throw new Error("Not confirmed. Nothing was deleted.");
  }

  const deleted = [];
  for (const _id of ids) {
    const result = await db.collection(C.user).deleteOne(stillDeletable(_id));
    if (result.deletedCount === 1) deleted.push(_id);
  }
  for (const [collection, field] of LEFTOVERS) await db.collection(collection).deleteMany({ [field]: { $in: deleted } });

  console.log(`\nDeleted ${deleted.length} of ${ids.length} accounts.`);
  console.log(`To undo: node scripts/delete-unverified-users.js --restore "${dir}"`);
};

const restore = async (db, dir) => {
  for (const collection of [C.user, ...LEFTOVERS.map(([name]) => name)]) {
    let restored = 0;
    let skipped = 0;
    for await (const doc of readDocs(path.join(dir, "removed", `${collection}.ndjson`))) {
      try {
        await db.collection(collection).insertOne(doc);
        restored++;
      } catch (error) {
        // Already there, or the e-mail has signed up again since.
        if (error.code !== 11000) throw error;
        skipped++;
      }
    }
    console.log(`  ${collection}: restored ${restored}, skipped ${skipped}`);
  }
};

const main = async () => {
  const args = process.argv.slice(2);
  const valueOf = (flag) => {
    const at = args.indexOf(flag);
    if (at === -1) return null;
    const [, value] = args.splice(at, 2);
    if (!value || value.startsWith("--")) throw new Error(`${flag} needs a folder`);
    return value;
  };
  const backupRoot = valueOf("--backup-dir") || path.join(__dirname, "../backups");
  const restoreFrom = valueOf("--restore");
  const doDelete = args[0] === "--delete";
  if (args.length > (doDelete ? 1 : 0)) throw new Error(`Unknown option: ${args.join(" ")}`);
  if (!process.env.MONGO_URI) throw new Error("MONGO_URI is not set");

  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 10000 });
  const { db, host, name } = mongoose.connection;
  console.log(`Database "${name}" on ${host}\n`);

  if (restoreFrom) return restore(db, restoreFrom);

  const { total, verified, remove, keep } = await plan(db);
  const day = (u) => new Date(u.createdAt || u._id.getTimestamp()).toISOString().slice(0, 10);
  for (const u of remove) console.log(`delete  ${u.email}  (signed up ${day(u)})`);
  for (const { user, reason } of keep) console.log(`keep    ${user.email}  (${reason})`);
  console.log(`\nAccounts: ${total}. Verified (untouched): ${verified}. Unverified but kept: ${keep.length}. Will delete: ${remove.length}.`);

  if (!remove.length) return console.log("Nothing to delete.");
  if (!doDelete) return console.log("\nPreview only, nothing was changed. Run again with --delete to back up and delete.");
  return destroy(db, remove, backupRoot);
};

main()
  .catch((error) => {
    console.error(`\n${error.message}`);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
