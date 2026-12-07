const Comment = require("../models/Comment");
const { paginate } = require("./query");

const COMMENTS_PAGE_SIZE = 20;

const LAST_PAGE = Number.MAX_SAFE_INTEGER;

function loadCommentsPage(topicId, page) {
  return paginate({
    page,
    pageSize: COMMENTS_PAGE_SIZE,
    count: () => Comment.countDocuments({ topic: topicId }),
    find: (skip, limit) => Comment.find({ topic: topicId }).sort({ createdAt: 1, _id: 1 }).skip(skip).limit(limit).lean(),
  });
}

async function commentPageNumber(comment) {
  const before = await Comment.countDocuments({
    topic: comment.topic,
    $or: [
      { createdAt: { $lt: comment.createdAt } },
      { createdAt: comment.createdAt, _id: { $lt: comment._id } },
    ],
  });
  return Math.floor(before / COMMENTS_PAGE_SIZE) + 1;
}

async function commentUrl(comment, extraQuery = "") {
  const page = await commentPageNumber(comment);
  const query = [page > 1 ? `page=${page}` : "", extraQuery].filter(Boolean).join("&");
  return `/forum/topico/${comment.topic}${query ? `?${query}` : ""}#comentario-${comment._id}`;
}

module.exports = { COMMENTS_PAGE_SIZE, LAST_PAGE, loadCommentsPage, commentPageNumber, commentUrl };
