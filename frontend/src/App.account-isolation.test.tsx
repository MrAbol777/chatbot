import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ChatApp from './App';
import { ToastProvider } from './design-system/components';
import { conversationsKeyFor, draftKeyFor, getActiveStorageUser } from './accountScope';

// Account isolation in the browser. REAL: the App component and its storage code (jsdom). FAKE: the network.
// Synthetic users only. The invariant: nothing cached, drafted or pending for account A may be shown,
// submitted or adopted while account B is the authenticated principal.
// NOT covered here (needs a real browser): a full page reload through window.location, real cross-tab
// `storage` delivery, and the in-page login switch through the OTP/settings modal UI.

const A_UUID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B_UUID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const A_SECRET = 'محتوای محرمانه حساب الف';
const B_OWN = 'گفتگوی خود حساب ب';
const A = { userId: 'user-A', name: 'کاربر الف' };
const B = { userId: 'user-B', name: 'کاربر ب' };

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
const conversation = (id: string, title: string, text: string) => ({
  id, title, pinned: false, createdAt: '2026-11-01T10:00:00.000Z', updatedAt: '2026-11-01T10:00:00.000Z',
  messages: [{ id: `m-${id}`, role: 'user', content: text, timestamp: '2026-11-01T10:00:00.000Z' }]
});
const serverItem = (id: string, title: string, text: string) => ({
  conversation_id: id, title, pinned: false, created_at: '2026-11-01T10:00:00.000Z', updated_at: '2026-11-01T10:00:00.000Z',
  messages: [{ id: `m-${id}`, role: 'user', content: text, timestamp: '2026-11-01T10:00:00.000Z' }]
});

type Who = { userId: string; name: string };
const net: {
  who: Who | null; cookie: boolean; items: unknown[]; loadMode: 'ok' | 'fail' | 'hang';
  calls: Array<{ url: string; body: string }>; hung: Array<() => void>;
} = { who: B, cookie: false, items: [], loadMode: 'ok', calls: [], hung: [] };

const install = () => {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    net.calls.push({ url, body: typeof init?.body === 'string' ? init.body : '' });
    if (url === '/api/auth/session') {
      return net.who
        ? json({ authenticated: true, provider: net.cookie ? 'viana' : 'otp', authMethods: [net.cookie ? 'session' : 'bearer'], csrfToken: 'c', userId: net.who.userId, profile: { id: net.who.userId, name: net.who.name, age: 12 } })
        : json({ authenticated: false });
    }
    if (url === '/api/conversations/load') {
      const answerFor = net.who?.userId;
      const items = net.items;
      if (net.loadMode === 'fail') return json({ error: 'synthetic outage' }, 503);
      if (net.loadMode === 'hang') await new Promise<void>((resolve) => { net.hung.push(resolve); });
      return json({ success: true, userId: answerFor, items });
    }
    if (url === '/api/conversations/sync') return json({ success: true });
    if (url === '/api/settings/public') return json({ settings: {} });
    if (url === '/api/auth/viana/config') return json({ enabled: false });
    return json({});
  }));
};

const mount = () => render(<ToastProvider><ChatApp /></ToastProvider>);
const signInAs = (who: Who | null, extra: Partial<typeof net> = {}) => { Object.assign(net, { who, ...extra }); };
const syncBodies = () => net.calls.filter((call) => call.url === '/api/conversations/sync').map((call) => call.body);
const settle = (ms = 900) => new Promise((resolve) => setTimeout(resolve, ms)); // longer than the 500 ms auto-sync debounce
const box = async () => (await screen.findByRole('textbox', { name: 'نوشتن پیام' })) as HTMLTextAreaElement;
const body = () => document.body.textContent || '';

// Whatever the previous test left in the browser: gone. Nothing is shared between tests except what a test sets.
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState({}, '', '/chat');
  Object.assign(net, { who: B, cookie: false, items: [], loadMode: 'ok', calls: [], hung: [] });
  install();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('the three original counterexamples (they failed before the fix)', () => {
  it('1. a conversation cached under A (UUID) is not displayed while B is authenticated', async () => {
    localStorage.setItem('chat_conversations', JSON.stringify([conversation(A_UUID, A_SECRET, A_SECRET)]));
    localStorage.setItem('chat_active_conversation_id', A_UUID);
    window.history.replaceState({}, '', `/c/${A_UUID}`);
    mount();
    await box();
    await settle();
    expect(body()).not.toContain(A_SECRET);
    expect(syncBodies().join('')).not.toContain(A_SECRET);
  });

  it('2. the locally cached `default` conversation of A is not submitted by sync under B', async () => {
    localStorage.setItem('chat_conversations', JSON.stringify([conversation('default', 'گفتگوی الف', A_SECRET)]));
    mount();
    await box();
    await settle();
    expect(syncBodies().join('')).not.toContain(A_SECRET);
    expect(body()).not.toContain(A_SECRET);
  });

  it('3. a draft written under A is not shown to B', async () => {
    sessionStorage.setItem('danoa:chat-draft:new', A_SECRET);
    mount();
    const input = await box();
    await settle();
    expect(input.value).not.toContain(A_SECRET);
  });
});

describe('A then B in the same browser', () => {
  it('A\'s own cache and draft come back for A after a refresh; B sees none of it; A still gets it back afterwards', async () => {
    signInAs(A);
    localStorage.setItem(conversationsKeyFor(A.userId), JSON.stringify([conversation(A_UUID, A_SECRET, A_SECRET)]));
    sessionStorage.setItem(draftKeyFor(A.userId, ''), 'پیش‌نویس الف');
    let view = mount();
    expect((await box()).value).toBe('پیش‌نویس الف'); // same-account refresh keeps the draft
    await settle();
    view.unmount();

    signInAs(B);
    net.calls = []; // only what B's session sends is judged
    view = mount();
    const input = await box();
    await settle();
    expect(body()).not.toContain(A_SECRET);
    expect(input.value).not.toContain('پیش‌نویس الف');
    expect(syncBodies().join('')).not.toContain(A_SECRET);
    view.unmount();

    // B's session must not have destroyed A's data.
    expect(localStorage.getItem(conversationsKeyFor(A.userId))).toContain(A_SECRET);
    expect(sessionStorage.getItem(draftKeyFor(A.userId, ''))).toBe('پیش‌نویس الف');
    signInAs(A);
    view = mount();
    expect((await box()).value).toBe('پیش‌نویس الف');
  });

  it('B\'s own work is stored under B only: A\'s partition never contains it', async () => {
    signInAs(B, { items: [serverItem(B_UUID, B_OWN, B_OWN)] });
    mount();
    await box();
    await settle();
    expect(localStorage.getItem(conversationsKeyFor(B.userId)) || '').toContain(B_OWN);
    expect(localStorage.getItem(conversationsKeyFor(A.userId))).toBeNull();
  });

  it('an empty server answer under B shows and syncs nothing of A\'s, while B\'s own offline cache survives', async () => {
    localStorage.setItem(conversationsKeyFor(A.userId), JSON.stringify([conversation('default', 'الف', A_SECRET)]));
    localStorage.setItem(conversationsKeyFor(B.userId), JSON.stringify([conversation('default', 'ب', B_OWN)]));
    signInAs(B, { items: [] });
    mount();
    await box();
    await settle();
    expect(body()).not.toContain(A_SECRET);
    expect(syncBodies().join('')).not.toContain(A_SECRET);
    expect(syncBodies().join('')).toContain(B_OWN); // legitimate same-account local conversations still sync
  });

  it('a failed server load under B exposes nothing of A\'s and keeps B\'s own offline data', async () => {
    localStorage.setItem(conversationsKeyFor(A.userId), JSON.stringify([conversation(A_UUID, A_SECRET, A_SECRET)]));
    localStorage.setItem(conversationsKeyFor(B.userId), JSON.stringify([conversation(B_UUID, B_OWN, B_OWN)]));
    signInAs(B, { loadMode: 'fail' });
    mount();
    await box();
    await settle();
    expect(body()).not.toContain(A_SECRET);
    expect(body()).toContain(B_OWN);
  });

  it('a delayed server answer for A that arrives after B is active never reaches B\'s screen or storage', async () => {
    signInAs(A, { loadMode: 'hang', items: [serverItem(A_UUID, A_SECRET, A_SECRET)] });
    let view = mount();
    await box();
    await vi.waitFor(() => expect(net.hung.length).toBeGreaterThan(0));
    view.unmount();

    signInAs(B, { loadMode: 'ok', items: [] });
    view = mount();
    await box();
    net.hung.forEach((release) => release()); // A's late answer, now
    await settle();
    expect(body()).not.toContain(A_SECRET);
    expect(localStorage.getItem(conversationsKeyFor(B.userId)) || '').not.toContain(A_SECRET);
    expect(syncBodies().join('')).not.toContain(A_SECRET);
  });

  it('a server answer that names another account is dropped (the server\'s account binding is checked)', async () => {
    net.who = B;
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      net.calls.push({ url, body: typeof init?.body === 'string' ? init.body : '' });
      if (url === '/api/auth/session') return json({ authenticated: true, provider: 'otp', authMethods: ['bearer'], userId: B.userId, profile: { id: B.userId, name: B.name, age: 12 } });
      if (url === '/api/conversations/load') return json({ success: true, userId: A.userId, items: [serverItem(A_UUID, A_SECRET, A_SECRET)] });
      if (url === '/api/settings/public') return json({ settings: {} });
      if (url === '/api/auth/viana/config') return json({ enabled: false });
      return json({});
    }));
    mount();
    await box();
    await settle();
    expect(body()).not.toContain(A_SECRET);
  });
});

describe('unowned legacy data and pending writes', () => {
  it('legacy unpartitioned cache and drafts are never shown or synced for anyone, and are not deleted', async () => {
    const legacy = JSON.stringify([conversation(A_UUID, A_SECRET, A_SECRET)]);
    for (const who of [A, B]) {
      localStorage.setItem('chat_conversations', legacy);
      sessionStorage.setItem('danoa:chat-draft:new', A_SECRET);
      sessionStorage.setItem(`danoa:chat-draft:${A_UUID}`, A_SECRET);
      signInAs(who);
      net.calls = [];
      const view = mount();
      const input = await box();
      await settle();
      expect(body(), who.userId).not.toContain(A_SECRET);
      expect(input.value, who.userId).toBe('');
      expect(syncBodies().join(''), who.userId).not.toContain(A_SECRET);
      view.unmount();
    }
    expect(localStorage.getItem('chat_conversations')).toBe(legacy);
    expect(sessionStorage.getItem('danoa:chat-draft:new')).toBe(A_SECRET);
  });

  it('a pending auto-sync for A is not sent when another tab has switched the browser to B before it fires', async () => {
    signInAs(A);
    localStorage.setItem(conversationsKeyFor(A.userId), JSON.stringify([conversation('default', 'الف', A_SECRET)]));
    mount();
    await box();
    await vi.waitFor(() => expect(net.calls.some((c) => c.url === '/api/conversations/load')).toBe(true));
    // "tab 2" signs in as B: the browser's stored signed-in profile changes under this tab
    localStorage.setItem('chat_profile', JSON.stringify({ id: B.userId, name: B.name, age: 12 }));
    await settle();
    expect(syncBodies().join('')).not.toContain(A_SECRET);
  });

  it('the same account in two tabs: the sync still goes out (the guard only blocks a different account)', async () => {
    signInAs(A);
    localStorage.setItem(conversationsKeyFor(A.userId), JSON.stringify([conversation('default', 'الف', A_SECRET)]));
    mount();
    await box();
    await settle();
    expect(syncBodies().join('')).toContain(A_SECRET);
  });
});

describe('cookie and bearer sessions', () => {
  for (const cookie of [false, true]) {
    it(`${cookie ? 'cookie session' : 'bearer token'}: B never sees A's cache, draft or sync`, async () => {
      localStorage.setItem(conversationsKeyFor(A.userId), JSON.stringify([conversation(A_UUID, A_SECRET, A_SECRET)]));
      localStorage.setItem('chat_conversations', JSON.stringify([conversation('default', 'الف', A_SECRET)]));
      sessionStorage.setItem(draftKeyFor(A.userId, ''), A_SECRET);
      signInAs(B, { cookie });
      mount();
      const input = await box();
      await settle();
      expect(body()).not.toContain(A_SECRET);
      expect(input.value).toBe('');
      expect(syncBodies().join('')).not.toContain(A_SECRET);
      expect(getActiveStorageUser()).toBe(B.userId);
    });
  }

  it('nobody signed in: nothing is hydrated and nothing is stored under an empty account', async () => {
    localStorage.setItem(conversationsKeyFor(A.userId), JSON.stringify([conversation(A_UUID, A_SECRET, A_SECRET)]));
    signInAs(null);
    mount();
    await settle(300);
    expect(body()).not.toContain(A_SECRET);
    expect(getActiveStorageUser()).toBe('');
    expect(Object.keys(sessionStorage).some((key) => key.includes(':u::'))).toBe(false);
  });
});
