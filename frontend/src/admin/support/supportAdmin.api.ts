import type {
  AdminTicketDetail, AssignableAdmin, BulkAction, ReplyNextStatus, ReplyTemplate, SupportStats,
  TicketCategory, TicketFieldChanges, TicketFilters, TicketListResult
} from './supportAdmin.model';
import { PAGE_SIZE } from './supportAdmin.model';
import { filtersToApiQuery } from './supportAdmin.utils';

const BASE = '/api/admin/support';
const NETWORK_ERROR = 'ارتباط با سرور برقرار نشد. اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.';

export class SupportApiError extends Error {
  status: number;
  code: string;

  constructor(message: string, status = 0, code = '') {
    super(message);
    this.name = 'SupportApiError';
    this.status = status;
    this.code = code;
  }
}

export const isConflict = (error: unknown) => error instanceof SupportApiError && error.status === 409;
export const isAbort = (error: unknown) => error instanceof DOMException && error.name === 'AbortError';

export const errorMessage = (error: unknown, fallback: string) => {
  if (error instanceof SupportApiError && error.message) return error.message;
  if (error instanceof Error && error.message && /[؀-ۿ]/.test(error.message)) return error.message;
  return fallback;
};

async function request<T>(path: string, fallback: string, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${BASE}${path}`, {
      credentials: 'include',
      ...init,
      headers: init.body ? { 'Content-Type': 'application/json', ...(init.headers || {}) } : init.headers
    });
  } catch (error) {
    if (isAbort(error)) throw error;
    throw new SupportApiError(NETWORK_ERROR);
  }
  if (response.status === 401) {
    window.location.href = '/admin/login';
    throw new SupportApiError('نشست مدیریت منقضی شده است. دوباره وارد شوید.', 401, 'UNAUTHORIZED');
  }
  let payload: unknown = null;
  try { payload = await response.json(); } catch { /* empty or non-JSON body */ }
  if (!response.ok) {
    const record = (payload && typeof payload === 'object' ? payload : {}) as { message?: unknown; error?: unknown };
    const message = typeof record.message === 'string' && record.message.trim() ? record.message : fallback;
    if (response.status === 403 && message === fallback) {
      throw new SupportApiError('سطح دسترسی شما برای این کار کافی نیست.', 403, String(record.error || ''));
    }
    throw new SupportApiError(message, response.status, String(record.error || ''));
  }
  return payload as T;
}

const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });

export const fetchTickets = (filters: TicketFilters, signal?: AbortSignal) =>
  request<TicketListResult>(`?${filtersToApiQuery(filters, PAGE_SIZE).toString()}`, 'دریافت فهرست درخواست‌ها انجام نشد.', { signal });

export const fetchStats = async (signal?: AbortSignal) =>
  (await request<{ stats: SupportStats }>('/stats', 'دریافت آمار پشتیبانی انجام نشد.', { signal })).stats;

export const fetchAdmins = () =>
  request<{ items: AssignableAdmin[]; me: string }>('/admins', 'دریافت فهرست مدیران انجام نشد.');

export const fetchTicket = async (id: string, signal?: AbortSignal) =>
  (await request<{ item: AdminTicketDetail }>(`/${encodeURIComponent(id)}`, 'دریافت جزئیات درخواست انجام نشد.', { signal })).item;

export const updateTicket = async (id: string, changes: TicketFieldChanges, expectedUpdatedAt?: string | null) =>
  request<{ item: AdminTicketDetail; changed: boolean }>(
    `/${encodeURIComponent(id)}`,
    'ذخیره‌ی تغییرات درخواست انجام نشد.',
    json('PATCH', { ...changes, ...(expectedUpdatedAt ? { expectedUpdatedAt } : {}) })
  );

export const sendReply = async (
  id: string,
  input: { body: string; isInternal: boolean; nextStatus?: ReplyNextStatus; expectedUpdatedAt?: string | null }
) => (await request<{ item: AdminTicketDetail }>(
  `/${encodeURIComponent(id)}/messages`,
  input.isInternal ? 'ثبت یادداشت داخلی انجام نشد.' : 'ارسال پاسخ انجام نشد.',
  json('POST', {
    body: input.body,
    isInternal: input.isInternal,
    ...(input.isInternal ? {} : { nextStatus: input.nextStatus || 'waiting_user' }),
    ...(input.expectedUpdatedAt ? { expectedUpdatedAt: input.expectedUpdatedAt } : {})
  })
)).item;

export const revealPhone = async (id: string) =>
  (await request<{ phone: string | null }>(`/${encodeURIComponent(id)}/phone`, 'نمایش شماره‌ی کامل انجام نشد.')).phone;

export const bulkUpdate = (ids: string[], action: BulkAction, value?: string | null) =>
  request<{ updated: string[]; unchanged: string[]; failed: Array<{ id: string; error: string }> }>(
    '/bulk', 'عملیات گروهی انجام نشد.', json('POST', { ids, action, value })
  );

export const fetchTemplates = async () =>
  (await request<{ items: ReplyTemplate[] }>('/templates', 'دریافت پاسخ‌های آماده انجام نشد.')).items;

export interface TemplateInput { title: string; body: string; category: TicketCategory | null }

export const createTemplate = async (input: TemplateInput) =>
  (await request<{ item: ReplyTemplate }>('/templates', 'ذخیره‌ی پاسخ آماده انجام نشد.', json('POST', input))).item;

export const updateTemplate = async (id: string, input: Partial<TemplateInput>) =>
  (await request<{ item: ReplyTemplate }>(`/templates/${encodeURIComponent(id)}`, 'ویرایش پاسخ آماده انجام نشد.', json('PATCH', input))).item;

export const deleteTemplate = (id: string) =>
  request<{ success: boolean }>(`/templates/${encodeURIComponent(id)}`, 'حذف پاسخ آماده انجام نشد.', { method: 'DELETE' });

export const exportUrl = (filters: TicketFilters) => {
  const params = filtersToApiQuery({ ...filters, page: 1 }, PAGE_SIZE);
  params.delete('page');
  params.delete('pageSize');
  return `${BASE}/export.csv?${params.toString()}`;
};
