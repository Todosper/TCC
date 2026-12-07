const BASE_URL = "https://identitytoolkit.googleapis.com/v1/accounts";

class FirebaseError extends Error {
  constructor(code) {
    super(code);
    this.name = "FirebaseError";
    this.code = code;
  }
}

const INVALID_CREDENTIAL_CODES = ["INVALID_LOGIN_CREDENTIALS", "INVALID_PASSWORD", "EMAIL_NOT_FOUND"];

function isInvalidCredentials(err) {
  return !!err && INVALID_CREDENTIAL_CODES.includes(err.code);
}

function isConfigured() {
  return !!process.env.FIREBASE_API_KEY;
}

async function call(endpoint, body) {
  const res = await fetch(`${BASE_URL}:${endpoint}?key=${encodeURIComponent(process.env.FIREBASE_API_KEY)}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Firebase-Locale": "pt-BR",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const raw = (data && data.error && data.error.message) || "UNKNOWN";
    throw new FirebaseError(String(raw).split(" : ")[0].trim());
  }
  return data;
}

function signUp(email, password) {
  return call("signUp", { email, password, returnSecureToken: true });
}

function signIn(email, password) {
  return call("signInWithPassword", { email, password, returnSecureToken: true });
}

async function isEmailVerified(idToken) {
  const data = await call("lookup", { idToken });
  return !!(data.users && data.users[0] && data.users[0].emailVerified);
}

function changePassword(idToken, newPassword) {
  return call("update", { idToken, password: newPassword, returnSecureToken: true });
}

async function sendOob(body) {
  const appUrl = (process.env.APP_URL || "").replace(/\/+$/, "");
  if (appUrl) {
    try {
      return await call("sendOobCode", { ...body, continueUrl: `${appUrl}/login` });
    } catch (err) {
      if (!/CONTINUE_URI|UNAUTHORIZED_DOMAIN/.test(err.code)) throw err;
      console.warn(`Firebase recusou o continueUrl (${err.code}). Adicione o domínio do site em Authentication > Settings > Authorized domains.`);
    }
  }
  return call("sendOobCode", body);
}

function sendVerificationEmail(idToken) {
  return sendOob({ requestType: "VERIFY_EMAIL", idToken });
}

function sendPasswordReset(email) {
  return sendOob({ requestType: "PASSWORD_RESET", email });
}

let adminAuth = null;

function isAdminConfigured() {
  return !!process.env.FIREBASE_SERVICE_ACCOUNT;
}

function getAdminAuth() {
  if (adminAuth) return adminAuth;
  const { getApps, getApp, initializeApp, cert } = require("firebase-admin/app");
  const { getAuth } = require("firebase-admin/auth");
  const credentials = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
  const app = getApps().length ? getApp() : initializeApp({ credential: cert(credentials) });
  adminAuth = getAuth(app);
  return adminAuth;
}

async function updateUserEmail(uid, email) {
  await getAdminAuth().updateUser(uid, { email, emailVerified: true });
}

async function deleteUser(uid) {
  try {
    await getAdminAuth().deleteUser(uid);
  } catch (err) {
    if (err && err.code === "auth/user-not-found") return;
    throw err;
  }
}

module.exports = {
  FirebaseError,
  isConfigured,
  isInvalidCredentials,
  isAdminConfigured,
  deleteUser,
  updateUserEmail,
  signUp,
  signIn,
  isEmailVerified,
  changePassword,
  sendVerificationEmail,
  sendPasswordReset,
};
