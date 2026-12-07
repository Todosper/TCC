const mongoose = require("mongoose");
const { CATEGORIES } = require("./categories");

const topicSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true, minlength: 10, maxlength: 120 },
    category: {
      type: String,
      required: true,
      enum: CATEGORIES.map((c) => c.id),
    },
    content: { type: String, required: true, trim: true, minlength: 30, maxlength: 5000 },
    tags: [{ type: String, trim: true }],
    author: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    authorName: { type: String, required: true },
    views: { type: Number, default: 0 },
    locked: { type: Boolean, default: false },
    solvedComment: { type: mongoose.Schema.Types.ObjectId, ref: "Comment", default: null },
    suspectTerms: { type: [String], default: [] },
    editedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

topicSchema.virtual("isRecent").get(function () {
  if (!this.createdAt) return true;
  const diffMs = Date.now() - this.createdAt.getTime();
  return diffMs < 1000 * 60 * 60 * 48;
});

topicSchema.set("toJSON", { virtuals: true });
topicSchema.set("toObject", { virtuals: true });

topicSchema.index({ createdAt: -1 });
topicSchema.index({ category: 1, createdAt: -1 });
topicSchema.index({ views: -1, createdAt: -1 });
topicSchema.index({ category: 1, views: -1, createdAt: -1 });
topicSchema.index({ author: 1, createdAt: -1 });

module.exports = mongoose.model("Topic", topicSchema);
