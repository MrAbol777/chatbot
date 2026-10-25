import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ErrorsTab from './ErrorsTab';

const group = (over: Record<string, unknown> = {}) => ({
  fingerprint: 'fp1',
  errorType: 'ProviderTimeout',
  endpoint: '/api/chat',
  statusCode: 504,
  count: 12,
  affectedUsers: 3,
  firstSeen: '2026-10-20T10:00:00Z',
  lastSeen: new Date().toISOString(),
  sampleMessage: 'upstream timed out',
  status: 'new',
  regressed: false,
  ...over
});

const detailPayload = (status = 'new') => ({
  group: group({ status }),
  occurrences: [{ id: 1, createdAt: '2026-10-24T10:00:00Z', userId: 'user-abc', requestId: 'req-xyz', statusCode: 504, details: 'stack trace here' }],
  timeline: [{ timestamp: '2026-10-24T00:00:00Z', count: 4 }]
});

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

let fetchMock: ReturnType<typeof vi.fn>;
let groupStatus = 'new';

beforeEach(() => {
  groupStatus = 'new';
  fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (init?.method === 'POST') {
      groupStatus = JSON.parse(String(init.body)).status;
      return json({ fingerprint: 'fp1', status: groupStatus });
    }
    if (url.includes('/error-groups/fp1')) return json(detailPayload(groupStatus));
    return json({ items: [group({ status: groupStatus }), group({ fingerprint: 'fp2', errorType: 'DbError', regressed: true, status: 'resolved' })], meta: { range: '7d', generatedAt: '', total: 2 } });
  });
  vi.stubGlobal('fetch', fetchMock);
});

describe('ErrorsTab', () => {
  it('renders groups with badges and summary', async () => {
    render(<ErrorsTab />);
    expect(await screen.findByText('ProviderTimeout')).toBeInTheDocument();
    expect(screen.getByText('DbError')).toBeInTheDocument();
    expect(screen.getByText('بازگشته')).toBeInTheDocument();
    expect(fetchMock.mock.calls[0][0]).toContain('range=7d');
    expect(fetchMock.mock.calls[0][0]).toContain('status=all');
  });

  it('refetches with filter and search in the query string', async () => {
    render(<ErrorsTab />);
    await screen.findByText('ProviderTimeout');
    fireEvent.change(screen.getByLabelText('بازه زمانی'), { target: { value: '30d' } });
    fireEvent.change(screen.getByLabelText('فیلتر وضعیت'), { target: { value: 'new' } });
    fireEvent.change(screen.getByLabelText('جست‌وجوی خطاها'), { target: { value: 'timeout' } });
    await waitFor(() => {
      const last = String(fetchMock.mock.calls[fetchMock.mock.calls.length - 1][0]);
      expect(last).toContain('range=30d');
      expect(last).toContain('status=new');
      expect(last).toContain('q=timeout');
    });
  });

  it('opens detail, posts status change, and refetches', async () => {
    const user = userEvent.setup();
    render(<ErrorsTab />);
    await user.click(await screen.findByText('ProviderTimeout'));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('req-xyz')).toBeInTheDocument();
    expect(within(dialog).getByText(/ردیابی/)).toBeInTheDocument();
    expect(String(fetchMock.mock.calls.find((c) => String(c[0]).includes('/error-groups/fp1'))![0])).toContain('limit=50');
    const before = fetchMock.mock.calls.length;
    await user.click(within(dialog).getByRole('button', { name: 'حل شد' }));
    await waitFor(() => {
      const post = fetchMock.mock.calls.find((c) => c[1]?.method === 'POST')!;
      expect(String(post[0])).toContain('/error-groups/fp1/status');
      expect(JSON.parse(post[1].body)).toEqual({ status: 'resolved' });
    });
    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(before + 1));
    expect(await within(dialog).findByRole('button', { name: 'بازگشایی' })).toBeInTheDocument();
  });

  it('closes the panel on Escape', async () => {
    const user = userEvent.setup();
    render(<ErrorsTab />);
    await user.click(await screen.findByText('ProviderTimeout'));
    await screen.findByRole('dialog');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('shows empty state', async () => {
    fetchMock.mockImplementation(async () => json({ items: [], meta: { range: '7d', generatedAt: '', total: 0 } }));
    render(<ErrorsTab />);
    expect(await screen.findByText('خطایی در این بازه ثبت نشده')).toBeInTheDocument();
  });

  it('shows error state', async () => {
    fetchMock.mockImplementation(async () => json({ error: 'boom' }, 500));
    render(<ErrorsTab />);
    expect(await screen.findByText('boom')).toBeInTheDocument();
  });

  it('shows a "پرونده" button per user only when onOpenUser is provided', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<ErrorsTab />);
    await user.click(await screen.findByText('ProviderTimeout'));
    let dialog = await screen.findByRole('dialog');
    await within(dialog).findByText('user-abc');
    expect(within(dialog).queryByRole('button', { name: /پرونده/ })).not.toBeInTheDocument();
    unmount();

    const onOpenUser = vi.fn();
    render(<ErrorsTab onOpenUser={onOpenUser} />);
    await user.click(await screen.findByText('ProviderTimeout'));
    dialog = await screen.findByRole('dialog');
    await user.click(await within(dialog).findByRole('button', { name: /پرونده/ }));
    expect(onOpenUser).toHaveBeenCalledWith('user-abc');
  });
});
