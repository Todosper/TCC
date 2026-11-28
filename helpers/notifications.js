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

// Quando a moderação automática retém um tópico ou uma resposta, avisa o autor
// (para ele saber que o texto não sumiu) e todos os administradores ativos
// (para analisarem). O administrador que é o próprio autor não recebe o aviso
// de análise, pois já sabe do que se trata.
//   kind: "topic" | "comment"
//   title: título do tópico retido, ou do tópico em que a resposta seria publicada
async function notifyPostHeld({ kind, authorId, authorName, title, topicId }) {
  try {
    const isTopic = kind === "topic";
    const shortTitle = excerpt(title, 80);

    const authorMessage = isTopic
      ? `Seu tópico "${shortTitle}" não foi publicado porque contém termos não permitidos. Ele foi enviado para análise da moderação e será publicado se for aprovado.`
      : `Sua resposta no tópico "${shortTitle}" não foi publicada porque contém termos não permitidos. Ela foi enviada para análise da moderação e será publicada se for aprovada.`;
    const authorLink = isTopic || !topicId ? "/forum" : `/forum/topico/${topicId}`;

    const adminMessage = isTopic
      ? `${authorName} criou um tópico retido pela moderação automática: "${shortTitle}".`
      : `${authorName} enviou uma resposta retida pela moderação automática no tópico "${shortTitle}".`;

    const admins = await User.find({ isAdmin: true, status: { $ne: "bloqueado" } }).select("_id").lean();
    const docs = [{ recipient: authorId, type: "post_held", message: authorMessage, link: authorLink }];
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
