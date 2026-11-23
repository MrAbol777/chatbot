import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import UserTimelineTab from './UserTimelineTab';
import { buildChips, groupByDay } from './userTimeline.model';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const row = (over: Record<string, unknown> = {}) => ({
  userId: 'u1',
  name: 'علی رضایی',
  phoneMasked: '0912***4567',
  registeredAt: '2026-10-01T10:00:00Z',
  lastActive: new Date().toISOString(),
  isBanned: false,
  errors7d: 3,
  failedRequests7d: 0,
  failedGenerations7d: 2,
  health: 'problem',
  ...over
});

const listPayload = (items: unknown[], total = items.length) => ({ items, meta: { total, generatedAt: '' } });

const at = (daysAgo: number, hour = 10) => {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  d.setHours(hour, 5, 0, 0);
  return d.toISOString();
};

const event = (over: Record<string, unknown> = {}) => ({
  id: 'e1',
  timestamp: at(0),
  kind: 'chat',
  type: 'message_sent',
  severity: 'info',
  detail: {},
  ...over
});

const timelinePayload = (events: unknown[], nextCursor: string | null = null) => ({
  user: { userId: 'u1', name: 'علی رضایی', phoneMasked: '0912***4567', age: 31, registeredAt: '2026-10-01T10:00:00Z', lastActive: at(0), isBanned: true },
  summary: {
    requests: 120,
    failedRequests: 4,
    serverErrors: 1,
    errorsLogged: 2,
    chatMessagesSent: 30,
    images: { total: 5, failed: 2 },
    videos: { total: 1, failed: 0 },
    supportTickets: 1,
    lastError: { timestamp: at(0), type: 'ProviderTimeout', endpoint: '/api/chat', requestId: 'req-last-1' }
  },
  events,
  nextCursor
});

const defaultEvents = [
  event({ id: 'e1', timestamp: at(0, 12), kind: 'image', type: 'image_failed', severity: 'error', detail: { requestId: 'req-img-9', statusCode: 502, provider: 'acme' } }),
  event({ id: 'e2', timestamp: at(0, 11), kind: 'chat', type: 'message_sent', severity: 'info' }),
  event({ id: 'e3', timestamp: at(1, 9), kind: 'support', type: 'ticket_created', severity: 'warning', detail: { ticketCode: 'T-100' } }),
  event({ id: 'e4', timestamp: at(1, 8), kind: 'account', type: 'brand_new_type', severity: 'info' })
];

let fetchMock: ReturnType<typeof vi.fn>;
const urls = () => fetchMock.mock.calls.map((c) => String(c[0]));
const lastUrl = () => urls()[urls().length - 1];

beforeEach(() => {
  fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/timeline')) return json(timelinePayload(defaultEvents));
    return json(listPayload([
      row(),
      row({ userId: 'u2', name: null, health: 'warning', errors7d: 0, failedGenerations7d: 0, failedRequests7d: 5 }),
      row({ userId: 'u3', name: 'سارا', health: 'healthy', errors7d: 0, failedGenerations7d: 0, isBanned: true })
    ]));
  });
  vi.stubGlobal('fetch', fetchMock);
});

describe('UserTimelineTab list', () => {
  it('renders users with health badges, banned badge and only non-zero counters', async () => {
    render(<UserTimelineTab />);
    expect(await screen.findByText('علی رضایی')).toBeInTheDocument();
    expect(screen.getByText('مشکل')).toBeInTheDocument();
    expect(screen.getByText('نیازمند توجه')).toBeInTheDocument();
    expect(screen.getByText('سالم')).toBeInTheDocument();
    expect(screen.getByText('مسدود')).toBeInTheDocument();
    expect(screen.getByText('بدون نام')).toBeInTheDocument();
    expect(screen.getAllByText(/تولید ناموفق/)).toHaveLength(1);
    expect(screen.getAllByText(/درخواست ناموفق/)).toHaveLength(1);
    expect(urls()[0]).toContain('filter=all');
    expect(urls()[0]).toContain('limit=50');
    expect(urls()[0]).toContain('offset=0');
  });

  it('sends filter and debounced search in the query string', async () => {
    render(<UserTimelineTab />);
    await screen.findByText('علی رضایی');
    await userEvent.setup().click(screen.getByRole('button', { name: 'دارای مشکل' }));
    await waitFor(() => expect(lastUrl()).toContain('filter=problems'));
    fireEvent.change(screen.getByLabelText('جست‌وجوی کاربران'), { target: { value: 'علی' } });
    await waitFor(() => expect(lastUrl()).toContain(`q=${encodeURIComponent('علی')}`));
    expect(lastUrl()).toContain('filter=problems');
  });

  it('loads more using the current offset', async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      return json(url.includes('offset=1') ? listPayload([row({ userId: 'u9', name: 'دوم' })], 2) : listPayload([row()], 2));
    });
    render(<UserTimelineTab />);
    await screen.findByText('علی رضایی');
    await userEvent.setup().click(screen.getByRole('button', { name: 'نمایش بیشتر' }));
    expect(await screen.findByText('دوم')).toBeInTheDocument();
    expect(screen.getByText('علی رضایی')).toBeInTheDocument();
    expect(lastUrl()).toContain('offset=1');
  });

  it('shows empty and error states', async () => {
    fetchMock.mockImplementation(async () => json(listPayload([])));
    const { unmount } = render(<UserTimelineTab />);
    expect(await screen.findByText('کاربری پیدا نشد')).toBeInTheDocument();
    unmount();
    fetchMock.mockImplementation(async () => json({ error: 'boom' }, 500));
    render(<UserTimelineTab />);
    expect(await screen.findByText('boom')).toBeInTheDocument();
  });
});

describe('UserTimelineTab detail', () => {
  const openFirst = async () => {
    const user = userEvent.setup();
    render(<UserTimelineTab />);
    await user.click(await screen.findByText('علی رضایی'));
    await screen.findByText('ثبت تیکت پشتیبانی');
    return user;
  };

  it('loads the timeline, header, summary and last error', async () => {
    await openFirst();
    const tlUrl = urls().find((u) => u.includes('/timeline'))!;
    expect(tlUrl).toContain('/users/u1/timeline');
    expect(tlUrl).toContain('range=7d');
    expect(tlUrl).toContain('limit=100');
    expect(tlUrl).not.toContain('kinds=');
    expect(screen.getByRole('heading', { name: 'علی رضایی' })).toBeInTheDocument();
    expect(screen.getByText('۳۱ سال')).toBeInTheDocument();
    expect(screen.getByText('مسدود')).toBeInTheDocument();
    expect(screen.getByText('آخرین خطا')).toBeInTheDocument();
    expect(screen.getByText('req-last-1')).toBeInTheDocument();
    expect(screen.getByText('ساخت تصویر ناموفق')).toBeInTheDocument();
    expect(screen.getByText('req-img-9')).toBeInTheDocument();
    // unknown future type is shown raw
    expect(screen.getByText('brand_new_type')).toBeInTheDocument();
  });

  it('groups events by day with today and yesterday headers', async () => {
    await openFirst();
    const today = screen.getByRole('region', { name: /^امروز/ });
    const yesterday = screen.getByRole('region', { name: /^دیروز/ });
    expect(within(today).getByText('ساخت تصویر ناموفق')).toBeInTheDocument();
    expect(within(today).getByText('ارسال پیام')).toBeInTheDocument();
    expect(within(yesterday).getByText('ثبت تیکت پشتیبانی')).toBeInTheDocument();
  });

  it('"فقط مشکل‌ها" hides info events client-side without refetching', async () => {
    const user = await openFirst();
    const calls = fetchMock.mock.calls.length;
    await user.click(screen.getByLabelText('فقط مشکل‌ها'));
    expect(screen.queryByText('ارسال پیام')).not.toBeInTheDocument();
    expect(screen.queryByText('brand_new_type')).not.toBeInTheDocument();
    expect(screen.getByText('ساخت تصویر ناموفق')).toBeInTheDocument();
    expect(screen.getByText('ثبت تیکت پشتیبانی')).toBeInTheDocument();
    expect(fetchMock.mock.calls.length).toBe(calls);
  });

  it('passes kinds and range to the API', async () => {
    const user = await openFirst();
    await user.click(screen.getByRole('button', { name: 'چت' }));
    await waitFor(() => expect(lastUrl()).toContain('kinds=chat'));
    await user.click(screen.getByRole('button', { name: 'خطا' }));
    await waitFor(() => expect(decodeURIComponent(lastUrl())).toContain('kinds=chat,request,error'));
    fireEvent.change(screen.getByLabelText('بازه زمانی'), { target: { value: '30d' } });
    await waitFor(() => expect(lastUrl()).toContain('range=30d'));
  });

  it('loads more with before=nextCursor and appends', async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('before=CUR1')) return json(timelinePayload([event({ id: 'e9', timestamp: at(3), type: 'registered', kind: 'account' })]));
      if (url.includes('/timeline')) return json(timelinePayload(defaultEvents, 'CUR1'));
      return json(listPayload([row()]));
    });
    const user = userEvent.setup();
    render(<UserTimelineTab />);
    await user.click(await screen.findByText('علی رضایی'));
    await screen.findByText('ثبت تیکت پشتیبانی');
    await user.click(screen.getByRole('button', { name: 'نمایش بیشتر' }));
    expect(await screen.findByText('ثبت‌نام', { selector: 'strong' })).toBeInTheDocument();
    expect(lastUrl()).toContain('before=CUR1');
    expect(screen.getByText('ثبت تیکت پشتیبانی')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'نمایش بیشتر' })).not.toBeInTheDocument();
  });

  it('shows a not-found state on 404', async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL) =>
      String(input).includes('/timeline') ? json({ error: 'USER_NOT_FOUND' }, 404) : json(listPayload([row()])));
    const user = userEvent.setup();
    render(<UserTimelineTab />);
    await user.click(await screen.findByText('علی رضایی'));
    expect(await screen.findByText('کاربر پیدا نشد')).toBeInTheDocument();
    expect(screen.queryByText('USER_NOT_FOUND')).not.toBeInTheDocument();
  });

  it('shows an error message when the timeline fails', async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL) =>
      String(input).includes('/timeline') ? json({ error: 'kaput' }, 500) : json(listPayload([row()])));
    const user = userEvent.setup();
    render(<UserTimelineTab />);
    await user.click(await screen.findByText('علی رضایی'));
    expect(await screen.findByText('kaput')).toBeInTheDocument();
  });

  it('going back (button or Escape) keeps the list filter', async () => {
    const user = userEvent.setup();
    render(<UserTimelineTab />);
    await user.click(await screen.findByRole('button', { name: 'دارای مشکل' }));
    await user.click(await screen.findByText('علی رضایی'));
    await screen.findByText('ثبت تیکت پشتیبانی');
    await user.click(screen.getByRole('button', { name: /بازگشت/ }));
    expect(await screen.findByRole('button', { name: 'دارای مشکل', pressed: true })).toBeInTheDocument();
    await waitFor(() => expect(lastUrl()).toContain('filter=problems'));

    await user.click(await screen.findByText('علی رضایی'));
    await screen.findByText('ثبت تیکت پشتیبانی');
    await user.keyboard('{Escape}');
    expect(await screen.findByRole('button', { name: 'دارای مشکل', pressed: true })).toBeInTheDocument();
  });

  it('opens the detail directly from initialUserId and reports it consumed', async () => {
    const consumed = vi.fn();
    render(<UserTimelineTab initialUserId="u1" onConsumedInitialUser={consumed} />);
    expect(await screen.findByText('ثبت تیکت پشتیبانی')).toBeInTheDocument();
    expect(consumed).toHaveBeenCalledTimes(1);
    expect(urls().some((u) => u.includes('/users/u1/timeline'))).toBe(true);
    expect(urls().some((u) => /\/monitoring\/users\?/.test(u))).toBe(false);
  });
});

describe('timeline model helpers', () => {
  it('builds only the chips that are present', () => {
    expect(buildChips({})).toEqual([]);
    const chips = buildChips({ statusCode: 500, method: 'POST', route: '/api/chat', requestId: 'r1', extra_key: 'x' });
    expect(chips.map((c) => c.key)).toEqual(['statusCode', 'route', 'requestId', 'extra_key']);
    expect(chips.find((c) => c.key === 'route')?.value).toBe('POST /api/chat');
    expect(chips.find((c) => c.key === 'requestId')?.copy).toBe(true);
  });

  it('groups consecutive events by calendar day', () => {
    const now = new Date(2026, 9, 25, 12);
    const groups = groupByDay([
      event({ id: 'a', timestamp: new Date(2026, 9, 25, 9).toISOString() }),
      event({ id: 'b', timestamp: new Date(2026, 9, 24, 9).toISOString() }),
      event({ id: 'c', timestamp: new Date(2026, 9, 20, 9).toISOString() })
    ] as never, now);
    expect(groups).toHaveLength(3);
    expect(groups[0].label.startsWith('امروز')).toBe(true);
    expect(groups[1].label.startsWith('دیروز')).toBe(true);
    expect(groups[2].label.startsWith('امروز')).toBe(false);
  });
});
