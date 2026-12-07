const { rateLimit, ipKeyGenerator } = require("express-rate-limit");

const { wantsJson } = require("../helpers/http");

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  handler: (req, res) => {
    res.status(429).render("login", {
      title: "Entrar",
      error: "Muitas tentativas de login a partir deste dispositivo. Aguarde alguns minutos e tente novamente.",
      form: { next: typeof req.body?.next === "string" ? req.body.next : "" },
    });
  },
});

const forgotLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => {
    res.status(429).render("forgot-password", {
      title: "Recuperar Senha",
      error: "Muitos pedidos de recuperação de senha. Aguarde alguns minutos e tente novamente.",
      sent: false,
    });
  },
});

const resendLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => {
    res.status(429).render("login", {
      title: "Entrar",
      error: "Muitos pedidos de reenvio. Aguarde alguns minutos e tente novamente.",
      form: { next: typeof req.body?.next === "string" ? req.body.next : "" },
    });
  },
});

const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 6,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => {
    const body = req.body || {};
    res.status(429).render("register", {
      title: "Criar Conta",
      errors: { general: "Muitas contas criadas a partir deste endereço em pouco tempo. Tente novamente mais tarde." },
      form: { name: typeof body.name === "string" ? body.name : "", email: typeof body.email === "string" ? body.email : "" },
      done: false,
    });
  },
});

const contentLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => (req.session.user ? req.session.user.id : ipKeyGenerator(req.ip)),
  handler: (req, res) => {
    const message = "Você atingiu o limite de publicações neste período. Aguarde alguns minutos e tente novamente.";
    if (wantsJson(req)) return res.status(429).json({ error: message });
    res.status(429).render("429", { title: "Muitas ações em pouco tempo", message });
  },
});

module.exports = { loginLimiter, forgotLimiter, resendLimiter, registerLimiter, contentLimiter };
