const express = require("express");
const router = express.Router();
const { requireAuth } = require("../middleware/auth");
const asyncHandler = require("../middleware/asyncHandler");
const Notification = require("../models/Notification");
const { NOTIFICATION_TYPES } = require("../helpers/notifications");
const { asString, isObjectIdString, paginate, parsePage } = require("../helpers/query");

const PAGE_SIZE = 15;
const DROPDOWN_LIMIT = 10;
const FILTERS = ["all", "unread"];

// ─── API usada pelo sino da barra superior ──────────────────────────────────
router.get("/api/notifications", requireAuth, async (req, res) => {
  try {
    // Lista e contagem são independentes: buscadas em paralelo. O sino mostra só
    // as mais recentes; a lista completa fica em /notificacoes.
    const [notifications, unreadCount] = await Promise.all([
      Notification.find({ recipient: req.session.user.id })
        .sort({ createdAt: -1 })
        .limit(DROPDOWN_LIMIT)
        .lean(),
      Notification.countDocuments({ recipient: req.session.user.id, read: false }),
    ]);
    res.json({ notifications, unreadCount });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Erro ao buscar notificações." });
  }
});

router.post("/api/notifications/read-all", requireAuth, async (req, res) => {
  try {
    await Notification.updateMany({ recipient: req.session.user.id, read: false }, { read: true });
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Erro ao marcar notificações." });
  }
});

router.post("/api/notifications/:id/read", requireAuth, async (req, res) => {
  if (!isObjectIdString(req.params.id)) return res.status(400).json({ error: "Identificador inválido." });
  try {
    await Notification.updateOne({ _id: req.params.id, recipient: req.session.user.id }, { read: true });
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Erro ao marcar notificação." });
  }
});

// ─── Tela de notificações ───────────────────────────────────────────────────
// Só links internos do próprio site são seguidos.
function safeLink(link) {
  return typeof link === "string" && link.startsWith("/") && !link.startsWith("//") && !link.startsWith("/\\") ? link : "/";
}

// Volta para a mesma lista (mesmo filtro e página) depois de uma ação.
function listUrl(source) {
  const filter = FILTERS.includes(asString(source.filter)) ? asString(source.filter) : "all";
  const page = parsePage(source.page);
  const parts = [];
  if (filter !== "all") parts.push(`filter=${filter}`);
  if (page > 1) parts.push(`page=${page}`);
  return `/notificacoes${parts.length ? `?${parts.join("&")}` : ""}`;
}

router.get("/notificacoes", requireAuth, asyncHandler(async (req, res) => {
  const requested = asString(req.query.filter);
  const filter = FILTERS.includes(requested) ? requested : "all";
  const query = { recipient: req.session.user.id };
  if (filter === "unread") query.read = false;

  const [{ items: notifications, total, totalPages, page }, unreadTotal, allTotal] = await Promise.all([
    paginate({
      page: req.query.page,
      pageSize: PAGE_SIZE,
      count: () => Notification.countDocuments(query),
      find: (skip, limit) => Notification.find(query).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    }),
    Notification.countDocuments({ recipient: req.session.user.id, read: false }),
    Notification.countDocuments({ recipient: req.session.user.id }),
  ]);

  res.render("notifications", {
    title: "Notificações",
    notifications,
    total,
    unreadTotal,
    allTotal,
    filter,
    types: NOTIFICATION_TYPES,
    page,
    totalPages,
    baseQuery: filter === "all" ? "" : `filter=${filter}`,
    basePath: "/notificacoes",
  });
}));

router.post("/notificacoes/ler-todas", requireAuth, asyncHandler(async (req, res) => {
  await Notification.updateMany({ recipient: req.session.user.id, read: false }, { read: true });
  res.redirect(listUrl(req.body));
}));

// Marca como lida e segue para o assunto da notificação.
router.post("/notificacoes/:id/abrir", requireAuth, asyncHandler(async (req, res) => {
  if (!isObjectIdString(req.params.id)) return res.redirect("/notificacoes");
  const notification = await Notification.findOneAndUpdate(
    { _id: req.params.id, recipient: req.session.user.id },
    { read: true }
  ).lean();
  res.redirect(notification ? safeLink(notification.link) : listUrl(req.body));
}));

// Só marca como lida, sem sair da lista.
router.post("/notificacoes/:id/lida", requireAuth, asyncHandler(async (req, res) => {
  if (isObjectIdString(req.params.id)) {
    await Notification.updateOne({ _id: req.params.id, recipient: req.session.user.id }, { read: true });
  }
  res.redirect(listUrl(req.body));
}));

// Apaga uma notificação. Só apaga as do próprio usuário.
router.post("/notificacoes/:id/excluir", requireAuth, asyncHandler(async (req, res) => {
  if (isObjectIdString(req.params.id)) {
    await Notification.deleteOne({ _id: req.params.id, recipient: req.session.user.id });
  }
  res.redirect(listUrl(req.body));
}));

// Apaga todas as notificações do usuário (lidas e não lidas).
router.post("/notificacoes/apagar-todas", requireAuth, asyncHandler(async (req, res) => {
  await Notification.deleteMany({ recipient: req.session.user.id });
  res.redirect("/notificacoes");
}));

module.exports = router;
