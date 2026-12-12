import { describe, expect, it } from 'vitest';
import { matchesPersianQuery, normalizePersianSearch } from './persianSearch';

describe('persianSearch', () => {
  it('normalizes Arabic letters, hamza-above, ZWNJ, diacritics, and digits', () => {
    expect(normalizePersianSearch('برنامهٔ یادگیری')).toBe('برنامه یادگیری');
    expect(normalizePersianSearch('مقايسهٔ دو كتاب')).toBe('مقایسه دو کتاب');
    expect(normalizePersianSearch('برنامه‌ریزی ۱۴۰۵')).toBe('برنامه ریزی 1405');
  });

  it('matches queries with or without spaces/half-spaces and Arabic variants', () => {
    expect(matchesPersianQuery('برنامهٔ یادگیری شخصی', 'برنامه یادگیری')).toBe(true);
    expect(matchesPersianQuery('زندگی و برنامه‌ریزی', 'برنامه ریزی')).toBe(true);
    expect(matchesPersianQuery('زندگی و برنامه‌ریزی', 'برنامه‌ریزی')).toBe(true);
    expect(matchesPersianQuery('مقایسهٔ دو انتخاب', 'مقايسه دو')).toBe(true);
    expect(matchesPersianQuery('React و Next.js', 'next.js')).toBe(true);
    expect(matchesPersianQuery('گفتگوی اول', '')).toBe(true);
    expect(matchesPersianQuery('گفتگوی اول', 'ناموجود')).toBe(false);
  });
});
