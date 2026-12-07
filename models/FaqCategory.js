const mongoose = require("mongoose");

const faqCategorySchema = new mongoose.Schema({
  name: { type: String, required: true, unique: true, trim: true },
  icon: { type: String, default: "HelpCircle" },
  cls: { type: String, default: "faqcat-green" },
});

module.exports = mongoose.model("FaqCategory", faqCategorySchema);
