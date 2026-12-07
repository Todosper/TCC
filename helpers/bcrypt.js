let impl = null;
let implementation = "bcryptjs";

try {
  impl = require("bcrypt");
  implementation = "bcrypt";
} catch (err) {
  const notInstalled = err && err.code === "MODULE_NOT_FOUND" && /['"]bcrypt['"]/.test(err.message || "");
  if (!notInstalled) console.warn("bcrypt nativo não pôde ser carregado; usando bcryptjs:", err && err.message);
  impl = require("bcryptjs");
}

console.log(`Senhas: usando ${implementation === "bcrypt" ? "bcrypt (nativo)" : "bcryptjs (JavaScript)"}.`);

module.exports = {
  implementation,
  genSalt: (rounds) => impl.genSalt(rounds),
  hash: (data, salt) => impl.hash(data, salt),
  compare: (data, hash) => impl.compare(data, hash),
};
