export type Health = 'problem' | 'warning' | 'healthy';
export type UserFilter = 'all' | 'problems' | 'inactive';
export type TimelineRange = '24h' | '7d' | '30d' | '90d';
export type EventKind = 'account' | 'chat' | 'image' | 'video' | 'payment' | 'support' | 'request' | 'error';
export type Severity = 'info' | 'warning' | 'error';

export type UserRow = {
  userId: string;
  name: string | null;
  phoneMasked: string | null;
  registeredAt: string;
  lastActive: string | null;
  isBanned: boolean;
  errors7d: number;
  failedRequests7d: number;
  failedGenerations7d: number;
  health: Health;
};

export type UsersPayload = {
  items: UserRow[];
  meta: { total: number; generatedAt: string };
};

export type TimelineEvent = {
  id: string;
  timestamp: string;
  kind: EventKind | string;
  type: string;
  severity: Severity;
  detail: Record<string, string | number | boolean | null>;
};

export type TimelineSummary = {
  requests: number;
  failedRequests: number;
  serverErrors: number;
  errorsLogged: number;
  chatMessagesSent: number;
  images: { total: number; failed: number };
  videos: { total: number; failed: number };
  supportTickets: number;
  lastError: { timestamp: string; type: string; endpoint: string | null; requestId: string | null } | null;
};

export type TimelineUser = {
  userId: string;
  name: string | null;
  phoneMasked: string | null;
  age: number | null;
  registeredAt: string;
  lastActive: string | null;
  isBanned: boolean;
};

export type TimelinePayload = {
  user: TimelineUser;
  summary: TimelineSummary;
  events: TimelineEvent[];
  nextCursor: string | null;
};

export const HEALTH_LABELS: Record<Health, string> = {
  problem: 'مشکل',
  warning: 'نیازمند توجه',
  healthy: 'سالم'
};

export const USER_FILTERS: Array<{ value: UserFilter; label: string }> = [
  { value: 'all', label: 'همه' },
  { value: 'problems', label: 'دارای مشکل' },
  { value: 'inactive', label: 'غیرفعال' }
];

export const RANGE_OPTIONS: Array<{ value: TimelineRange; label: string }> = [
  { value: '24h', label: '۲۴ ساعت' },
  { value: '7d', label: '۷ روز' },
  { value: '30d', label: '۳۰ روز' },
  { value: '90d', label: '۹۰ روز' }
];

/** Kind chips. "خطا" covers both failed requests and logged errors. */
export const KIND_CHIPS: Array<{ key: string; label: string; kinds: string[] }> = [
  { key: 'chat', label: 'چت', kinds: ['chat'] },
  { key: 'image', label: 'تصویر', kinds: ['image'] },
  { key: 'video', label: 'ویدیو', kinds: ['video'] },
  { key: 'payment', label: 'پرداخت', kinds: ['payment'] },
  { key: 'support', label: 'پشتیبانی', kinds: ['support'] },
  { key: 'error', label: 'خطا', kinds: ['request', 'error'] }
];

export const EVENT_LABELS: Record<string, string> = {
  registered: 'ثبت‌نام',
  login_verified: 'ورود به حساب',
  message_sent: 'ارسال پیام',
  message_received: 'دریافت پاسخ',
  chat_failed: 'خطا در پاسخ‌دهی',
  image_requested: 'درخواست تصویر',
  image_completed: 'تصویر ساخته شد',
  image_failed: 'ساخت تصویر ناموفق',
  image_edit_requested: 'درخواست ویرایش تصویر',
  image_edit_failed: 'ویرایش تصویر ناموفق',
  video_requested: 'درخواست ویدیو',
  video_completed: 'ویدیو ساخته شد',
  video_failed: 'ساخت ویدیو ناموفق',
  receipt_submitted: 'ثبت رسید پرداخت',
  receipt_approved: 'تأیید رسید',
  receipt_rejected: 'رد رسید',
  noa_charged: 'کسر نوآ',
  ticket_created: 'ثبت تیکت پشتیبانی',
  ticket_resolved: 'حل شدن تیکت',
  request_failed: 'درخواست ناموفق',
  error_logged: 'ثبت خطای سیستم'
};

export const KIND_LABELS: Record<string, string> = {
  account: 'حساب',
  chat: 'چت',
  image: 'تصویر',
  video: 'ویدیو',
  payment: 'پرداخت',
  support: 'پشتیبانی',
  request: 'درخواست',
  error: 'خطا'
};

export const DETAIL_LABELS: Record<string, string> = {
  statusCode: 'کد',
  method: 'متد',
  route: 'مسیر',
  durationMs: 'مدت',
  requestId: 'شناسه درخواست',
  errorType: 'نوع خطا',
  endpoint: 'مسیر',
  fingerprint: 'اثرانگشت',
  message: 'پیام',
  errorCode: 'کد خطا',
  model: 'مدل',
  provider: 'ارائه‌دهنده',
  ticketCode: 'تیکت',
  category: 'دسته',
  status: 'وضعیت',
  amount: 'مبلغ',
  actionKey: 'عملیات',
  responseTimeMs: 'زمان پاسخ'
};

export const faNumber = (value: number) =>
  new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 0 }).format(Number.isFinite(value) ? value : 0);

const parse = (value?: string | null) => {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

export const formatDate = (value?: string | null) => {
  const date = parse(value);
  if (!date) return '—';
  return new Intl.DateTimeFormat('fa-IR', { year: 'numeric', month: 'long', day: 'numeric' }).format(date);
};

export const formatDateTime = (value?: string | null) => {
  const date = parse(value);
  if (!date) return '—';
  return new Intl.DateTimeFormat('fa-IR', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(date);
};

export const formatTime = (value: string) => {
  const date = parse(value);
  if (!date) return '—';
  return new Intl.DateTimeFormat('fa-IR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(date);
};

export const formatRelative = (value?: string | null) => {
  const date = parse(value);
  if (!date) return 'بدون فعالیت';
  const minutes = Math.floor(Math.max(0, Date.now() - date.getTime()) / 60_000);
  if (minutes < 1) return 'همین الان';
  if (minutes < 60) return `${faNumber(minutes)} دقیقه پیش`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${faNumber(hours)} ساعت پیش`;
  return `${faNumber(Math.floor(hours / 24))} روز پیش`;
};

const dayKey = (date: Date) => `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;

export type DayGroup = { key: string; label: string; events: TimelineEvent[] };

/** Groups events (kept in the given order) by local calendar day. */
export function groupByDay(events: TimelineEvent[], now: Date = new Date()): DayGroup[] {
  const today = dayKey(now);
  const yesterday = dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
  const groups: DayGroup[] = [];
  for (const event of events) {
    const date = parse(event.timestamp);
    const key = date ? dayKey(date) : 'unknown';
    let group = groups[groups.length - 1];
    if (!group || group.key !== key) {
      const full = date
        ? new Intl.DateTimeFormat('fa-IR', { weekday: 'long', month: 'long', day: 'numeric' }).format(date)
        : 'زمان نامشخص';
      const label = key === today ? `امروز · ${full}` : key === yesterday ? `دیروز · ${full}` : full;
      group = { key, label, events: [] };
      groups.push(group);
    }
    group.events.push(event);
  }
  return groups;
}

export type DetailChip = {
  key: string;
  label: string;
  value: string;
  ltr: boolean;
  copy?: boolean;
  tone?: 'danger';
};

const scalar = (value: unknown) => (value === null || value === undefined || value === '' ? null : String(value));

/** Turns the detail record into labelled chips, only for keys that are present. */
export function buildChips(detail: TimelineEvent['detail'] | undefined | null): DetailChip[] {
  if (!detail) return [];
  const chips: DetailChip[] = [];
  const used = new Set<string>();
  const take = (key: string) => {
    used.add(key);
    return scalar(detail[key]);
  };

  const status = take('statusCode');
  if (status) {
    chips.push({
      key: 'statusCode',
      label: DETAIL_LABELS.statusCode,
      value: status,
      ltr: true,
      tone: Number(status) >= 400 ? 'danger' : undefined
    });
  }
  const method = take('method');
  const route = take('route');
  if (method || route) {
    chips.push({ key: 'route', label: 'مسیر', value: [method, route].filter(Boolean).join(' '), ltr: true });
  }
  const endpoint = take('endpoint');
  if (endpoint && endpoint !== route) chips.push({ key: 'endpoint', label: DETAIL_LABELS.endpoint, value: endpoint, ltr: true });

  for (const key of ['errorType', 'errorCode', 'provider', 'model', 'ticketCode', 'actionKey']) {
    const value = take(key);
    if (value) chips.push({ key, label: DETAIL_LABELS[key], value, ltr: true });
  }
  for (const key of ['category', 'status']) {
    const value = take(key);
    if (value) chips.push({ key, label: DETAIL_LABELS[key], value, ltr: false });
  }
  const amount = take('amount');
  if (amount) {
    const num = Number(amount);
    chips.push({ key: 'amount', label: DETAIL_LABELS.amount, value: Number.isFinite(num) ? faNumber(num) : amount, ltr: false });
  }
  for (const key of ['durationMs', 'responseTimeMs']) {
    const value = take(key);
    if (value) {
      const num = Number(value);
      chips.push({ key, label: DETAIL_LABELS[key], value: Number.isFinite(num) ? `${faNumber(num)} میلی‌ثانیه` : value, ltr: false });
    }
  }
  const fingerprint = take('fingerprint');
  if (fingerprint) chips.push({ key: 'fingerprint', label: DETAIL_LABELS.fingerprint, value: fingerprint, ltr: true });
  const requestId = take('requestId');
  if (requestId) chips.push({ key: 'requestId', label: DETAIL_LABELS.requestId, value: requestId, ltr: true, copy: true });
  const message = take('message');
  if (message) chips.push({ key: 'message', label: DETAIL_LABELS.message, value: message, ltr: false });

  for (const key of Object.keys(detail)) {
    if (used.has(key)) continue;
    const value = scalar(detail[key]);
    if (value) chips.push({ key, label: DETAIL_LABELS[key] || key, value, ltr: true });
  }
  return chips;
}
