import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  COLOR_MODE_STORAGE_KEY, THEME_COLORS, readStoredColorMode, getInitialColorMode, getSystemColorMode,
  applyColorMode, persistColorMode, initializeColorMode, getColorModePreference, subscribeColorMode
} from './colorMode';

describe('colorMode utility', () => {
  let systemDark = false;
  let media: MediaQueryList;
  let stop: () => void;

  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('data-color-mode');
    document.documentElement.style.colorScheme = '';
    document.querySelectorAll('meta[name="theme-color"]').forEach((node) => node.remove());
    systemDark = false;
    media = new EventTarget() as MediaQueryList;
    Object.defineProperty(media, 'matches', { get: () => systemDark });
    vi.spyOn(window, 'matchMedia').mockReturnValue(media);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    stop = initializeColorMode();
  });

  afterEach(() => { stop(); vi.restoreAllMocks(); });

  it.each([false, true])('uses the device preference on first visit (dark=%s) without saving a manual choice', (dark) => {
    systemDark = dark;
    stop = initializeColorMode();
    expect(getColorModePreference()).toBe('system');
    expect(getInitialColorMode()).toBe(dark ? 'dark' : 'light');
    expect(document.documentElement.dataset.colorMode).toBe(dark ? 'dark' : 'light');
    expect(localStorage.getItem(COLOR_MODE_STORAGE_KEY)).toBeNull();
  });

  it('reads stored dark and light preferences', () => {
    localStorage.setItem(COLOR_MODE_STORAGE_KEY, 'dark');
    expect(readStoredColorMode()).toBe('dark');
    expect(getInitialColorMode()).toBe('dark');
    localStorage.setItem(COLOR_MODE_STORAGE_KEY, 'light');
    expect(readStoredColorMode()).toBe('light');
    expect(getInitialColorMode()).toBe('light');
  });

  it('applies dark mode correctly', () => {
    applyColorMode('dark');
    expect(document.documentElement.getAttribute('data-color-mode')).toBe('dark');
    expect(document.documentElement.style.colorScheme).toBe('dark');
  });

  it('syncs meta theme-color with light and dark modes', () => {
    applyColorMode('dark');
    expect(document.querySelector('meta[name="theme-color"]')).toHaveAttribute('content', THEME_COLORS.dark);
    applyColorMode('light');
    expect(document.querySelector('meta[name="theme-color"]')).toHaveAttribute('content', THEME_COLORS.light);
    persistColorMode('dark');
    expect(document.querySelector('meta[name="theme-color"]')).toHaveAttribute('content', THEME_COLORS.dark);
    persistColorMode('light');
    expect(document.querySelector('meta[name="theme-color"]')).toHaveAttribute('content', THEME_COLORS.light);
  });

  it('persists preferences correctly', () => {
    persistColorMode('dark');
    expect(localStorage.getItem(COLOR_MODE_STORAGE_KEY)).toBe('dark');
    expect(document.documentElement.getAttribute('data-color-mode')).toBe('dark');
  });

  it('still applies theme when storage is unavailable', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('QuotaExceeded'); });
    persistColorMode('light');
    expect(document.documentElement.getAttribute('data-color-mode')).toBe('light');
  });

  it.each(['light', 'dark'] as const)('keeps an existing explicit %s choice when the device changes', (mode) => {
    localStorage.setItem(COLOR_MODE_STORAGE_KEY, mode);
    stop = initializeColorMode();
    systemDark = mode === 'light';
    media.dispatchEvent(new Event('change'));
    expect(getColorModePreference()).toBe(mode);
    expect(document.documentElement.dataset.colorMode).toBe(mode);
  });

  it('follows device changes in both directions while system is selected', () => {
    systemDark = true;
    media.dispatchEvent(new Event('change'));
    expect(document.documentElement.dataset.colorMode).toBe('dark');
    systemDark = false;
    media.dispatchEvent(new Event('change'));
    expect(document.documentElement.dataset.colorMode).toBe('light');
    expect(getColorModePreference()).toBe('system');
  });

  it('can return from a manual choice to system and remember that preference', () => {
    persistColorMode('dark');
    persistColorMode('system');
    expect(readStoredColorMode()).toBe('system');
    expect(getInitialColorMode()).toBe('light');
    systemDark = true;
    media.dispatchEvent(new Event('change'));
    expect(document.documentElement.dataset.colorMode).toBe('dark');
  });

  it('falls back to light when the device preference cannot be queried', () => {
    vi.mocked(window.matchMedia).mockImplementation(() => { throw new Error('Unsupported'); });
    expect(getSystemColorMode()).toBe('light');
    stop = initializeColorMode();
    expect(document.documentElement.dataset.colorMode).toBe('light');
  });

  it('ignores an invalid stored value and follows the device', () => {
    localStorage.setItem(COLOR_MODE_STORAGE_KEY, 'invalid');
    systemDark = true;
    stop = initializeColorMode();
    expect(readStoredColorMode()).toBeNull();
    expect(getColorModePreference()).toBe('system');
    expect(document.documentElement.dataset.colorMode).toBe('dark');
  });

  it('follows the device even if reading storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('SecurityError'); });
    systemDark = true;
    stop = initializeColorMode();
    expect(document.documentElement.dataset.colorMode).toBe('dark');
  });

  it('keeps a manual choice in memory when writing storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('SecurityError'); });
    persistColorMode('dark');
    media.dispatchEvent(new Event('change'));
    expect(getColorModePreference()).toBe('dark');
    expect(document.documentElement.dataset.colorMode).toBe('dark');
  });

  it('syncs a choice from another tab and follows the device after that choice is cleared', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeColorMode(listener);
    try {
      localStorage.setItem(COLOR_MODE_STORAGE_KEY, 'dark');
      window.dispatchEvent(new StorageEvent('storage', { key: COLOR_MODE_STORAGE_KEY }));
      expect(getColorModePreference()).toBe('dark');
      expect(document.documentElement.dataset.colorMode).toBe('dark');
      expect(listener).toHaveBeenCalledOnce();
      localStorage.clear();
      window.dispatchEvent(new StorageEvent('storage', { key: null }));
      expect(getColorModePreference()).toBe('system');
      expect(document.documentElement.dataset.colorMode).toBe('light');
    } finally { unsubscribe(); }
  });

  it('cleans up listeners when synchronization stops', () => {
    stop();
    systemDark = true;
    media.dispatchEvent(new Event('change'));
    localStorage.setItem(COLOR_MODE_STORAGE_KEY, 'dark');
    window.dispatchEvent(new StorageEvent('storage', { key: COLOR_MODE_STORAGE_KEY }));
    expect(document.documentElement.dataset.colorMode).toBe('light');
  });
});
