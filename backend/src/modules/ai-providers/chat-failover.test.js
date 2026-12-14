'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createAiService } = require('../ai/ai.service');
const { runWithUsageMeter } = require('../ai/usage-meter');
const { createChatFailover, isProviderFailure } = require('./chat-failover');
const { createIranRouterProvider } = require('./iranrouter.provider');

const silent = { log: () => {} };
const sse = (events) => new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''), { status: 200 });
const gemini = (text) => sse([{ candidates: [{ content: { parts: [{ text }] } }] }]);
const openai = (text) => sse([{ choices: [{ delta: { content: text } }] }, { usage: { prompt_tokens: 5, completion_tokens: 2 } }]);
const httpError = (status) => Object.assign(new Error('UPSTREAM_REQUEST_FAILED'), { code: 'UPSTREAM_REQUEST_FAILED', details: { status } });

// Replaces fetch for one test; `metis` and `iranrouter` answer their own calls.
const stubFetch = (t, { metis, iranrouter }) => {
  const calls = [];
  const original = global.fetch;
  t.after(() => { global.fetch = original; });
  global.fetch = async (url, options) => {
    const name = String(url).includes('iranrouter') ? 'iranrouter' : 'metis';
    calls.push({ name, body: JSON.parse(options.body) });
    return (name === 'iranrouter' ? iranrouter : metis)(options);
  };
  return calls;
};

const build = ({ mode = 'fallback', firstReplyMs, key = 'test-key', failover } = {}) => {
  const chatFailover = failover || createChatFailover({ provider: createIranRouterProvider({ apiKey: key }), logger: silent });
  const settings = {
    'ai.chat.model': 'gemini-2.5-flash',
    'ai.chat.iranrouter.mode': mode,
    ...(firstReplyMs ? { 'ai.chat.iranrouter.first_reply_timeout_ms': firstReplyMs } : {})
  };
  const service = createAiService({
    apiKey: 'metis-test-key',
    baseUrl: 'https://api.metisai.ir/openai/v1',
    httpClient: { post: async () => { throw Object.assign(new Error('down'), { code: 'ECONNREFUSED' }); } },
    promptService: { getRuntimeConfig: async () => ({ model: 'gemini-2.5-flash', timeoutMs: 30000 }) },
    settingsRepository: { getAll: async () => settings },
    chatFailover,
    logger: silent
  });
  return { service, chatFailover };
};

const messages = [{ role: 'system', content: 'S' }, { role: 'user', content: 'سلام' }];

const stream = async (service, options = {}) => {
  let text = '';
  const result = await service.callOpenAIStream(messages, { onDelta: async (delta) => { text += delta; }, ...options });
  return { ...result, text };
};

test('only failures of the provider itself are worth a second provider', () => {
  for (const status of [401, 402, 403, 404, 429, 500, 503]) assert.equal(isProviderFailure(httpError(status)), true);
  for (const status of [400, 413, 422]) assert.equal(isProviderFailure(httpError(status)), false);
  assert.equal(isProviderFailure(new TypeError('fetch failed')), true);
  assert.equal(isProviderFailure(Object.assign(new Error('x'), { code: 'EMPTY_UPSTREAM_REPLY' })), false);
  assert.equal(isProviderFailure(new TypeError('x is not a function')), false);
});

test('when Metis is unreachable the fallback answers and only it is billed', async (t) => {
  const calls = stubFetch(t, { metis: () => { throw new TypeError('fetch failed'); }, iranrouter: () => openai('درود') });
  const { service } = build();
  const [result, entries] = await runWithUsageMeter(async (meter) => [await stream(service), meter.snapshot()]);
  assert.equal(result.text, 'درود');
  assert.equal(result.provider, 'iranrouter');
  assert.deepEqual(entries.map((entry) => entry.model), ['openai/gpt-6-luna']);
  assert.deepEqual(calls.map((call) => call.name), ['metis', 'iranrouter']);
});

test('a silent Metis is abandoned after the first-reply deadline without a charge', async (t) => {
  stubFetch(t, {
    metis: (options) => new Response(new ReadableStream({
      start(controller) { options.signal.addEventListener('abort', () => controller.error(options.signal.reason)); }
    })),
    iranrouter: () => openai('ok')
  });
  const { service } = build({ firstReplyMs: 3000 });
  const [result, entries] = await runWithUsageMeter(async (meter) => [await stream(service), meter.snapshot()]);
  assert.equal(result.text, 'ok');
  assert.equal(entries.length, 1);
});

test('mode off keeps the Metis error and never calls IranRouter', async (t) => {
  const calls = stubFetch(t, { metis: () => new Response('down', { status: 503 }), iranrouter: () => openai('x') });
  const { service } = build({ mode: 'off' });
  await assert.rejects(stream(service), { code: 'UPSTREAM_REQUEST_FAILED' });
  assert.equal(calls.length, 1);
});

test('without a key the fallback stays off', async (t) => {
  const calls = stubFetch(t, { metis: () => new Response('down', { status: 503 }), iranrouter: () => openai('x') });
  const { service } = build({ key: '' });
  await assert.rejects(stream(service), { code: 'UPSTREAM_REQUEST_FAILED' });
  assert.equal(calls.length, 1);
});

test('a bad request is not repeated on the fallback', async (t) => {
  const calls = stubFetch(t, { metis: () => new Response('bad', { status: 400 }), iranrouter: () => openai('x') });
  await assert.rejects(stream(build().service), { code: 'UPSTREAM_REQUEST_FAILED' });
  assert.equal(calls.length, 1);
});

test('a reply that already started is never continued by another model', async (t) => {
  const calls = stubFetch(t, {
    metis: () => {
      let sent = false;
      return new Response(new ReadableStream({
        pull(controller) {
          if (sent) return controller.error(new TypeError('terminated'));
          sent = true;
          const event = { candidates: [{ content: { parts: [{ text: 'نیمه' }] } }] };
          return controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`));
        }
      }));
    },
    iranrouter: () => openai('x')
  });
  await assert.rejects(stream(build().service), /terminated/);
  assert.equal(calls.length, 1);
});

test('a cancelled turn is not sent to the fallback', async (t) => {
  const stop = new AbortController();
  const calls = stubFetch(t, {
    metis: () => { stop.abort(); throw Object.assign(new Error('aborted'), { name: 'AbortError' }); },
    iranrouter: () => openai('x')
  });
  await assert.rejects(stream(build().service, { signal: stop.signal }));
  assert.equal(calls.length, 1);
});

test('when both fail the caller gets the first error', async (t) => {
  stubFetch(t, { metis: () => new Response('down', { status: 503 }), iranrouter: () => new Response('no credit', { status: 402 }) });
  await assert.rejects(stream(build().service), (error) => error.details.status === 503);
});

test('a grounding search turn reaches the fallback without the search instruction', async (t) => {
  const calls = stubFetch(t, { metis: () => new Response('down', { status: 503 }), iranrouter: () => openai('ok') });
  const { buildWebSearchInstruction } = require('../ai/web-search');
  const { service } = build();
  const webSearch = { level: 'low', model: 'gemini-2.5-flash', timeoutMs: 30000, maxOutputTokens: 1024, thinkingBudget: 0 };
  await service.callOpenAIStream(
    [{ role: 'system', content: `S\n\n${buildWebSearchInstruction('low')}` }, messages[1]],
    { webSearch, onDelta: async () => {} }
  );
  assert.equal(calls[1].body.messages[0].content.includes(buildWebSearchInstruction('low')), false);
});

test('after repeated failures the fallback is asked first', async (t) => {
  const calls = stubFetch(t, { metis: () => new Response('down', { status: 503 }), iranrouter: () => openai('ok') });
  const { service } = build();
  for (let turn = 0; turn < 3; turn += 1) await stream(service);
  calls.length = 0;
  await stream(service);
  assert.deepEqual(calls.map((call) => call.name), ['iranrouter']);
});

test('primary mode asks IranRouter first and Metis when it fails', async (t) => {
  const calls = stubFetch(t, { metis: () => gemini('از متیس'), iranrouter: () => new Response('down', { status: 500 }) });
  const result = await stream(build({ mode: 'primary' }).service);
  assert.equal(result.text, 'از متیس');
  assert.deepEqual(calls.map((call) => call.name), ['iranrouter', 'metis']);
});

test('a whole (non-streamed) reply falls back too, unless the caller forbids a retry', async (t) => {
  stubFetch(t, {
    metis: () => { throw new Error('unused'); },
    iranrouter: () => Response.json({ choices: [{ message: { content: ' جواب ' } }], usage: { prompt_tokens: 3, completion_tokens: 1 } })
  });
  const { service } = build();
  const result = await service.callOpenAI(messages, {});
  assert.equal(result.reply, 'جواب');
  assert.equal(result.model, 'openai/gpt-6-luna');
  await assert.rejects(service.callOpenAI(messages, { allowFallback: false }), { code: 'UPSTREAM_FETCH_FAILED' });
});
