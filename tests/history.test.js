// The record of admin actions cannot be erased (uses the real Mongoose model).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const AdminAction = require("../src/models/adminAction.js");

for (const [name, run] of Object.entries({
  deleteOne: () => AdminAction.deleteOne({}),
  deleteMany: () => AdminAction.deleteMany({}),
  findOneAndDelete: () => AdminAction.findOneAndDelete({}),
  findByIdAndDelete: () => AdminAction.findByIdAndDelete("0123456789abcdef01234567"),
})) {
  test(`history lines cannot be removed with ${name}`, async () => {
    await assert.rejects(async () => run(), /cannot be erased/);
  });
}
