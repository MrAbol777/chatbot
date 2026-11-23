import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AdminPanel from './AdminPanel';
import { ToastProvider } from './design-system/components';

const response = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });

const monitoringPayload = {
  meta: { range: '24h', from: '2026-08-26T00:00:00.000Z', to: '2026-08-27T00:00:00.000Z', generatedAt: '2026-08-27T00:00:00.000Z', bucketSeconds: 3600, environment: 'test', requestMetricsSampled: false, thresholds: { errorRatePercent: 5, p95LatencyMs: 5000, minimumRequests: 20 } },
  health: [],
  kpis: {
    totalUsers: 150,
    activeUsers: { value: 42, changePct: 4 },
    requests: { value: 320, changePct: 8 },
    successRate: { value: 99, changePct: 1 },
    errorRate: { value: 1, changePct: -1 },
    p95LatencyMs: { value: 1200, changePct: -5 },
    noaSpent: { value: 38, changePct: 2 },
    tokens: { value: 12800, source: 'recorded' }
  },
  traffic: [],
  users: {
    total: 150,
    active: 42,
    newUsers: { value: 12, changePct: 20 },
    returningUsers: 30,
    suspendedUsers: 2,
    activationRate: 75,
    series: []
  },
  capabilities: [], providers: [],
  queues: { images: {}, videos: {}, staleImages: 0, staleVideos: 0 },
  noa: { captured: [], unresolved: { total: 0, amount: 0 } },
  storage: { image: { status: 'healthy', writable: true, freePercent: 50 }, video: { status: 'disabled', writable: false, freePercent: null } },
  alerts: [{ id: 'a1', severity: 'warning', title: 'هشدار آزمایشی', description: 'شرح', target: 'errors' }],
  recentErrors: [], topErrors: [],
  process: { uptimeSeconds: 60, rssMb: 80, heapUsedMb: 40, cpuPercent: 2, eventLoopUtilizationPercent: 3, nodeVersion: 'v20.0.0' }
};

const mockAdminApi = (role: string, username = 'root') => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/admin/me') return response({ admin: { id: 'admin-1', username, role } });
      if (url === '/api/admin/monitoring/overview?range=24h') return response(monitoringPayload);
      if (url.startsWith('/api/admin/users?')) return response({ items: [], total: 0, page: 1, pageSize: 10 });
      if (url === '/api/admin/moderation/flagged') return response({ users: [], images: [] });
      return response({});
    })
  );
};

const renderPanel = () => render(
  <ToastProvider>
    <AdminPanel />
  </ToastProvider>
);

describe('AdminPanel navigation, access and structure', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/');
    document.documentElement.removeAttribute('data-color-mode');
    window.localStorage.clear();
    mockAdminApi('superadmin');
  });

  it('groups pages into real links, shows one page title and loads only the active page', async () => {
    const user = userEvent.setup();
    renderPanel();

    expect(screen.getByRole('link', { name: 'پرش به محتوای اصلی' })).toHaveAttribute('href', '#admin-main-content');
    const nav = await screen.findByRole('navigation', { name: 'بخش‌های مدیریتی' });
    expect(within(nav).getByRole('link', { name: 'داشبورد' })).toHaveAttribute('aria-current', 'page');
    expect(within(nav).getByRole('list', { name: 'مالی' })).toBeInTheDocument();
    expect(within(nav).getByRole('link', { name: 'نوآ و قیمت‌گذاری' })).toHaveAttribute('href', '/?tab=noaFinance');

    // One page title; the old shell used three overlapping headings.
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1, name: 'داشبورد' })).toBeInTheDocument();
    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/admin/monitoring/overview?range=24h', { credentials: 'include' }));

    await user.click(within(nav).getByRole('link', { name: 'کاربران' }));
    const title = screen.getByRole('heading', { level: 1, name: 'کاربران' });
    await waitFor(() => expect(title).toHaveFocus());
    expect(window.location.search).toBe('?tab=users');
    expect(within(nav).getByRole('link', { name: 'کاربران' })).toHaveAttribute('aria-current', 'page');
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).startsWith('/api/admin/users?'))).toBe(true));
    expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes('/api/admin/config'))).toBe(false);
    expect(document.title).toBe('کاربران · مدیریت دانوآ');
  });

  it('follows the browser back button', async () => {
    const user = userEvent.setup();
    renderPanel();
    const nav = await screen.findByRole('navigation', { name: 'بخش‌های مدیریتی' });
    await user.click(within(nav).getByRole('link', { name: 'ایمنی و نظارت' }));
    expect(screen.getByRole('heading', { level: 1, name: 'ایمنی و نظارت' })).toBeInTheDocument();

    act(() => { window.history.back(); });
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'داشبورد' })).toBeInTheDocument());
  });

  it('opens a deep link to a page only some roles see, without bouncing to the dashboard', async () => {
    window.history.replaceState(null, '', '/?tab=moderation');
    renderPanel();
    expect(await screen.findByRole('heading', { level: 1, name: 'ایمنی و نظارت' })).toBeInTheDocument();
    expect(window.location.search).toBe('?tab=moderation');
  });

  it('restricts pages by role and redirects a forbidden deep link', async () => {
    mockAdminApi('finance', 'finance_officer');
    window.history.replaceState(null, '', '/?tab=config');
    renderPanel();

    const nav = await screen.findByRole('navigation', { name: 'بخش‌های مدیریتی' });
    expect(await screen.findByText('finance_officer')).toBeInTheDocument();
    expect(screen.getByText('مالی', { selector: 'small' })).toBeInTheDocument();
    expect(within(nav).getByRole('link', { name: 'نوآ و قیمت‌گذاری' })).toBeInTheDocument();
    expect(within(nav).queryByRole('link', { name: 'تنظیمات سیستم' })).not.toBeInTheDocument();
    expect(within(nav).queryByRole('link', { name: 'ارائه‌دهندگان AI' })).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'داشبورد' })).toBeInTheDocument());
    expect(window.location.search).toBe('?tab=dashboard');
    expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes('/api/admin/config'))).toBe(false);
  });

  it('opens and closes the mobile drawer with the keyboard and returns focus', async () => {
    const user = userEvent.setup();
    renderPanel();
    await screen.findByRole('navigation', { name: 'بخش‌های مدیریتی' });
    const menu = screen.getByRole('button', { name: 'باز کردن منو' });
    expect(menu).toHaveAttribute('aria-expanded', 'false');

    await user.click(menu);
    expect(menu).toHaveAttribute('aria-expanded', 'true');
    expect(document.getElementById('admin-sidebar')).toHaveClass('is-open');
    expect(screen.getByRole('link', { name: 'داشبورد' })).toHaveFocus();

    await user.keyboard('{Escape}');
    expect(menu).toHaveAttribute('aria-expanded', 'false');
    expect(document.getElementById('admin-sidebar')).not.toHaveClass('is-open');
    expect(menu).toHaveFocus();
  });

  it('is always dark, never saves a preference, and restores the page when it closes', () => {
    document.documentElement.setAttribute('data-color-mode', 'light');
    const { unmount } = renderPanel();
    expect(document.documentElement).toHaveAttribute('data-color-mode', 'dark');
    expect(document.documentElement.style.colorScheme).toBe('dark');

    // The shared color-mode sync re-applying the user's preference must not win.
    act(() => { document.documentElement.setAttribute('data-color-mode', 'light'); });
    return waitFor(() => expect(document.documentElement).toHaveAttribute('data-color-mode', 'dark')).then(() => {
      expect(window.localStorage.getItem('danoa_color_mode')).toBeNull();
      unmount();
      expect(document.documentElement).toHaveAttribute('data-color-mode', 'light');
    });
  });
});
