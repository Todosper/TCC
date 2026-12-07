const mongoose = require("mongoose");

const notificationSchema = new mongoose.Schema(
  {
    recipient: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    type: {
      type: String,
      enum: ["forum_reply", "forum_solution", "suggestion_approved", "suggestion_rejected", "suggestion_status", "suggestion_response", "suggestion_goal", "admin_suggestion_goal", "post_approved", "post_rejected", "post_held", "admin_post_held"],
      required: true,
    },
    message: { type: String, required: true },
    details: { type: String, default: "" },
    link: { type: String, required: true },
    read: { type: Boolean, default: false },
  },
  { timestamps: true }
);

notificationSchema.index({ recipient: 1, read: 1, createdAt: -1 });

const NOTIFICATION_TTL_SECONDS = 30 * 24 * 60 * 60;
notificationSchema.index({ createdAt: 1 }, { expireAfterSeconds: NOTIFICATION_TTL_SECONDS });

module.exports = mongoose.model("Notification", notificationSchema);
