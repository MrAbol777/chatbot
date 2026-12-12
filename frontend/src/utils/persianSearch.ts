const ARABIC_DIACRITICS_AND_HAMZA = /[\u064B-\u065F\u0670\u0640]/g;
const ZWNJ_AND_WHITESPACE = /[\u200C\u200F\s]+/g;
const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

/**
 * Normalizes Persian/Arabic character variants, diacritics, hamza-above,
 * ZWNJ spacing, and localized digits for forgiving substring search.
 */
export function normalizePersianSearch(value: string): string {
  return value
    .replace(/[يﻰىئ]/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[ةۀ]/g, 'ه')
    .replace(/[أإآ]/g, 'ا')
    .replace(ARABIC_DIACRITICS_AND_HAMZA, '')
    .replace(/[۰-۹]/g, (digit) => String(PERSIAN_DIGITS.indexOf(digit)))
    .replace(/[٠-٩]/g, (digit) => String(ARABIC_DIGITS.indexOf(digit)))
    .replace(ZWNJ_AND_WHITESPACE, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Returns true when `haystack` matches `rawQuery` after Persian normalization
 * (with or without spaces/half-spaces).
 */
export function matchesPersianQuery(haystack: string, rawQuery: string): boolean {
  const query = normalizePersianSearch(rawQuery);
  if (!query) return true;
  const normalizedHaystack = normalizePersianSearch(haystack);
  return (
    normalizedHaystack.includes(query) ||
    normalizedHaystack.replace(/\s+/g, '').includes(query.replace(/\s+/g, ''))
  );
}
