const Suggestion = require("../models/Suggestion");
const Notification = require("../models/Notification");
const User = require("../models/User");
const { excerpt } = require("./moderationLog");

const positiveInt = (value, fallback) => {
  const n = parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

const SUPPORT_GOAL = positiveInt(process.env.SUGGESTION_SUPPORT_GOAL, 20);
const RESPONSE_DAYS = positiveInt(process.env.SUGGESTION_RESPONSE_DAYS, 15);
const DAY_MS = 24 * 60 * 60 * 1000;

const STATUS_TEXT = {
  analysis: "🟡 Em análise",
  planned: "🔵 Planejada",
  implemented: "🟢 Implementada",
  not_implemented: "🔴 Não será implementada",
};
const STATUS_LABEL = {
  analysis: "Em análise",
  planned: "Planejada",
  implemented: "Implementada",
  not_implemented: "Não será implementada",
};

const NO_RESPONSE = { "officialResponse.text": { $in: ["", null] } };

function awaitingQuery(overdueOnly = false) {
  const goalReachedAt = overdueOnly
    ? { $ne: null, $lt: new Date(Date.now() - RESPONSE_DAYS * DAY_MS) }
    : { $ne: null };
  return { moderationStatus: "approved", goalReachedAt, ...NO_RESPONSE };
}

function responseDeadline(goalReachedAt) {
  return goalReachedAt ? new Date(new Date(goalReachedAt).getTime() + RESPONSE_DAYS * DAY_MS) : null;
}

function decorate(s) {
  const count = s.supportCount || 0;
  const hasResponse = !!(s.officialResponse && s.officialResponse.text);
  const awaiting = !!s.goalReachedAt && !hasResponse;
  const deadline = awaiting ? responseDeadline(s.goalReachedAt) : null;
  return {
    ...s,
    hasResponse,
    awaiting,
    deadline,
    overdue: !!deadline && deadline.getTime() < Date.now(),
    goal: SUPPORT_GOAL,
    goalPercent: Math.min(100, Math.round((count / SUPPORT_GOAL) * 100)),
  };
}

const fmtShort = (date) => new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo" }).format(new Date(date));

async function notifySuggestionParticipants(suggestion, { type, authorMessage, supporterMessage }) {
  try {
    const link = `/sugestoes/${suggestion._id}`;
    const seen = new Set([String(suggestion.author)]);
    const docs = [{ recipient: suggestion.author, type, message: authorMessage, link }];
    for (const vote of suggestion.votes || []) {
      const id = String(vote.user);
      if (seen.has(id)) continue;
      seen.add(id);
      docs.push({ recipient: vote.user, type, message: supporterMessage, link });
    }
    await Notification.insertMany(docs, { ordered: false });
  } catch (err) {
    console.error("Erro ao notificar participantes da sugestão:", err);
  }
}

async function notifyGoalReached(suggestion) {
  try {
    const title = excerpt(suggestion.title, 80);
    const deadline = fmtShort(responseDeadline(suggestion.goalReachedAt));
    const docs = [{
      recipient: suggestion.author,
      type: "suggestion_goal",
      message: `Sua sugestão "${title}" atingiu ${SUPPORT_GOAL} apoios! A direção se comprometeu a responder até ${deadline}.`,
      link: `/sugestoes/${suggestion._id}`,
    }];
    const admins = await User.find({ isAdmin: true, status: { $ne: "bloqueado" } }).select("_id").lean();
    for (const admin of admins) {
      docs.push({
        recipient: admin._id,
        type: "admin_suggestion_goal",
        message: `A sugestão "${title}" atingiu ${SUPPORT_GOAL} apoios e aguarda resposta da direção até ${deadline}.`,
        link: `/admin/sugestoes/${suggestion._id}`,
      });
    }
    await Notification.insertMany(docs, { ordered: false });
  } catch (err) {
    console.error("Erro ao notificar meta de apoios:", err);
  }
}

async function markGoalIfReached(suggestionId) {
  try {
    const now = new Date();
    const updated = await Suggestion.findOneAndUpdate(
      {
        _id: suggestionId,
        moderationStatus: "approved",
        goalReachedAt: null,
        [`votes.${SUPPORT_GOAL - 1}`]: { $exists: true },
      },
      {
        $set: { goalReachedAt: now },
        $push: { history: { type: "goal", at: now, note: `${SUPPORT_GOAL} apoios` } },
      },
      { new: true }
    );
    if (updated) await notifyGoalReached(updated);
    return !!updated;
  } catch (err) {
    console.error("Erro ao registrar meta de apoios:", err);
    return false;
  }
}

module.exports = {
  SUPPORT_GOAL, RESPONSE_DAYS, STATUS_TEXT, STATUS_LABEL,
  awaitingQuery, responseDeadline, decorate, fmtShort,
  notifySuggestionParticipants, markGoalIfReached,
};
