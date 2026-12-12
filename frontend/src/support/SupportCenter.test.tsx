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

  it('shows the latest message when a ticket loaded in the hidden mobile pane is opened', async () => {
    const open = ticket('mobile', 'پیگیری موبایل', 'open', ['پیام قدیمی', 'آخرین پاسخ']);
    api.listSupportTickets.mockResolvedValue([open]);
    api.getSupportTicket.mockResolvedValue(open);
    const height = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('support-messages') && this.closest('[data-pane]')?.getAttribute('data-pane') === 'detail' ? 200 : 0;
    });
    const scrollHeight = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(600);
    try {
      render(<SupportCenter onBackToChat={() => undefined} />);
      await screen.findByText('آخرین پاسخ');
      const messages = screen.getByRole('region', { name: 'پیام‌های این درخواست' });
      expect(messages.scrollTop).toBe(0);
      fireEvent.click(screen.getByRole('button', { name: /پیگیری موبایل/ }));
      expect(messages.scrollTop).toBe(600);
      expect(screen.getByRole('heading', { name: 'پیگیری موبایل' })).toHaveFocus();
      fireEvent.click(screen.getByRole('button', { name: 'بازگشت به لیست' }));
      expect(screen.getByRole('heading', { name: 'درخواست‌های من' })).toHaveFocus();
    } finally {
      height.mockRestore();
      scrollHeight.mockRestore();
    }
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
    expect(within(screen.getByRole('group', { name: 'نوع درخواست' })).getByRole('radio', { name: 'خطای فنی' })).toBeChecked();
    // Consumed once; the text survives a reload through the new-request draft instead.
    expect(sessionStorage.getItem('danoa:support-issue-summary')).toBeNull();
    expect(sessionStorage.getItem('danoa:support-draft:new')).toContain('ساخت تصویر خطا داد');

    fireEvent.change(screen.getByLabelText('موضوع'), { target: { value: '  خطای تصویر  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'ثبت درخواست' }));

    expect(await screen.findByText('درخواستت با کد SUP-9 ثبت شد.')).toBeInTheDocument();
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

    expect(await screen.findByText('موضوع را بنویس.')).toBeInTheDocument();
    expect(screen.getByText('توضیح مشکل را بنویس.')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'موضوع' })).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('textbox', { name: 'موضوع' })).toHaveFocus();
    expect(screen.getByRole('textbox', { name: 'موضوع' })).toHaveFocus();
    expect(screen.getByRole('textbox', { name: 'توضیح مشکل' })).toHaveAttribute('aria-invalid', 'true');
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

  it('searches subjects and tracking codes locally, normalizes Persian letters and clears an empty result', async () => {
    const first = ticket('1', 'مشكل كيف پول', 'open', ['پاسخ درخواست اول']);
    const second = ticket('2', 'تصویر کامل نمی‌شود', 'resolved');
    api.listSupportTickets.mockResolvedValue([first, second]);
    api.getSupportTicket.mockResolvedValue(first);
    render(<SupportCenter onBackToChat={() => undefined} />);

    const search = await screen.findByRole('searchbox', { name: 'جستجوی درخواست‌ها' });
    await screen.findByRole('button', { name: /تصویر کامل نمی‌شود/ });
    const initialListCalls = api.listSupportTickets.mock.calls.length;
    const initialDetailCalls = api.getSupportTicket.mock.calls.length;
    fireEvent.change(search, { target: { value: '  مشکل کیف پول  ' } });
    expect(screen.getByRole('button', { name: /مشكل كيف پول/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /تصویر کامل نمی‌شود/ })).not.toBeInTheDocument();

    fireEvent.change(search, { target: { value: 'sup-2' } });
    expect(screen.getByRole('button', { name: /تصویر کامل نمی‌شود/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /مشكل كيف پول/ })).not.toBeInTheDocument();
    fireEvent.change(search, { target: { value: 'وجود ندارد' } });
    expect(screen.queryByRole('button', { name: /تصویر کامل نمی‌شود/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'پاک کردن فیلترها' }));
    expect(search).toHaveValue('');
    expect(screen.getByRole('button', { name: /مشكل كيف پول/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /تصویر کامل نمی‌شود/ })).toBeInTheDocument();
    expect(api.listSupportTickets).toHaveBeenCalledTimes(initialListCalls);
    expect(api.getSupportTicket).toHaveBeenCalledTimes(initialDetailCalls);
    expect(api.createSupportTicket).not.toHaveBeenCalled();
    expect(api.sendSupportMessage).not.toHaveBeenCalled();
  });

  it('groups all active and completed statuses and resets both status and search filters together', async () => {
    const tickets = [
      ticket('1', 'درخواست باز', 'open'),
      ticket('2', 'در حال بررسی', 'in_progress'),
      ticket('3', 'منتظر پاسخ کاربر', 'waiting_user'),
      ticket('4', 'درخواست حل‌شده', 'resolved'),
      ticket('5', 'درخواست بسته‌شده', 'closed')
    ];
    api.listSupportTickets.mockResolvedValue(tickets);
    api.getSupportTicket.mockResolvedValue(tickets[0]);
    render(<SupportCenter onBackToChat={() => undefined} />);

    const all = await screen.findByRole('button', { name: 'همه', pressed: true });
    await screen.findByRole('button', { name: /درخواست بسته‌شده/ });
    const active = screen.getByRole('button', { name: 'در جریان', pressed: false });
    const completed = screen.getByRole('button', { name: 'پایان‌یافته', pressed: false });
    fireEvent.click(active);
    expect(active).toHaveAttribute('aria-pressed', 'true');
    expect(all).toHaveAttribute('aria-pressed', 'false');
    tickets.slice(0, 3).forEach((item) => expect(screen.getByRole('button', { name: new RegExp(item.subject) })).toBeInTheDocument());
    tickets.slice(3).forEach((item) => expect(screen.queryByRole('button', { name: new RegExp(item.subject) })).not.toBeInTheDocument());

    fireEvent.click(completed);
    expect(completed).toHaveAttribute('aria-pressed', 'true');
    tickets.slice(0, 3).forEach((item) => expect(screen.queryByRole('button', { name: new RegExp(item.subject) })).not.toBeInTheDocument());
    tickets.slice(3).forEach((item) => expect(screen.getByRole('button', { name: new RegExp(item.subject) })).toBeInTheDocument());

    const search = screen.getByRole('searchbox', { name: 'جستجوی درخواست‌ها' });
    fireEvent.change(search, { target: { value: 'درخواست باز' } });
    fireEvent.click(screen.getByRole('button', { name: 'پاک کردن فیلترها' }));
    expect(search).toHaveValue('');
    expect(all).toHaveAttribute('aria-pressed', 'true');
    tickets.forEach((item) => expect(screen.getByRole('button', { name: new RegExp(item.subject) })).toBeInTheDocument());
    expect(api.createSupportTicket).not.toHaveBeenCalled();
    expect(api.sendSupportMessage).not.toHaveBeenCalled();
  });

  it('preserves per-ticket replies and the new-request draft while filtering and switching tickets', async () => {
    const first = ticket('1', 'موضوع اول', 'open', ['متن اول']);
    const second = ticket('2', 'موضوع دوم', 'waiting_user', ['متن دوم']);
    api.listSupportTickets.mockResolvedValue([first, second]);
    api.getSupportTicket.mockImplementation((id: string) => Promise.resolve(id === '1' ? first : second));
    render(<SupportCenter onBackToChat={() => undefined} />);

    const firstReply = await screen.findByLabelText('پیام جدید');
    fireEvent.change(firstReply, { target: { value: 'پیش‌نویس اول' } });
    const search = screen.getByRole('searchbox', { name: 'جستجوی درخواست‌ها' });
    fireEvent.change(search, { target: { value: 'موضوع دوم' } });
    expect(firstReply).toHaveValue('پیش‌نویس اول');
    expect(screen.getByRole('heading', { level: 2, name: 'موضوع اول' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /موضوع دوم/ }));
    await screen.findByText('متن دوم');
    const secondReply = screen.getByLabelText('پیام جدید');
    expect(secondReply).toHaveValue('');
    fireEvent.change(secondReply, { target: { value: 'پیش‌نویس دوم' } });

    fireEvent.click(screen.getByRole('button', { name: 'درخواست جدید' }));
    fireEvent.change(screen.getByLabelText('موضوع'), { target: { value: 'موضوع پیش‌نویس جدید' } });
    fireEvent.change(screen.getByLabelText(/^توضیح مشکل/), { target: { value: 'جزئیات ارسال‌نشده' } });
    fireEvent.change(search, { target: { value: 'موضوع اول' } });
    expect(screen.getByLabelText('موضوع')).toHaveValue('موضوع پیش‌نویس جدید');
    fireEvent.click(screen.getByRole('button', { name: /موضوع اول/ }));
    await screen.findByText('متن اول');
    expect(screen.getByLabelText('پیام جدید')).toHaveValue('پیش‌نویس اول');
    expect(screen.getByRole('textbox', { name: 'پیام جدید' })).toHaveValue('پیش‌نویس اول');

    fireEvent.change(search, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: /موضوع دوم/ }));
    await screen.findByText('متن دوم');
    expect(screen.getByLabelText('پیام جدید')).toHaveValue('پیش‌نویس دوم');
    fireEvent.click(screen.getByRole('button', { name: 'درخواست جدید' }));
    expect(screen.getByLabelText('موضوع')).toHaveValue('موضوع پیش‌نویس جدید');
    expect(screen.getByLabelText(/^توضیح مشکل/)).toHaveValue('جزئیات ارسال‌نشده');
    expect(sessionStorage.getItem('danoa:support-draft:1')).toBe('پیش‌نویس اول');
    expect(sessionStorage.getItem('danoa:support-draft:2')).toBe('پیش‌نویس دوم');
    expect(api.createSupportTicket).not.toHaveBeenCalled();
    expect(api.sendSupportMessage).not.toHaveBeenCalled();
  });
});
