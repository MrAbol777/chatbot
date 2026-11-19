import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import ChatApp from './App';
import { ToastProvider } from './design-system/components';

it('keeps the draft and permits retry when server conversation creation fails, without sending a browser UUID', async () => {
  localStorage.clear();
  window.history.replaceState({}, '', '/chat');
  const calls: string[] = [];
  const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    if (url === '/api/auth/session') return json({ authenticated: true, provider: 'otp', authMethods: ['bearer'], userId: 'synthetic-user', profile: { id: 'synthetic-user', name: 'کاربر آزمایشی', age: 12 } });
    if (url === '/api/conversations/load') return json({ success: true, userId: 'synthetic-user', items: [] });
    if (url === '/api/conversations') return json({ error: 'synthetic creation outage' }, 503);
    if (url === '/api/settings/public') return json({ settings: {} });
    if (url === '/api/auth/viana/config') return json({ enabled: false });
    return json({});
  }));
  render(<ToastProvider><ChatApp /></ToastProvider>);
  const input = await screen.findByRole('textbox', { name: 'نوشتن پیام' });
  fireEvent.change(input, { target: { value: 'پیش‌نویس آزمایشی' } });
  fireEvent.click(screen.getByRole('button', { name: 'ارسال پیام' }));
  await screen.findByText('ساخت گفتگوی جدید انجام نشد.');
  expect(input).toHaveValue('پیش‌نویس آزمایشی');
  expect(calls.filter(url => url === '/api/chat')).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: 'ارسال پیام' }));
  await waitFor(() => expect(calls.filter(url => url === '/api/conversations')).toHaveLength(2));
  expect(calls.filter(url => url === '/api/chat')).toHaveLength(0);
});
