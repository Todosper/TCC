const Report = require("../models/Report");
const Suggestion = require("../models/Suggestion");
const { SUPPORT_GOAL } = require("./suggestions");

const REPORT_UNIQUE_KEY = { reporter: 1, topic: 1, comment: 1 };
const NAMESPACE_NOT_FOUND = 26;

const sameKey = (a, b) => JSON.stringify(a) === JSON.stringify(b);

async function removeDuplicateReports() {
  const groups = await Report.aggregate(
    [
      { $sort: { createdAt: 1, _id: 1 } },
      { $group: { _id: { reporter: "$reporter", topic: "$topic", comment: "$comment" }, ids: { $push: "$_id" } } },
      { $match: { "ids.1": { $exists: true } } },
    ],
    { allowDiskUse: true }
  );
  const extra = groups.flatMap((g) => g.ids.slice(1));
  if (extra.length > 0) await Report.deleteMany({ _id: { $in: extra } });
  return extra.length;
}

async function ensureReportUniqueIndex() {
  const collection = Report.collection;

  let indexes = [];
  try {
    indexes = await collection.indexes();
  } catch (err) {
    if (err.code !== NAMESPACE_NOT_FOUND) throw err;
  }

  const current = indexes.find((index) => sameKey(index.key, REPORT_UNIQUE_KEY));
  if (current && current.unique) return;

  const removed = await removeDuplicateReports();
  if (removed > 0) console.log(`${removed} denúncia(s) repetida(s) removida(s) (mantida a mais antiga de cada grupo).`);

  if (current) await collection.dropIndex(current.name);
  await collection.createIndex(REPORT_UNIQUE_KEY, { unique: true });
  console.log("Índice único de denúncias criado.");
}

async function backfillSuggestions() {
  await Suggestion.updateMany(
    { moderationStatus: "approved", "history.0": { $exists: false } },
    [{ $set: { history: [{ type: "published", at: { $ifNull: ["$publishedAt", "$createdAt"] } }] } }],
    { updatePipeline: true }
  );
  await Suggestion.updateMany(
    {
      moderationStatus: "approved",
      goalReachedAt: null,
      $expr: { $gte: [{ $size: { $ifNull: ["$votes", []] } }, SUPPORT_GOAL] },
    },
    [{
      $set: {
        goalReachedAt: "$$NOW",
        history: { $concatArrays: [{ $ifNull: ["$history", []] }, [{ type: "goal", at: "$$NOW", note: `${SUPPORT_GOAL} apoios` }]] },
      },
    }],
    { updatePipeline: true }
  );
}

async function ensureIndexes() {
  try {
    await ensureReportUniqueIndex();
  } catch (err) {
    console.error("Não foi possível garantir o índice único de denúncias:", err.message);
  }
  try {
    await backfillSuggestions();
  } catch (err) {
    console.error("Não foi possível atualizar as sugestões antigas:", err.message);
  }
}

module.exports = { ensureIndexes };
