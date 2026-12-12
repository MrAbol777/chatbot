export type ColorMode = 'light' | 'dark';
export type ColorModePreference = ColorMode | 'system';

export const COLOR_MODE_STORAGE_KEY = 'danoa_color_mode';

export const THEME_COLORS: Record<ColorMode, string> = {
  light: '#faf9fc',
  dark: '#19181d'
};

export function readStoredColorMode(): ColorModePreference | null {
  if (typeof window === 'undefined') return null;
  try {
    const stored = window.localStorage.getItem(COLOR_MODE_STORAGE_KEY);
    if (stored === 'light' || stored === 'dark' || stored === 'system') {
      return stored;
    }
  } catch (error) {
    console.warn('[colorMode] Failed to read stored color mode:', error);
  }
  return null;
}

export function getSystemColorMode(): ColorMode {
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    try {
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    } catch {
      // An unavailable device preference falls back to light.
    }
  }
  return 'light';
}

export function getInitialColorMode(): ColorMode {
  const stored = readStoredColorMode();
  return stored === 'light' || stored === 'dark' ? stored : getSystemColorMode();
}

export function applyColorMode(mode: ColorMode): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.setAttribute('data-color-mode', mode);
  root.style.colorScheme = mode;
  let themeMeta = document.querySelector('meta[name="theme-color"]');
  if (!themeMeta && document.head) {
    themeMeta = document.createElement('meta');
    themeMeta.setAttribute('name', 'theme-color');
    document.head.appendChild(themeMeta);
  }
  themeMeta?.setAttribute('content', THEME_COLORS[mode]);
}

let preference: ColorModePreference = readStoredColorMode() ?? 'system';
const subscribers = new Set<() => void>();
let stopSync: (() => void) | undefined;

export const getColorModePreference = (): ColorModePreference => preference;

export function subscribeColorMode(listener: () => void): () => void {
  subscribers.add(listener);
  return () => { subscribers.delete(listener); };
}

function updateColorMode(nextPreference: ColorModePreference): void {
  preference = nextPreference;
  applyColorMode(preference === 'system' ? getSystemColorMode() : preference);
  subscribers.forEach((listener) => listener());
}

export function persistColorMode(mode: ColorModePreference): void {
  // Keep an explicit choice effective for this session even if storage is blocked.
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(COLOR_MODE_STORAGE_KEY, mode);
    } catch (error) {
      console.warn('[colorMode] Failed to persist color mode to localStorage:', error);
    }
  }
  updateColorMode(mode);
}

export function initializeColorMode(): () => void {
  stopSync?.();
  updateColorMode(readStoredColorMode() ?? 'system');
  if (typeof window === 'undefined') return () => {};

  let media: MediaQueryList | undefined;
  try {
    media = window.matchMedia?.('(prefers-color-scheme: dark)');
  } catch { /* The light fallback also works without matchMedia. */ }

  const onSystemChange = () => {
    if (preference === 'system') updateColorMode('system');
  };
  const onStorageChange = (event: StorageEvent) => {
    if (event.key === COLOR_MODE_STORAGE_KEY || event.key === null) {
      updateColorMode(readStoredColorMode() ?? 'system');
    }
  };

  if (typeof media?.addEventListener === 'function') media.addEventListener('change', onSystemChange);
  else media?.addListener?.(onSystemChange);
  window.addEventListener('storage', onStorageChange);

  const stop = () => {
    if (typeof media?.removeEventListener === 'function') media.removeEventListener('change', onSystemChange);
    else media?.removeListener?.(onSystemChange);
    window.removeEventListener('storage', onStorageChange);
    if (stopSync === stop) stopSync = undefined;
  };
  stopSync = stop;
  return stop;
}
