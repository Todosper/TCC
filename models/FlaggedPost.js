const mongoose = require("mongoose");

const flaggedPostSchema = new mongoose.Schema(
  {
    type: { type: String, enum: ["topic", "comment"], required: true },
    author: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    authorName: { type: String, required: true },
    authorRole: { type: String, default: "" },

    title: { type: String, trim: true, default: "" },
    category: { type: String, default: "" },
    topic: { type: mongoose.Schema.Types.ObjectId, ref: "Topic", default: null },

    content: { type: String, required: true },
    blockedTerms: { type: [String], default: [] },

    status: { type: String, enum: ["pending", "approved", "rejected"], default: "pending" },
    reviewedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

flaggedPostSchema.index({ status: 1, createdAt: 1 });
flaggedPostSchema.index({ author: 1 });

module.exports = mongoose.model("FlaggedPost", flaggedPostSchema);
