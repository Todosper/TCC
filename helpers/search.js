// Escapa caracteres especiais de regex antes de usar um texto digitado pelo
// usuário dentro de um $regex do MongoDB. Sem isso, alguém poderia digitar uma
// expressão regular cara de avaliar (ReDoS) ou com comportamento inesperado.
function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Variações acentuadas de cada letra.
const ACCENT_CLASSES = {
  a: "aáàâãä",
  e: "eéèêë",
  i: "iíìîï",
  o: "oóòôõö",
  u: "uúùûü",
  c: "cç",
};

// Limite do texto buscado (o MongoDB recusa regex muito longo).
const MAX_TERM_LENGTH = 100;

// Remove os acentos de um texto.
function stripAccents(str) {
  return String(str).normalize("NFD").replace(/\p{M}/gu, "");
}

// Monta um filtro "contém" seguro, sem diferenciar maiúsculas nem acentos.
function buildSearchRegex(term) {
  const clean = stripAccents(String(term).trim().slice(0, MAX_TERM_LENGTH));
  let pattern = "";
  for (const ch of clean) {
    const group = ACCENT_CLASSES[ch.toLowerCase()];
    pattern += group ? `[${group}${group.toUpperCase()}]` : escapeRegex(ch);
  }
  return { $regex: pattern, $options: "i" };
}

// Palavras comuns demais para comparar títulos.
const STOPWORDS = new Set([
  "como", "para", "qual", "quais", "quando", "onde", "sobre", "tenho", "posso", "existe",
  "fazer", "isso", "essa", "esse", "esta", "este", "mais", "muito", "pode", "podem",
  "preciso", "gostaria", "alguem", "alguma", "algum", "entre", "desde", "ainda", "apos",
  "depois", "antes", "porque", "seria", "voce", "voces", "nosso", "nossa", "vamos",
  "quero", "queria", "favor", "ajuda", "duvida", "duvidas", "pergunta", "campus", "ifsul",
]);

// Devolve as palavras do texto úteis para achar assuntos parecidos.
function significantWords(text) {
  const words = stripAccents(text).toLowerCase().split(/[^a-z0-9]+/);
  return [...new Set(words.filter((w) => w.length >= 4 && !STOPWORDS.has(w)))];
}

module.exports = { escapeRegex, stripAccents, buildSearchRegex, significantWords };
