'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createMeteredHttpClient,
  estimatePromptTokens,
  modelFromRequest,
  recordModelUsage,
  runWithUsageMeter
} = require('./usage-meter');

test('recording outside a meter is a no-op', () => {
  assert.equal(recordModelUsage({ model: 'm', usage: { prompt_tokens: 1 } }), null);
});

test('meter collects every call made inside it, including later async work', async () => {
  const entries = await runWithUsageMeter(async (meter) => {
    recordModelUsage({ model: 'gemini-2.5-flash', usage: { promptTokenCount: 10, candidatesTokenCount: 5, thoughtsTokenCount: 2 } });
    await new Promise((resolve) => setTimeout(resolve, 5));
    recordModelUsage({ model: 'gemini-2.5-flash-lite', usage: null, estimate: { inputTokens: 30, outputTokens: 4 } });
    return meter.snapshot();
  });
  assert.deepEqual(entries, [
    { model: 'gemini-2.5-flash', source: null, inputTokens: 10, outputTokens: 7, thinkingTokens: 2, estimated: false },
    { model: 'gemini-2.5-flash-lite', source: null, inputTokens: 30, outputTokens: 4, thinkingTokens: 0, estimated: true }
  ]);
});

test('separate meters never see each other', async () => {
  const [a, b] = await Promise.all([
    runWithUsageMeter(async (meter) => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      recordModelUsage({ model: 'a', usage: { prompt_tokens: 1, completion_tokens: 1 } });
      return meter.snapshot();
    }),
    runWithUsageMeter(async (meter) => {
      recordModelUsage({ model: 'b', usage: { prompt_tokens: 2, completion_tokens: 2 } });
      return meter.snapshot();
    })
  ]);
  assert.deepEqual(a.map((entry) => entry.model), ['a']);
  assert.deepEqual(b.map((entry) => entry.model), ['b']);
});

test('model name comes from the request body or the Gemini URL', () => {
  assert.equal(modelFromRequest('https://x/openai/v1/chat/completions', { model: 'gpt-6-luna' }), 'gpt-6-luna');
  assert.equal(modelFromRequest('https://api.metisai.ir/v1beta/models/gemini-2.5-flash:generateContent', {}), 'gemini-2.5-flash');
  assert.equal(modelFromRequest('https://api.metisai.ir/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse', null), 'gemini-2.5-flash');
  assert.equal(modelFromRequest('https://x/other', null), null);
});

test('prompt estimate counts text and a fixed size per image, not base64', () => {
  const tokens = estimatePromptTokens({
    systemInstruction: { parts: [{ text: 'abc' }] },
    contents: [{ role: 'user', parts: [{ text: 'abcdef' }, { inlineData: { data: 'x'.repeat(100000) } }] }]
  });
  assert.equal(tokens, 3 + 258);
  assert.equal(estimatePromptTokens({ messages: [{ role: 'user', content: 'abcdefghi' }] }), 3);
});

test('metered client records model calls and passes everything else through', async () => {
  const calls = [];
  const client = {
    defaults: { timeout: 5 },
    async post(url, body) {
      calls.push(url);
      return { data: url.includes('generateContent') ? { usageMetadata: { promptTokenCount: 9, candidatesTokenCount: 1 } } : { ok: true } };
    },
    async get() { return { data: 'got' }; }
  };
  const metered = createMeteredHttpClient(client);
  assert.equal(metered.defaults.timeout, 5);
  assert.equal((await metered.get()).data, 'got');

  const entries = await runWithUsageMeter(async (meter) => {
    await metered.post('https://api.metisai.ir/v1beta/models/gemini-2.5-flash-lite:generateContent', { contents: [] });
    await metered.post('https://api.metisai.ir/api/v1/storage', {});
    return meter.snapshot();
  });
  assert.deepEqual(calls.length, 2);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].model, 'gemini-2.5-flash-lite');
  assert.equal(entries[0].inputTokens, 9);
  assert.equal(entries[0].estimated, false);

  // Outside a meter the wrapper does not record anything.
  await metered.post('https://api.metisai.ir/v1beta/models/x:generateContent', {});
});
