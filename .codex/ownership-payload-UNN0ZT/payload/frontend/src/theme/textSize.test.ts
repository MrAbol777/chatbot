import { beforeEach, describe, expect, it } from 'vitest';
import { applyTextSize, persistTextSize, readStoredTextSize, TEXT_SIZE_STORAGE_KEY } from './textSize';

describe('textSize', () => {
  beforeEach(() => {
    window.localStorage.clear();
    document.documentElement.removeAttribute('data-text-size');
  });

  it('defaults to normal and ignores invalid stored values', () => {
    expect(readStoredTextSize()).toBe('normal');
    window.localStorage.setItem(TEXT_SIZE_STORAGE_KEY, 'huge');
    expect(readStoredTextSize()).toBe('normal');
  });

  it('applies and persists the chosen size', () => {
    persistTextSize('large');
    expect(document.documentElement.getAttribute('data-text-size')).toBe('large');
    expect(readStoredTextSize()).toBe('large');
    applyTextSize('small');
    expect(document.documentElement.getAttribute('data-text-size')).toBe('small');
  });
});
