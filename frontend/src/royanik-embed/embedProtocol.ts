// How the chat page talks to the Royanik page that frames it.
//
// Royanik opens   /embed/royanik#token=<session token>&parent=<its origin>&theme=<light|dark>
// The token is read once and removed from the address bar.
// Messages go only to / are accepted only from the declared parent origin.

export const EMBED_SOURCE = 'danoa-royanik-assistant';

export type EmbedParams = { token: string; parentOrigin: string | null; theme: 'light' | 'dark' | null };

const isAllowedParent = (value: string): boolean => {
  try {
    const url = new URL(value);
    if (url.origin !== value) return false; // must be a bare origin
    if (url.protocol === 'https:') return true;
    return url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  } catch {
    return false;
  }
};

export function readEmbedParams(hash: string): EmbedParams {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const parent = params.get('parent') ?? '';
  const theme = params.get('theme');
  return {
    token: (params.get('token') ?? '').trim(),
    parentOrigin: isAllowedParent(parent) ? parent : null,
    theme: theme === 'dark' || theme === 'light' ? theme : null
  };
}

export type OutgoingMessage =
  | { type: 'ready' }
  | { type: 'session-expired' }
  | { type: 'limit-reached' }
  | { type: 'close' };

export function postToParent(parentOrigin: string | null, message: OutgoingMessage) {
  if (!parentOrigin || window.parent === window) return;
  window.parent.postMessage({ source: EMBED_SOURCE, ...message }, parentOrigin);
}

export type IncomingMessage = { type: 'session'; token: string } | { type: 'theme'; theme: 'light' | 'dark' };

export function readIncoming(event: MessageEvent, parentOrigin: string | null): IncomingMessage | null {
  if (!parentOrigin || event.origin !== parentOrigin || event.source !== window.parent) return null;
  const data = event.data;
  if (!data || typeof data !== 'object' || data.source !== EMBED_SOURCE) return null;
  if (data.type === 'session' && typeof data.token === 'string' && data.token.length > 0 && data.token.length <= 2048) {
    return { type: 'session', token: data.token };
  }
  if (data.type === 'theme' && (data.theme === 'light' || data.theme === 'dark')) {
    return { type: 'theme', theme: data.theme };
  }
  return null;
}
