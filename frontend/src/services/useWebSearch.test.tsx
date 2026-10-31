import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WEB_SEARCH_STAYS_ON, useWebSearch } from './useWebSearch';

const OFFER = { enabled: true, levels: [{ level: 'low' }, { level: 'medium' }, { level: 'high' }] };

const mockOffer = (offer: unknown = OFFER) => vi.spyOn(globalThis, 'fetch').mockImplementation(
  async () => ({ ok: true, json: async () => offer }) as Response
);

describe('useWebSearch', () => {
  beforeEach(() => window.localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it('is off until the user switches it on, and then stays on after messages are sent', async () => {
    mockOffer();
    const { result } = renderHook(() => useWebSearch(true));
    await waitFor(() => expect(result.current.available).toBe(true));
    expect(result.current.on).toBe(false);
    expect(result.current.requestFor(false)).toBeUndefined();

    act(() => result.current.setOn(true));
    expect(result.current.on).toBe(true);
    expect(result.current.requestFor(false)).toEqual({ level: 'medium' });

    // The dollar, then gold, then anything: sending never turns it off.
    expect(WEB_SEARCH_STAYS_ON).toBe(true);
    act(() => result.current.consume());
    act(() => result.current.consume());
    expect(result.current.on).toBe(true);
    expect(result.current.requestFor(false)).toEqual({ level: 'medium' });

    act(() => result.current.setOn(false));
    expect(result.current.on).toBe(false);
    expect(result.current.requestFor(false)).toBeUndefined();
  });

  it('is remembered across a reload, and the level with it', async () => {
    mockOffer();
    const first = renderHook(() => useWebSearch(true));
    await waitFor(() => expect(first.result.current.available).toBe(true));
    act(() => { first.result.current.setOn(true); first.result.current.selectLevel('high'); });
    first.unmount();

    const second = renderHook(() => useWebSearch(true));
    await waitFor(() => expect(second.result.current.available).toBe(true));
    expect(second.result.current.on).toBe(true);
    expect(second.result.current.requestFor(false)).toEqual({ level: 'high' });
  });

  it('sends nothing with a picture, and is on again as soon as the picture is gone', async () => {
    mockOffer();
    const { result } = renderHook(() => useWebSearch(true));
    await waitFor(() => expect(result.current.available).toBe(true));
    act(() => result.current.setOn(true));

    expect(result.current.requestFor(true)).toBeUndefined();
    expect(result.current.on).toBe(true);
    expect(result.current.requestFor(false)).toEqual({ level: 'medium' });
  });

  it('is not on while the server offers no search, but the choice is not lost', async () => {
    window.localStorage.setItem('danoa.webSearch.on', '1');
    const spy = mockOffer({ enabled: false, levels: [] });
    const { result } = renderHook(() => useWebSearch(true));
    await waitFor(() => expect(spy).toHaveBeenCalled());
    expect(result.current.available).toBe(false);
    expect(result.current.on).toBe(false);
    expect(result.current.requestFor(false)).toBeUndefined();
    expect(window.localStorage.getItem('danoa.webSearch.on')).toBe('1');

    spy.mockImplementation(async () => ({ ok: true, json: async () => OFFER }) as Response);
    await act(async () => { await result.current.refresh(); });
    expect(result.current.on).toBe(true);
  });

  it('is switched off for good when the user signs out', async () => {
    mockOffer();
    const { result, rerender } = renderHook(({ signedIn }) => useWebSearch(signedIn), { initialProps: { signedIn: true } });
    await waitFor(() => expect(result.current.available).toBe(true));
    act(() => result.current.setOn(true));

    rerender({ signedIn: false });
    await waitFor(() => expect(result.current.available).toBe(false));
    expect(window.localStorage.getItem('danoa.webSearch.on')).toBe('0');
    rerender({ signedIn: true });
    await waitFor(() => expect(result.current.available).toBe(true));
    expect(result.current.on).toBe(false);
  });
});
