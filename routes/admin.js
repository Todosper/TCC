const express = require("express");
const router = express.Router();
const { requireAdmin, invalidateUserCache } = require("../middleware/auth");
const asyncHandler = require("../middleware/asyncHandler");
const User = require("../models/User");
const Topic = require("../models/Topic");
const Comment = require("../models/Comment");
const Faq = require("../models/Faq");
const FaqCategory = require("../models/FaqCategory");
const Suggestion = require("../models/Suggestion");
const {
  SUPPORT_GOAL, RESPONSE_DAYS, STATUS_LABEL, awaitingQuery, decorate,
  notifySuggestionParticipants,
} = require("../helpers/suggestions");
const Notification = require("../models/Notification");
const Report = require("../models/Report");
const FlaggedPost = require("../models/FlaggedPost");
const TopicFollow = require("../models/TopicFollow");
const ModerationLog = require("../models/ModerationLog");
const { createNotification, notifyTopicFollowers } = require("../helpers/notifications");
const { logModeration, excerpt } = require("../helpers/moderationLog");
const { commentUrl } = require("../helpers/commentPages");
const { buildSearchRegex } = require("../helpers/search");
const { asString, isObjectIdString, paginate } = require("../helpers/query");
const { deleteTopicCascade, deleteCommentCascade } = require("../helpers/forumCleanup");
const firebase = require("../helpers/firebase");

const PAGE_SIZE = 20;
const FAQ_DETAILS_MAX = 10000;

const FAQ_CATEGORY_COLORS = [
  { cls: "faqcat-emerald", label: "Verde" },
  { cls: "faqcat-blue", label: "Azul" },
  { cls: "faqcat-purple", label: "Roxo" },
  { cls: "faqcat-amber", label: "Amarelo" },
  { cls: "faqcat-orange", label: "Laranja" },
  { cls: "faqcat-red", label: "Vermelho" },
];
const FAQ_CATEGORY_ICONS = [
  { icon: "HelpCircle", label: "Interrogação" },
  { icon: "FileText", label: "Documento" },
  { icon: "BookOpen", label: "Livro" },
  { icon: "Award", label: "Prêmio" },
  { icon: "Monitor", label: "Computador" },
  { icon: "Users", label: "Pessoas" },
  { icon: "Briefcase", label: "Maleta" },
];

const notFoundAdmin = (res) => res.status(404).render("404", { title: "Não encontrado" });

router.use(requireAdmin);

router.get("/", asyncHandler(async (req, res) => {
  const brasiliaNow = new Date(Date.now() - 3 * 60 * 60 * 1000);
  const startOfMonth = new Date(Date.UTC(brasiliaNow.getUTCFullYear(), brasiliaNow.getUTCMonth(), 1, 3, 0, 0));
  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

  const [
    userCount, topicCount, commentCount, faqCount, blockedCount, pendingSuggestionCount, pendingReportCount,
    pendingHeldCount, awaitingResponseCount, overdueResponseCount,
    newUsersThisMonth, newTopicsThisWeek, newCommentsThisWeek, newFaqsThisWeek,
    recentTopics, recentUsers,
  ] = await Promise.all([
    User.estimatedDocumentCount(),
    Topic.estimatedDocumentCount(),
    Comment.estimatedDocumentCount(),
    Faq.estimatedDocumentCount(),
    User.countDocuments({ status: "bloqueado" }),
    Suggestion.countDocuments({ moderationStatus: "pending" }),
    Report.countDocuments({ status: "pending" }),
    FlaggedPost.countDocuments({ status: "pending" }),
    Suggestion.countDocuments(awaitingQuery()),
    Suggestion.countDocuments(awaitingQuery(true)),
    User.countDocuments({ createdAt: { $gte: startOfMonth } }),
    Topic.countDocuments({ createdAt: { $gte: sevenDaysAgo } }),
    Comment.countDocuments({ createdAt: { $gte: sevenDaysAgo } }),
    Faq.countDocuments({ createdAt: { $gte: sevenDaysAgo } }),
    Topic.find().sort({ createdAt: -1 }).limit(3).select("title createdAt").lean(),
    User.find().sort({ createdAt: -1 }).limit(3).select("name role createdAt"),
  ]);

  res.render("admin/dashboard", {
    title: "Painel Administrativo",
    tab: "dashboard",
    stats: {
      userCount, topicCount, commentCount, faqCount, blockedCount, pendingSuggestionCount, pendingReportCount,
      pendingHeldCount, awaitingResponseCount, overdueResponseCount,
      newUsersThisMonth, newTopicsThisWeek, newCommentsThisWeek, newFaqsThisWeek,
    },
    recentTopics,
    recentUsers,
  });
}));

router.get("/faq", asyncHandler(async (req, res) => {
  const faqs = await Faq.find().populate("category").sort({ createdAt: -1 });
  res.render("admin/faq", { title: "Gerenciar FAQ", tab: "faq", faqs });
}));

async function validateFaqForm(body) {
  const question = asString(body.question).trim();
  const answer = asString(body.answer).trim();
  const details = asString(body.details).trim();
  const category = asString(body.category);
  const errors = {};
  if (!question) errors.question = "Pergunta obrigatória.";
  if (!answer) errors.answer = "Resposta obrigatória.";
  if (details.length > FAQ_DETAILS_MAX) errors.details = `A resposta completa pode ter no máximo ${FAQ_DETAILS_MAX} caracteres.`;
  if (!isObjectIdString(category) || !(await FaqCategory.exists({ _id: category }))) {
    errors.category = "Selecione uma categoria.";
  }
  return { values: { question, answer, details, category }, errors };
}

router.get("/faq/novo", asyncHandler(async (req, res) => {
  const categories = await FaqCategory.find();

  let prefill = null;
  const topicId = asString(req.query.topico);
  if (isObjectIdString(topicId)) {
    const topic = await Topic.findById(topicId).select("title solvedComment").lean();
    const solution = topic && topic.solvedComment ? await Comment.findById(topic.solvedComment).select("text").lean() : null;
    if (solution) prefill = { question: topic.title, answer: solution.text };
  }

  res.render("admin/faq-form", { title: "Nova Pergunta", tab: "faq", categories, faq: prefill, errors: {} });
}));

router.post("/faq/novo", asyncHandler(async (req, res) => {
  const { values, errors } = await validateFaqForm(req.body);
  if (Object.keys(errors).length > 0) {
    const categories = await FaqCategory.find();
    return res.status(400).render("admin/faq-form", { title: "Nova Pergunta", tab: "faq", categories, faq: values, errors });
  }
  await Faq.create(values);
  await logModeration(req, "faq", `criou a pergunta do FAQ "${excerpt(values.question)}"`);
  res.redirect("/admin/faq");
}));

router.get("/faq/:id/editar", asyncHandler(async (req, res) => {
  if (!isObjectIdString(req.params.id)) return res.redirect("/admin/faq");
  const [faq, categories] = await Promise.all([Faq.findById(req.params.id), FaqCategory.find()]);
  if (!faq) return res.redirect("/admin/faq");
  res.render("admin/faq-form", { title: "Editar Pergunta", tab: "faq", categories, faq, errors: {} });
}));

router.post("/faq/:id/editar", asyncHandler(async (req, res) => {
  if (!isObjectIdString(req.params.id)) return res.redirect("/admin/faq");

  const { values, errors } = await validateFaqForm(req.body);
  if (Object.keys(errors).length > 0) {
    const categories = await FaqCategory.find();
    return res.status(400).render("admin/faq-form", {
      title: "Editar Pergunta", tab: "faq", categories,
      faq: { _id: req.params.id, ...values }, errors,
    });
  }

  const updated = await Faq.findByIdAndUpdate(req.params.id, values);
  if (updated) await logModeration(req, "faq", `editou a pergunta do FAQ "${excerpt(values.question)}"`);
  res.redirect("/admin/faq");
}));

router.post("/faq/:id/excluir", asyncHandler(async (req, res) => {
  if (isObjectIdString(req.params.id)) {
    const removed = await Faq.findByIdAndDelete(req.params.id);
    if (removed) await logModeration(req, "faq", `excluiu a pergunta do FAQ "${excerpt(removed.question)}"`);
  }
  res.redirect("/admin/faq");
}));

async function renderFaqCategories(res, { errors = {}, form = {}, status = 200, notice = null } = {}) {
  const [categories, countRows] = await Promise.all([
    FaqCategory.find().sort({ name: 1 }).lean(),
    Faq.aggregate([{ $group: { _id: "$category", n: { $sum: 1 } } }]),
  ]);
  const counts = {};
  countRows.forEach((row) => {
    if (row._id) counts[row._id.toString()] = row.n;
  });
  res.status(status).render("admin/faq-categories", {
    title: "Categorias do FAQ", tab: "faq", categories, counts, errors, form, notice,
    colors: FAQ_CATEGORY_COLORS, icons: FAQ_CATEGORY_ICONS,
  });
}

router.get("/faq-categorias", asyncHandler(async (req, res) => {
  const notice = { created: "Categoria criada.", deleted: "Categoria excluída." }[asString(req.query.ok)] || null;
  await renderFaqCategories(res, { notice });
}));

router.post("/faq-categorias", asyncHandler(async (req, res) => {
  const name = asString(req.body.name).trim();
  const cls = asString(req.body.cls);
  const icon = asString(req.body.icon);
  const form = { name, cls, icon };
  const errors = {};

  if (name.length < 2) errors.name = "Informe o nome da categoria.";
  else if (name.length > 60) errors.name = "O nome pode ter no máximo 60 caracteres.";
  else if (await FaqCategory.exists({ name })) errors.name = "Já existe uma categoria com esse nome.";
  if (!FAQ_CATEGORY_COLORS.some((c) => c.cls === cls)) errors.cls = "Escolha uma cor.";
  if (!FAQ_CATEGORY_ICONS.some((i) => i.icon === icon)) errors.icon = "Escolha um ícone.";

  if (Object.keys(errors).length > 0) return renderFaqCategories(res, { errors, form, status: 400 });

  await FaqCategory.create({ name, cls, icon });
  await logModeration(req, "faq", `criou a categoria do FAQ "${name}"`);
  res.redirect("/admin/faq-categorias?ok=created");
}));

router.post("/faq-categorias/:id/excluir", asyncHandler(async (req, res) => {
  if (!isObjectIdString(req.params.id)) return res.redirect("/admin/faq-categorias");
  if (await Faq.exists({ category: req.params.id })) {
    return renderFaqCategories(res, {
      errors: { general: "Essa categoria ainda tem perguntas. Mova ou exclua as perguntas antes de removê-la." },
      status: 409,
    });
  }
  const removedCategory = await FaqCategory.findByIdAndDelete(req.params.id);
  if (removedCategory) await logModeration(req, "faq", `excluiu a categoria do FAQ "${removedCategory.name}"`);
  res.redirect("/admin/faq-categorias?ok=deleted");
}));

router.get("/forum", asyncHandler(async (req, res) => {
  const { items: topics, total, totalPages, page: safePage } = await paginate({
    page: req.query.page,
    pageSize: PAGE_SIZE,
    count: () => Topic.estimatedDocumentCount(),
    find: (skip, limit) => Topic.find().sort({ createdAt: -1 }).skip(skip).limit(limit)
      .select("title category authorName locked createdAt solvedComment").lean(),
  });

  res.render("admin/forum", {
    title: "Moderar Fórum", tab: "forum", topics, total,
    page: safePage, totalPages, baseQuery: "", basePath: "/admin/forum",
  });
}));

router.post("/forum/:id/toggle-lock", asyncHandler(async (req, res) => {
  if (isObjectIdString(req.params.id)) {
    const topic = await Topic.findById(req.params.id);
    if (topic) {
      topic.locked = !topic.locked;
      await topic.save();
      await logModeration(req, "forum", `${topic.locked ? "encerrou" : "reabriu"} o tópico "${excerpt(topic.title)}"`);
      // Se a ação partiu da página do tópico, volta para ela (atualizada).
      if (asString(req.body.from) === "topic") return res.redirect(`/forum/topico/${topic._id}`);
    }
  }
  res.redirect("/admin/forum");
}));

router.post("/forum/:id/excluir", asyncHandler(async (req, res) => {
  if (isObjectIdString(req.params.id)) {
    const topic = await Topic.findById(req.params.id).select("title authorName").lean();
    await deleteTopicCascade(req.params.id);
    if (topic) await logModeration(req, "forum", `excluiu o tópico "${excerpt(topic.title)}" de ${topic.authorName}`);
    // Se a ação partiu da página do tópico, ele não existe mais: volta ao fórum.
    if (asString(req.body.from) === "topic") return res.redirect("/forum?removido=1");
  }
  res.redirect("/admin/forum");
}));

router.post("/forum/comentario/:id/excluir", asyncHandler(async (req, res) => {
  const topicIdFromForm = asString(req.body.topicId);
  if (!isObjectIdString(req.params.id)) return res.redirect("/admin/forum");
  const comment = await Comment.findById(req.params.id).lean();
  if (comment) {
    const topic = await Topic.findById(comment.topic).select("title").lean();
    await deleteCommentCascade(comment);
    await logModeration(req, "forum", `excluiu a resposta de ${comment.authorName} ("${excerpt(comment.text)}") no tópico "${excerpt(topic ? topic.title : "(removido)")}"`);
  }
  const topicId = comment ? comment.topic : topicIdFromForm;
  res.redirect(isObjectIdString(String(topicId)) ? `/forum/topico/${topicId}` : "/admin/forum");
}));

const REPORT_FILTERS = ["all", "pending", "reviewed", "dismissed"];

router.get("/denuncias", asyncHandler(async (req, res) => {
  const requested = asString(req.query.filter);
  const filter = REPORT_FILTERS.includes(requested) ? requested : "pending";
  const query = filter === "all" ? {} : { status: filter };

  const { items: reports, total, totalPages, page: safePage } = await paginate({
    page: req.query.page,
    pageSize: PAGE_SIZE,
    count: () => Report.countDocuments(query),
    find: (skip, limit) => Report.find(query)
      .populate("topic", "title")
      .populate("comment", "text")
      .sort(filter === "pending" ? { createdAt: 1 } : { createdAt: -1 })
      .skip(skip)
      .limit(limit),
  });

  res.render("admin/reports", {
    title: "Denúncias", tab: "reports", reports, total, filter,
    page: safePage, totalPages, baseQuery: `filter=${encodeURIComponent(filter)}`, basePath: "/admin/denuncias",
  });
}));

router.post("/denuncias/:id/status", asyncHandler(async (req, res) => {
  const validStatuses = ["reviewed", "dismissed"];
  const status = asString(req.body.status);
  if (isObjectIdString(req.params.id) && validStatuses.includes(status)) {
    const report = await Report.findByIdAndUpdate(req.params.id, { status }).lean();
    if (report) {
      const topic = await Topic.findById(report.topic).select("title").lean();
      const what = report.targetType === "comment" ? "uma resposta" : "o tópico";
      await logModeration(req, "reports", `marcou como ${status === "reviewed" ? "analisada" : "descartada"} uma denúncia sobre ${what} do tópico "${excerpt(topic ? topic.title : "(removido)")}"`);
    }
  }
  res.redirect("/admin/denuncias");
}));

router.post("/denuncias/:id/excluir-conteudo", asyncHandler(async (req, res) => {
  if (!isObjectIdString(req.params.id)) return res.redirect("/admin/denuncias");
  const report = await Report.findById(req.params.id).lean();
  if (report) {
    if (report.targetType === "comment" && report.comment) {
      const comment = await Comment.findById(report.comment).lean();
      if (comment) {
        const topic = await Topic.findById(comment.topic).select("title").lean();
        await deleteCommentCascade(comment);
        await logModeration(req, "reports", `excluiu a resposta de ${comment.authorName} ("${excerpt(comment.text)}") no tópico "${excerpt(topic ? topic.title : "(removido)")}" a partir de uma denúncia`);
      } else {
        await Report.deleteMany({ comment: report.comment });
      }
    } else {
      const topic = await Topic.findById(report.topic).select("title authorName").lean();
      await deleteTopicCascade(report.topic);
      if (topic) await logModeration(req, "reports", `excluiu o tópico "${excerpt(topic.title)}" de ${topic.authorName} a partir de uma denúncia`);
    }
  }
  res.redirect("/admin/denuncias");
}));

const HELD_FILTERS = ["all", "pending", "approved", "rejected"];

router.get("/retidos", asyncHandler(async (req, res) => {
  const requested = asString(req.query.filter);
  const filter = HELD_FILTERS.includes(requested) ? requested : "pending";
  const query = filter === "all" ? {} : { status: filter };

  const { items: posts, total, totalPages, page: safePage } = await paginate({
    page: req.query.page,
    pageSize: PAGE_SIZE,
    count: () => FlaggedPost.countDocuments(query),
    find: (skip, limit) => FlaggedPost.find(query)
      .populate("topic", "title")
      .sort(filter === "pending" ? { createdAt: 1 } : { createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
  });

  const messages = {
    topico: "Este tópico não existe mais, então a resposta não pode ser publicada. Rejeite-a.",
    encerrado: "Este tópico foi encerrado e não aceita novas respostas. Reabra o tópico ou rejeite a resposta.",
  };

  res.render("admin/held-posts", {
    title: "Postagens em análise", tab: "held", posts, total, filter,
    notice: messages[asString(req.query.erro)] || null,
    page: safePage, totalPages, baseQuery: `filter=${encodeURIComponent(filter)}`, basePath: "/admin/retidos",
  });
}));

router.post("/retidos/:id/aprovar", asyncHandler(async (req, res) => {
  if (!isObjectIdString(req.params.id)) return res.redirect("/admin/retidos");
  const held = await FlaggedPost.findOne({ _id: req.params.id, status: "pending" }).lean();
  if (!held) return res.redirect("/admin/retidos");

  let topic = null;
  if (held.type === "comment") {
    topic = await Topic.findById(held.topic).lean();
    if (!topic) return res.redirect("/admin/retidos?erro=topico");
    if (topic.locked) return res.redirect("/admin/retidos?erro=encerrado");
  }

  const claimed = await FlaggedPost.findOneAndUpdate(
    { _id: held._id, status: "pending" },
    { status: "approved", reviewedAt: new Date() }
  );
  if (!claimed) return res.redirect("/admin/retidos");

  await logModeration(req, "held", held.type === "topic"
    ? `aprovou o tópico em análise "${excerpt(held.title)}" de ${held.authorName}`
    : `aprovou a resposta em análise de ${held.authorName} no tópico "${excerpt(topic.title)}"`);

  if (held.type === "topic") {
    const created = await Topic.create({
      title: held.title,
      category: held.category,
      content: held.content,
      author: held.author,
      authorName: held.authorName,
      tags: [],
    });
    await createNotification(
      held.author,
      "post_approved",
      `Seu tópico "${held.title}" foi aprovado e já está publicado.`,
      `/forum/topico/${created._id}`
    );
  } else {
    const comment = await Comment.create({
      topic: topic._id,
      author: held.author,
      authorName: held.authorName,
      authorRole: held.authorRole || "Estudante",
      text: held.content,
    });
    await createNotification(
      held.author,
      "post_approved",
      `Sua resposta no tópico "${topic.title}" foi aprovada e já está publicada.`,
      await commentUrl(comment)
    );
    if (String(topic.author) !== String(held.author)) {
      await createNotification(
        topic.author,
        "forum_reply",
        `${held.authorName} respondeu ao seu tópico "${topic.title}"`,
        `/forum/topico/${topic._id}`
      );
    }
    await notifyTopicFollowers(topic, held.author, held.authorName);
  }
  res.redirect("/admin/retidos");
}));

router.post("/retidos/:id/rejeitar", asyncHandler(async (req, res) => {
  if (!isObjectIdString(req.params.id)) return res.redirect("/admin/retidos");
  const held = await FlaggedPost.findOneAndUpdate(
    { _id: req.params.id, status: "pending" },
    { status: "rejected", reviewedAt: new Date() }
  ).lean();
  if (held) {
    const isTopic = held.type === "topic";
    const heldTopic = isTopic || !held.topic ? null : await Topic.findById(held.topic).select("title").lean();
    await logModeration(req, "held", isTopic
      ? `rejeitou o tópico em análise "${excerpt(held.title)}" de ${held.authorName}`
      : `rejeitou a resposta em análise de ${held.authorName}${heldTopic ? ` no tópico "${excerpt(heldTopic.title)}"` : ""}`);
    await createNotification(
      held.author,
      "post_rejected",
      isTopic
        ? `Seu tópico "${held.title}" não foi aprovado pela moderação e não será publicado.`
        : "Sua resposta não foi aprovada pela moderação e não será publicada.",
      isTopic || !held.topic ? "/forum" : `/forum/topico/${held.topic}`
    );
  }
  res.redirect("/admin/retidos");
}));

const SUGGESTION_FILTERS = ["all", "pending", "awaiting", "approved", "rejected"];
const RESPONSE_MAX = 2000;
const DEPARTMENT_MAX = 80;

router.get("/sugestoes", asyncHandler(async (req, res) => {
  const requested = asString(req.query.filter);
  const filter = SUGGESTION_FILTERS.includes(requested) ? requested : "pending";
  const query = filter === "all" ? {} : filter === "awaiting" ? awaitingQuery() : { moderationStatus: filter };

  const sortSpec = filter === "pending" ? { createdAt: 1 }
    : filter === "awaiting" ? { goalReachedAt: 1 }
    : { supportCount: -1, createdAt: -1 };

  const { items, total, totalPages, page: safePage } = await paginate({
    page: req.query.page,
    pageSize: PAGE_SIZE,
    count: () => Suggestion.countDocuments(query),
    find: (skip, limit) => Suggestion.aggregate([
      { $match: query },
      { $addFields: { supportCount: { $size: { $ifNull: ["$votes", []] } } } },
      { $sort: sortSpec },
      { $skip: skip },
      { $limit: limit },
      { $project: { votes: 0, description: 0 } },
    ]),
  });

  const [awaitingCount, overdueCount] = await Promise.all([
    Suggestion.countDocuments(awaitingQuery()),
    Suggestion.countDocuments(awaitingQuery(true)),
  ]);

  res.render("admin/suggestions", {
    title: "Moderar Sugestões", tab: "suggestions", suggestions: items.map(decorate), total, filter,
    awaitingCount, overdueCount, responseDays: RESPONSE_DAYS,
    page: safePage, totalPages, baseQuery: `filter=${encodeURIComponent(filter)}`, basePath: "/admin/sugestoes",
  });
}));

const renderSuggestionDetail = (res, suggestion, { errors = {}, form = null, status = 200 } = {}) => {
  const supportCount = (suggestion.votes || []).length;
  const info = decorate({ ...suggestion.toObject(), votes: undefined, supportCount });
  res.status(status).render("admin/suggestion-detail", {
    title: "Avaliar sugestão", tab: "suggestions", suggestion, info, supportCount, errors, form,
    goal: SUPPORT_GOAL, responseDays: RESPONSE_DAYS,
  });
};

router.get("/sugestoes/:id", asyncHandler(async (req, res) => {
  if (!isObjectIdString(req.params.id)) return res.redirect("/admin/sugestoes");
  const suggestion = await Suggestion.findById(req.params.id);
  if (!suggestion) return res.redirect("/admin/sugestoes");
  renderSuggestionDetail(res, suggestion);
}));

router.post("/sugestoes/:id/aprovar", asyncHandler(async (req, res) => {
  if (!isObjectIdString(req.params.id)) return res.redirect("/admin/sugestoes");
  const suggestion = await Suggestion.findById(req.params.id);
  if (suggestion && suggestion.moderationStatus !== "approved") {
    const now = new Date();
    await Suggestion.findByIdAndUpdate(req.params.id, {
      moderationStatus: "approved", publishedAt: now, rejectionReason: "",
      $push: { history: { type: "published", at: now } },
    });
    await logModeration(req, "suggestions", `aprovou a sugestão "${excerpt(suggestion.title)}"`);
    await createNotification(
      suggestion.author,
      "suggestion_approved",
      `Sua sugestão "${suggestion.title}" foi aprovada e já está visível no campus!`,
      `/sugestoes/${suggestion._id}`
    );
  }
  res.redirect("/admin/sugestoes");
}));

router.post("/sugestoes/:id/rejeitar", asyncHandler(async (req, res) => {
  if (!isObjectIdString(req.params.id)) return res.redirect("/admin/sugestoes");
  const reason = asString(req.body.reason).trim();
  const suggestion = await Suggestion.findById(req.params.id);
  await Suggestion.findByIdAndUpdate(req.params.id, { moderationStatus: "rejected", rejectionReason: reason });
  if (suggestion) {
    await logModeration(req, "suggestions", `rejeitou a sugestão "${excerpt(suggestion.title)}"${reason ? ` (motivo: ${excerpt(reason, 120)})` : ""}`);
    const reasonText = reason ? ` Motivo: ${reason}` : "";
    await createNotification(
      suggestion.author,
      "suggestion_rejected",
      `Sua sugestão "${suggestion.title}" não foi aprovada.${reasonText}`,
      `/profile?tab=activity`
    );
  }
  res.redirect("/admin/sugestoes");
}));

router.post("/sugestoes/:id/status", asyncHandler(async (req, res) => {
  if (!isObjectIdString(req.params.id)) return res.redirect("/admin/sugestoes");
  const status = asString(req.body.status);
  const responseText = asString(req.body.response).trim();
  const department = asString(req.body.department).trim();
  const expectedRaw = asString(req.body.expectedDate).trim();
  if (!Object.keys(STATUS_LABEL).includes(status)) return res.redirect(`/admin/sugestoes/${req.params.id}`);

  const suggestion = await Suggestion.findById(req.params.id);
  if (!suggestion) return res.redirect("/admin/sugestoes");
  if (suggestion.moderationStatus !== "approved") return res.redirect(`/admin/sugestoes/${req.params.id}`);

  const form = { status, response: responseText, department, expectedDate: expectedRaw };
  const errors = {};
  if (responseText.length > RESPONSE_MAX) errors.response = `A resposta pode ter no máximo ${RESPONSE_MAX} caracteres.`;
  else if (status === "not_implemented" && !responseText) errors.response = "Explique à comunidade por que a sugestão não será implementada.";
  if (department.length > DEPARTMENT_MAX) errors.department = `O setor pode ter no máximo ${DEPARTMENT_MAX} caracteres.`;

  let expectedDate = null;
  if (expectedRaw && status === "planned") {
    expectedDate = /^\d{4}-\d{2}-\d{2}$/.test(expectedRaw) ? new Date(`${expectedRaw}T12:00:00-03:00`) : null;
    if (!expectedDate || Number.isNaN(expectedDate.getTime())) errors.expectedDate = "Informe uma data válida.";
  }
  if (Object.keys(errors).length) return renderSuggestionDetail(res, suggestion, { errors, form, status: 400 });

  const now = new Date();
  const previous = suggestion.officialResponse || {};
  const statusChanged = status !== suggestion.status;
  const responseChanged = responseText !== (previous.text || "");

  suggestion.status = status;
  suggestion.statusReason = status === "not_implemented" ? responseText : "";
  suggestion.expectedDate = expectedDate;
  if (statusChanged) {
    suggestion.statusUpdatedAt = now;
    suggestion.history.push({ type: "status", status, at: now });
  }
  if (!responseText) {
    suggestion.officialResponse = { text: "", department: "", respondedAt: null, respondedByName: "" };
  } else {
    suggestion.officialResponse = {
      text: responseText,
      department,
      respondedAt: responseChanged || !previous.respondedAt ? now : previous.respondedAt,
      respondedByName: responseChanged || !previous.respondedByName ? req.session.user.name : previous.respondedByName,
    };
    if (responseChanged) suggestion.history.push({ type: "response", at: now });
  }
  await suggestion.save();

  if (statusChanged || responseChanged) {
    const label = STATUS_LABEL[status].toLowerCase();
    const title = suggestion.title;
    let authorMessage;
    let supporterMessage;
    let type;
    if (responseText && responseChanged) {
      type = "suggestion_response";
      authorMessage = `A direção respondeu à sua sugestão "${title}" (${label}).`;
      supporterMessage = `A direção respondeu à sugestão "${title}", que você apoia (${label}).`;
    } else {
      type = "suggestion_status";
      authorMessage = `Sua sugestão "${title}" teve o status alterado para "${label}".`;
      supporterMessage = `A sugestão "${title}", que você apoia, agora está "${label}".`;
    }
    await notifySuggestionParticipants(suggestion, { type, authorMessage, supporterMessage });
    const what = [statusChanged ? `alterou o status da sugestão "${excerpt(title)}" para "${label}"` : null,
      responseChanged ? `${statusChanged ? "e " : ""}${responseText ? "publicou resposta da direção na" : "removeu a resposta da direção da"} sugestão${statusChanged ? "" : ` "${excerpt(title)}"`}` : null]
      .filter(Boolean).join(" ");
    await logModeration(req, "suggestions", what);
  }
  res.redirect(`/admin/sugestoes/${req.params.id}`);
}));

router.post("/sugestoes/:id/excluir", asyncHandler(async (req, res) => {
  if (isObjectIdString(req.params.id)) {
    const removed = await Suggestion.findByIdAndDelete(req.params.id);
    if (removed) await logModeration(req, "suggestions", `excluiu a sugestão "${excerpt(removed.title)}" de ${removed.authorName}`);
  }
  res.redirect("/admin/sugestoes");
}));

router.get("/historico", asyncHandler(async (req, res) => {
  const category = ModerationLog.CATEGORIES.includes(asString(req.query.categoria)) ? asString(req.query.categoria) : "all";
  const filter = category === "all" ? {} : { category };

  const { items: logs, total, totalPages, page: safePage } = await paginate({
    page: req.query.page,
    pageSize: PAGE_SIZE,
    count: () => ModerationLog.countDocuments(filter),
    find: (skip, limit) => ModerationLog.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit).lean(),
  });

  res.render("admin/moderation-log", {
    title: "Histórico de moderação", tab: "log", logs, total, category,
    page: safePage, totalPages, baseQuery: category === "all" ? "" : `categoria=${category}`, basePath: "/admin/historico",
  });
}));

const isSelf = (req, user) => String(user._id) === String(req.session.user.id);

router.get("/users", asyncHandler(async (req, res) => {
  const q = asString(req.query.q).trim();
  const filter = q
    ? { $or: [{ name: buildSearchRegex(q) }, { email: buildSearchRegex(q) }] }
    : {};

  const { items: users, total, totalPages, page: safePage } = await paginate({
    page: req.query.page,
    pageSize: PAGE_SIZE,
    count: () => User.countDocuments(filter),
    find: (skip, limit) => User.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit)
      .select("name email role isAdmin status createdAt"),
  });

  const messages = {
    firebase: "Não foi possível excluir a conta no Firebase. Nada foi alterado; tente novamente.",
    self: "Você não pode bloquear nem excluir a própria conta.",
    admin: "Contas de administrador não podem ser bloqueadas. Remova o acesso de administrador antes.",
    lastadmin: "Não é possível remover o último administrador do sistema.",
  };

  res.render("admin/users", {
    title: "Usuários", tab: "users", users, total, query: q,
    notice: messages[asString(req.query.erro)] || null,
    page: safePage, totalPages, baseQuery: q ? `q=${encodeURIComponent(q)}` : "", basePath: "/admin/users",
  });
}));

router.post("/users/:id/toggle-status", asyncHandler(async (req, res) => {
  if (!isObjectIdString(req.params.id)) return res.redirect("/admin/users");
  const user = await User.findById(req.params.id);
  if (user) {
    if (user.status === "ativo") {
      if (isSelf(req, user)) return res.redirect("/admin/users?erro=self");
      if (user.isAdmin) return res.redirect("/admin/users?erro=admin");
    }
    user.status = user.status === "ativo" ? "bloqueado" : "ativo";
    await user.save();
    invalidateUserCache(user._id);
    await logModeration(req, "users", `${user.status === "bloqueado" ? "bloqueou" : "desbloqueou"} o usuário ${user.name}`);
  }
  res.redirect("/admin/users");
}));

router.post("/users/:id/role", asyncHandler(async (req, res) => {
  const validRoles = ["estudante", "professor", "staff"];
  const role = asString(req.body.role);
  if (!isObjectIdString(req.params.id) || !validRoles.includes(role)) return res.redirect("/admin/users");
  const user = await User.findById(req.params.id);
  if (user && !isSelf(req, user)) {
    user.role = role;
    await user.save();
    invalidateUserCache(user._id);
    await logModeration(req, "users", `alterou o perfil de ${user.name} para ${role}`);
  }
  res.redirect("/admin/users");
}));

router.post("/users/:id/toggle-admin", asyncHandler(async (req, res) => {
  if (!isObjectIdString(req.params.id)) return res.redirect("/admin/users");
  const user = await User.findById(req.params.id);
  if (user && !(user.isAdmin && isSelf(req, user))) {
    if (user.isAdmin) {
      const adminCount = await User.countDocuments({ isAdmin: true });
      if (adminCount <= 1) return res.redirect("/admin/users?erro=lastadmin");
    }
    user.isAdmin = !user.isAdmin;
    await user.save();
    invalidateUserCache(user._id);
    await logModeration(req, "users", `${user.isAdmin ? "concedeu" : "removeu"} a permissão de administrador ${user.isAdmin ? "a" : "de"} ${user.name}`);
  }
  res.redirect("/admin/users");
}));

router.post("/users/:id/excluir", asyncHandler(async (req, res) => {
  if (!isObjectIdString(req.params.id)) return res.redirect("/admin/users");
  const user = await User.findById(req.params.id);
  if (!user) return res.redirect("/admin/users");

  if (isSelf(req, user)) return res.redirect("/admin/users?erro=self");

  if (user.isAdmin) {
    const adminCount = await User.countDocuments({ isAdmin: true });
    if (adminCount <= 1) return res.redirect("/admin/users?erro=lastadmin");
  }

  if (user.firebaseUid) {
    try {
      if (!firebase.isAdminConfigured()) {
        throw new Error("FIREBASE_SERVICE_ACCOUNT não está configurada");
      }
      await firebase.deleteUser(user.firebaseUid);
    } catch (err) {
      console.error(`Falha ao excluir ${user.email} no Firebase:`, err.message);
      return res.redirect("/admin/users?erro=firebase");
    }
  }

  const ANONYMOUS_LABEL = "Usuário removido";

  await Promise.all([
    Topic.updateMany({ author: user._id }, { authorName: ANONYMOUS_LABEL }),
    Comment.updateMany({ author: user._id }, { authorName: ANONYMOUS_LABEL }),
    Suggestion.updateMany({ author: user._id }, { authorName: ANONYMOUS_LABEL }),
  ]);

  await Promise.all([
    Notification.deleteMany({ recipient: user._id }),
    TopicFollow.deleteMany({ user: user._id }),
    FlaggedPost.deleteMany({ author: user._id }),
    Suggestion.updateMany({ "votes.user": user._id }, { $pull: { votes: { user: user._id } } }),
  ]);

  await User.findByIdAndDelete(user._id);
  invalidateUserCache(user._id);
  await logModeration(req, "users", `excluiu a conta do usuário ${user.name}`);

  res.redirect("/admin/users");
}));

module.exports = router;
