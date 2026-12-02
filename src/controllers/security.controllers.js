const mongoose = require("mongoose");
const Block = require("../models/block.js");
const User = require("../models/user.js");
const sessionManager = require("../utils/sessionManager.js");
const logger = require("../utils/logger.js");
const { renderError } = require("../utils/respond.js");

const securityGET = async (req, res) => {
  const blocks = await Block.find({}).sort({ createdAt: -1 }).limit(500).lean();
  return res.render("security", { blocks, user: req.user, error: null });
};

const blockPOST = async (req, res) => {
  const { type, value, reason } = req.body;
  const back = "/admin/security";
  if (type !== "ip" && type !== "device") return renderError(req, res, { status: 400, message: "نوع الحظر غير صالح", back });
  if (typeof value !== "string" || value.trim().length === 0 || value.length > 200) {
    return renderError(req, res, { status: 400, message: "القيمة المطلوب حظرها غير صالحة", back });
  }

  const adminDoc = await User.findOne({ email: req.user.data }, "_id").lean();
  await Block.updateOne(
    { type, value: value.trim() },
    { $setOnInsert: { type, value: value.trim(), reason: String(reason || "").trim().slice(0, 300), blockedBy: adminDoc ? adminDoc._id : undefined } },
    { upsert: true },
  );
  sessionManager.invalidateCache(); // blocked sessions must stop working now, not after the cache TTL
  logger.audit("admin.block_added", { requestId: req.id, actor: String(adminDoc && adminDoc._id), type, outcome: "success" });
  return res.redirect("/admin/security");
};

const unblockPOST = async (req, res) => {
  const { blockId } = req.params;
  if (!mongoose.isObjectIdOrHexString(blockId)) return renderError(req, res, { status: 400, back: "/admin/security" });
  await Block.findByIdAndDelete(blockId);
  sessionManager.invalidateCache();
  logger.audit("admin.block_removed", { requestId: req.id, blockId, outcome: "success" });
  return res.redirect("/admin/security");
};

module.exports = { securityGET, blockPOST, unblockPOST };
