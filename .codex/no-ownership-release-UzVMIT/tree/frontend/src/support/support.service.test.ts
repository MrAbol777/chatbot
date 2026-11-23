import { afterEach, describe, expect, it, vi } from 'vitest';
import { AUTH_EXPIRED_EVENT, SupportError, getSupportTicket, listSupportTickets } from './support.service';

const jsonResponse = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('support service authentication', () => {
  afterEach(() => {
    localStorage.clear();
    vi.unstubAllGlobals();
  });

  it('sends the saved OTP bearer token when listing support tickets', async () => {
    localStorage.setItem('chat_auth_token', 'support-token');
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ items: [] }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(listSupportTickets()).resolves.toEqual([]);
    expect(fetchMock).toHaveBeenCalledWith('/api/support', expect.objectContaining({
      credentials: 'include',
      headers: expect.objectContaining({ Authorization: 'Bearer support-token' })
    }));
  });

  it('turns a 401 into a friendly Persian message and announces the expired session', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ error: 'INVALID_BEARER_CREDENTIAL', message: 'INVALID_BEARER_CREDENTIAL' }, 401)));
    const listener = vi.fn();
    window.addEventListener(AUTH_EXPIRED_EVENT, listener);
    const error = await listSupportTickets().catch((err: unknown) => err);
    window.removeEventListener(AUTH_EXPIRED_EVENT, listener);

    expect(error).toBeInstanceOf(SupportError);
    expect((error as SupportError).kind).toBe('auth');
    expect((error as SupportError).message).not.toContain('INVALID_BEARER_CREDENTIAL');
    expect((error as SupportError).message).toMatch(/دوباره وارد/);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('maps network, forbidden and server failures to Persian messages', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    await expect(listSupportTickets()).rejects.toMatchObject({ kind: 'network', message: expect.stringMatching(/اینترنت/) });

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ error: 'FORBIDDEN' }, 403)));
    await expect(getSupportTicket('a')).rejects.toMatchObject({ kind: 'forbidden', status: 403 });

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html>Bad gateway</html>', { status: 502 })));
    await expect(listSupportTickets()).rejects.toMatchObject({ kind: 'server', message: expect.stringMatching(/موقتاً/) });
  });

  it('keeps a readable Persian validation message from the server', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ message: 'متن پیام خیلی طولانی است.' }, 422)));
    await expect(listSupportTickets()).rejects.toMatchObject({ kind: 'invalid', message: 'متن پیام خیلی طولانی است.' });
  });

  it('uses the server wording for rate limits but never raw codes', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ message: 'لطفاً یک دقیقه صبر کنید.' }, 429)));
    await expect(listSupportTickets()).rejects.toMatchObject({ kind: 'rate_limited', message: 'لطفاً یک دقیقه صبر کنید.' });

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ message: 'RATE_LIMIT_EXCEEDED' }, 429)));
    await expect(listSupportTickets()).rejects.toMatchObject({ kind: 'rate_limited', message: expect.stringMatching(/چند لحظه بعد/) });
  });
});
