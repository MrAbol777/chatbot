'use strict';

// Turns a fetched page into the plain text a model should read. The HTML is
// parsed by jsdom with scripts and sub-resources off (its defaults), Readability
// picks the article, and only its text leaves this module: markup is never kept,
// so nothing from the page can be rendered or executed later.

const MAX_HTML_CHARS = 1_500_000;

const normalizeText = (value) => String(value ?? '')
  // eslint-disable-next-line no-control-regex
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f‎‏‪-‮⁦-⁩]/g, ' ')
  .replace(/[ \t\f\v ]+/g, ' ')
  .replace(/\s*\n\s*/g, '\n')
  .replace(/\n{3,}/g, '\n\n')
  .trim();

// Cuts at a sentence or word boundary near the limit instead of mid-word.
function truncateText(text, limit) {
  if (text.length <= limit) return text;
  const cut = text.slice(0, limit);
  const boundary = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('؟'), cut.lastIndexOf('!'), cut.lastIndexOf('\n'));
  if (boundary > limit * 0.6) return cut.slice(0, boundary + 1).trim();
  const space = cut.lastIndexOf(' ');
  return `${(space > limit * 0.6 ? cut.slice(0, space) : cut).trim()}…`;
}

function extractMainText(html, pageUrl, { maxChars = 4000 } = {}) {
  // Loaded on first use: jsdom is large and most chats never search.
  const { JSDOM, VirtualConsole } = require('jsdom');
  const { Readability } = require('@mozilla/readability');
  const source = String(html ?? '').slice(0, MAX_HTML_CHARS);
  if (!source.trim()) return { title: '', text: '' };

  const virtualConsole = new VirtualConsole(); // swallow CSS and script noise
  const dom = new JSDOM(source, { url: pageUrl, contentType: 'text/html', virtualConsole });
  try {
    const { document } = dom.window;
    document.querySelectorAll('script, style, noscript, template, iframe, svg, nav, footer, aside').forEach((node) => node.remove());
    const article = new Readability(document, { charThreshold: 200 }).parse();
    let text = normalizeText(article?.textContent);
    if (text.length < 200) {
      // Not article-shaped (a table of prices, a short page): fall back to paragraphs.
      const paragraphs = [...document.querySelectorAll('h1, h2, h3, p, li, td')]
        .map((node) => normalizeText(node.textContent))
        .filter((line) => line.length > 20);
      text = normalizeText(paragraphs.join('\n'));
    }
    const title = normalizeText(article?.title || document.title).slice(0, 200);
    return { title, text: truncateText(text, maxChars) };
  } finally {
    dom.window.close();
  }
}

module.exports = { extractMainText, normalizeText, truncateText };
