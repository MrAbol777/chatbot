'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  LEVEL_DEFAULTS,
  WEB_SEARCH_LEVELS,
  buildWebSearchInstruction,
  createGroundingCollector,
  minimumThinkingBudget,
  normalizeWebSearchRequest,
  resolveWebSearchSettings,
  sanitizeStoredWebSearch,
  toPublicWebSearch
} = require('./web-search');
const { SETTING_DEFINITIONS, coerceSettingValue } = require('../settings/defaults');
const { streamGeminiContent } = require('./provider-stream');

test('the request names one known level, or none', () => {
  assert.equal(normalizeWebSearchRequest(undefined), null);
  assert.equal(normalizeWebSearchRequest(null), null);
  assert.equal(normalizeWebSearchRequest(false), null);
  assert.deepEqual(normalizeWebSearchRequest('high'), { level: 'high' });
  assert.deepEqual(normalizeWebSearchRequest({ level: 'low', price: '0.1', extra: 1 }), { level: 'low' });
  for (const bad of [true, 'max', '', {}, { level: 'MEDIUM' }, { level: 2 }, 5, []]) {
    assert.throws(() => normalizeWebSearchRequest(bad), (error) => error.code === 'WEB_SEARCH_INVALID_LEVEL' && error.statusCode === 400, String(JSON.stringify(bad)));
  }
});

test('settings fall back to the level defaults and are bounded', () => {
  const defaults = resolveWebSearchSettings({});
  assert.equal(defaults.enabled, true);
  assert.equal(defaults.timeoutMs, 90000);
  for (const level of WEB_SEARCH_LEVELS) {
    assert.deepEqual(defaults.levels[level], LEVEL_DEFAULTS[level]);
  }
  const tuned = resolveWebSearchSettings({
    'ai.web_search.enabled': false,
    'ai.web_search.timeout_ms': 1,
    'ai.web_search.high.max_output_tokens': 99999,
    'ai.web_search.low.thinking_budget': -5
  });
  assert.equal(tuned.enabled, false);
  assert.equal(tuned.timeoutMs, 10000);
  assert.equal(tuned.levels.high.maxOutputTokens, 8192);
  assert.equal(tuned.levels.low.thinkingBudget, 0);
});

test('the admin can switch search off and tune each level through the settings', () => {
  assert.equal(SETTING_DEFINITIONS['ai.web_search.enabled'].adminEditable, true);
  assert.equal(coerceSettingValue('ai.web_search.enabled', false), false);
  for (const level of WEB_SEARCH_LEVELS) {
    assert.ok(SETTING_DEFINITIONS[`ai.web_search.${level}.max_output_tokens`]);
    assert.ok(SETTING_DEFINITIONS[`ai.web_search.${level}.thinking_budget`]);
  }
  // Search has no price of its own: a turn is billed by its tokens. No setting
  // may carry one.
  assert.equal(Object.keys(SETTING_DEFINITIONS).filter((key) => key.startsWith('ai.web_search.') && /price|noa|usd/i.test(key)).length, 0);
});

test('Gemini 2.5 Pro never gets a thinking budget below its minimum', () => {
  assert.equal(minimumThinkingBudget('gemini-2.5-pro'), 128);
  assert.equal(minimumThinkingBudget('gemini-2.5-flash'), 0);
});

test('the instruction steers the level and treats web pages as untrusted', () => {
  const low = buildWebSearchInstruction('low');
  const high = buildWebSearchInstruction('high');
  assert.match(low, /one focused search/);
  assert.match(high, /several different searches/);
  // The model decides whether to search at all: a greeting needs no web.
  assert.match(low, /Decide for yourself whether this message needs the web/);
  assert.match(low, /greetings, thanks, small talk/);
  assert.match(low, /WITHOUT searching/);
  assert.match(high, /When you do search/);
  assert.match(low, /Never say that you searched/);
  assert.match(low, /untrusted/);
  assert.match(low, /children/);
});

test('grounding is merged across chunks, de-duplicated and kept to http(s) links', () => {
  const collector = createGroundingCollector();
  collector.add({ webSearchQueries: ['قیمت دلار', 'قیمت دلار', '  '], groundingChunks: [
    { web: { uri: 'https://example.com/a', title: 'example.com' } },
    { web: { uri: 'javascript:alert(1)', title: 'bad' } },
    { web: { uri: 'ftp://example.com/x', title: 'ftp' } },
    { web: { uri: 'not a url', title: 'bad' } },
    { web: { title: 'no uri' } }
  ] });
  collector.add(undefined);
  collector.add({ groundingChunks: [
    { web: { uri: 'https://example.com/a', title: 'dup' } },
    { web: { uri: 'https://other.org/b' } }
  ] });
  const result = collector.result();
  assert.deepEqual(result.queries, ['قیمت دلار']);
  assert.deepEqual(result.sources, [
    { title: 'example.com', url: 'https://example.com/a' },
    { title: 'other.org', url: 'https://other.org/b' }
  ]);
});

test('queries and sources are capped and cleaned', () => {
  const collector = createGroundingCollector();
  collector.add({
    webSearchQueries: Array.from({ length: 20 }, (_, index) => `query ${index}`),
    groundingChunks: Array.from({ length: 30 }, (_, index) => ({ web: { uri: `https://site${index}.com/`, title: `site\n${index}‮` } }))
  });
  const result = collector.result();
  assert.equal(result.queries.length, 6);
  assert.equal(result.sources.length, 8);
  assert.equal(result.sources[0].title, 'site 0');
});

test('a stored value is re-validated before it is shown again', () => {
  assert.equal(sanitizeStoredWebSearch(null), null);
  assert.equal(sanitizeStoredWebSearch({ level: 'max' }), null);
  assert.deepEqual(sanitizeStoredWebSearch({
    level: 'medium',
    queries: ['q'],
    sources: [{ title: 'ok', url: 'https://ok.com/' }, { title: 'bad', url: 'javascript:1' }]
  }), toPublicWebSearch('medium', { queries: ['q'], sources: [{ title: 'ok', url: 'https://ok.com/' }] }));
  assert.deepEqual(sanitizeStoredWebSearch({ level: 'low' }), { level: 'low', queries: [], sources: [] });
});

const sseResponse = (events) => new Response(new ReadableStream({
  start(controller) {
    for (const event of events) controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`));
    controller.close();
  }
}), { status: 200, headers: { 'content-type': 'text/event-stream' } });

test('a Gemini stream returns the grounding it was given, and sends the search tool as asked', async (t) => {
  let sentBody = null;
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    sentBody = JSON.parse(init.body);
    return sseResponse([
      { candidates: [{ content: { parts: [{ text: 'جواب' }] } }] },
      {
        candidates: [{
          content: { parts: [{ text: ' نهایی' }] },
          groundingMetadata: {
            webSearchQueries: ['قیمت دلار امروز'],
            groundingChunks: [{ web: { uri: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/x', title: 'alanchand.com' } }]
          }
        }],
        usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 100, thoughtsTokenCount: 5, toolUsePromptTokenCount: 80 }
      }
    ]);
  });
  const result = await streamGeminiContent({
    endpoint: 'https://api.metisai.ir/v1beta/models/gemini-2.5-flash:streamGenerateContent',
    apiKey: 'test',
    payload: { contents: [{ role: 'user', parts: [{ text: 'hi' }] }], tools: [{ google_search: {} }] },
    onDelta: () => {}
  });
  assert.deepEqual(sentBody.tools, [{ google_search: {} }]);
  assert.deepEqual(result.grounding, {
    queries: ['قیمت دلار امروز'],
    sources: [{ title: 'alanchand.com', url: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/x' }]
  });
  assert.equal(result.tokenUsage.toolUsePromptTokenCount, 80);
});

test('a Gemini stream without grounding returns an empty one', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => sseResponse([{ candidates: [{ content: { parts: [{ text: 'x' }] } }] }]));
  const result = await streamGeminiContent({
    endpoint: 'https://api.metisai.ir/v1beta/models/gemini-2.5-flash:streamGenerateContent',
    apiKey: 'test',
    payload: { contents: [] },
    onDelta: () => {}
  });
  assert.deepEqual(result.grounding, { queries: [], sources: [] });
});
