import { describe, expect, it } from 'vitest';
import { getWelcomeMessages, getWelcomeName, pickWelcomeMessage } from './chatWelcome';

describe('chat welcome selection', () => {
  it.each([
    [0, 'شبت بخیر'], [4, 'شبت بخیر'], [5, 'صبحت بخیر'], [11, 'صبحت بخیر'],
    [12, 'روزت بخیر'], [16, 'روزت بخیر'], [17, 'عصرت بخیر'], [20, 'عصرت بخیر'],
    [21, 'شبت بخیر'], [23, 'شبت بخیر']
  ])('uses the local time at hour %i', (hour, expected) => {
    const localDate = new Date(2026, 9, 28, hour);
    expect(getWelcomeMessages(localDate)[0].text).toBe(expected);
  });

  it('excludes the previous phrase for every position in the selection range', () => {
    const now = new Date(2026, 9, 28, 18);
    for (const previous of getWelcomeMessages(now)) {
      for (const random of [0, 0.34, 0.67, 0.999]) {
        expect(pickWelcomeMessage(now, previous.id, () => random).id).not.toBe(previous.id);
      }
    }
  });

  it('accepts an old or unknown saved choice without losing the current time greeting', () => {
    const now = new Date(2026, 9, 28, 8);
    expect(pickWelcomeMessage(now, 'greeting-evening', () => 0).text).toBe('صبحت بخیر');
    expect(pickWelcomeMessage(now, 'old-copy', () => 0).text).toBe('صبحت بخیر');
  });

  it('preserves the spelling of Persian and English first names and handles absent names', () => {
    expect(getWelcomeName('  Abolfazl  Dostgol ')).toBe('Abolfazl');
    expect(getWelcomeName('علی‌رضا احمدی')).toBe('علی‌رضا');
    expect(getWelcomeName('  ')).toBe('');
    expect(getWelcomeName(null)).toBe('');
  });
});
