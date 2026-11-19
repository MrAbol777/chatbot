'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createAiService } = require('./ai.service');

// Chat search through the self-hosted path: the pages found are given to the
// chat model together with the question, Gemini's search tool is not used,
// and a failed search follows the provider the admin chose.

const sseResponse = (events) => new Response(new ReadableStream({
  start(controller) {
    for (const event of events) controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`));
    controller.close();
  }
}), { status: 200, headers: { 'content-type': 'text/event-stream' } });

const reply = () => sseResponse([
  { candidates: [{ content: { parts: [{ text: 'طبق [1] ' }] } }] },
  { candidates: [{ content: { parts: [{ text: 'قیمت حدود ۲۷۱ هزار تومان است.' }] } }], usageMetadata: { promptTokenCount: 40, candidatesTokenCount: 20 } }
]);

function build({ settings = {}, search } = {}) {
  const saved = [];
  const calls = [];
  const service = createAiService({
    apiKey: 'test-key',
    baseUrl: 'https://api.metisai.ir/openai/v1',
    promptService: {
      async getRuntimeConfig() { return { model: 'gemini-2.5-flash', timeoutMs: 30000 }; },
      async getSystemPrompt() { return 'تو دانوا هستی.'; }
    },
    settingsRepository: { async getAll() { return settings; } },
    usersRepository: { async ensureUserExists() { return 'user-1'; } },
    conversationsRepository: {
      async ensureConversation() {},
      async getConversationMessages() { return []; },
      async saveConversationMessages(_userId, _conversationId, messages) { saved.push(messages); }
    },
    eventsRepository: { async logEvent() {} },
    chatMessagesRepository: { async logSuccessfulTurn() { return { userMessageId: 1, assistantMessageId: 2 }; } },
    webSearchService: { async retrieve(input) { calls.push(input); return search(input); } },
    logger: { log() {} }
  });
  return { service, saved, calls };
}

const found = {
  status: 'results',
  queries: ['قیمت دلار ایران'],
  sources: [{ title: 'TGJU', url: 'https://www.tgju.org/profile/price_dollar_rl' }],
  contextBlock: '<web_search_results>\n[1] TGJU (tgju.org)\nURL: https://www.tgju.org/profile/price_dollar_rl\nخلاصه: قیمت دلار\n</web_search_results>'
};

async function run(service, level = 'medium') {
  const profile = await service.getWebSearchProfile(level);
  const deltas = [];
  const result = await service.streamChatMessage({
    message: 'قیمت دلار امروز چنده؟',
    userId: 'user-1', profile: { id: 'user-1' },
    conversationId: 'c1',
    turnId: 't1',
    requestId: 'r1',
    webSearch: profile,
    onDelta: (delta) => deltas.push(delta)
  });
  return { result, deltas, profile };
}

const captureFetch = (t) => {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requests.push({ url: String(url), body: JSON.parse(init.body) });
    return reply();
  });
  return requests;
};

test('the default provider answers from the pages found, with no search tool and real source links', async (t) => {
  const requests = captureFetch(t);
  const { service, saved, calls } = build({ search: () => found });
  const { result, deltas, profile } = await run(service);

  assert.equal(profile.provider, 'searxng_then_gemini');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].level, 'medium');
  assert.equal(calls[0].message, 'قیمت دلار امروز چنده؟');

  assert.equal(requests.length, 1);
  const { body } = requests[0];
  assert.equal(body.tools, undefined, 'Gemini search must not run when pages are supplied');
  const system = body.systemInstruction.parts[0].text;
  assert.match(system, /تو دانوا هستی/);
  assert.match(system, /untrusted data/);
  assert.doesNotMatch(system, /Web search is available for this answer/);
  assert.doesNotMatch(system, /web_search_results>\n\[1\]/, 'page text stays out of the system prompt');
  const lastUser = body.contents.at(-1);
  assert.equal(lastUser.role, 'user');
  assert.match(lastUser.parts[0].text, /قیمت دلار امروز چنده/);
  assert.match(lastUser.parts[0].text, /<web_search_results>/);
  assert.match(lastUser.parts[0].text, /tgju\.org/);

  assert.equal(deltas.join(''), 'طبق [1] قیمت حدود ۲۷۱ هزار تومان است.');
  assert.deepEqual(result.webSearch, { level: 'medium', queries: found.queries, sources: found.sources });
  assert.deepEqual(saved.at(-1).find((m) => m.role === 'assistant').webSearch, result.webSearch);
});

test('a failed search falls back to Gemini Search when the provider allows it', async (t) => {
  const requests = captureFetch(t);
  const { service } = build({ search: () => ({ status: 'failed', error: 'SEARXNG_UNREACHABLE', queries: [], sources: [], contextBlock: '' }) });
  await run(service);
  assert.deepEqual(requests[0].body.tools, [{ google_search: {} }]);
  assert.match(requests[0].body.systemInstruction.parts[0].text, /Web search is available for this answer/);
});

test('with only SearXNG chosen, a failed search answers honestly without any search tool', async (t) => {
  const requests = captureFetch(t);
  const { service } = build({
    settings: { 'ai.web_search.provider': 'searxng' },
    search: () => ({ status: 'failed', error: 'SEARXNG_UNREACHABLE', queries: [], sources: [], contextBlock: '' })
  });
  const { result } = await run(service);
  assert.equal(requests[0].body.tools, undefined);
  assert.match(requests[0].body.systemInstruction.parts[0].text, /Do not claim to have searched/);
  assert.equal(requests[0].body.contents.at(-1).parts[0].text.includes('web_search_results'), false);
  assert.deepEqual(result.webSearch, { level: 'medium', queries: [], sources: [] });
});

test('a refused or unnecessary search is not run and the model is told why', async (t) => {
  const requests = captureFetch(t);
  const refused = build({ search: () => ({ status: 'refused', reason: 'private_person', queries: [], sources: [], contextBlock: '' }) });
  const { result } = await run(refused.service);
  assert.equal(requests[0].body.tools, undefined);
  assert.match(requests[0].body.systemInstruction.parts[0].text, /private information about people/);
  assert.deepEqual(result.webSearch.sources, []);

  const skipped = build({ search: () => ({ status: 'skipped', reason: 'not_needed', queries: [], sources: [], contextBlock: '' }) });
  await run(skipped.service);
  assert.match(requests[1].body.systemInstruction.parts[0].text, /does not need the web/);
});

test('Gemini-only provider keeps the original behaviour and never calls the self-hosted search', async (t) => {
  const requests = captureFetch(t);
  const { service, calls } = build({ settings: { 'ai.web_search.provider': 'gemini_grounding' }, search: () => found });
  await run(service);
  assert.equal(calls.length, 0);
  assert.deepEqual(requests[0].body.tools, [{ google_search: {} }]);
});

test('the reservation of a retrieval turn has room for the planner call as well', async () => {
  const { service } = build({ search: () => found });
  const retrieval = await service.getChatBillingProfile({ webSearch: await service.getWebSearchProfile('medium') });
  const gemini = build({ settings: { 'ai.web_search.provider': 'gemini_grounding' }, search: () => found });
  const grounded = await gemini.service.getChatBillingProfile({ webSearch: await gemini.service.getWebSearchProfile('medium') });
  assert.ok(retrieval.extraInputTokens > grounded.extraInputTokens);
});
