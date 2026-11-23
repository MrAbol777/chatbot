export type SupportCategory = 'technical' | 'account' | 'billing' | 'suggestion' | 'other';
export type SupportStatus = 'open' | 'in_progress' | 'waiting_user' | 'resolved' | 'closed';

export type SupportMessage = {
  id: string;
  authorType: 'user' | 'admin' | 'system';
  authorName: string;
  body: string;
  isInternal?: boolean;
  createdAt: string;
};

export type SupportTicket = {
  id: string;
  code: string;
  userId?: string;
  userName?: string | null;
  userPhone?: string | null;
  userAge?: number | null;
  subject: string;
  category: SupportCategory;
  priority: 'normal' | 'high' | 'urgent';
  status: SupportStatus;
  assignedAdminUsername?: string | null;
  lastMessageAt: string;
  createdAt: string;
  updatedAt: string;
  resolvedAt?: string | null;
  context?: Record<string, unknown> | string | null;
  messages: SupportMessage[];
};

type ApiResponse = { item?: SupportTicket; items?: SupportTicket[]; message?: string; error?: string };

export type SupportErrorKind = 'network' | 'auth' | 'forbidden' | 'not_found' | 'rate_limited' | 'invalid' | 'server' | 'unknown';

export const AUTH_EXPIRED_EVENT = 'danoa:auth-expired';

const supportErrorMessages: Record<SupportErrorKind, string> = {
  network: 'اتصال برقرار نشد. اینترنت خود را بررسی کنید و دوباره تلاش کنید.',
  auth: 'نشست شما به پایان رسیده است. لطفاً دوباره وارد حساب شوید.',
  forbidden: 'اجازه‌ی دسترسی به این بخش را ندارید.',
  not_found: 'این درخواست پیدا نشد.',
  rate_limited: 'تعداد درخواست‌ها زیاد است. چند لحظه بعد دوباره تلاش کنید.',
  invalid: 'اطلاعات واردشده کامل یا معتبر نیست. لطفاً بررسی کنید.',
  server: 'سرور پشتیبانی موقتاً در دسترس نیست. چند دقیقه بعد دوباره تلاش کنید.',
  unknown: 'ارتباط با پشتیبانی برقرار نشد. دوباره تلاش کنید.'
};

export class SupportError extends Error {
  readonly kind: SupportErrorKind;
  readonly status: number | null;

  constructor(kind: SupportErrorKind, status: number | null = null, message = supportErrorMessages[kind]) {
    super(message);
    this.name = 'SupportError';
    this.kind = kind;
    this.status = status;
  }
}

// Only a readable Persian sentence from the server may reach the user; codes like INVALID_BEARER_CREDENTIAL never do.
const isFriendlyServerMessage = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= 300 && /[؀-ۿ]/.test(value) && !/[A-Z]{3,}_[A-Z_]+/.test(value);

const kindFromStatus = (status: number): SupportErrorKind => {
  if (status === 401) return 'auth';
  if (status === 403) return 'forbidden';
  if (status === 404) return 'not_found';
  if (status === 429) return 'rate_limited';
  if (status === 400 || status === 409 || status === 413 || status === 422) return 'invalid';
  if (status >= 500) return 'server';
  return 'unknown';
};

export const getSupportErrorMessage = (error: unknown, fallback = supportErrorMessages.unknown) =>
  error instanceof SupportError ? error.message : fallback;

function authHeaders(): HeadersInit {
  try {
    const token = localStorage.getItem('chat_auth_token');
    return token ? { Authorization: `Bearer ${token}` } : {};
  } catch {
    return {};
  }
}

async function request(path: string, init: RequestInit = {}): Promise<ApiResponse> {
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', ...authHeaders(), ...(init.headers || {}) }
    });
  } catch {
    throw new SupportError('network');
  }
  const payload = (await response.json().catch(() => ({}))) as ApiResponse;
  if (!response.ok) {
    const kind = kindFromStatus(response.status);
    if (kind === 'auth' && typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(AUTH_EXPIRED_EVENT, { detail: { source: 'support' } }));
    const serverMessage = kind === 'invalid' || kind === 'not_found' || kind === 'rate_limited' || kind === 'forbidden' ? payload.message : undefined;
    throw new SupportError(kind, response.status, isFriendlyServerMessage(serverMessage) ? serverMessage : supportErrorMessages[kind]);
  }
  return payload;
}

export async function listSupportTickets() {
  const result = await request('/api/support');
  return Array.isArray(result.items) ? result.items : [];
}

export async function getSupportTicket(id: string) {
  const result = await request(`/api/support/${encodeURIComponent(id)}`);
  if (!result.item) throw new SupportError('not_found');
  return result.item;
}

export async function createSupportTicket(input: { subject: string; category: SupportCategory; message: string; context?: Record<string, unknown> }) {
  const result = await request('/api/support', { method: 'POST', body: JSON.stringify(input) });
  if (!result.item) throw new SupportError('unknown', null, 'درخواست ثبت نشد. دوباره تلاش کنید.');
  return result.item;
}

export async function sendSupportMessage(id: string, body: string) {
  const result = await request(`/api/support/${encodeURIComponent(id)}/messages`, { method: 'POST', body: JSON.stringify({ body }) });
  if (!result.item) throw new SupportError('unknown', null, 'پیام ارسال نشد. دوباره تلاش کنید.');
  return result.item;
}

export const supportCategoryLabels: Record<SupportCategory, string> = {
  technical: 'خطای فنی', account: 'حساب کاربری', billing: 'اعتبار و پرداخت', suggestion: 'پیشنهاد', other: 'موضوع دیگر'
};

export const supportStatusLabels: Record<SupportStatus, string> = {
  open: 'در انتظار بررسی', in_progress: 'در حال بررسی', waiting_user: 'منتظر پاسخ شما', resolved: 'حل‌شده', closed: 'بسته‌شده'
};
