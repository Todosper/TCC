const express = require("express");
const mongoose = require("mongoose");
const router = express.Router();
const { requireAuth } = require("../middleware/auth");
const asyncHandler = require("../middleware/asyncHandler");
const Topic = require("../models/Topic");
const Comment = require("../models/Comment");
const Faq = require("../models/Faq");
const FaqCategory = require("../models/FaqCategory");
const User = require("../models/User");
const Suggestion = require("../models/Suggestion");
const Report = require("../models/Report");
const TopicFollow = require("../models/TopicFollow");
const FlaggedPost = require("../models/FlaggedPost");
const { CATEGORIES } = require("../models/categories");
const { createNotification, notifyTopicFollowers, notifyPostHeld } = require("../helpers/notifications");
const { buildSearchRegex, significantWords } = require("../helpers/search");
const { asString, isObjectIdString, paginate, parsePage } = require("../helpers/query");
const { LAST_PAGE, loadCommentsPage, commentUrl } = require("../helpers/commentPages");
const { authorRoleLabel } = require("../helpers/roles");
const { wantsJson } = require("../helpers/http");
const { moderateFields } = require("../helpers/moderation");
const { deleteTopicCascade, deleteCommentCascade } = require("../helpers/forumCleanup");
const { contentLimiter } = require("../middleware/rateLimit");
const { SUPPORT_GOAL, STATUS_LABEL, awaitingQuery, decorate, markGoalIfReached } = require("../helpers/suggestions");

const PAGE_SIZE = 20;
const FAQ_PAGE_SIZE = 10;
const SUGGESTIONS_PAGE_SIZE = 10;

const FORUM_STATUS_FILTERS = ["unanswered", "solved"];

const TOPIC_TITLE_MAX = 120;
const TOPIC_BODY_MAX = 5000;
const REPLY_MIN = 10;
const REPLY_MAX = 3000;
const SUGGESTION_TITLE_MAX = 120;
const SUGGESTION_DESC_MAX = 3000;

const RECENT_MS = 1000 * 60 * 60 * 48;
function isRecent(createdAt) {
  if (!createdAt) return true;
  return Date.now() - new Date(createdAt).getTime() < RECENT_MS;
}

async function getReplyCounts(topicIds) {
  if (topicIds.length === 0) return new Map();
  const rows = await Comment.aggregate([
    { $match: { topic: { $in: topicIds } } },
    { $group: { _id: "$topic", count: { $sum: 1 } } },
  ]);
  return new Map(rows.map((r) => [r._id.toString(), r.count]));
}

const WITHOUT_REPLIES_STAGES = [
  {
    $lookup: {
      from: Comment.collection.name,
      let: { topicId: "$_id" },
      pipeline: [
        { $match: { $expr: { $eq: ["$topic", "$$topicId"] } } },
        { $limit: 1 },
        { $project: { _id: 1 } },
      ],
      as: "firstReply",
    },
  },
  { $match: { firstReply: { $size: 0 } } },
];

async function countTopicsWithoutReplies(filter) {
  const [row] = await Topic.aggregate([{ $match: filter }, ...WITHOUT_REPLIES_STAGES, { $count: "total" }]);
  return row ? row.total : 0;
}

function findTopicsWithoutReplies(filter, sortSpec, skip, limit) {
  return Topic.aggregate([
    { $match: filter },
    ...WITHOUT_REPLIES_STAGES,
    { $sort: sortSpec },
    { $skip: skip },
    { $limit: limit },
    { $project: { title: 1, category: 1, authorName: 1, locked: 1, createdAt: 1, views: 1, solvedComment: 1 } },
  ]);
}

const TOPIC_LIST_FIELDS = "title category authorName locked createdAt views solvedComment";

const notFound = (res) => res.status(404).render("404", { title: "Não encontrado" });

const SHOWCASE_SIZE = 3;

async function loadSuggestionShowcase() {
  const fields = {
    title: 1, status: 1, category: 1, description: 1, officialResponse: 1,
    supportCount: { $size: { $ifNull: ["$votes", []] } },
  };
  const [implementedCount, plannedCount, implemented] = await Promise.all([
    Suggestion.countDocuments({ moderationStatus: "approved", status: "implemented" }),
    Suggestion.countDocuments({ moderationStatus: "approved", status: "planned" }),
    Suggestion.aggregate([
      { $match: { moderationStatus: "approved", status: "implemented" } },
      { $sort: { statusUpdatedAt: -1, publishedAt: -1, _id: -1 } },
      { $limit: SHOWCASE_SIZE },
      { $project: fields },
    ]),
  ]);
  let items = implemented;
  let kind = "implemented";
  if (items.length === 0) {
    kind = "supported";
    items = await Suggestion.aggregate([
      { $match: { moderationStatus: "approved" } },
      { $addFields: { supportCount: { $size: { $ifNull: ["$votes", []] } } } },
      { $sort: { supportCount: -1, publishedAt: -1, _id: -1 } },
      { $limit: SHOWCASE_SIZE },
      { $project: fields },
    ]);
  }
  return { kind, items, implementedCount, plannedCount };
}
router.get("/", asyncHandler(async (req, res) => {
  const recentTopicsPromise = Topic.find()
    .sort({ createdAt: -1 })
    .limit(4)
    .select(TOPIC_LIST_FIELDS)
    .lean()
    .then(async (topics) => {
      const replyCountMap = await getReplyCounts(topics.map((t) => t._id));
      return topics.map((t) => ({
        ...t,
        isRecent: isRecent(t.createdAt),
        replies: replyCountMap.get(t._id.toString()) || 0,
      }));
    });

  const showcasePromise = loadSuggestionShowcase();

  const [recentTopics, faqs, userCount, topicCount, commentCount, faqCount, showcase] = await Promise.all([
    recentTopicsPromise,
    Faq.find().sort({ createdAt: 1, _id: 1 }).select("question").limit(4).lean(),
    User.estimatedDocumentCount(),
    Topic.estimatedDocumentCount(),
    Comment.estimatedDocumentCount(),
    Faq.estimatedDocumentCount(),
    showcasePromise,
  ]);

  res.render("home", {
    title: "Início",
    showcase,
    recentTopics,
    faqs,
    stats: { userCount, topicCount, commentCount, faqCount },
  });
}));

router.get("/forum", asyncHandler(async (req, res) => {
  const q = asString(req.query.q).trim();
  const cat = asString(req.query.cat);
  const sort = asString(req.query.sort);
  const requestedStatus = asString(req.query.filter);
  const statusFilter = FORUM_STATUS_FILTERS.includes(requestedStatus) ? requestedStatus : "";

  const filter = {};
  if (cat) filter.category = cat;
  if (statusFilter === "solved") filter.solvedComment = { $ne: null };
  if (q) filter.$or = [{ title: buildSearchRegex(q) }, { content: buildSearchRegex(q) }];

  const sortSpec = sort === "popular" ? { views: -1, createdAt: -1 } : { createdAt: -1 };

  const { items: topicsRaw, totalPages, page: safePage } = await paginate({
    page: req.query.page,
    pageSize: PAGE_SIZE,
    count: () => (statusFilter === "unanswered" ? countTopicsWithoutReplies(filter) : Topic.countDocuments(filter)),
    find: (skip, limit) => (statusFilter === "unanswered"
      ? findTopicsWithoutReplies(filter, sortSpec, skip, limit)
      : Topic.find(filter).sort(sortSpec).skip(skip).limit(limit).select(TOPIC_LIST_FIELDS).lean()),
  });

  const replyCountMap = await getReplyCounts(topicsRaw.map((t) => t._id));

  const topics = topicsRaw.map((t) => ({
    ...t,
    views: t.views || 0,
    isRecent: isRecent(t.createdAt),
    solved: !!t.solvedComment,
    replyCount: replyCountMap.get(t._id.toString()) || 0,
  }));

  const baseQueryParts = [];
  if (cat) baseQueryParts.push(`cat=${encodeURIComponent(cat)}`);
  if (q) baseQueryParts.push(`q=${encodeURIComponent(q)}`);
  if (sort && sort !== "recent") baseQueryParts.push(`sort=${encodeURIComponent(sort)}`);
  if (statusFilter) baseQueryParts.push(`filter=${statusFilter}`);

  res.render("forum", {
    title: "Fórum de Discussões",
    topics,
    categories: CATEGORIES,
    query: q,
    selCat: cat,
    sort: sort || "recent",
    statusFilter,
    page: safePage,
    totalPages,
    baseQuery: baseQueryParts.join("&"),
    basePath: "/forum",
    removed: req.query.removido === "1",
    analysis: req.query.analise === "1",
  });
}));

router.get("/forum/novo", requireAuth, (req, res) => {
  res.render("create-topic", { title: "Criar Novo Tópico", categories: CATEGORIES, errors: {}, form: {} });
});

function validateTopicFields({ title, category, body }) {
  const errors = {};

  if (!title) errors.title = "Título obrigatório.";
  else if (title.length < 10) errors.title = "O título deve ter ao menos 10 caracteres.";
  else if (title.length > TOPIC_TITLE_MAX) errors.title = `O título pode ter no máximo ${TOPIC_TITLE_MAX} caracteres.`;

  if (!CATEGORIES.some((c) => c.id === category)) errors.category = "Selecione uma categoria.";

  if (body.length < 30) errors.body = "A descrição deve ter ao menos 30 caracteres.";
  else if (body.length > TOPIC_BODY_MAX) errors.body = `A descrição pode ter no máximo ${TOPIC_BODY_MAX} caracteres.`;

  return errors;
}

router.post("/forum/novo", requireAuth, contentLimiter, asyncHandler(async (req, res) => {
  const title = asString(req.body.title).trim();
  const category = asString(req.body.category);
  const body = asString(req.body.body).trim();
  const form = { title, category, body };
  const errors = validateTopicFields(form);

  if (Object.keys(errors).length > 0) {
    return res.status(400).render("create-topic", { title: "Criar Novo Tópico", categories: CATEGORIES, errors, form });
  }

  try {
    const moderated = moderateFields({ title, body });
    if (moderated.blocked) {
      await FlaggedPost.create({
        type: "topic",
        author: req.session.user.id,
        authorName: req.session.user.name,
        title: moderated.values.title,
        category,
        content: moderated.values.body,
        blockedTerms: moderated.blockedTerms,
      });
      await notifyPostHeld({
        kind: "topic",
        authorId: req.session.user.id,
        authorName: req.session.user.name,
        title: moderated.values.title,
        blockedTerms: moderated.blockedTerms,
      });
      return res.redirect("/forum?analise=1");
    }

    const topic = await Topic.create({
      title: moderated.values.title,
      category,
      content: moderated.values.body,
      author: req.session.user.id,
      authorName: req.session.user.name,
      tags: [],
      suspectTerms: moderated.suspectTerms,
    });
    res.redirect(`/forum/topico/${topic._id}?created=1`);
  } catch (err) {
    console.error(err);
    res.status(500).render("create-topic", {
      title: "Criar Novo Tópico",
      categories: CATEGORIES,
      errors: { general: "Não foi possível publicar o tópico. Tente novamente." },
      form,
    });
  }
}));

const SIMILAR_MAX_RESULTS = 3;
const SIMILAR_MAX_WORDS = 8;
const SIMILAR_CANDIDATES = 60;

function sharedWordCount(words, text) {
  const textWords = significantWords(text);
  return words.filter((w) => textWords.some((t) => t.startsWith(w) || w.startsWith(t))).length;
}

router.get("/forum/similares", asyncHandler(async (req, res) => {
  const words = significantWords(asString(req.query.q)).slice(0, SIMILAR_MAX_WORDS);
  if (words.length === 0) return res.json({ results: [] });

  const [topics, faqs] = await Promise.all([
    Topic.find({ $or: words.map((w) => ({ title: buildSearchRegex(w) })) })
      .sort({ createdAt: -1 }).limit(SIMILAR_CANDIDATES).select("title createdAt").lean(),
    Faq.find({ $or: words.map((w) => ({ question: buildSearchRegex(w) })) })
      .sort({ createdAt: -1 }).limit(SIMILAR_CANDIDATES).select("question createdAt").lean(),
  ]);

  const minShared = Math.min(2, words.length);
  const candidates = [
    ...topics.map((t) => ({ type: "topic", title: t.title, url: `/forum/topico/${t._id}`, createdAt: t.createdAt })),
    ...faqs.map((f) => ({ type: "faq", title: f.question, url: `/faq/${f._id}`, createdAt: f.createdAt })),
  ]
    .map((c) => ({ ...c, shared: sharedWordCount(words, c.title) }))
    .filter((c) => c.shared >= minShared)
    .sort((a, b) => b.shared - a.shared || new Date(b.createdAt) - new Date(a.createdAt))
    .slice(0, SIMILAR_MAX_RESULTS);

  res.json({ results: candidates.map(({ type, title, url }) => ({ type, title, url })) });
}));

const BOT_USER_AGENT = /bot|crawl|spider|slurp|preview|facebookexternalhit/i;
const VIEWED_COOKIE = "tv";
const VIEWED_COOKIE_MAX_IDS = 30;
const VIEWED_COOKIE_MAX_AGE_MS = 12 * 60 * 60 * 1000;

async function withCurrentRoles(comments) {
  const ids = [...new Set(comments.map((c) => String(c.author)))];
  if (ids.length === 0) return comments;
  const users = await User.find({ _id: { $in: ids } }).select("role isAdmin").lean();
  const byId = new Map(users.map((u) => [String(u._id), u]));
  return comments.map((c) => {
    const u = byId.get(String(c.author));
    return u ? { ...c, authorRole: authorRoleLabel(u) } : c;
  });
}

const TOPIC_NOTICES = {
  submitted: "Sua resposta foi publicada!",
  reported: "Denúncia enviada. A moderação vai revisar.",
  created: "Tópico publicado!",
  edited: "Alteração salva.",
  removed: "Sua resposta foi excluída.",
  analise: "Sua resposta foi enviada para análise da moderação e será publicada se for aprovada.",
  followed: "Você vai receber uma notificação quando alguém responder a este tópico.",
  unfollowed: "Você deixou de seguir este tópico.",
};

async function renderTopicPage(req, res, topic, { commentsPage, replyError = null, replyText = "", actionError = null, status = 200 } = {}) {
  const me = req.session.user;
  const [loaded, followRow] = await Promise.all([
    commentsPage || loadCommentsPage(topic._id, LAST_PAGE),
    me ? TopicFollow.exists({ user: me.id, topic: topic._id }) : null,
  ]);
  const withRoles = await withCurrentRoles(loaded.items);
  const noticeKey = Object.keys(TOPIC_NOTICES).find((k) => req.query[k] === "1");
  res.status(status).render("topic-detail", {
    title: topic.title,
    topic,
    comments: withRoles,
    totalComments: loaded.total,
    page: loaded.page,
    totalPages: loaded.totalPages,
    baseQuery: "",
    basePath: `/forum/topico/${topic._id}`,
    isFollowing: !!followRow,
    solvedCommentId: topic.solvedComment ? String(topic.solvedComment) : null,
    replyError,
    replyText,
    actionError,
    notice: noticeKey ? TOPIC_NOTICES[noticeKey] : null,
    noticeIsWarning: noticeKey === "analise",
  });
}

router.get("/forum/topico/:id", asyncHandler(async (req, res) => {
  if (!isObjectIdString(req.params.id)) return notFound(res);

  const [topic, commentsPage] = await Promise.all([
    Topic.findById(req.params.id).lean(),
    loadCommentsPage(req.params.id, req.query.page),
  ]);
  if (!topic) return notFound(res);

  const me = req.session.user;
  const isOwner = me && String(topic.author) === String(me.id);
  const seen = asString(req.cookies && req.cookies[VIEWED_COOKIE]).split(",").filter(isObjectIdString);
  const topicId = String(topic._id);
  if (!isOwner && !BOT_USER_AGENT.test(req.get("user-agent") || "") && !seen.includes(topicId)) {
    Topic.updateOne({ _id: topic._id }, { $inc: { views: 1 } }).catch((err) => console.error("Erro ao contar visualização:", err));
    topic.views = (topic.views || 0) + 1;
    res.cookie(VIEWED_COOKIE, [topicId, ...seen].slice(0, VIEWED_COOKIE_MAX_IDS).join(","), {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/forum/topico",
      maxAge: VIEWED_COOKIE_MAX_AGE_MS,
    });
  }

  await renderTopicPage(req, res, topic, { commentsPage });
}));

router.post("/forum/topico/:id/responder", requireAuth, contentLimiter, asyncHandler(async (req, res) => {
  if (!isObjectIdString(req.params.id)) return notFound(res);
  const topic = await Topic.findById(req.params.id).lean();
  if (!topic) return notFound(res);

  const rawText = asString(req.body.text);
  const text = rawText.trim();

  if (topic.locked) {
    return renderTopicPage(req, res, topic, { replyError: "Este tópico foi encerrado e não aceita novas respostas.", replyText: rawText, status: 403 });
  }
  if (text.length < REPLY_MIN) {
    return renderTopicPage(req, res, topic, { replyError: `A resposta deve ter ao menos ${REPLY_MIN} caracteres.`, replyText: rawText, status: 400 });
  }
  if (text.length > REPLY_MAX) {
    return renderTopicPage(req, res, topic, { replyError: `A resposta pode ter no máximo ${REPLY_MAX} caracteres.`, replyText: rawText, status: 400 });
  }

  const moderated = moderateFields({ text });
  if (moderated.blocked) {
    await FlaggedPost.create({
      type: "comment",
      author: req.session.user.id,
      authorName: req.session.user.name,
      authorRole: authorRoleLabel(req.session.user),
      topic: topic._id,
      content: moderated.values.text,
      blockedTerms: moderated.blockedTerms,
    });
    await notifyPostHeld({
      kind: "comment",
      authorId: req.session.user.id,
      authorName: req.session.user.name,
      title: topic.title,
      topicId: topic._id,
      blockedTerms: moderated.blockedTerms,
    });
    return res.redirect(`/forum/topico/${topic._id}?analise=1`);
  }

  const comment = await Comment.create({
    topic: topic._id,
    author: req.session.user.id,
    authorName: req.session.user.name,
    authorRole: authorRoleLabel(req.session.user),
    text: moderated.values.text,
    suspectTerms: moderated.suspectTerms,
  });

  if (String(topic.author) !== String(req.session.user.id)) {
    createNotification(
      topic.author,
      "forum_reply",
      `${req.session.user.name} respondeu ao seu tópico "${topic.title}"`,
      `/forum/topico/${topic._id}`
    );
  }
  notifyTopicFollowers(topic, req.session.user.id, req.session.user.name);

  res.redirect(await commentUrl(comment, "submitted=1"));
}));

router.post("/forum/topico/:id/solucao", requireAuth, asyncHandler(async (req, res) => {
  const commentId = asString(req.body.commentId);
  if (!isObjectIdString(req.params.id) || !isObjectIdString(commentId)) return notFound(res);

  const topic = await Topic.findById(req.params.id);
  if (!topic) return notFound(res);

  const me = req.session.user;
  const canMark = String(topic.author) === String(me.id) || me.isAdmin;
  if (!canMark) return res.status(403).render("403", { title: "Acesso negado" });

  const comment = await Comment.findOne({ _id: commentId, topic: topic._id }).lean();
  if (!comment) return notFound(res);

  if (topic.solvedComment && String(topic.solvedComment) === commentId) {
    topic.solvedComment = null;
  } else {
    topic.solvedComment = comment._id;
    if (String(comment.author) !== String(me.id)) {
      createNotification(
        comment.author,
        "forum_solution",
        `Sua resposta no tópico "${topic.title}" foi marcada como solução`,
        `/forum/topico/${topic._id}`
      );
    }
  }
  await topic.save();
  res.redirect(await commentUrl(comment));
}));

router.post("/forum/topico/:id/seguir", requireAuth, asyncHandler(async (req, res) => {
  if (!isObjectIdString(req.params.id)) return notFound(res);
  const topic = await Topic.findById(req.params.id).select("author").lean();
  if (!topic) return notFound(res);

  const page = parsePage(asString(req.body.page));
  const back = `/forum/topico/${topic._id}`;
  const goBack = (notice) => res.redirect(`${back}?${page > 1 ? `page=${page}&` : ""}${notice}=1`);

  if (String(topic.author) === String(req.session.user.id)) return res.redirect(back);

  const key = { user: req.session.user.id, topic: topic._id };
  const removed = await TopicFollow.deleteOne(key);
  if (removed.deletedCount > 0) return goBack("unfollowed");

  try {
    await TopicFollow.updateOne(key, { $setOnInsert: key }, { upsert: true });
  } catch (err) {
    if (!err || err.code !== 11000) throw err;
  }
  goBack("followed");
}));

const EDIT_BLOCKED_MESSAGE = "O texto contém termos que não são permitidos no fórum. Revise e tente novamente.";
const EDIT_LOCKED_VIEW = {
  title: "Tópico encerrado",
  heading: "Tópico encerrado",
  message: "Este tópico foi encerrado pela moderação e não aceita mais alterações.",
};

async function findEditableTopic(req, res) {
  if (!isObjectIdString(req.params.id)) { notFound(res); return null; }
  const topic = await Topic.findById(req.params.id).lean();
  if (!topic) { notFound(res); return null; }
  if (String(topic.author) !== String(req.session.user.id)) {
    res.status(403).render("403", { title: "Acesso negado" });
    return null;
  }
  if (topic.locked) { res.status(403).render("403", EDIT_LOCKED_VIEW); return null; }
  return topic;
}

async function findEditableComment(req, res) {
  if (!isObjectIdString(req.params.id)) { notFound(res); return null; }
  const comment = await Comment.findById(req.params.id).lean();
  if (!comment) { notFound(res); return null; }
  if (String(comment.author) !== String(req.session.user.id)) {
    res.status(403).render("403", { title: "Acesso negado" });
    return null;
  }
  const topic = await Topic.findById(comment.topic).select("title locked").lean();
  if (!topic) { notFound(res); return null; }
  if (topic.locked) { res.status(403).render("403", EDIT_LOCKED_VIEW); return null; }
  return { comment, topic };
}

router.get("/forum/topico/:id/editar", requireAuth, asyncHandler(async (req, res) => {
  const topic = await findEditableTopic(req, res);
  if (!topic) return;
  res.render("create-topic", {
    title: "Editar Tópico", categories: CATEGORIES, errors: {}, editTopicId: topic._id,
    form: { title: topic.title, category: topic.category, body: topic.content },
  });
}));

router.post("/forum/topico/:id/editar", requireAuth, contentLimiter, asyncHandler(async (req, res) => {
  const topic = await findEditableTopic(req, res);
  if (!topic) return;

  const title = asString(req.body.title).trim();
  const category = asString(req.body.category);
  const body = asString(req.body.body).trim();
  const form = { title, category, body };
  const showErrors = (errors) => res.status(400).render("create-topic", {
    title: "Editar Tópico", categories: CATEGORIES, errors, form, editTopicId: topic._id,
  });

  const errors = validateTopicFields(form);
  if (Object.keys(errors).length > 0) return showErrors(errors);

  const moderated = moderateFields({ title, body });
  if (moderated.blocked) return showErrors({ general: EDIT_BLOCKED_MESSAGE });

  const changed = moderated.values.title !== topic.title
    || category !== topic.category
    || moderated.values.body !== topic.content;
  if (changed) {
    await Topic.updateOne({ _id: topic._id }, {
      $set: {
        title: moderated.values.title,
        category,
        content: moderated.values.body,
        suspectTerms: moderated.suspectTerms,
        editedAt: new Date(),
      },
    }, { runValidators: true });
  }
  res.redirect(`/forum/topico/${topic._id}${changed ? "?edited=1" : ""}`);
}));

router.get("/forum/comentario/:id/editar", requireAuth, asyncHandler(async (req, res) => {
  const found = await findEditableComment(req, res);
  if (!found) return;
  res.render("edit-comment", {
    title: "Editar resposta", errors: {}, text: found.comment.text,
    commentId: found.comment._id, topicTitle: found.topic.title, backUrl: await commentUrl(found.comment),
  });
}));

router.post("/forum/comentario/:id/editar", requireAuth, contentLimiter, asyncHandler(async (req, res) => {
  const found = await findEditableComment(req, res);
  if (!found) return;
  const { comment, topic } = found;

  const rawText = asString(req.body.text);
  const text = rawText.trim();
  const backUrl = await commentUrl(comment);
  const showError = (message) => res.status(400).render("edit-comment", {
    title: "Editar resposta", errors: { text: message }, text: rawText,
    commentId: comment._id, topicTitle: topic.title, backUrl,
  });

  if (text.length < REPLY_MIN) return showError(`A resposta deve ter ao menos ${REPLY_MIN} caracteres.`);
  if (text.length > REPLY_MAX) return showError(`A resposta pode ter no máximo ${REPLY_MAX} caracteres.`);

  const moderated = moderateFields({ text });
  if (moderated.blocked) return showError(EDIT_BLOCKED_MESSAGE);

  const changed = moderated.values.text !== comment.text;
  if (changed) {
    await Comment.updateOne({ _id: comment._id }, {
      $set: { text: moderated.values.text, suspectTerms: moderated.suspectTerms, editedAt: new Date() },
    }, { runValidators: true });
  }
  res.redirect(changed ? await commentUrl(comment, "edited=1") : backUrl);
}));

router.post("/forum/comentario/:id/excluir", requireAuth, asyncHandler(async (req, res) => {
  if (!isObjectIdString(req.params.id)) return notFound(res);
  const comment = await Comment.findById(req.params.id).lean();
  if (!comment) return notFound(res);
  if (String(comment.author) !== String(req.session.user.id)) {
    return res.status(403).render("403", { title: "Acesso negado" });
  }

  await deleteCommentCascade(comment);
  res.redirect(`/forum/topico/${comment.topic}?removed=1`);
}));

router.post("/forum/topico/:id/excluir", requireAuth, asyncHandler(async (req, res) => {
  if (!isObjectIdString(req.params.id)) return notFound(res);
  const topic = await Topic.findById(req.params.id).lean();
  if (!topic) return notFound(res);
  if (String(topic.author) !== String(req.session.user.id)) {
    return res.status(403).render("403", { title: "Acesso negado" });
  }

  const repliesFromOthers = await Comment.countDocuments({ topic: topic._id, author: { $ne: topic.author } });
  if (repliesFromOthers > 0) {
    return renderTopicPage(req, res, topic, {
      actionError: "Este tópico já recebeu respostas de outras pessoas. Para removê-lo, use “Denunciar” ou procure a moderação.",
      status: 409,
    });
  }

  await deleteTopicCascade(topic._id);
  res.redirect("/forum?removido=1");
}));

const REPORT_REASONS = ["spam", "offensive", "personal_info", "off_topic", "other"];

router.post("/forum/topico/:id/denunciar", requireAuth, contentLimiter, asyncHandler(async (req, res) => {
  if (!isObjectIdString(req.params.id)) return notFound(res);
  const topic = await Topic.findById(req.params.id).lean();
  if (!topic) return notFound(res);

  const reason = asString(req.body.reason);
  const details = asString(req.body.details);
  const commentId = asString(req.body.commentId);
  const back = `/forum/topico/${topic._id}`;

  if (!REPORT_REASONS.includes(reason)) return res.redirect(back);

  let comment = null;
  if (commentId) {
    if (!isObjectIdString(commentId)) return res.redirect(back);
    comment = await Comment.findOne({ _id: commentId, topic: topic._id }).lean();
    if (!comment) return res.redirect(back);
  }

  const alreadyReported = await Report.findOne({
    reporter: req.session.user.id,
    topic: topic._id,
    comment: comment ? comment._id : null,
  }).lean();
  if (!alreadyReported) {
    try {
      await Report.create({
        targetType: comment ? "comment" : "topic",
        topic: topic._id,
        comment: comment ? comment._id : null,
        reporter: req.session.user.id,
        reason,
        details: details.trim().slice(0, 500),
      });
    } catch (err) {
      if (err && err.code !== 11000) throw err;
    }
  }

  res.redirect(comment ? await commentUrl(comment, "reported=1") : `${back}?reported=1`);
}));

router.get("/faq", asyncHandler(async (req, res) => {
  const q = asString(req.query.q).trim();
  const cat = isObjectIdString(req.query.cat) ? req.query.cat : "";

  const filter = {};
  if (cat) filter.category = cat;
  if (q) {
    filter.$or = [{ question: buildSearchRegex(q) }, { answer: buildSearchRegex(q) }];
  }

  const [categories, faqPage, countRows] = await Promise.all([
    FaqCategory.find().lean(),
    paginate({
      page: req.query.page,
      pageSize: FAQ_PAGE_SIZE,
      count: () => Faq.countDocuments(filter),
      find: (skip, limit) => Faq.find(filter).sort({ createdAt: 1, _id: 1 }).skip(skip).limit(limit).select("question answer details").lean(),
    }),
    Faq.aggregate([{ $group: { _id: "$category", n: { $sum: 1 } } }]),
  ]);

  const faqs = faqPage.items.map(({ details, ...faq }) => ({ ...faq, hasDetails: !!details }));

  const baseQueryParts = [];
  if (cat) baseQueryParts.push(`cat=${encodeURIComponent(cat)}`);
  if (q) baseQueryParts.push(`q=${encodeURIComponent(q)}`);

  const counts = {};
  countRows.forEach((row) => {
    if (row._id) counts[row._id.toString()] = row.n;
  });

  res.render("faq", {
    title: "FAQ", faqs, categories, counts, query: q, selCat: cat,
    page: faqPage.page, totalPages: faqPage.totalPages, baseQuery: baseQueryParts.join("&"), basePath: "/faq",
  });
}));

router.get("/faq/:id", asyncHandler(async (req, res) => {
  if (!isObjectIdString(req.params.id)) return notFound(res);
  const faq = await Faq.findById(req.params.id).populate("category", "name").lean();
  if (!faq) return notFound(res);
  if (!faq.details) {
    const before = await Faq.countDocuments({
      $or: [{ createdAt: { $lt: faq.createdAt } }, { createdAt: faq.createdAt, _id: { $lt: faq._id } }],
    });
    const page = Math.floor(before / FAQ_PAGE_SIZE) + 1;
    return res.redirect(`/faq${page > 1 ? `?page=${page}` : ""}#faq-${faq._id}`);
  }

  res.render("faq-detail", { title: faq.question, faq });
}));

const SUGGESTION_STATUSES = ["analysis", "planned", "implemented", "not_implemented"];
const SUGGESTION_STATUS_FILTERS = [...SUGGESTION_STATUSES, "awaiting"];
const SUGGESTION_SEARCH_MAX = 80;
const SUGGESTION_ORIGIN_EXCERPT = 1500;

function parseSuggestionView(source) {
  const status = asString(source.status);
  const category = asString(source.category);
  return {
    sort: asString(source.sort) === "supported" ? "supported" : "recent",
    status: SUGGESTION_STATUS_FILTERS.includes(status) ? status : "",
    category: CATEGORIES.some((c) => c.id === category) ? category : "",
    q: asString(source.q).trim().slice(0, SUGGESTION_SEARCH_MAX),
  };
}

function suggestionViewQuery({ sort, status, category, q }) {
  const parts = [];
  if (sort !== "recent") parts.push(`sort=${sort}`);
  if (status) parts.push(`status=${status}`);
  if (category) parts.push(`category=${category}`);
  if (q) parts.push(`q=${encodeURIComponent(q)}`);
  return parts;
}

function suggestionMatch({ status, category, q }) {
  const match = { moderationStatus: "approved" };
  if (status === "awaiting") Object.assign(match, awaitingQuery());
  else if (status) match.status = status;
  if (category) match.category = category;
  if (q) match.$or = [{ title: buildSearchRegex(q) }, { description: buildSearchRegex(q) }];
  return match;
}

function suggestionProject(userObjectId, extra = {}) {
  return {
    $project: {
      title: 1,
      description: 1,
      status: 1,
      statusReason: 1,
      category: 1,
      sourceTopic: 1,
      isAnonymous: 1,
      authorName: 1,
      publishedAt: 1,
      createdAt: 1,
      goalReachedAt: 1,
      officialResponse: 1,
      expectedDate: 1,
      supportCount: { $size: { $ifNull: ["$votes", []] } },
      hasSupported: userObjectId
        ? { $in: [userObjectId, { $ifNull: ["$votes.user", []] }] }
        : { $literal: false },
      ...extra,
    },
  };
}

function currentUserObjectId(req) {
  const id = req.session.user ? String(req.session.user.id) : null;
  return isObjectIdString(id) ? new mongoose.Types.ObjectId(id) : null;
}

router.get("/sugestoes", asyncHandler(async (req, res) => {
  const userObjectId = currentUserObjectId(req);
  const view = parseSuggestionView(req.query);
  const { sort, status, category, q } = view;
  const match = suggestionMatch(view);

  const sortStages = sort === "supported"
    ? [
      { $addFields: { supportCount: { $size: { $ifNull: ["$votes", []] } } } },
      { $sort: { supportCount: -1, publishedAt: -1, createdAt: -1, _id: -1 } },
    ]
    : [{ $sort: { publishedAt: -1, createdAt: -1, _id: -1 } }];

  const { items, totalPages, page } = await paginate({
    page: req.query.page,
    pageSize: SUGGESTIONS_PAGE_SIZE,
    count: () => Suggestion.countDocuments(match),
    find: (skip, limit) => Suggestion.aggregate([
      { $match: match },
      ...sortStages,
      { $skip: skip },
      { $limit: limit },
      suggestionProject(userObjectId),
    ]),
  });

  const hasFilters = !!(status || category || q);
  res.render("suggestions", {
    title: "Sugestões para o Campus",
    suggestions: items.map(decorateSuggestion),
    submitted: req.query.enviada === "1",
    sort, status, category, q, hasFilters, categories: CATEGORIES,
    page, totalPages, baseQuery: suggestionViewQuery(view).join("&"), basePath: "/sugestoes",
  });
}));

const decorateSuggestion = (s) => decorate(s);

router.get("/sugestoes/similares", asyncHandler(async (req, res) => {
  const words = significantWords(asString(req.query.q)).slice(0, SIMILAR_MAX_WORDS);
  if (words.length === 0) return res.json({ results: [] });

  const rows = await Suggestion.aggregate([
    { $match: { moderationStatus: "approved", $or: words.map((w) => ({ title: buildSearchRegex(w) })) } },
    { $sort: { createdAt: -1 } },
    { $limit: SIMILAR_CANDIDATES },
    { $project: { title: 1, status: 1, supportCount: { $size: { $ifNull: ["$votes", []] } } } },
  ]);

  const minShared = Math.min(2, words.length);
  const results = rows
    .map((r) => ({ ...r, shared: sharedWordCount(words, r.title) }))
    .filter((r) => r.shared >= minShared)
    .sort((a, b) => b.shared - a.shared || b.supportCount - a.supportCount)
    .slice(0, SIMILAR_MAX_RESULTS)
    .map((r) => ({
      title: r.title,
      url: `/sugestoes/${r._id}`,
      count: r.supportCount,
      status: STATUS_LABEL[r.status] || "",
    }));
  res.json({ results });
}));

async function loadSourceTopic(req, id) {
  if (!isObjectIdString(asString(id))) return null;
  const topic = await Topic.findById(asString(id)).select("title content category author").lean();
  if (!topic) return null;
  const isAdmin = !!(req.res && req.res.locals.isAdmin);
  if (String(topic.author) !== String(req.session.user.id) && !isAdmin) return null;
  return topic;
}

const newSuggestionPage = (res, { errors = {}, form = {}, sourceTopic = null, status = 200 }) =>
  res.status(status).render("create-suggestion", {
    title: "Enviar sugestão", errors, form,
    sourceTopic: sourceTopic ? { _id: sourceTopic._id, title: sourceTopic.title } : null,
    categories: CATEGORIES,
  });

router.get("/sugestoes/nova", requireAuth, asyncHandler(async (req, res) => {
  const sourceTopic = await loadSourceTopic(req, req.query.topico);
  const form = {};
  if (sourceTopic) {
    const content = String(sourceTopic.content || "").trim();
    const excerptText = content.length > SUGGESTION_ORIGIN_EXCERPT ? `${content.slice(0, SUGGESTION_ORIGIN_EXCERPT).trim()}…` : content;
    form.title = sourceTopic.title.slice(0, SUGGESTION_TITLE_MAX);
    form.description = `Esta sugestão nasceu de uma discussão no Fórum.\n\n${excerptText}`.slice(0, SUGGESTION_DESC_MAX);
    form.category = sourceTopic.category;
  }
  newSuggestionPage(res, { form, sourceTopic });
}));

router.post("/sugestoes/nova", requireAuth, contentLimiter, asyncHandler(async (req, res) => {
  const title = asString(req.body.title).trim();
  const description = asString(req.body.description).trim();
  const identity = asString(req.body.identity);
  const category = asString(req.body.category);
  const form = { title, description, identity, category };
  const errors = {};
  const sourceTopic = await loadSourceTopic(req, req.body.sourceTopic);

  if (!title) errors.title = "Título obrigatório.";
  else if (title.length < 10) errors.title = "O título deve ter ao menos 10 caracteres.";
  else if (title.length > SUGGESTION_TITLE_MAX) errors.title = `O título pode ter no máximo ${SUGGESTION_TITLE_MAX} caracteres.`;

  if (!description) errors.description = "Descrição obrigatória.";
  else if (description.length < 30) errors.description = "A descrição deve ter ao menos 30 caracteres.";
  else if (description.length > SUGGESTION_DESC_MAX) errors.description = `A descrição pode ter no máximo ${SUGGESTION_DESC_MAX} caracteres.`;

  if (!CATEGORIES.some((c) => c.id === category)) errors.category = "Escolha uma categoria.";

  if (identity !== "named" && identity !== "anonymous") errors.identity = "Selecione como deseja publicar.";

  if (Object.keys(errors).length) {
    return newSuggestionPage(res, { errors, form, sourceTopic, status: 400 });
  }

  try {
    const moderated = moderateFields({ title, description });
    await Suggestion.create({
      title: moderated.values.title,
      description: moderated.values.description,
      category,
      sourceTopic: sourceTopic ? sourceTopic._id : null,
      author: req.session.user.id,
      authorName: req.session.user.name,
      isAnonymous: identity === "anonymous",
      flaggedTerms: moderated.blockedTerms,
      suspectTerms: moderated.suspectTerms,
    });
    res.redirect("/sugestoes?enviada=1");
  } catch (err) {
    console.error(err);
    newSuggestionPage(res, {
      errors: { general: "Não foi possível enviar sua sugestão. Tente novamente." },
      form, sourceTopic, status: 500,
    });
  }
}));

router.get("/sugestoes/:id", asyncHandler(async (req, res) => {
  if (!isObjectIdString(req.params.id)) return notFound(res);
  const [row] = await Suggestion.aggregate([
    { $match: { _id: new mongoose.Types.ObjectId(req.params.id), moderationStatus: "approved" } },
    suggestionProject(currentUserObjectId(req), { history: 1 }),
  ]);
  if (!row) return notFound(res);

  const suggestion = decorateSuggestion(row);
  const sourceTopic = suggestion.sourceTopic
    ? await Topic.findById(suggestion.sourceTopic).select("title").lean()
    : null;

  const timeline = [
    { type: "created", at: suggestion.createdAt },
    ...(suggestion.history || []).map((h) => ({ ...h })),
  ].sort((a, b) => new Date(a.at) - new Date(b.at));

  res.render("suggestion", {
    title: suggestion.title,
    suggestion, sourceTopic, timeline, categories: CATEGORIES,
  });
}));

router.post("/sugestoes/:id/apoio", requireAuth, asyncHandler(async (req, res) => {
  if (!isObjectIdString(req.params.id)) return notFound(res);

  const id = new mongoose.Types.ObjectId(req.params.id);
  const userId = new mongoose.Types.ObjectId(req.session.user.id);
  const base = { _id: id, moderationStatus: "approved" };

  let supported = false;
  const removed = await Suggestion.updateOne(
    { ...base, "votes.user": userId },
    { $pull: { votes: { user: userId } } }
  );
  if (removed.matchedCount === 0) {
    const now = new Date();
    const added = await Suggestion.updateOne(
      { ...base, "votes.user": { $ne: userId } },
      { $push: { votes: { user: userId, createdAt: now, updatedAt: now } } }
    );
    if (added.matchedCount === 0) {
      if (wantsJson(req)) return res.status(404).json({ error: "Sugestão não encontrada." });
      return notFound(res);
    }
    supported = true;
    await markGoalIfReached(id);
  }

  if (wantsJson(req)) {
    const [row] = await Suggestion.aggregate([
      { $match: { _id: id } },
      { $project: { count: { $size: { $ifNull: ["$votes", []] } }, goalReachedAt: 1, hasResponse: { $gt: [{ $strLenCP: { $ifNull: ["$officialResponse.text", ""] } }, 0] } } },
    ]);
    return res.json({
      supported,
      count: row ? row.count : 0,
      goal: SUPPORT_GOAL,
      goalReached: !!(row && row.goalReachedAt),
      hasResponse: !!(row && row.hasResponse),
    });
  }
  if (asString(req.body.back) === "detail") return res.redirect(`/sugestoes/${id}`);
  const page = parsePage(asString(req.body.page));
  const backParts = suggestionViewQuery(parseSuggestionView(req.body));
  if (page > 1) backParts.push(`page=${page}`);
  res.redirect(`/sugestoes${backParts.length ? `?${backParts.join("&")}` : ""}#sug-${id}`);
}));

module.exports = router;
