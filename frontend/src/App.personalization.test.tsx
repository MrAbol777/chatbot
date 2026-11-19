import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ChatApp from './App';
import { ToastProvider } from './design-system/components';
import { saveScopedPersonality, UNOWNED_PROFILE_BACKUP_KEY } from './appSession';

// Personalization cache ownership, through the real App bootstrap. REAL: App, appSession, storage. FAKE: network.
// A's interests/lastTopics must never become B's, in storage, on screen or in a request B makes.

const A_PERSONALITY = { interests: ['فضانوردی', 'نقاشی'], preferredStyle: 'playful' as const, emotionState: 'happy' as const, messageCount: 42, lastTopics: ['موشک', 'ماه'] };
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
const net: { who: string; calls: Array<{ url: string; body: string }>; hold: Promise<void> | null } = { who: 'user-B', calls: [], hold: null };

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState({}, '', '/chat');
  Object.assign(net, { who: 'user-B', calls: [], hold: null });
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    net.calls.push({ url, body: typeof init?.body === 'string' ? init.body : '' });
    if (url === '/api/auth/session') {
      if (net.hold) await net.hold;
      return json({ authenticated: true, provider: 'otp', authMethods: ['bearer'], userId: net.who, profile: { id: net.who, name: `کاربر ${net.who}`, age: 12 } });
    }
    if (url === '/api/conversations/load') return json({ success: true, userId: net.who, items: [] });
    if (url === '/api/conversations') return json({ error: 'synthetic' }, 503);
    if (url === '/api/settings/public') return json({ settings: {} });
    if (url === '/api/auth/viana/config') return json({ enabled: false });
    return json({});
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const mount = () => render(<ToastProvider><ChatApp /></ToastProvider>);
const box = async () => (await screen.findByRole('textbox', { name: 'نوشتن پیام' })) as HTMLTextAreaElement;
const storedProfile = () => JSON.parse(localStorage.getItem('chat_profile') || 'null');
const settle = (ms = 300) => new Promise((resolve) => setTimeout(resolve, ms));

describe('personalization ownership', () => {
  it('A had interests and lastTopics; B signs in with a different verified id and inherits nothing, A\'s data is kept for review', async () => {
    localStorage.setItem('chat_profile', JSON.stringify({ id: 'user-A', name: 'الف', age: 12, personality: A_PERSONALITY }));
    mount();
    await box();
    const profile = storedProfile();
    expect(profile.id).toBe('user-B');
    expect(profile.personality.interests).toEqual([]);
    expect(profile.personality.lastTopics).toEqual([]);
    expect(JSON.stringify(profile)).not.toContain('فضانوردی');
    expect(localStorage.getItem(UNOWNED_PROFILE_BACKUP_KEY)).toContain('فضانوردی');
  });

  it('a request B makes carries none of A\'s personalization', async () => {
    localStorage.setItem('chat_profile', JSON.stringify({ id: 'user-A', name: 'الف', age: 12, personality: A_PERSONALITY }));
    mount();
    const input = await box();
    fireEvent.change(input, { target: { value: 'سلام' } });
    fireEvent.click(screen.getByRole('button', { name: 'ارسال پیام' }));
    await vi.waitFor(() => expect(net.calls.some((c) => c.url === '/api/conversations')).toBe(true));
    for (const call of net.calls) {
      expect(call.body, call.url).not.toContain('فضانوردی');
      expect(call.body, call.url).not.toContain('موشک');
    }
  });

  it('a cached profile with no id is not adopted either', async () => {
    localStorage.setItem('chat_profile', JSON.stringify({ name: 'قدیمی', age: 12, personality: A_PERSONALITY }));
    mount();
    await box();
    expect(storedProfile().personality.interests).toEqual([]);
    expect(localStorage.getItem(UNOWNED_PROFILE_BACKUP_KEY)).toContain('فضانوردی');
  });

  it('the same account keeps its preferences across a refresh, and across B\'s visit in between', async () => {
    net.who = 'user-A';
    localStorage.setItem('chat_profile', JSON.stringify({ id: 'user-A', name: 'الف', age: 12, personality: A_PERSONALITY }));
    saveScopedPersonality('user-A', A_PERSONALITY);
    let view = mount();
    await box();
    expect(storedProfile().personality.interests).toEqual(['فضانوردی', 'نقاشی']);
    view.unmount();

    net.who = 'user-B';
    view = mount();
    await box();
    expect(storedProfile().personality.interests).toEqual([]);
    view.unmount();

    net.who = 'user-A';
    view = mount();
    await box();
    expect(storedProfile().personality.interests).toEqual(['فضانوردی', 'نقاشی']); // A's own, from A's own store
    expect(storedProfile().personality.lastTopics).toEqual(['موشک', 'ماه']);
  });

  it('delayed profile resolution: the session answer arrives after another tab stored a different account\'s profile; nothing is merged across', async () => {
    let release!: () => void;
    net.hold = new Promise<void>((resolve) => { release = resolve; });
    net.who = 'user-A';
    localStorage.setItem('chat_profile', JSON.stringify({ id: 'user-A', name: 'الف', age: 12, personality: A_PERSONALITY }));
    mount();
    await settle(50);
    // meanwhile another tab signed in as B and stored B's profile (with B's own preferences)
    localStorage.setItem('chat_profile', JSON.stringify({ id: 'user-B', name: 'ب', age: 12, personality: { ...A_PERSONALITY, interests: ['لگو'], lastTopics: ['ربات'] } }));
    release();
    await box();
    const profile = storedProfile();
    expect(profile.id).toBe('user-A');
    expect(profile.personality.interests).not.toContain('لگو');
    expect(profile.personality.lastTopics).not.toContain('ربات');
  });
});
