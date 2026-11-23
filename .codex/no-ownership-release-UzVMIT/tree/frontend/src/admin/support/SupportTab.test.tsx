import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../../design-system/components';
import SupportTab from './SupportTab';

const T1 = '11111111-1111-4111-8111-111111111111';
const T2 = '22222222-2222-4222-8222-222222222222';
const iso = (minAgo: number) => new Date(Date.now() - minAgo * 60000).toISOString();

const summary = (id: string, code: string, overrides: Record<string, unknown> = {}) => ({
  id, code, userId: 'u1', userName: 'علی', userPhone: '0912***4567', userAge: 12, subject: `موضوع ${code}`,
  category: 'technical', priority: 'normal', status: 'open', assignedAdminUsername: null, lastMessageAt: iso(30),
  createdAt: iso(600), updatedAt: '2026-10-25T10:00:00.000Z', resolvedAt: null, awaitingSince: iso(30), lastAdminReplyAt: null,
  unanswered: true, overdue: false, canRevealPhone: false, ...overrides
});

const detail = (id: string, code: string, overrides: Record<string, unknown> = {}) => ({
  ...summary(id, code, overrides),
  context: { userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/129.0 Safari/537.36', sourcePath: '/chat', viewport: '1280x720' },
  messages: [
    { id: 'm1', kind: 'user', authorType: 'user', authorId: 'u1', authorName: 'علی', body: 'سلام، مشکل دارم', isInternal: false, createdAt: iso(60) },
    { id: 'm2', kind: 'reply', authorType: 'admin', authorId: 'root', authorName: 'پشتیبانی', body: 'در حال بررسی', isInternal: false, createdAt: iso(50) },
    { id: 'm3', kind: 'note', authorType: 'admin', authorId: 'root', authorName: 'پشتیبانی', body: 'یادداشت محرمانه', isInternal: true, createdAt: iso(40) },
    { id: 'm4', kind: 'event', authorType: 'system', authorId: 'root', authorName: 'دانوآ', body: 'root اولویت را تغییر داد.', isInternal: true, createdAt: iso(35) }
  ],
  userTickets: [], userTicketCount: 0, ...overrides
});

type Call = { method: string; url: string; body: any };
type Handler = (call: Call) => Response | undefined;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function installApi(override?: Handler) {
  const calls: Call[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method || 'GET').toUpperCase();
    const call = { method, url, body: init?.body ? JSON.parse(String(init.body)) : null };
    calls.push(call);
    const custom = override?.(call);
    if (custom) return custom;
    const path = url.split('?')[0];
    if (path === '/api/admin/support' && method === 'GET') return json({ items: [summary(T1, 'SUP-AAA1'), summary(T2, 'SUP-AAA2', { status: 'in_progress', assignedAdminUsername: 'root', unanswered: false, awaitingSince: null })], total: 2, page: 1, pageSize: 25 });
    if (path === '/api/admin/support/stats') return json({ stats: { byStatus: { open: 4, in_progress: 2, waiting_user: 1, resolved: 9, closed: 3 }, active: 7, unanswered: 3, overdue: 1, mine: 2, unassigned: 4, firstResponse: { averageSeconds: 3600, sample: 5, windowDays: 30 }, slaHours: 24, generatedAt: iso(0) } });
    if (path === '/api/admin/support/admins') return json({ items: [{ username: 'root', role: 'superadmin' }, { username: 'mina', role: 'support' }], me: 'root' });
    if (path === '/api/admin/support/templates') return json({ items: [{ id: 't1', title: 'درخواست تصویر', body: 'سلام {{userName}}، برای {{code}} تصویر بفرستید.', category: null, createdBy: 'root', createdAt: iso(10), updatedAt: iso(10) }] });
    if (path === '/api/admin/support/bulk') return json({ updated: call.body.ids, unchanged: [], failed: [] });
    if (path === `/api/admin/support/${T1}` && method === 'GET') return json({ item: detail(T1, 'SUP-AAA1') });
    if (path === `/api/admin/support/${T1}/messages`) return json({ item: detail(T1, 'SUP-AAA1') }, 201);
    if (path === `/api/admin/support/${T1}` && method === 'PATCH') return json({ item: detail(T1, 'SUP-AAA1', { ...call.body, expectedUpdatedAt: undefined }), changed: true });
    return json({ message: 'نامشخص' }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
  return calls;
}

const renderTab = () => render(<ToastProvider><SupportTab adminIdentity={{ username: 'root', role: 'support' }} /></ToastProvider>);

describe('Admin SupportTab', () => {
  beforeEach(() => { window.history.replaceState(null, '', '/admin-secure-9x7k?tab=support'); window.sessionStorage.clear(); });
  afterEach(() => { window.history.replaceState(null, '', '/'); });

  it('renders the dashboard strip and the ticket list with masked phones and markers', async () => {
    installApi();
    renderTab();
    expect(await screen.findByText('SUP-AAA1')).toBeInTheDocument();
    expect(screen.getAllByText('0912***4567').length).toBeGreaterThan(0);
    const stats = screen.getByRole('region', { name: 'خلاصه‌ی وضعیت پشتیبانی' });
    await waitFor(() => expect(within(stats).getByRole('button', { name: /بدون پاسخ/ })).toHaveTextContent('۳'));
    expect(within(stats).getByText('۱ ساعت')).toBeInTheDocument();
    expect(screen.getByText('پیام جدید کاربر')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /همه فعال/ })).toHaveAttribute('aria-pressed', 'true');
  });

  it('applies a preset server-side and persists it in the URL', async () => {
    const calls = installApi();
    renderTab();
    await screen.findByText('SUP-AAA1');
    await userEvent.click(within(screen.getByRole('group', { name: 'نماهای آماده' })).getByRole('button', { name: /^بدون پاسخ/ }));
    await waitFor(() => expect(calls.some((c) => c.url.includes('unanswered=1') && c.url.includes('sort=unanswered'))).toBe(true));
    expect(window.location.search).toContain('unanswered=1');
  });

  it('opens a ticket, distinguishes message kinds and sends an internal note without status change', async () => {
    const calls = installApi();
    const user = userEvent.setup();
    renderTab();
    await user.click(await screen.findByText('موضوع SUP-AAA1'));
    expect(await screen.findByText('یادداشت محرمانه')).toBeInTheDocument();
    expect(screen.getAllByText('پاسخ عمومی').length).toBeGreaterThan(0);
    expect(screen.getAllByText('root اولویت را تغییر داد.')).toHaveLength(2); // thread + admin-only timeline
    expect(screen.getByText('Chrome 129')).toBeInTheDocument();
    expect(window.location.search).toContain(`ticket=${T1}`);

    await user.click(screen.getByRole('radio', { name: /یادداشت داخلی/ }));
    expect(screen.getByText(/یادداشت داخلی فقط برای پشتیبان‌ها/)).toBeInTheDocument();
    const box = screen.getByLabelText('متن یادداشت داخلی');
    await user.type(box, 'بررسی شد');
    await user.keyboard('{Control>}{Enter}{/Control}');
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/messages'))).toBe(true));
    const post = calls.find((c) => c.method === 'POST' && c.url.endsWith('/messages'))!;
    expect(post.body).toEqual({ body: 'بررسی شد', isInternal: true, expectedUpdatedAt: '2026-10-25T10:00:00.000Z' });
    expect(await screen.findByText('یادداشت داخلی ثبت شد.')).toBeInTheDocument();
  });

  it('rolls back an optimistic status change when the server fails', async () => {
    installApi((call) => (call.method === 'PATCH' ? json({ message: 'ذخیره ناموفق بود.' }, 500) : undefined));
    const user = userEvent.setup();
    renderTab();
    await user.click(await screen.findByText('موضوع SUP-AAA1'));
    const status = await screen.findByLabelText('وضعیت');
    await user.selectOptions(status, 'in_progress');
    expect(await screen.findByText('ذخیره ناموفق بود.')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText('وضعیت')).toHaveValue('open'));
  });

  it('shows the concurrency banner on 409 and keeps the draft', async () => {
    installApi((call) => (call.url.endsWith('/messages') ? json({ error: 'TICKET_CONFLICT', message: 'این درخواست در همین حین تغییر کرده است.' }, 409) : undefined));
    const user = userEvent.setup();
    renderTab();
    await user.click(await screen.findByText('موضوع SUP-AAA1'));
    const box = await screen.findByLabelText('متن پاسخ به کاربر');
    await user.type(box, 'پاسخ من');
    await user.click(screen.getByRole('button', { name: 'پاسخ و حل‌شده' }));
    expect(await screen.findByText(/برای دیدن آخرین نسخه تازه‌سازی کنید/)).toBeInTheDocument();
    expect(screen.getByLabelText('متن پاسخ به کاربر')).toHaveValue('پاسخ من');
  });

  it('inserts a reply template with variables substituted', async () => {
    installApi();
    const user = userEvent.setup();
    renderTab();
    await user.click(await screen.findByText('موضوع SUP-AAA1'));
    await screen.findByText('یادداشت محرمانه');
    await user.click(screen.getByRole('button', { name: 'پاسخ آماده' }));
    await user.click(await screen.findByRole('button', { name: 'درج' }));
    await waitFor(() => expect(screen.getByLabelText('متن پاسخ به کاربر')).toHaveValue('سلام علی، برای SUP-AAA1 تصویر بفرستید.'));
  });

  it('runs a confirmed bulk action on the selected rows', async () => {
    const calls = installApi();
    const user = userEvent.setup();
    renderTab();
    await user.click(await screen.findByLabelText('انتخاب SUP-AAA1'));
    await user.click(screen.getByLabelText('انتخاب SUP-AAA2'));
    expect(screen.getByText('۲ مورد انتخاب شد')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'برداشتن' }));
    await user.click(await screen.findByRole('button', { name: 'انجام شود' }));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/bulk'))).toBe(true));
    expect(calls.find((c) => c.url.endsWith('/bulk'))!.body).toEqual({ ids: [T1, T2], action: 'assign_me', value: null });
    expect(await screen.findByText(/۲ درخواست به‌روزرسانی شد/)).toBeInTheDocument();
  });

  it('keyboard shortcuts work but never fire while typing', async () => {
    installApi();
    const user = userEvent.setup();
    renderTab();
    await screen.findByText('SUP-AAA1');
    const search = screen.getByPlaceholderText(/کد، موضوع/);
    await user.keyboard('/');
    expect(search).toHaveFocus();
    await user.type(search, 'jk?');
    expect(search).toHaveValue('jk?');
    expect(screen.queryByRole('dialog', { name: 'میان‌برهای صفحه‌کلید' })).not.toBeInTheDocument();
    act(() => { search.blur(); });
    fireEvent.keyDown(document.body, { key: 'j' });
    expect(screen.getByText('موضوع SUP-AAA1').closest('button')).toHaveFocus();
    fireEvent.keyDown(document.body, { key: 'j' });
    expect(screen.getByText('موضوع SUP-AAA2').closest('button')).toHaveFocus();
    fireEvent.keyDown(document.body, { key: '?' });
    expect(await screen.findByRole('dialog', { name: 'میان‌برهای صفحه‌کلید' })).toBeInTheDocument();
  });

  it('shows a Persian error state with retry when the list fails', async () => {
    let fail = true;
    installApi((call) => (fail && call.url.startsWith('/api/admin/support?') ? json({ message: 'ارتباط با پایگاه داده برقرار نشد.' }, 500) : undefined));
    const user = userEvent.setup();
    renderTab();
    expect(await screen.findByText('ارتباط با پایگاه داده برقرار نشد.')).toBeInTheDocument();
    fail = false;
    await user.click(screen.getByRole('button', { name: 'تلاش دوباره' }));
    expect(await screen.findByText('SUP-AAA1')).toBeInTheDocument();
  });
});
