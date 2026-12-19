import { describe, expect, it, vi } from 'vitest';
import { EMBED_SOURCE, postToParent, readEmbedParams, readIncoming } from './embedProtocol';

describe('readEmbedParams', () => {
  it('reads the token, a valid parent origin and the theme from the fragment', () => {
    expect(readEmbedParams('#token=abc.def&parent=https%3A%2F%2Froyanick.com&theme=dark')).toEqual({
      token: 'abc.def', parentOrigin: 'https://royanick.com', theme: 'dark'
    });
  });

  it('rejects parents that are not a bare https origin (or local development)', () => {
    for (const parent of ['http://royanick.com', 'https://royanick.com/path', 'javascript:alert(1)', 'royanick.com', '*', '']) {
      expect(readEmbedParams(`#token=t&parent=${encodeURIComponent(parent)}`).parentOrigin, parent).toBeNull();
    }
    expect(readEmbedParams(`#token=t&parent=${encodeURIComponent('http://localhost:5173')}`).parentOrigin).toBe('http://localhost:5173');
  });

  it('tolerates a missing fragment and unknown themes', () => {
    expect(readEmbedParams('')).toEqual({ token: '', parentOrigin: null, theme: null });
    expect(readEmbedParams('#token=t&theme=neon').theme).toBeNull();
  });
});

describe('messages with the parent page', () => {
  const makeEvent = (over: Partial<MessageEvent>) => ({ origin: 'https://royanick.com', source: window.parent, data: { source: EMBED_SOURCE, type: 'session', token: 'new-token' }, ...over }) as MessageEvent;

  it('accepts a session or theme only from the declared parent', () => {
    expect(readIncoming(makeEvent({}), 'https://royanick.com')).toEqual({ type: 'session', token: 'new-token' });
    expect(readIncoming(makeEvent({ data: { source: EMBED_SOURCE, type: 'theme', theme: 'light' } }), 'https://royanick.com')).toEqual({ type: 'theme', theme: 'light' });
  });

  it('ignores other origins, other senders, other sources and malformed data', () => {
    expect(readIncoming(makeEvent({ origin: 'https://evil.test' }), 'https://royanick.com')).toBeNull();
    expect(readIncoming(makeEvent({ source: null }), 'https://royanick.com')).toBeNull();
    expect(readIncoming(makeEvent({ data: { source: 'other', type: 'session', token: 'x' } }), 'https://royanick.com')).toBeNull();
    expect(readIncoming(makeEvent({ data: { source: EMBED_SOURCE, type: 'session', token: '' } }), 'https://royanick.com')).toBeNull();
    expect(readIncoming(makeEvent({ data: { source: EMBED_SOURCE, type: 'theme', theme: 'neon' } }), 'https://royanick.com')).toBeNull();
    expect(readIncoming(makeEvent({ data: 'string' }), 'https://royanick.com')).toBeNull();
    expect(readIncoming(makeEvent({}), null)).toBeNull();
  });

  it('posts only when framed and to the declared origin', () => {
    const spy = vi.spyOn(window.parent, 'postMessage');
    postToParent('https://royanick.com', { type: 'ready' }); // not framed in tests: window.parent === window
    expect(spy).not.toHaveBeenCalled();
  });
});
