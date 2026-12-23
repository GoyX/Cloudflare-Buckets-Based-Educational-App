/**
 * Puts a nightly copy back into an EMPTY database. It never deletes or overwrites anything.
 *   npm run restore                       lists the copies
 *   npm run restore -- latest             checks one: opens every part and counts, writes nothing
 *   npm run restore -- latest --write     fills the database named in RESTORE_TO
 * Needs PRIVATE_KEY and the R2_* settings of the app; MONGO_URI is not touched.
 */
import { BSON, MongoClient } from "mongodb";
process.env.MONGO_URI ||= "mongodb://unused";
process.env.LOCAL_TEST ||= "1"; // no public address is needed here

const main = async () => {
  const { backups, contents, finished } = await import("../server/core/backup");
  const [which, write] = process.argv.slice(2);
  const all = await backups();
  if (!which) return console.log(all.length ? all.join("\n") : "There are no copies yet.");
  const base = which === "latest" ? all.at(-1) : all.find((name) => name.includes(which));
  if (!base) throw new Error("no such copy; run without arguments to list them");
  const { parts, counts, indexes } = await finished(base);
  const target = write === "--write" ? await new MongoClient(process.env.RESTORE_TO ?? "").connect() : null;
  try {
    const database = target?.db();
    if (database) for (const { name } of await database.listCollections().toArray()) if (await database.collection(name).findOne()) throw new Error(`"${name}" in the target already holds data. Use an empty database.`);
    const seen: Record<string, number> = Object.fromEntries(Object.keys(counts).map((name) => [name, 0]));
    let rows: { collection: string; bytes: Uint8Array }[] = [];
    const flush = async () => {
      if (database && rows.length) await database.collection(rows[0]!.collection).insertMany(rows.map((r) => BSON.deserialize(r.bytes, { promoteValues: false, promoteLongs: false })));
      rows = [];
    };
    for await (const row of contents(base, parts)) {
      if (rows.length && (rows[0]!.collection !== row.collection || rows.length === 500)) await flush();
      rows.push(row);
      seen[row.collection]!++;
    }
    await flush();
    if (database) for (const [name, all] of Object.entries(indexes)) if (all.length) await database.collection(name).createIndexes(all);
    const wrong = Object.keys(counts).filter((name) => counts[name] !== seen[name]);
    if (wrong.length) throw new Error(`incomplete: ${wrong.join(", ")}`);
    console.log(`${base}: ${Object.values(seen).reduce((a, b) => a + b, 0)} documents in ${Object.keys(seen).length} collections ${database ? "restored" : "checked, nothing written"}`);
  } finally {
    await target?.close();
  }
};
main().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exit(1); });
