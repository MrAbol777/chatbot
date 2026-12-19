import { describe, expect, it, vi } from 'vitest';
import { AssistantApiError, fetchAllowance, messageForCode, parseEvents, streamChat, type AssistantEvent } from './assistantApi';

const streamOf = (text: string, chunkSize = 7) => new ReadableStream<Uint8Array>({
  start(controller) {
    const bytes = new TextEncoder().encode(text);
    for (let i = 0; i < bytes.length; i += chunkSize) controller.enqueue(bytes.slice(i, i + chunkSize));
    controller.close();
  }
});

const sse = (...events: Array<[string, unknown]>) => events.map(([type, data]) => `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`).join('');

describe('parseEvents', () => {
  it('rebuilds events split across arbitrary chunks, including multi-byte Persian text', async () => {
    const text = `: keep-alive\n\n${sse(['delta', { text: 'سلام دنیا' }], ['done', { toolCalls: 0, limits: { dailyLimit: 20, remaining: 19 } }])}`;
    const seen: AssistantEvent[] = [];
    for await (const event of parseEvents(streamOf(text, 5))) seen.push(event);
    expect(seen).toEqual([
      { type: 'delta', text: 'سلام دنیا' },
      { type: 'done', toolCalls: 0, limits: { dailyLimit: 20, remaining: 19 } }
    ]);
  });

  it('skips malformed blocks without stopping', async () => {
    const seen: AssistantEvent[] = [];
    for await (const event of parseEvents(streamOf('event: delta\ndata: {broken\n\nevent: delta\ndata: {"text":"ok"}\n\n'))) seen.push(event);
    expect(seen).toEqual([{ type: 'delta', text: 'ok' }]);
  });
});

describe('streamChat', () => {
  it('sends the Bearer token and only role/content, and reports events in order', async () => {
    const fetchMock = vi.fn(async () => new Response(streamOf(sse(['status', { phase: 'started' }], ['delta', { text: 'a' }])), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const events: AssistantEvent[] = [];
    await streamChat('tok', [{ role: 'user', content: 'hi' }], (event) => events.push(event));
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/royanik/assistant/chat');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tok');
    expect(JSON.parse(init.body as string)).toEqual({ messages: [{ role: 'user', content: 'hi' }] });
    expect(events.map((event) => event.type)).toEqual(['status', 'delta']);
  });

  it('maps refusals to Persian messages without showing codes', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { code: 'DAILY_LIMIT_REACHED', limits: { dailyLimit: 20, remaining: 0 } } }), { status: 429 })));
    await expect(streamChat('t', [], () => {})).rejects.toMatchObject({ code: 'DAILY_LIMIT_REACHED', status: 429, message: messageForCode('DAILY_LIMIT_REACHED'), limits: { remaining: 0 } });
    vi.stubGlobal('fetch', vi.fn(async () => new Response('not json', { status: 502 })));
    await expect(streamChat('t', [], () => {})).rejects.toMatchObject({ code: 'ASSISTANT_UNAVAILABLE' });
  });

  it('reports a network failure as NETWORK and lets aborts through', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    await expect(streamChat('t', [], () => {})).rejects.toBeInstanceOf(AssistantApiError);
    await expect(streamChat('t', [], () => {})).rejects.toMatchObject({ code: 'NETWORK' });
    vi.stubGlobal('fetch', vi.fn(async () => { throw new DOMException('aborted', 'AbortError'); }));
    await expect(streamChat('t', [], () => {})).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('fetchAllowance', () => {
  it('reads the allowance with the token and no cache', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ expiresAt: 'x', limits: { dailyLimit: 20, remaining: 18 } }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    expect(await fetchAllowance('tok')).toMatchObject({ limits: { remaining: 18 } });
    const init = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(init.cache).toBe('no-store');
  });
});
