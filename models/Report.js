const mongoose = require("mongoose");

const reportSchema = new mongoose.Schema(
  {
    targetType: { type: String, enum: ["topic", "comment"], required: true },
    topic: { type: mongoose.Schema.Types.ObjectId, ref: "Topic", required: true },
    comment: { type: mongoose.Schema.Types.ObjectId, ref: "Comment", default: null },

    reporter: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    reason: {
      type: String,
      enum: ["spam", "offensive", "personal_info", "off_topic", "other"],
      required: true,
    },
    details: { type: String, trim: true, maxlength: 500, default: "" },

    status: { type: String, enum: ["pending", "reviewed", "dismissed"], default: "pending" },
  },
  { timestamps: true }
);

reportSchema.index({ status: 1, createdAt: -1 });
reportSchema.index({ reporter: 1, topic: 1, comment: 1 }, { unique: true });

module.exports = mongoose.model("Report", reportSchema);
