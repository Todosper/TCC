const crypto = require("crypto");
const User = require("../models/User");
const firebase = require("./firebase");
const { isAllowedEmailDomain } = require("./email");

const NAME_MAX = 100;
const NAME_MIN = 2;

async function isEmailTaken(email, exceptUserId) {
  const query = { $or: [{ email }, { emailHistory: email }] };
  if (exceptUserId) query._id = { $ne: exceptUserId };
  return !!(await User.exists(query));
}

function nameFromGoogle(profile) {
  const name = profile.name.slice(0, NAME_MAX).trim();
  return name.length >= NAME_MIN ? name : profile.email.split("@")[0].slice(0, NAME_MAX);
}

async function resolveGoogleLogin(profile) {
  const { sub, email } = profile;

  let user = await User.findOne({ googleId: sub });
  if (!user) {
    user = await User.findOne({ email });
    if (user) {
      if (user.googleId && user.googleId !== sub) return { error: "other-google" };
      user.googleId = sub;
    }
  }

  if (user) {
    if (user.status === "bloqueado") return { error: "blocked" };
    if (user.emailVerified !== true) user.emailVerified = true;
    if (user.isModified()) await user.save();
    return { user };
  }

  if (!isAllowedEmailDomain(email)) return { error: "domain" };
  if (await isEmailTaken(email)) return { error: "taken" };

  const created = await User.create({
    name: nameFromGoogle(profile),
    email,
    password: crypto.randomBytes(32).toString("base64url"),
    googleId: sub,
    emailVerified: true,
    emailHistory: [email],
  });
  return { user: created };
}

async function changeEmailWithGoogle(user, profile) {
  const { sub, email } = profile;
  if (email === user.email) return { error: "same" };
  if (await isEmailTaken(email, user._id)) return { error: "taken" };
  if (await User.exists({ googleId: sub, _id: { $ne: user._id } })) return { error: "taken" };

  const oldEmail = user.email;

  let firebaseUpdated = false;
  if (user.firebaseUid) {
    let synced = false;
    if (firebase.isAdminConfigured()) {
      try {
        await firebase.updateUserEmail(user.firebaseUid, email);
        synced = true;
        firebaseUpdated = true;
      } catch (err) {
        if (err && err.code === "auth/email-already-exists") return { error: "taken" };
        if (err && err.code === "auth/user-not-found") synced = true;
        else console.error(`Falha ao atualizar o e-mail de ${oldEmail} no Firebase:`, err && err.message);
      }
    }
    user.firebaseEmail = synced ? undefined : user.firebaseEmail || oldEmail;
  }

  user.email = email;
  user.googleId = sub;
  user.emailVerified = true;
  user.emailHistory = [...new Set([...(user.emailHistory || []), oldEmail, email])];

  try {
    await user.save();
  } catch (err) {
    if (firebaseUpdated) await firebase.updateUserEmail(user.firebaseUid, oldEmail).catch(() => {});
    if (err && err.code === 11000) return { error: "taken" };
    throw err;
  }
  return { ok: true };
}

module.exports = { isEmailTaken, resolveGoogleLogin, changeEmailWithGoogle };
