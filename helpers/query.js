const OBJECT_ID_RE = /^[0-9a-fA-F]{24}$/;

function asString(value) {
  return typeof value === "string" ? value : "";
}

function isObjectIdString(value) {
  return typeof value === "string" && OBJECT_ID_RE.test(value);
}

const MAX_PAGE = 100000;

function parsePage(raw) {
  const n = parseInt(raw, 10);
  return n > 0 ? Math.min(n, MAX_PAGE) : 1;
}

async function paginate({ count, find, page, pageSize }) {
  const requested = parsePage(page);
  const [total, firstItems] = await Promise.all([count(), find((requested - 1) * pageSize, pageSize)]);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  if (requested <= totalPages) {
    return { items: firstItems, total, totalPages, page: requested };
  }
  const items = await find((totalPages - 1) * pageSize, pageSize);
  return { items, total, totalPages, page: totalPages };
}

module.exports = { asString, queryString: asString, isObjectIdString, parsePage, paginate };
