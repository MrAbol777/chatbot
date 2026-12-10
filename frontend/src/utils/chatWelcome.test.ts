import { describe, expect, it } from 'vitest';
import { getWelcomeName } from './chatWelcome';

describe('chat welcome name', () => {
  it('preserves the spelling of Persian and English first names and handles absent names', () => {
    expect(getWelcomeName('  Abolfazl  Dostgol ')).toBe('Abolfazl');
    expect(getWelcomeName('علی‌رضا احمدی')).toBe('علی‌رضا');
    expect(getWelcomeName('  ')).toBe('');
    expect(getWelcomeName(null)).toBe('');
  });
});
