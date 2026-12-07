const mongoose = require("mongoose");

const voteSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  },
  { _id: false, timestamps: true }
);

const historySchema = new mongoose.Schema(
  {
    type: { type: String, enum: ["published", "goal", "status", "response"], required: true },
    status: { type: String, default: "" },
    note: { type: String, default: "", maxlength: 300 },
    at: { type: Date, default: Date.now },
  },
  { _id: false }
);

const suggestionSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true, minlength: 10, maxlength: 120 },
    description: { type: String, required: true, trim: true, minlength: 30, maxlength: 3000 },
    author: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    authorName: { type: String, required: true },
    isAnonymous: { type: Boolean, default: false },
    category: { type: String, default: "" },
    sourceTopic: { type: mongoose.Schema.Types.ObjectId, ref: "Topic", default: null },
    moderationStatus: {
      type: String,
      enum: ["pending", "approved", "rejected"],
      default: "pending",
    },
    rejectionReason: { type: String, trim: true, maxlength: 1000, default: "" },
    flaggedTerms: { type: [String], default: [] },
    suspectTerms: { type: [String], default: [] },
    status: {
      type: String,
      enum: ["analysis", "planned", "implemented", "not_implemented"],
      default: "analysis",
    },
    statusReason: { type: String, trim: true, maxlength: 1000, default: "" },
    statusUpdatedAt: { type: Date, default: null },
    officialResponse: {
      text: { type: String, trim: true, maxlength: 2000, default: "" },
      department: { type: String, trim: true, maxlength: 80, default: "" },
      respondedAt: { type: Date, default: null },
      respondedByName: { type: String, default: "" },
    },
    expectedDate: { type: Date, default: null },
    goalReachedAt: { type: Date, default: null },
    history: { type: [historySchema], default: [] },
    publishedAt: { type: Date, default: null },
    votes: { type: [voteSchema], default: [] },
  },
  { timestamps: true }
);

suggestionSchema.index({ moderationStatus: 1, publishedAt: -1 });
suggestionSchema.index({ "votes.user": 1 });
suggestionSchema.index({ goalReachedAt: 1 });
suggestionSchema.index({ author: 1, createdAt: -1 });

module.exports = mongoose.model("Suggestion", suggestionSchema);
