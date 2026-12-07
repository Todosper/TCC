const mongoose = require("mongoose");

const faqSchema = new mongoose.Schema(
  {
    question: { type: String, required: true, trim: true },
    answer: { type: String, required: true, trim: true },
    details: { type: String, trim: true, default: "" },
    category: { type: mongoose.Schema.Types.ObjectId, ref: "FaqCategory", required: true },
  },
  { timestamps: true }
);

faqSchema.index({ category: 1 });
faqSchema.index({ createdAt: -1 });

module.exports = mongoose.model("Faq", faqSchema);
