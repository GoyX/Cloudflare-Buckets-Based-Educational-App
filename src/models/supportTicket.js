const mongoose = require("mongoose");

const supportTicketSchema = new mongoose.Schema(
  {
    // Who sent it. Signed-out visitors (e.g. who cannot log in) leave
    // contact details instead.
    sender: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    userId: { type: Number },
    userName: { type: String, trim: true, maxLength: 80 },
    email: { type: String, trim: true, maxLength: 200 },
    guestContact: { type: String, trim: true, maxLength: 160 },

    pageKey: { type: String, required: true, maxLength: 40 },
    pageLabel: { type: String, required: true, maxLength: 120 },
    issueKey: { type: String, required: true, maxLength: 60 },
    issueLabel: { type: String, required: true, maxLength: 200 },
    message: { type: String, required: true, trim: true, maxLength: 2000 },
    reportedFrom: { type: String, trim: true, maxLength: 200 },

    status: { type: String, enum: ["open", "resolved"], default: "open" },
    resolvedAt: { type: Date },

    ip: { type: String, maxLength: 80 },
    userAgent: { type: String, maxLength: 400 },

    // Technical details collected automatically
    clientContext: { type: mongoose.Schema.Types.Mixed }, // device, screen, connection...
    clientLog: { type: mongoose.Schema.Types.Mixed }, // browser console / errors / network
    serverLog: { type: mongoose.Schema.Types.Mixed }, // server errors for this student
  },
  { timestamps: true },
);

supportTicketSchema.index({ status: 1, createdAt: -1 });

module.exports = mongoose.model("SupportTicket", supportTicketSchema);
