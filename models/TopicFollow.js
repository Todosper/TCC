const mongoose = require("mongoose");

const topicFollowSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    topic: { type: mongoose.Schema.Types.ObjectId, ref: "Topic", required: true },
  },
  { timestamps: true }
);

topicFollowSchema.index({ user: 1, topic: 1 }, { unique: true });
topicFollowSchema.index({ topic: 1 });

module.exports = mongoose.model("TopicFollow", topicFollowSchema);
