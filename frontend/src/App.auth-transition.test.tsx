import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ChatApp from './App';
import { ToastProvider } from './design-system/components';
import { conversationsKeyFor } from './accountScope';

// Authentication transitions in the browser. REAL: the App component, its storage code and the auth-transition
// boundary. FAKE: the network (fetch). Synthetic accounts only.
// Invariant: nothing cached, drafted or pending for account A is sent or stored as B's during a transition,
// and a late answer for A never changes B's state.
// NOT covered (needs a real browser): window.location.reload after a cross-tab account change (jsdom does not
// implement navigation) and the real `storage` event delivery between tabs; both are simulated here.

const A_SECRET = 'محتوای محرمانه حساب الف';
const b64 = (value: unknown) => btoa(JSON.stringify(value)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
const jwtFor = (sub: string, rotation = '') => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub, type: 'user', rotation })}.synthetic-signature`;
const A = { userId: 'user-A', name: 'کاربر الف', token: jwtFor('user-A') };
const B = { userId: 'user-B', name: 'کاربر ب', token: jwtFor('user-B') };

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
const conversation = (id: string, text: string) => ({
  id, title: 'گفتگو', pinned: false, createdAt: '2026-11-01T10:00:00.000Z', updatedAt: '2026-11-01T10:00:00.000Z',
  messages: [{ id: `m-${id}`, role: 'user', content: text, timestamp: '2026-11-01T10:00:00.000Z' }]
});

type Call = { url: string; auth: string; body: string };
const net: { who: typeof A; calls: Call[]; createMode: 'ok' | 'defer' | 'fail'; deferred: Array<(r: Response) => void> } = { who: A, calls: [], createMode: 'ok', deferred: [] };

const install = () => {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const headers = new Headers(init?.headers as HeadersInit | undefined);
    net.calls.push({ url, auth: headers.get('Authorization') || '', body: typeof init?.body === 'string' ? init.body : '' });
    if (url === '/api/auth/session') return json({ authenticated: true, provider: 'otp', authMethods: ['bearer'], userId: net.who.userId, profile: { id: net.who.userId, name: net.who.name, age: 12 } });
    if (url === '/api/conversations/load') return json({ success: true, userId: net.who.userId, items: [] });
    if (url === '/api/conversations/sync') return json({ success: true });
    if (url === '/api/conversations') {
      if (net.createMode === 'fail') return json({ error: 'synthetic outage' }, 503);
      if (net.createMode === 'defer') return new Promise<Response>((resolve) => { net.deferred.push(resolve); });
      return json({ success: true, userId: net.who.userId, conversationId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', item: { conversation_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', title: null, pinned: false, messages: [] } });
    }
    if (url === '/api/settings/public') return json({ settings: {} });
    if (url === '/api/auth/viana/config') return json({ enabled: false });
    return json({});
  }));
};
const mount = () => render(<ToastProvider><ChatApp /></ToastProvider>);
const syncCalls = () => net.calls.filter((c) => c.url === '/api/conversations/sync');
const settle = (ms = 900) => new Promise((resolve) => setTimeout(resolve, ms));
const box = async () => (await screen.findByRole('textbox', { name: 'نوشتن پیام' })) as HTMLTextAreaElement;
// "another tab" switches the browser to B: the token is written first, the profile a moment later
const otherTabWritesToken = (who: typeof A) => { localStorage.setItem('chat_auth_token', who.token); window.dispatchEvent(new StorageEvent('storage', { key: 'chat_auth_token', newValue: who.token })); };
const otherTabWritesProfile = (who: typeof A) => { localStorage.setItem('chat_profile', JSON.stringify({ id: who.userId, name: who.name, age: 12 })); window.dispatchEvent(new StorageEvent('storage', { key: 'chat_profile' })); };

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState({}, '', '/chat');
  Object.assign(net, { who: A, calls: [], createMode: 'ok', deferred: [] });
  localStorage.setItem('chat_auth_token', A.token);
  install();
  vi.spyOn(console, 'error').mockImplementation(() => undefined); // jsdom: "navigation not implemented" after a simulated reload
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('P1: automatic sync during a credential change', () => {
  it('ORIGINAL ATTACK: B\'s token appears before the profile marker changes; A\'s pending sync must not go out with B\'s credentials', async () => {
    localStorage.setItem(conversationsKeyFor(A.userId), JSON.stringify([conversation('default', A_SECRET)]));
    mount();
    await box();
    await vi.waitFor(() => expect(net.calls.some((c) => c.url === '/api/conversations/load')).toBe(true));
    otherTabWritesToken(B); // the gap: token is B's, chat_profile and the screen are still A's
    await settle();
    const leaked = syncCalls().filter((c) => c.auth === `Bearer ${B.token}` && c.body.includes(A_SECRET));
    expect(leaked).toEqual([]);
    expect(syncCalls().filter((c) => c.body.includes(A_SECRET)).every((c) => c.auth !== `Bearer ${B.token}`)).toBe(true);
  });

  it('SECOND LAYER: the token changes with NO storage event at all (no listener can help); the send-time snapshot still refuses to use it for the old account data', async () => {
    localStorage.setItem(conversationsKeyFor(A.userId), JSON.stringify([conversation('default', A_SECRET)]));
    mount();
    await box();
    await vi.waitFor(() => expect(net.calls.some((c) => c.url === '/api/conversations/load')).toBe(true));
    localStorage.setItem('chat_auth_token', B.token); // silent write: no event is dispatched
    await settle();
    expect(syncCalls().filter((c) => c.auth === `Bearer ${B.token}`)).toEqual([]);
  });

  it('a sync that does go out names the account it was built for', async () => {
    localStorage.setItem(conversationsKeyFor(A.userId), JSON.stringify([conversation('default', A_SECRET)]));
    mount();
    await box();
    await settle();
    const sent = syncCalls();
    expect(sent.length).toBeGreaterThan(0);
    for (const call of sent) {
      expect(JSON.parse(call.body).expectedAccountId).toBe(A.userId);
      expect(call.auth).toBe(`Bearer ${A.token}`);
    }
  });

  it('same-account token rotation does not stop the sync; it uses the rotated token', async () => {
    localStorage.setItem(conversationsKeyFor(A.userId), JSON.stringify([conversation('default', A_SECRET)]));
    mount();
    await box();
    await vi.waitFor(() => expect(net.calls.some((c) => c.url === '/api/conversations/load')).toBe(true));
    const rotated = jwtFor('user-A', 'rotated');
    localStorage.setItem('chat_auth_token', rotated);
    window.dispatchEvent(new StorageEvent('storage', { key: 'chat_auth_token', newValue: rotated }));
    await settle();
    expect(syncCalls().length).toBeGreaterThan(0);
    expect(syncCalls().every((c) => JSON.parse(c.body).expectedAccountId === A.userId)).toBe(true);
    expect(syncCalls()[syncCalls().length - 1]?.auth).toBe(`Bearer ${rotated}`);
  });

  it('a later profile write by the other tab keeps the sync suspended: nothing of A is sent afterwards either', async () => {
    localStorage.setItem(conversationsKeyFor(A.userId), JSON.stringify([conversation('default', A_SECRET)]));
    mount();
    await box();
    await vi.waitFor(() => expect(net.calls.some((c) => c.url === '/api/conversations/load')).toBe(true));
    const before = syncCalls().length;
    otherTabWritesToken(B);
    otherTabWritesProfile(B);
    await settle();
    expect(syncCalls().length).toBe(before);
  });
});

describe('P2: stale conversation creation', () => {
  it('A starts creating a conversation, the browser switches to B, A\'s answer arrives: B\'s state, cache and credentials are untouched and nothing is sent under B', async () => {
    net.createMode = 'defer';
    mount();
    const input = await box();
    fireEvent.change(input, { target: { value: A_SECRET } });
    fireEvent.click(screen.getByRole('button', { name: 'ارسال پیام' }));
    await vi.waitFor(() => expect(net.deferred.length).toBe(1));
    otherTabWritesToken(B);
    otherTabWritesProfile(B);
    net.who = B;
    await act(async () => { net.deferred[0](json({ success: true, userId: A.userId, conversationId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', item: { conversation_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', title: null, pinned: false, messages: [] } }, 201)); await settle(300); });
    expect(net.calls.filter((c) => c.url === '/api/chat')).toEqual([]);
    expect(net.calls.filter((c) => c.auth === `Bearer ${B.token}` && c.body.includes(A_SECRET))).toEqual([]);
    expect(localStorage.getItem(conversationsKeyFor(B.userId))).toBeNull();
    expect(localStorage.getItem('chat_active_conversation_id:u:user-B')).toBeNull();
    expect(syncCalls().filter((c) => c.auth === `Bearer ${B.token}`)).toEqual([]);
  });

  it('a failed creation keeps the draft and allows a retry for the same account', async () => {
    net.createMode = 'fail';
    mount();
    const input = await box();
    fireEvent.change(input, { target: { value: 'پیش‌نویس' } });
    fireEvent.click(screen.getByRole('button', { name: 'ارسال پیام' }));
    await screen.findByText('ساخت گفتگوی جدید انجام نشد.');
    expect(input.value).toBe('پیش‌نویس');
    fireEvent.click(screen.getByRole('button', { name: 'ارسال پیام' }));
    await vi.waitFor(() => expect(net.calls.filter((c) => c.url === '/api/conversations').length).toBe(2));
    expect(net.calls.filter((c) => c.url === '/api/chat')).toEqual([]);
  });

  it('a creation request names the account it was started for and uses that account\'s credentials', async () => {
    net.createMode = 'fail';
    mount();
    const input = await box();
    fireEvent.change(input, { target: { value: 'x' } });
    fireEvent.click(screen.getByRole('button', { name: 'ارسال پیام' }));
    await vi.waitFor(() => expect(net.calls.some((c) => c.url === '/api/conversations')).toBe(true));
    const create = net.calls.find((c) => c.url === '/api/conversations')!;
    expect(JSON.parse(create.body).expectedAccountId).toBe(A.userId);
    expect(create.auth).toBe(`Bearer ${A.token}`);
  });
});
