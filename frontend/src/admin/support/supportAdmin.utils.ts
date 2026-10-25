import {
  CATEGORY_ORDER, DEFAULT_FILTERS, PRESETS, PRIORITY_ORDER, STATUS_ORDER,
  type PresetId, type TicketCategory, type TicketFilters, type TicketPriority, type TicketSort, type TicketStatus
} from './supportAdmin.model';

const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
export const toFaDigits = (value: string | number): string => String(value).replace(/[0-9]/g, (d) => FA_DIGITS[Number(d)]);

const numberFormatter = new Intl.NumberFormat('fa-IR');
export const formatNumber = (value: number | null | undefined): string => numberFormatter.format(Number(value || 0));

const parseDate = (value?: string | null): Date | null => {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

const dateFormatter = new Intl.DateTimeFormat('fa-IR', { year: 'numeric', month: 'long', day: 'numeric' });
const shortDateFormatter = new Intl.DateTimeFormat('fa-IR', { month: 'short', day: 'numeric' });
const timeFormatter = new Intl.DateTimeFormat('fa-IR', { hour: '2-digit', minute: '2-digit', hour12: false });

/** "۳ آبان ۱۴۰۵، ۱۴:۰۵" – date and time are formatted separately so no Latin comma can appear. */
export const formatDateTime = (value?: string | null): string => {
  const date = parseDate(value);
  if (!date) return '—';
  return `${dateFormatter.format(date)}، ${timeFormatter.format(date)}`;
};

export const formatShortDate = (value?: string | null): string => {
  const date = parseDate(value);
  return date ? shortDateFormatter.format(date) : '—';
};

export const formatTime = (value?: string | null): string => {
  const date = parseDate(value);
  return date ? timeFormatter.format(date) : '—';
};

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const formatRelative = (value?: string | null, now: Date = new Date()): string => {
  const date = parseDate(value);
  if (!date) return '—';
  const diff = now.getTime() - date.getTime();
  if (diff < MINUTE) return 'همین الان';
  if (diff < HOUR) return `${toFaDigits(Math.floor(diff / MINUTE))} دقیقه پیش`;
  if (diff < DAY) return `${toFaDigits(Math.floor(diff / HOUR))} ساعت پیش`;
  if (diff < 2 * DAY) return 'دیروز';
  if (diff < 30 * DAY) return `${toFaDigits(Math.floor(diff / DAY))} روز پیش`;
  return formatShortDate(value);
};

/** Compact elapsed time, e.g. "۴۵ دقیقه", "۳ ساعت", "۲ روز". */
export const formatElapsed = (value?: string | null, now: Date = new Date()): string => {
  const date = parseDate(value);
  if (!date) return '';
  const diff = Math.max(0, now.getTime() - date.getTime());
  if (diff < HOUR) return `${toFaDigits(Math.max(1, Math.floor(diff / MINUTE)))} دقیقه`;
  if (diff < DAY) return `${toFaDigits(Math.floor(diff / HOUR))} ساعت`;
  return `${toFaDigits(Math.floor(diff / DAY))} روز`;
};

export const formatDuration = (seconds: number | null | undefined): string => {
  if (seconds == null || !Number.isFinite(seconds)) return '—';
  const total = Math.max(0, Math.round(seconds));
  if (total < 60) return 'کمتر از ۱ دقیقه';
  const minutes = Math.floor(total / 60);
  if (minutes < 60) return `${toFaDigits(minutes)} دقیقه`;
  const hours = Math.floor(minutes / 60);
  const restMinutes = minutes % 60;
  if (hours < 24) return restMinutes ? `${toFaDigits(hours)} ساعت و ${toFaDigits(restMinutes)} دقیقه` : `${toFaDigits(hours)} ساعت`;
  const days = Math.floor(hours / 24);
  const restHours = hours % 24;
  return restHours ? `${toFaDigits(days)} روز و ${toFaDigits(restHours)} ساعت` : `${toFaDigits(days)} روز`;
};

export const initials = (name?: string | null): string => {
  const text = String(name || '').trim();
  if (!text) return '—';
  const parts = text.split(/[\s._@-]+/).filter(Boolean);
  const letters = parts.length > 1 ? `${parts[0][0]}${parts[1][0]}` : text.slice(0, 2);
  return letters.toUpperCase();
};

export interface ParsedUserAgent {
  browser: string;
  os: string;
  device: string;
}

/** Small, dependency-free UA parser – good enough for support triage, never used for security. */
export function parseUserAgent(ua?: string | null): ParsedUserAgent | null {
  const text = String(ua || '');
  if (!text.trim()) return null;
  const version = (re: RegExp) => {
    const match = text.match(re);
    return match ? match[1].split('.')[0] : '';
  };
  let browser = 'مرورگر ناشناخته';
  if (/Edg\//.test(text)) browser = `Edge ${version(/Edg\/([\d.]+)/)}`;
  else if (/OPR\/|Opera/.test(text)) browser = `Opera ${version(/OPR\/([\d.]+)/)}`;
  else if (/SamsungBrowser\//.test(text)) browser = `Samsung Internet ${version(/SamsungBrowser\/([\d.]+)/)}`;
  else if (/Firefox\/|FxiOS\//.test(text)) browser = `Firefox ${version(/(?:Firefox|FxiOS)\/([\d.]+)/)}`;
  else if (/CriOS\//.test(text)) browser = `Chrome ${version(/CriOS\/([\d.]+)/)}`;
  else if (/Chrome\//.test(text)) browser = `Chrome ${version(/Chrome\/([\d.]+)/)}`;
  else if (/Safari\//.test(text) && /Version\//.test(text)) browser = `Safari ${version(/Version\/([\d.]+)/)}`;

  let os = 'سیستم‌عامل ناشناخته';
  if (/Windows NT 10/.test(text)) os = 'Windows 10/11';
  else if (/Windows NT/.test(text)) os = 'Windows';
  else if (/Android/.test(text)) os = `Android ${version(/Android ([\d.]+)/)}`.trim();
  else if (/iPhone|iPad|iPod/.test(text)) os = `iOS ${version(/OS (\d+)[_\d]*/)}`.trim();
  else if (/Mac OS X/.test(text)) os = 'macOS';
  else if (/CrOS/.test(text)) os = 'ChromeOS';
  else if (/Linux/.test(text)) os = 'Linux';

  const device = /iPad|Tablet/.test(text) ? 'تبلت' : /Mobi|iPhone|Android/.test(text) ? 'موبایل' : 'دسکتاپ';
  return { browser: browser.trim(), os, device };
}

export function applyTemplateVariables(body: string, vars: { code?: string | null; userName?: string | null }): string {
  return body
    .replace(/\{\{\s*code\s*\}\}/g, vars.code || '')
    .replace(/\{\{\s*userName\s*\}\}/g, vars.userName || 'کاربر گرامی');
}

/** True when keyboard shortcuts must not fire (typing, editing, inside dialogs). */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const type = (target as HTMLInputElement).type;
    return !['checkbox', 'radio', 'button', 'submit', 'reset'].includes(type);
  }
  return false;
}

// ---------- URL <-> filters ----------
const STATUS_SET = new Set<string>(STATUS_ORDER);
const PRIORITY_SET = new Set<string>(PRIORITY_ORDER);
const CATEGORY_SET = new Set<string>(CATEGORY_ORDER);
const SORT_SET = new Set<string>(['activity', 'created', 'priority', 'unanswered']);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ASSIGNEE_RE = /^[\p{L}\p{N}_.@-]{1,191}$/u;

export const isValidAdminUsername = (value: string) => ASSIGNEE_RE.test(value.trim());

export function parseFiltersFromSearch(search: string): { filters: TicketFilters; ticketId: string } {
  const params = new URLSearchParams(search);
  if (params.get('tab') !== 'support') return { filters: { ...DEFAULT_FILTERS }, ticketId: '' };
  const has = (key: string) => params.has(key);
  const statuses = has('status')
    ? (params.get('status') || '').split(',').filter((s): s is TicketStatus => STATUS_SET.has(s))
    : [...DEFAULT_FILTERS.statuses];
  const category = params.get('category') || '';
  const priority = params.get('priority') || '';
  const assignee = params.get('assignee') || '';
  const sort = params.get('sort') || '';
  const page = Number.parseInt(params.get('page') || '1', 10);
  const from = params.get('from') || '';
  const to = params.get('to') || '';
  const ticket = params.get('ticket') || '';
  return {
    filters: {
      statuses: [...new Set(statuses)],
      category: CATEGORY_SET.has(category) ? category as TicketCategory : '',
      priority: PRIORITY_SET.has(priority) ? priority as TicketPriority : '',
      assignee: assignee === 'me' || assignee === 'unassigned' || isValidAdminUsername(assignee) ? assignee : '',
      q: (params.get('q') || '').slice(0, 120),
      from: DATE_RE.test(from) ? from : '',
      to: DATE_RE.test(to) ? to : '',
      overdue: params.get('overdue') === '1',
      unanswered: params.get('unanswered') === '1',
      sort: SORT_SET.has(sort) ? sort as TicketSort : 'activity',
      page: Number.isFinite(page) && page >= 1 && page <= 10000 ? page : 1
    },
    ticketId: /^[0-9a-f-]{36}$/i.test(ticket) ? ticket : ''
  };
}

/** Serialises filters for the address bar (only non-default values). */
export function filtersToSearch(filters: TicketFilters, ticketId = ''): string {
  const params = new URLSearchParams();
  params.set('tab', 'support');
  const sameStatuses = filters.statuses.length === DEFAULT_FILTERS.statuses.length
    && filters.statuses.every((s) => DEFAULT_FILTERS.statuses.includes(s));
  if (!sameStatuses) params.set('status', filters.statuses.join(','));
  if (filters.category) params.set('category', filters.category);
  if (filters.priority) params.set('priority', filters.priority);
  if (filters.assignee) params.set('assignee', filters.assignee);
  if (filters.q.trim()) params.set('q', filters.q.trim());
  if (filters.from) params.set('from', filters.from);
  if (filters.to) params.set('to', filters.to);
  if (filters.overdue) params.set('overdue', '1');
  if (filters.unanswered) params.set('unanswered', '1');
  if (filters.sort !== 'activity') params.set('sort', filters.sort);
  if (filters.page > 1) params.set('page', String(filters.page));
  if (ticketId) params.set('ticket', ticketId);
  return `?${params.toString()}`;
}

/** Query string for the admin API (the server whitelists every value again). */
export function filtersToApiQuery(filters: TicketFilters, pageSize: number): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.statuses.length) params.set('status', filters.statuses.join(','));
  if (filters.category) params.set('category', filters.category);
  if (filters.priority) params.set('priority', filters.priority);
  if (filters.assignee) params.set('assignee', filters.assignee);
  if (filters.q.trim()) params.set('q', filters.q.trim());
  if (filters.from) params.set('from', filters.from);
  if (filters.to) params.set('to', filters.to);
  if (filters.overdue) params.set('overdue', '1');
  if (filters.unanswered) params.set('unanswered', '1');
  params.set('sort', filters.sort);
  params.set('page', String(filters.page));
  params.set('pageSize', String(pageSize));
  return params;
}

const filterKey = (f: TicketFilters) => JSON.stringify({ ...f, q: f.q.trim(), statuses: [...f.statuses].sort(), page: 1 });

export function detectPreset(filters: TicketFilters): PresetId | null {
  const key = filterKey({ ...filters, q: '' });
  // Search text and sort are orthogonal to presets.
  const match = PRESETS.find((preset) => filterKey({ ...preset.filters, sort: filters.sort }) === key);
  return match ? match.id : null;
}

export function countAdvancedFilters(filters: TicketFilters): number {
  let count = 0;
  if (filters.category) count += 1;
  if (filters.priority) count += 1;
  if (filters.assignee) count += 1;
  if (filters.from || filters.to) count += 1;
  if (filters.overdue) count += 1;
  if (filters.unanswered) count += 1;
  const sameStatuses = filters.statuses.length === DEFAULT_FILTERS.statuses.length
    && filters.statuses.every((s) => DEFAULT_FILTERS.statuses.includes(s));
  if (!sameStatuses) count += 1;
  return count;
}

// ---------- drafts (per ticket, per browser tab) ----------
const DRAFT_PREFIX = 'danoa:admin-support-draft:';
export interface TicketDraft { body: string; mode: 'reply' | 'note' }

export function readDraft(ticketId: string): TicketDraft {
  try {
    const raw = window.sessionStorage.getItem(DRAFT_PREFIX + ticketId);
    if (!raw) return { body: '', mode: 'reply' };
    const parsed = JSON.parse(raw) as Partial<TicketDraft>;
    return { body: typeof parsed.body === 'string' ? parsed.body : '', mode: parsed.mode === 'note' ? 'note' : 'reply' };
  } catch {
    return { body: '', mode: 'reply' };
  }
}

export function writeDraft(ticketId: string, draft: TicketDraft) {
  try {
    if (!draft.body.trim()) window.sessionStorage.removeItem(DRAFT_PREFIX + ticketId);
    else window.sessionStorage.setItem(DRAFT_PREFIX + ticketId, JSON.stringify(draft));
  } catch { /* storage unavailable – draft stays in memory only */ }
}

export const SCHEME_STORAGE_KEY = 'danoa_admin_support_scheme';
export function readScheme(): 'light' | 'dark' {
  try {
    return window.localStorage.getItem(SCHEME_STORAGE_KEY) === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}
export function writeScheme(value: 'light' | 'dark') {
  try { window.localStorage.setItem(SCHEME_STORAGE_KEY, value); } catch { /* ignore */ }
}
