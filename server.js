require("dotenv").config();
const express = require("express");
const path = require("path");
const mongoose = require("mongoose");
const expressLayouts = require("express-ejs-layouts");
const session = require("express-session");
const MongoStore = require("connect-mongo");
const methodOverride = require("method-override");
const cookieParser = require("cookie-parser");

const connectDB = require("./config/db");
const { attachUser } = require("./middleware/auth");
const icon = require("./config/icons");
const { assetVersion } = require("./config/assets");
const { buildCssBundle } = require("./helpers/cssBundle");
const { catLabel, catCls } = require("./models/categories");
const { doubleCsrfProtection, attachCsrfToken, invalidCsrfTokenError } = require("./middleware/csrf");

const authRoutes = require("./routes/auth");
const mainRoutes = require("./routes/main");
const pageRoutes = require("./routes/pages");
const profileRoutes = require("./routes/profile");
const adminRoutes = require("./routes/admin");
const notificationRoutes = require("./routes/notifications");

const app = express();
const PORT = process.env.PORT || 3000;
const isProduction = process.env.NODE_ENV === "production";

process.on("unhandledRejection", (reason) => {
  console.error("Promise rejeitada sem tratamento:", reason);
});

app.disable("x-powered-by");

app.locals.assetVersion = assetVersion;

const cssBundle = isProduction || process.env.BUNDLE_CSS === "1" ? buildCssBundle() : null;
app.locals.cssBundleVersion = cssBundle ? cssBundle.hash : null;
app.locals.catLabel = catLabel;
const suggestionRules = require("./helpers/suggestions");
app.locals.suggestionStatus = suggestionRules.STATUS_TEXT;
app.locals.suggestionGoal = suggestionRules.SUPPORT_GOAL;
app.locals.suggestionResponseDays = suggestionRules.RESPONSE_DAYS;
app.locals.catCls = catCls;
app.locals.googleEnabled = require("./helpers/google").isConfigured();

const TIME_ZONE = "America/Sao_Paulo";
const dateFormat = new Intl.DateTimeFormat("pt-BR", { timeZone: TIME_ZONE, day: "2-digit", month: "2-digit", year: "numeric" });
const timeFormat = new Intl.DateTimeFormat("pt-BR", { timeZone: TIME_ZONE, hour: "2-digit", minute: "2-digit" });
app.locals.fmtDate = (value) => (value ? dateFormat.format(new Date(value)) : "");
app.locals.fmtDateTime = (value) => (value ? `${dateFormat.format(new Date(value))} ${timeFormat.format(new Date(value))}` : "");
app.locals.faqLinks = require("./helpers/faq-links").faqLinks;
app.locals.plural = (count, one, many) => (Number(count) === 1 ? one : many);

if (!process.env.SESSION_SECRET) {
  console.error(
    "SESSION_SECRET não foi definida no .env. Gere uma com:\n" +
      '   node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"'
  );
  process.exit(1);
}

connectDB();

app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));
app.use(expressLayouts);
app.set("layout", "layout");

if (isProduction) {
  app.set("trust proxy", 1);
}

app.get("/healthcheck", (req, res) => {
  res.status(200).send("OK");
});

try {
  app.use(require("compression")());
} catch (err) {
  if (err.code !== "MODULE_NOT_FOUND") throw err;
}

app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  if (isProduction) {
    res.setHeader("Strict-Transport-Security", "max-age=15552000");
  }
  next();
});

if (cssBundle) {
  app.get("/css/app.css", (req, res) => {
    res.type("text/css");
    res.set("Cache-Control", isProduction ? "public, max-age=2592000, immutable" : "no-cache");
    res.send(cssBundle.css);
  });
}

app.use(
  express.static(path.join(__dirname, "public"), isProduction ? { maxAge: "30d", immutable: true } : {})
);
app.get("/favicon.ico", (req, res) => res.status(204).end());

app.use(express.urlencoded({ extended: false }));
app.use(express.json());
app.use(cookieParser());
app.use(methodOverride("_method"));

app.use(
  session({
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    store: MongoStore.create({ mongoUrl: process.env.MONGODB_URI, touchAfter: 24 * 3600 }),
    cookie: {
      maxAge: 1000 * 60 * 60 * 24 * 7,
      httpOnly: true,
      secure: isProduction,
      sameSite: "lax",
    },
  })
);

app.use(attachUser);

app.use(attachCsrfToken);
app.use(doubleCsrfProtection);

app.use((req, res, next) => {
  res.locals.icon = icon;
  res.locals.currentPath = req.path;
  next();
});

app.use("/", authRoutes);
app.use("/", mainRoutes);
app.use("/", pageRoutes);
app.use("/", profileRoutes);
app.use("/", notificationRoutes);
app.use("/admin", adminRoutes);

app.use((req, res) => {
  res.status(404).render("404", { title: "Página não encontrada" });
});

app.use((err, req, res, next) => {
  if (err === invalidCsrfTokenError || err?.code === "EBADCSRFTOKEN") {
    console.warn(`Token CSRF inválido/ausente em ${req.method} ${req.originalUrl}`);
    return res.status(403).render("403", {
      title: "Sessão expirada",
      heading: "Sessão expirada",
      message: "Sua sessão de formulário expirou ou é inválida. Atualize a página e tente novamente.",
    });
  }
  console.error("Erro não tratado:", err);
  if (res.headersSent) return next(err);
  res.status(500).render("500", { title: "Erro" });
});

const server = app.listen(PORT, () => {
  console.log(`Servidor rodando em http://localhost:${PORT}`);

  const PING_URL = process.env.RENDER_EXTERNAL_URL || process.env.APP_URL;
  const PING_INTERVAL = 12 * 60 * 1000;

  if (isProduction && PING_URL) {
    setInterval(async () => {
      try {
        const res = await fetch(`${PING_URL}/healthcheck`, {
          signal: AbortSignal.timeout(10000),
        });
        console.log(`Self-ping OK (${res.status}) - ${new Date().toISOString()}`);
      } catch (err) {
        console.error(`Self-ping falhou: ${err.message}`);
      }
    }, PING_INTERVAL);
  }
});

function shutdown(signal) {
  console.log(`Recebido ${signal}, encerrando...`);
  server.close(async () => {
    try {
      await mongoose.connection.close();
    } finally {
      process.exit(0);
    }
  });
  setTimeout(() => process.exit(0), 10000).unref();
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
