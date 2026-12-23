/** Prints what each account gets today:  node tests/contract/record.js > tests/contract/access.json */
const { startWorld } = require("../local/world.js");
const { createClient } = require("./client.js");
const addresses = require("./addresses.js");

const ACCOUNTS = ["guest", "fresh", "student", "admin", "super"];
const answer = (res) => (res.location ? `${res.status} ${res.location}` : `${res.status} ${(res.headers.get("content-type") || "-").split(";")[0]}`);

const survey = async (base) => {
  const table = Object.fromEntries(Object.keys(addresses).map((name) => [name, {}]));
  await Promise.all(ACCOUNTS.map(async (account) => {
    const client = createClient(base);
    if (account !== "guest") {
      const res = await client.signIn(account);
      if (res.status < 300 || res.status > 399 || !client.jar.has("toJtkn")) throw new Error(`${account} could not sign in: ${answer(res)}`);
    }
    for (const [name, url] of Object.entries(addresses)) table[name][account] = answer(await client.get(url));
  }));
  return table;
};
module.exports = { survey, ACCOUNTS };

if (require.main === module) {
  (async () => {
    const world = await startWorld();
    const table = await survey(await world.startExpress());
    world.stop();
    // Accounts with the same answer share a line, so the table can be read and reviewed.
    const compact = Object.fromEntries(Object.entries(table).map(([name, by]) => {
      const groups = {};
      for (const [account, value] of Object.entries(by)) (groups[value] ??= []).push(account);
      return [name, Object.fromEntries(Object.entries(groups).map(([value, who]) => [who.length === ACCOUNTS.length ? "everyone" : who.join(" "), value]))];
    }));
    console.log(JSON.stringify(compact, null, 1).replace(/\{\n\s+/g, "{ ").replace(/,\n\s{2,}/g, ", ").replace(/\n\s{1,}\}/g, " }"));
    process.exit(0);
  })().catch((e) => { console.error(e); process.exit(1); });
}
