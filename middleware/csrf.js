const crypto = require("crypto");
const { doubleCsrf } = require("csrf-csrf");

const CSRF_IDENTIFIER_COOKIE = "csrf_id";

function getOrCreateCsrfIdentifier(req, res) {
  if (req._csrfIdentifier) return req._csrfIdentifier;

  let id = req.cookies[CSRF_IDENTIFIER_COOKIE];
  if (!id) {
    id = crypto.randomBytes(32).toString("hex");
    res.cookie(CSRF_IDENTIFIER_COOKIE, id, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 1000 * 60 * 60 * 24 * 7,
    });
  }
  req._csrfIdentifier = id;
  return id;
}

const { doubleCsrfProtection: _doubleCsrfProtection, generateCsrfToken, invalidCsrfTokenError } = doubleCsrf({
  getSecret: () => process.env.SESSION_SECRET,
  getSessionIdentifier: (req) => getOrCreateCsrfIdentifier(req, req.res),
  cookieName: "csrf_token",
  cookieOptions: {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
  },
  size: 64,
  ignoredMethods: ["GET", "HEAD", "OPTIONS"],
  getCsrfTokenFromRequest: (req) => (req.body && req.body._csrf) || req.headers["x-csrf-token"],
});

function doubleCsrfProtection(req, res, next) {
  getOrCreateCsrfIdentifier(req, res);
  _doubleCsrfProtection(req, res, next);
}

function attachCsrfToken(req, res, next) {
  res.locals.csrfToken = generateCsrfToken(req, res);
  next();
}

module.exports = { doubleCsrfProtection, attachCsrfToken, invalidCsrfTokenError };
