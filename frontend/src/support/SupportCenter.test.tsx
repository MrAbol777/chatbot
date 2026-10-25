import { StrictMode } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupportTicket } from './support.service';

const api = vi.hoisted(() => ({
  listSupportTickets: vi.fn(),
  getSupportTicket: vi.fn(),
  createSupportTicket: vi.fn(),
  sendSupportMessage: vi.fn()
}));

vi.mock('./support.service', async (importOriginal) => ({ ...(await importOriginal<typeof import('./support.service')>()), ...api }));

import SupportCenter from './SupportCenter';
import { SupportError } from './support.service';

const at = '2026-10-20T10:00:00.000Z';
const ticket = (id: string, subject: string, status: SupportTicket['status'] = 'open', bodies: string[] = []): SupportTicket => ({
  id, code: `SUP-${id}`, subject, category: 'technical', priority: 'normal', status, lastMessageAt: at, createdAt: at, updatedAt: at,
  messages: bodies.map((body, index) => ({ id: `${id}-m${index}`, authorType: index % 2 ? 'admin' : 'user', authorName: index % 2 ? 'پشتیبانی' : 'شما', body, createdAt: at }))
});

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => { resolve = res; });
  return { promise, resolve };
};

describe('SupportCenter', () => {
  beforeEach(() => {
    sessionStorage.clear();
    Object.values(api).forEach((mock) => mock.mockReset());
  });
  afterEach(() => sessionStorage.clear());

  it('ignores a slow response for a ticket the user already left', async () => {
    const first = ticket('1', 'موضوع اول', 'open', ['پیام قدیمی اول']);
    const second = ticket('2', 'موضوع دوم', 'open', ['پیام تازه دوم']);
    api.listSupportTickets.mockResolvedValue([first, second].map((item) => ({ ...item, messages: [] })));
    const slow = deferred<SupportTicket>();
    api.getSupportTicket.mockImplementation((id: string) => id === '1' ? slow.promise : Promise.resolve(second));

    render(<SupportCenter onBackToChat={() => undefined} />);
    const row = await screen.findByRole('button', { name: /موضوع دوم/ });
    expect(screen.getByRole('region', { name: 'پیام‌های این درخواست' })).toHaveAttribute('aria-busy', 'true');
    fireEvent.click(row);
    expect(await screen.findByText('پیام تازه دوم')).toBeInTheDocument();
    await act(async () => { slow.resolve(first); await slow.promise; });

    expect(screen.queryByText('پیام قدیمی اول')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'موضوع دوم' })).toBeInTheDocument();
  });

  it('explains closed tickets and still lets the user reopen them with a message', async () => {
    const closed = ticket('3', 'درخواست بسته', 'closed', ['سلام']);
    api.listSupportTickets.mockResolvedValue([closed]);
    api.getSupportTicket.mockResolvedValue(closed);
    api.sendSupportMessage.mockResolvedValue({ ...closed, status: 'open', messages: [...closed.messages, { id: 'x', authorType: 'user', authorName: 'شما', body: 'هنوز مشکل دارم', createdAt: at }] });

    render(<SupportCenter onBackToChat={() => undefined} />);
    expect(await screen.findByText(/این درخواست بسته شده است/)).toBeInTheDocument();
    expect(screen.queryByLabelText('پیام جدید')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'نوشتن پیام' }));
    const box = screen.getByLabelText('پیام جدید');
    await waitFor(() => expect(box).toHaveFocus());
    fireEvent.change(box, { target: { value: 'هنوز مشکل دارم' } });
    fireEvent.click(screen.getByRole('button', { name: 'ارسال' }));
    await waitFor(() => expect(api.sendSupportMessage).toHaveBeenCalledWith('3', 'هنوز مشکل دارم'));
  });

  it('opens the new request form prefilled from the chat error, consumes the key once and clears the draft on submit', async () => {
    sessionStorage.setItem('danoa:support-issue-summary', `ساخت تصویر خطا داد${'x'.repeat(3000)}`);
    sessionStorage.setItem('danoa:support-source-path', 'https://danoa.example/c/abc?secret=1');
    api.listSupportTickets.mockResolvedValue([]);
    const created = ticket('9', 'خطای تصویر', 'open', ['متن']);
    api.createSupportTicket.mockResolvedValue(created);
    api.getSupportTicket.mockResolvedValue(created);

    render(<SupportCenter onBackToChat={() => undefined} />);
    const description = await screen.findByLabelText(/^توضیح مشکل/) as HTMLTextAreaElement;
    expect(description.value).toContain('ساخت تصویر خطا داد');
    expect(description.value.length).toBeLessThan(2100);
    expect(screen.getByLabelText('نوع درخواست')).toHaveValue('technical');
    // Consumed once; the text survives a reload through the new-request draft instead.
    expect(sessionStorage.getItem('danoa:support-issue-summary')).toBeNull();
    expect(sessionStorage.getItem('danoa:support-draft:new')).toContain('ساخت تصویر خطا داد');

    fireEvent.change(screen.getByLabelText('موضوع'), { target: { value: '  خطای تصویر  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'ثبت درخواست' }));

    expect(await screen.findByText('درخواست شما با کد SUP-9 ثبت شد.')).toBeInTheDocument();
    expect(api.createSupportTicket).toHaveBeenCalledWith(expect.objectContaining({ subject: 'خطای تصویر', category: 'technical', context: expect.objectContaining({ sourcePath: '/c/abc' }) }));
    expect(sessionStorage.getItem('danoa:support-issue-summary')).toBeNull();
    expect(sessionStorage.getItem('danoa:support-source-path')).toBeNull();
    expect(sessionStorage.getItem('danoa:support-draft:new')).toBeNull();
    await waitFor(() => expect(screen.getByRole('heading', { level: 2, name: 'خطای تصویر' })).toHaveFocus());
  });

  it('prefills once under StrictMode and returns to the previous ticket when the form is closed', async () => {
    sessionStorage.setItem('danoa:support-issue-summary', 'خطای ضبط صدا');
    const open = ticket('4', 'درخواست قبلی', 'open', ['سلام']);
    api.listSupportTickets.mockResolvedValue([open]);
    api.getSupportTicket.mockResolvedValue(open);
    render(<StrictMode><SupportCenter onBackToChat={() => undefined} /></StrictMode>);

    const description = await screen.findByLabelText(/^توضیح مشکل/) as HTMLTextAreaElement;
    expect(description.value.split('خطای ضبط صدا')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'بستن فرم' }));
    expect(await screen.findByRole('heading', { level: 2, name: 'درخواست قبلی' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'ثبت درخواست' })).not.toBeInTheDocument();
  });

  it('validates the new request form in Persian and focuses the first invalid field', async () => {
    api.listSupportTickets.mockResolvedValue([]);
    render(<SupportCenter onBackToChat={() => undefined} />);
    // With no tickets the form is inline: no extra click, no duplicate «درخواست جدید» button, no empty list card.
    await screen.findByRole('button', { name: 'ثبت درخواست' });
    expect(screen.queryByRole('button', { name: 'درخواست جدید' })).not.toBeInTheDocument();
    expect(screen.queryByText('درخواست‌های من')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/^توضیح مشکل/), { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: 'ثبت درخواست' }));

    expect(await screen.findByText('موضوع را بنویسید.')).toBeInTheDocument();
    expect(screen.getByText('توضیح مشکل را بنویسید.')).toBeInTheDocument();
    expect(screen.getByLabelText(/^موضوع/)).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText(/^موضوع/)).toHaveFocus();
    expect(api.createSupportTicket).not.toHaveBeenCalled();
  });

  it('shows a retryable error inside the list instead of the empty state', async () => {
    api.listSupportTickets.mockRejectedValueOnce(new SupportError('server', 500)).mockResolvedValueOnce([ticket('5', 'بعد از تلاش دوباره')]);
    api.getSupportTicket.mockResolvedValue(ticket('5', 'بعد از تلاش دوباره', 'open', ['سلام']));
    render(<SupportCenter onBackToChat={() => undefined} />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('فهرست درخواست‌ها بارگذاری نشد.');
    expect(alert).toHaveTextContent('سرور پشتیبانی موقتاً در دسترس نیست');
    expect(screen.queryByText(/هنوز درخواستی/)).not.toBeInTheDocument();

    fireEvent.click(within(alert).getByRole('button', { name: 'تلاش دوباره' }));
    expect(await screen.findByRole('button', { name: /بعد از تلاش دوباره/ })).toBeInTheDocument();
  });

  it('polls only while visible and announces a new support reply', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      const open = ticket('8', 'پیگیری', 'open', ['سلام']);
      api.listSupportTickets.mockResolvedValue([open]);
      api.getSupportTicket.mockResolvedValue(open);
      render(<SupportCenter onBackToChat={() => undefined} />);
      expect(await screen.findByText('سلام')).toBeInTheDocument();
      const detailCalls = api.getSupportTicket.mock.calls.length;

      const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
      await act(async () => { vi.advanceTimersByTime(8000); });
      expect(api.getSupportTicket).toHaveBeenCalledTimes(detailCalls);
      hidden.mockReturnValue(false);

      api.getSupportTicket.mockResolvedValue({ ...open, messages: [...open.messages, { id: 'a1', authorType: 'admin', authorName: 'پشتیبانی دانوآ', body: 'بررسی شد', createdAt: at }] });
      await act(async () => { vi.advanceTimersByTime(8000); });
      expect(await screen.findByText('بررسی شد')).toBeInTheDocument();
      expect(screen.getByText('پاسخ جدید از پشتیبانی')).toHaveAttribute('role', 'status');
      hidden.mockRestore();
    } finally {
      vi.useRealTimers();
    }
  });

  it('sends a reply with Ctrl+Enter and clears the stored draft', async () => {
    const open = ticket('7', 'پرسش', 'waiting_user', ['سلام']);
    sessionStorage.setItem('danoa:support-draft:7', 'پیش‌نویس');
    api.listSupportTickets.mockResolvedValue([open]);
    api.getSupportTicket.mockResolvedValue(open);
    api.sendSupportMessage.mockResolvedValue({ ...open, messages: [...open.messages, { id: 'r', authorType: 'user', authorName: 'شما', body: 'پیش‌نویس', createdAt: at }] });

    render(<SupportCenter onBackToChat={() => undefined} />);
    const box = await screen.findByLabelText('پیام جدید');
    await waitFor(() => expect(box).toHaveValue('پیش‌نویس'));
    fireEvent.keyDown(box, { key: 'Enter', ctrlKey: true });

    await waitFor(() => expect(api.sendSupportMessage).toHaveBeenCalledWith('7', 'پیش‌نویس'));
    await waitFor(() => expect(box).toHaveValue(''));
    expect(sessionStorage.getItem('danoa:support-draft:7')).toBeNull();
  });
});
