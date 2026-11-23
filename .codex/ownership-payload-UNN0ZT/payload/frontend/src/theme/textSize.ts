export type TextSize = 'small' | 'normal' | 'large';

export const TEXT_SIZE_STORAGE_KEY = 'danoa_text_size';

export const TEXT_SIZE_OPTIONS: ReadonlyArray<readonly [TextSize, string]> = [
  ['small', 'کوچک'],
  ['normal', 'معمولی'],
  ['large', 'بزرگ']
];

export function readStoredTextSize(): TextSize {
  if (typeof window === 'undefined') return 'normal';
  try {
    const stored = window.localStorage.getItem(TEXT_SIZE_STORAGE_KEY);
    if (stored === 'small' || stored === 'normal' || stored === 'large') return stored;
  } catch {
    // Blocked storage falls back to the default size.
  }
  return 'normal';
}

export function applyTextSize(size: TextSize): void {
  if (typeof document === 'undefined') return;
  document.documentElement.setAttribute('data-text-size', size);
}

let current: TextSize = readStoredTextSize();
const subscribers = new Set<() => void>();
applyTextSize(current);

export const getTextSize = (): TextSize => current;

export function subscribeTextSize(listener: () => void): () => void {
  subscribers.add(listener);
  return () => { subscribers.delete(listener); };
}

export function persistTextSize(size: TextSize): void {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(TEXT_SIZE_STORAGE_KEY, size);
    } catch {
      // Keep the choice for this session even if storage is blocked.
    }
  }
  current = size;
  applyTextSize(size);
  subscribers.forEach((listener) => listener());
}
