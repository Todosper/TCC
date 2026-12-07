// Converte texto do FAQ em HTML seguro com links.
// Aceita [texto](https://site) e URLs soltas (http/https). Todo o resto é escapado.
const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ESC[c]);

const TOKEN = /\[([^\]\n]{1,200})\]\(([^)\s]{1,2000})\)|(https?:\/\/[^\s<>"']+)/g;

function safeHref(raw) {
  const url = raw.trim();
  if (url.startsWith("/") && !url.startsWith("//")) return { href: url, external: false };
  if (/^mailto:[^\s]+$/i.test(url)) return { href: url, external: false };
  try {
    const u = new URL(url);
    if (u.protocol === "http:" || u.protocol === "https:") return { href: u.href, external: true };
  } catch (e) { /* inválida */ }
  return null;
}

function anchor(href, external, label) {
  const attrs = external ? ' target="_blank" rel="noopener noreferrer"' : "";
  return `<a href="${escapeHtml(href)}" class="faq-link"${attrs}>${escapeHtml(label)}</a>`;
}

function faqLinks(text) {
  const src = String(text == null ? "" : text);
  let out = "";
  let last = 0;
  let m;
  TOKEN.lastIndex = 0;
  while ((m = TOKEN.exec(src))) {
    out += escapeHtml(src.slice(last, m.index));
    last = m.index + m[0].length;
    if (m[3]) {
      // URL solta: não inclui pontuação final na ligação
      let url = m[3];
      const trail = url.match(/[.,;:!?)]+$/);
      if (trail) { url = url.slice(0, -trail[0].length); last -= trail[0].length; }
      const s = safeHref(url);
      out += s ? anchor(s.href, s.external, url) : escapeHtml(url);
    } else {
      const s = safeHref(m[2]);
      out += s ? anchor(s.href, s.external, m[1]) : escapeHtml(m[0]);
    }
  }
  return out + escapeHtml(src.slice(last));
}

module.exports = { faqLinks };
