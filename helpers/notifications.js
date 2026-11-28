const mongoose = require("mongoose");
const Notification = require("../models/Notification");
const TopicFollow = require("../models/TopicFollow");
const User = require("../models/User");
const { excerpt } = require("./moderationLog");

async function createNotification(recipientId, type, message, link) {
  try {
    await Notification.create({ recipient: recipientId, type, message, link });
  } catch (err) {
    console.error("Erro ao criar notificação:", err);
  }
}

// Avisa quem segue o tópico que alguém respondeu. Não avisa quem respondeu nem
// o autor do tópico (ele já recebe o aviso próprio de resposta).
async function notifyTopicFollowers(topic, replierId, replierName) {
  try {
    const follows = await TopicFollow.find({ topic: topic._id }).select("user").lean();
    const skip = new Set([String(replierId), String(topic.author)]);
    const docs = follows
      .filter((f) => !skip.has(String(f.user)))
      .map((f) => ({
        recipient: f.user,
        type: "forum_reply",
        message: `${replierName} respondeu ao tópico "${topic.title}" que você segue`,
        link: `/forum/topico/${topic._id}`,
      }));
    if (docs.length > 0) await Notification.insertMany(docs, { ordered: false });
  } catch (err) {
    console.error("Erro ao notificar seguidores do tópico:", err);
  }
}

// Frase do motivo: por conter a palavra ou expressão "x", que não é permitida no
// site / por conter as palavras ou expressões "x" e "y", que não são permitidas...
function describeReason(terms) {
  if (terms.length === 0) return "por conter termos não permitidos";
  const quoted = terms.map((t) => `"${t}"`);
  if (quoted.length === 1) return `por conter a palavra ou expressão ${quoted[0]}, que não é permitida no site`;
  const list = `${quoted.slice(0, -1).join(", ")} e ${quoted[quoted.length - 1]}`;
  return `por conter as palavras ou expressões ${list}, que não são permitidas no site`;
}

// Quando a moderação automática retém um tópico ou uma resposta, avisa o autor
// (para ele saber que o texto não sumiu e por quê) e todos os administradores
// ativos (para analisarem). O administrador que é o próprio autor não recebe o
// aviso de análise, pois já sabe do que se trata.
//   kind: "topic" | "comment"
//   title: título do tópico retido, ou do tópico em que a resposta seria publicada
//   blockedTerms: termos proibidos encontrados no texto
// O sino mostra uma frase curta; a explicação completa, com o motivo, fica na
// tela de notificações.
async function notifyPostHeld({ kind, authorId, authorName, title, topicId, blockedTerms = [] }) {
  try {
    const isTopic = kind === "topic";
    const shortTitle = excerpt(title, 80);

    const reason = describeReason(blockedTerms);

    const authorMessage = isTopic
      ? "Seu tópico foi enviado para análise. Saiba mais"
      : "Sua resposta foi enviada para análise. Saiba mais";
    const authorDetails = isTopic
      ? `Seu tópico "${shortTitle}" foi enviado para análise da moderação ${reason}. Ele será publicado se for aprovado.`
      : `Sua resposta no tópico "${shortTitle}" foi enviada para análise da moderação ${reason}. Ela será publicada se for aprovada.`;

    const adminMessage = isTopic
      ? `${authorName} criou um tópico retido pela moderação automática: "${shortTitle}".`
      : `${authorName} enviou uma resposta retida pela moderação automática no tópico "${shortTitle}".`;

    // O id é definido antes para o sino poder apontar direto para esta notificação.
    const authorNotificationId = new mongoose.Types.ObjectId();
    const docs = [{
      _id: authorNotificationId,
      recipient: authorId,
      type: "post_held",
      message: authorMessage,
      details: authorDetails,
      link: `/notificacoes#notificacao-${authorNotificationId}`,
    }];

    const admins = await User.find({ isAdmin: true, status: { $ne: "bloqueado" } }).select("_id").lean();
    for (const admin of admins) {
      if (String(admin._id) === String(authorId)) continue;
      docs.push({ recipient: admin._id, type: "admin_post_held", message: adminMessage, link: "/admin/retidos" });
    }
    await Notification.insertMany(docs, { ordered: false });
  } catch (err) {
    console.error("Erro ao notificar postagem retida:", err);
  }
}

// Como cada tipo aparece na tela de notificações: rótulo, ícone (config/icons.js)
// e cor do selo (classes badge-* de main.css).
const NOTIFICATION_TYPES = {
  forum_reply: { label: "Fórum", icon: "messageSquare", tone: "blue" },
  forum_solution: { label: "Solução", icon: "checkCircle2", tone: "emerald" },
  suggestion_approved: { label: "Sugestão aprovada", icon: "lightbulb", tone: "emerald" },
  suggestion_rejected: { label: "Sugestão não aprovada", icon: "lightbulb", tone: "red" },
  suggestion_status: { label: "Sugestão", icon: "lightbulb", tone: "blue" },
  post_approved: { label: "Publicação aprovada", icon: "checkCircle2", tone: "emerald" },
  post_rejected: { label: "Publicação não aprovada", icon: "alertCircle", tone: "red" },
  post_held: { label: "Em análise", icon: "shield", tone: "amber" },
  admin_post_held: { label: "Para analisar", icon: "shield", tone: "amber" },
};

module.exports = { createNotification, notifyTopicFollowers, notifyPostHeld, NOTIFICATION_TYPES };
