const normalizeDigits = (value) => String(value ?? '')
  .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 1776))
  .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 1632));

// Collapses whitespace and removes characters that could break out of the
// <user-personalization> wrapper or hide instructions (control/format chars).
const cleanText = (value, maxLength) => {
  const text = String(value ?? '')
    .replace(/[\u0000-\u001f\u007f​‍-‏‪-‮⁦-⁩﻿]/g, ' ')
    .replace(/[<>`]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return Array.from(text).slice(0, maxLength).join('').trim();
};

const SENSITIVE_PATTERNS = [
  [/[\w.+-]+@[\w-]+\.[\w.-]+/, 'email'],
  [/https?:\/\/|www\.|\.(?:com|ir|org|net)\b/i, 'link'],
  [/(?:آدرس|خیابان|کوچه|پلاک|کدپستی|کد پستی)/, 'address'],
  [/(?:رمز|پسورد|password)/i, 'secret']
];

// Returns the kind of personal data found, or null. Digits are normalized and
// separators removed first so "0912 345-6789" cannot slip through.
const findSensitiveData = (value) => {
  const text = normalizeDigits(value);
  const compact = text.replace(/[\s\-_.()]/g, '');
  if (/\d{7,}/.test(compact)) return 'number';
  for (const [pattern, kind] of SENSITIVE_PATTERNS) {
    if (pattern.test(text)) return kind;
  }
  return null;
};

const validateFreeText = (value, maxLength) => {
  const text = cleanText(value, maxLength);
  if (!text) return { ok: true, text: '' };
  const kind = findSensitiveData(text);
  if (kind) return { ok: false, kind, text: '' };
  return { ok: true, text };
};

module.exports = { normalizeDigits, cleanText, findSensitiveData, validateFreeText };
