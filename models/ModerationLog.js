const mongoose = require("mongoose");

const CATEGORIES = ["forum", "reports", "held", "suggestions", "faq", "users"];

const moderationLogSchema = new mongoose.Schema(
  {
    admin: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    adminName: { type: String, required: true },
    category: { type: String, enum: CATEGORIES, required: true },
    description: { type: String, required: true, maxlength: 500 },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

moderationLogSchema.index({ createdAt: -1 });
moderationLogSchema.index({ category: 1, createdAt: -1 });

const ModerationLog = mongoose.model("ModerationLog", moderationLogSchema);
ModerationLog.CATEGORIES = CATEGORIES;

module.exports = ModerationLog;
