// Chat web search ("جستجوی عمیق"). The server decides which levels are on
// offer; this file only reads that and remembers the user's last level. A
// searched answer has no price of its own: it is billed by the tokens it used,
// like any other answer, so no price is shown or kept here.

export type WebSearchLevel = 'low' | 'medium' | 'high';

export const WEB_SEARCH_LEVELS: ReadonlyArray<WebSearchLevel> = ['low', 'medium', 'high'];

export const WEB_SEARCH_LEVEL_COPY: Record<WebSearchLevel, { label: string; hint: string }> = {
  low: { label: 'سریع', hint: 'کوتاه و سریع' },
  medium: { label: 'متوسط', hint: 'متعادل' },
  high: { label: 'عمیق', hint: 'دقیق‌تر، کمی کندتر' }
};

export type WebSearchOption = {
  level: WebSearchLevel;
  label: string;
};

export type WebSearchOptions = {
  enabled: boolean;
  levels: WebSearchOption[];
};

export type WebSearchSource = { title: string; url: string };

/** What a searched answer keeps: the level, what was searched, and the cited pages. */
export type WebSearchResult = {
  level: WebSearchLevel;
  queries: string[];
  sources: WebSearchSource[];
};

export const NO_WEB_SEARCH: WebSearchOptions = { enabled: false, levels: [] };

const LEVEL_STORAGE_KEY = 'danoa.webSearch.level';
const DEFAULT_LEVEL: WebSearchLevel = 'low';

export const isWebSearchLevel = (value: unknown): value is WebSearchLevel =>
  typeof value === 'string' && (WEB_SEARCH_LEVELS as ReadonlyArray<string>).includes(value);

export const readSavedWebSearchLevel = (): WebSearchLevel => {
  try {
    const saved = window.localStorage.getItem(LEVEL_STORAGE_KEY);
    return isWebSearchLevel(saved) ? saved : DEFAULT_LEVEL;
  } catch {
    return DEFAULT_LEVEL;
  }
};

const ON_STORAGE_KEY = 'danoa.webSearch.on';

/** Search is on for someone who never chose; an explicit choice is remembered. */
export const DEFAULT_WEB_SEARCH_ON = true;

export const readSavedWebSearchOn = (): boolean => {
  try {
    const saved = window.localStorage.getItem(ON_STORAGE_KEY);
    return saved === null ? DEFAULT_WEB_SEARCH_ON : saved === '1';
  } catch {
    return DEFAULT_WEB_SEARCH_ON;
  }
};

/** Forget the choice, so the next person gets the default. */
export const clearSavedWebSearchOn = () => {
  try {
    window.localStorage.removeItem(ON_STORAGE_KEY);
  } catch {
    /* nothing was saved */
  }
};

export const saveWebSearchOn = (on: boolean) => {
  try {
    window.localStorage.setItem(ON_STORAGE_KEY, on ? '1' : '0');
  } catch {
    /* a private window just forgets the choice */
  }
};

export const saveWebSearchLevel = (level: WebSearchLevel) => {
  try {
    window.localStorage.setItem(LEVEL_STORAGE_KEY, level);
  } catch {
    /* a private window just forgets the choice */
  }
};

/** The level to use: the wanted one if it is on sale, else the closest on sale. */
export const pickWebSearchLevel = (wanted: WebSearchLevel, options: WebSearchOptions): WebSearchLevel | null => {
  if (!options.enabled || options.levels.length === 0) return null;
  if (options.levels.some((item) => item.level === wanted)) return wanted;
  if (options.levels.some((item) => item.level === DEFAULT_LEVEL)) return DEFAULT_LEVEL;
  return options.levels[0].level;
};

const isHttpUrl = (value: unknown): value is string => {
  if (typeof value !== 'string' || value.length > 2048) return false;
  try {
    const protocol = new URL(value).protocol;
    return protocol === 'https:' || protocol === 'http:';
  } catch {
    return false;
  }
};

/** Re-validates a stored searched-answer record before it is shown again. */
export const readWebSearch = (value: unknown): WebSearchResult | undefined => {
  if (!value || typeof value !== 'object') return undefined;
  const record = value as { level?: unknown; queries?: unknown; sources?: unknown };
  if (!isWebSearchLevel(record.level)) return undefined;
  const queries = Array.isArray(record.queries)
    ? record.queries.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).slice(0, 6)
    : [];
  const sources = Array.isArray(record.sources)
    ? record.sources
      .filter((item): item is WebSearchSource => Boolean(item) && typeof item === 'object' && isHttpUrl((item as WebSearchSource).url))
      .map((item) => ({ title: String(item.title || '').slice(0, 120) || new URL(item.url).hostname, url: item.url }))
      .slice(0, 8)
    : [];
  return { level: record.level, queries, sources };
};

const authHeaders = (): Record<string, string> => {
  const token = localStorage.getItem('chat_auth_token');
  return token ? { Authorization: `Bearer ${token}` } : {};
};

/** Any failure means "no search": the button simply stays hidden. */
export const fetchWebSearchOptions = async (signal?: AbortSignal): Promise<WebSearchOptions> => {
  try {
    const response = await fetch('/api/chat/web-search/options', {
      headers: authHeaders(),
      credentials: 'include',
      signal
    });
    if (!response.ok) return NO_WEB_SEARCH;
    const data = await response.json();
    const levels: WebSearchOption[] = Array.isArray(data?.levels)
      ? data.levels
        .filter((item: { level?: unknown }) => isWebSearchLevel(item?.level))
        .map((item: { level: WebSearchLevel }) => ({
          level: item.level,
          label: WEB_SEARCH_LEVEL_COPY[item.level].label
        }))
      : [];
    return { enabled: Boolean(data?.enabled) && levels.length > 0, levels };
  } catch {
    return NO_WEB_SEARCH;
  }
};
