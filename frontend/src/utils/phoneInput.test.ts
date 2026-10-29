import { describe, expect, it } from 'vitest';
import { normalizePhoneInput, sanitizePhoneTyping } from './chatMessages';

describe('normalizePhoneInput', () => {
  it.each([
    ['09123456789', '09123456789'],
    ['۰۹۱۲۳۴۵۶۷۸۹', '09123456789'],
    ['+98 912 345 6789', '09123456789'],
    ['+989123456789', '09123456789'],
    ['00989123456789', '09123456789'],
    ['989123456789', '09123456789'],
    ['9123456789', '09123456789'],
    ['0912-345-6789', '09123456789'],
  ])('normalizes %s', (input, expected) => {
    expect(normalizePhoneInput(input)).toBe(expected);
  });

  it('leaves incomplete input as digits', () => {
    expect(normalizePhoneInput('0912')).toBe('0912');
  });
});

describe('sanitizePhoneTyping', () => {
  it('caps local numbers at 11 digits', () => {
    expect(sanitizePhoneTyping('091234567890')).toBe('09123456789');
  });

  it('keeps room to finish an international prefix while typing', () => {
    expect(sanitizePhoneTyping('+98912345678')).toBe('98912345678');
    expect(sanitizePhoneTyping('+989123456789')).toBe('09123456789');
    expect(sanitizePhoneTyping('0098912345678')).toBe('0098912345678');
  });
});
