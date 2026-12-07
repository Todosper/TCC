function wantsJson(req) {
  return req.accepts(["html", "json"]) === "json";
}

module.exports = { wantsJson };
