import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ChatApp from './App';
import { ToastProvider } from './design-system/components';

// Danoa's question in the real App (network faked): it comes back after a reload,
// takes the message box's place, and one tap sends the answer.

const ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const ask = 'باشه!\n\n```danoa-ask\nبا چی؟\n- کابل\n- بلوتوث\n```';
const json = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });
const sent: Array<Record<string, unknown>> = [];

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  sent.length = 0;
  Element.prototype.scrollTo = vi.fn(); // jsdom has none
  window.history.replaceState({}, '', `/c/${ID}`);
  const at = '2026-12-14T10:00:00.000Z';
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === '/api/auth/session') {
      return json({ authenticated: true, provider: 'otp', authMethods: ['bearer'], csrfToken: 'c', userId: 'u1', profile: { id: 'u1', name: 'کاربر', age: 10 } });
    }
    if (url === '/api/conversations/load') {
      return json({ success: true, userId: 'u1', items: [{
        conversation_id: ID, title: 'دسته', pinned: false, created_at: at, updated_at: at,
        messages: [{ id: 'm1', role: 'user', content: 'چطور وصل کنم؟', timestamp: at }, { id: 't1-assistant', role: 'assistant', content: ask, timestamp: at }]
      }] });
    }
    if (url === '/api/chat') {
      sent.push(JSON.parse(String(init?.body)));
      return new Promise<Response>(() => {});
    }
    if (url === '/api/settings/public') return json({ settings: {} });
    return json({});
  }));
  render(<ToastProvider><ChatApp /></ToastProvider>);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('Danoa’s question in the app', () => {
  it('is waiting after a reload; one tap sends the choice and gives the message box back', async () => {
    const panel = await screen.findByRole('group', { name: 'با چی؟' });
    expect(panel.closest('footer')).toHaveClass('is-asking');
    fireEvent.click(screen.getByRole('button', { name: /بلوتوث/ }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(JSON.stringify(sent[0])).toContain('بلوتوث');
    await waitFor(() => expect(screen.queryByRole('group', { name: 'با چی؟' })).toBeNull());
    expect(document.querySelector('footer.chat-composer')).not.toHaveClass('is-asking');
  });

  it('can be closed to write freely, and opened again without losing the draft', async () => {
    await screen.findByRole('group', { name: 'با چی؟' });
    fireEvent.click(screen.getByRole('button', { name: 'بستن سؤال و نوشتن پیام' }));
    const box = await screen.findByRole('textbox', { name: 'نوشتن پیام' }) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: 'پیش‌نویس من' } });
    fireEvent.click(screen.getByRole('button', { name: 'گزینه‌ها رو نشونم بده' }));
    expect(await screen.findByRole('group', { name: 'با چی؟' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /کابل/ }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(box.value).toBe('پیش‌نویس من');
  });
});
