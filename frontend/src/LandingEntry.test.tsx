import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import LandingEntry from './LandingEntry';

const replace = vi.fn();

beforeEach(() => {
  localStorage.clear();
  replace.mockReset();
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    if (String(input) === '/api/auth/session') {
      return new Response(JSON.stringify({ authenticated: false }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    return new Response(JSON.stringify({ tomanPerNoa: '10000.000000', pricingConfigs: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  }));
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { ...window.location, replace }
  });
});

describe('LandingEntry', () => {
  it('redirects an authenticated visitor to chat', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === '/api/auth/session') {
        return new Response(JSON.stringify({
          authenticated: true,
          provider: 'otp',
          authMethods: ['bearer'],
          userId: 'user-1',
          profile: { id: 'user-1', name: 'کاربر', age: 12 }
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({ pricingConfigs: [], tomanPerNoa: '10000' }), { status: 200 });
    }));

    // A browser that was signed in before holds the page back, so the marketing
    // page never flashes before the redirect.
    localStorage.setItem('chat_profile', JSON.stringify({ name: 'کاربر', age: 12 }));
    render(<LandingEntry />);

    await waitFor(() => expect(replace).toHaveBeenCalledWith('/chat'));
    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument();
  });

  it('keeps the landing page for a guest visitor', async () => {
    render(<LandingEntry />);

    expect(await screen.findByRole('heading', { level: 1 })).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
  });

  it('shows a first-time visitor the landing page without waiting for the session check', async () => {
    let releaseSession: (value: Response) => void = () => {};
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
      if (String(input) === '/api/auth/session') {
        return new Promise<Response>((resolve) => { releaseSession = resolve; });
      }
      return Promise.resolve(new Response(JSON.stringify({ tomanPerNoa: '10000', pricingConfigs: [] }), { status: 200 }));
    }));

    render(<LandingEntry />);

    // The session request is still pending, yet the page is already there.
    expect(await screen.findByRole('heading', { level: 1 })).toBeInTheDocument();
    releaseSession(new Response(JSON.stringify({ authenticated: false }), { status: 401 }));
    await waitFor(() => expect(replace).not.toHaveBeenCalled());
  });

  it('still redirects a first-time visitor who turns out to be signed in', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === '/api/auth/session') {
        return new Response(JSON.stringify({
          authenticated: true,
          provider: 'otp',
          authMethods: ['session'],
          userId: 'user-1',
          profile: { id: 'user-1', name: 'کاربر', age: 12 }
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({ pricingConfigs: [], tomanPerNoa: '10000' }), { status: 200 });
    }));

    render(<LandingEntry />);

    await waitFor(() => expect(replace).toHaveBeenCalledWith('/chat'));
  });
});
