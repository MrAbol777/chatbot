'use strict';

const PLACEHOLDER = '[redacted]';

// Order matters: structured secrets first, then phones (which contain long digit runs).
const RULES = [
  [/\b(authorization\s*[:=]\s*)(?:bearer\s+)?[^\s"',;]+/gi, `$1${PLACEHOLDER}`],
  [/\bbearer\s+[A-Za-z0-9\-._~+/]+=*/gi, `Bearer ${PLACEHOLDER}`],
  [/\b(?:sk|pk|rk)-[A-Za-z0-9_-]{8,}/g, PLACEHOLDER],
  [/\b(api[_-]?key|x-api-key|secret|token|password)(["']?\s*[:=]\s*["']?)[^\s"',;&]{6,}/gi, `$1$2${PLACEHOLDER}`],
  [/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email]'],
  [/(?:\+98|0098|\b0)9\d{9}\b/g, '[phone]'],
  [/\d{12,}/g, '[number]']
];

function redactText(value, maxLength = null) {
  if (value == null) return '';
  let text = String(value);
  // Cut before scanning so oversized payloads stay cheap; keep slack for matches spanning the cut.
  if (maxLength) text = text.slice(0, maxLength + 200);
  for (const [pattern, replacement] of RULES) text = text.replace(pattern, replacement);
  if (maxLength && text.length > maxLength) text = text.slice(0, maxLength);
  return text;
}

function redactFirstLine(value, maxLength = 200) {
  const text = redactText(value, Math.max(maxLength * 5, 1000));
  const line = text.split(/\r?\n/).find((item) => item.trim()) || '';
  return line.trim().slice(0, maxLength);
}

module.exports = { redactText, redactFirstLine };
