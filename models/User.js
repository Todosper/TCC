const mongoose = require("mongoose");
const bcrypt = require("../helpers/bcrypt");

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    password: { type: String, required: true },
    role: {
      type: String,
      enum: ["estudante", "professor", "staff"],
      default: "estudante",
    },
    isAdmin: { type: Boolean, default: false },
    status: { type: String, enum: ["ativo", "bloqueado"], default: "ativo" },

    passwordChangedAt: { type: Date },

    firebaseUid: { type: String, unique: true, sparse: true },
    emailVerified: { type: Boolean },
    verificationEmailSentAt: { type: Date },

    firebaseEmail: { type: String, lowercase: true, trim: true },

    googleId: { type: String, unique: true, sparse: true },

    emailHistory: { type: [String], default: [] },
  },
  { timestamps: true }
);

userSchema.pre("save", async function () {
  if (!this.isModified("password")) return;
  const salt = await bcrypt.genSalt(10);
  this.password = await bcrypt.hash(this.password, salt);
});

userSchema.methods.comparePassword = function (candidate) {
  return bcrypt.compare(candidate, this.password);
};

userSchema.methods.roleLabel = function () {
  const map = { estudante: "Estudante", professor: "Professor(a)", staff: "Servidor(a) / Staff" };
  return map[this.role] || this.role;
};

userSchema.index({ isAdmin: 1 });
userSchema.index({ emailHistory: 1 });
userSchema.index({ createdAt: -1 });

module.exports = mongoose.model("User", userSchema);
