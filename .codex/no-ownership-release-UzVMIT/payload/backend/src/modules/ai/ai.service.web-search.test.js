'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createAiService } = require('./ai.service');

// The chat service with a fake Gemini endpoint: proves a search turn sends the
// search tool with the level's limits, tells the model how hard to search,
// stores the cited sources with the answer, and that a plain turn is unchanged.

const sseResponse = (events) => new Response(new ReadableStream({
  start(controller) {
    for (const event of events) controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`));
    controller.close();
  }
}), { status: 200, headers: { 'content-type': 'text/event-stream' } });

function build(settings = {}) {
  const saved = [];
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
    logger: { log() {} }
  });
  return { service, saved };
}

const geminiStream = () => sseResponse([
  { candidates: [{ content: { parts: [{ text: 'دلار ' }] } }] },
  {
    candidates: [{
      content: { parts: [{ text: 'حدود ۲۷۱ هزار تومان است.' }] },
      groundingMetadata: {
        webSearchQueries: ['قیمت دلار'],
        groundingChunks: [
          { web: { uri: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/a', title: 'alanchand.com' } },
          { web: { uri: 'javascript:alert(1)', title: 'evil' } }
        ]
      }
    }],
    usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 30, thoughtsTokenCount: 4 }
  }
]);

test('a search turn sends the search tool with the level limits and stores its sources', async (t) => {
  let request = null;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    request = { url: String(url), body: JSON.parse(init.body) };
    return geminiStream();
  });
  const { service, saved } = build({
    'ai.web_search.provider': 'gemini_grounding',
    'ai.web_search.high.max_output_tokens': 3000,
    'ai.web_search.high.thinking_budget': 2000
  });

  const profile = await service.getWebSearchProfile('high');
  assert.equal(profile.model, 'gemini-2.5-flash');
  assert.equal(profile.maxOutputTokens, 3000);
  assert.equal(profile.thinkingBudget, 2000);
  assert.equal(profile.timeoutMs, 90000);

  const deltas = [];
  const result = await service.streamChatMessage({
    message: 'قیمت دلار امروز چنده؟',
    userId: 'user-1', profile: { id: 'user-1' },
    conversationId: 'c1',
    turnId: 'turn-1',
    requestId: 'r1',
    webSearch: profile,
    onDelta: (delta) => deltas.push(delta)
  });

  assert.match(request.url, /gemini-2\.5-flash:streamGenerateContent/);
  assert.deepEqual(request.body.tools, [{ google_search: {} }]);
  assert.equal(request.body.generationConfig.maxOutputTokens, 3000);
  assert.deepEqual(request.body.generationConfig.thinkingConfig, { thinkingBudget: 2000 });
  assert.match(request.body.systemInstruction.parts[0].text, /Web search is available for this answer/);
  assert.match(request.body.systemInstruction.parts[0].text, /several different searches/);
  assert.equal(deltas.join(''), 'دلار حدود ۲۷۱ هزار تومان است.');

  // Only the safe link survives, with the queries the model ran.
  assert.deepEqual(result.webSearch, {
    level: 'high',
    queries: ['قیمت دلار'],
    sources: [{ title: 'alanchand.com', url: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/a' }]
  });
  const assistant = saved.at(-1).find((message) => message.role === 'assistant');
  assert.deepEqual(assistant.webSearch, result.webSearch);
  assert.equal(saved.at(-1).find((message) => message.role === 'user').webSearch, undefined);
});

test('a plain turn sends no search tool and stores no sources', async (t) => {
  let body = null;
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    body = JSON.parse(init.body);
    return sseResponse([{ candidates: [{ content: { parts: [{ text: 'سلام!' }] } }], usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 2 } }]);
  });
  const { service, saved } = build();
  const result = await service.streamChatMessage({
    message: 'سلام', userId: 'user-1', profile: { id: 'user-1' }, conversationId: 'c1', turnId: 'turn-2', requestId: 'r2', onDelta: () => {}
  });
  assert.equal(body.tools, undefined);
  assert.doesNotMatch(body.systemInstruction.parts[0].text, /Web search is available for this answer/);
  assert.equal(result.webSearch, undefined);
  assert.equal(saved.at(-1).find((message) => message.role === 'assistant').webSearch, undefined);
});

test('search is unavailable when an admin switched it off or Gemini-only search meets a model that cannot ground', async () => {
  const off = build({ 'ai.web_search.enabled': false });
  assert.equal(await off.service.getWebSearchProfile('medium'), null);
  assert.equal(await build().service.getWebSearchProfile('max'), null);

  const gptWith = (settings) => createAiService({
    apiKey: 'k',
    baseUrl: 'https://api.metisai.ir/openai/v1',
    promptService: { async getRuntimeConfig() { return { model: 'gpt-5-mini', timeoutMs: 30000 }; }, async getSystemPrompt() { return ''; } },
    settingsRepository: { async getAll() { return settings; } },
    logger: { log() {} }
  });
  assert.equal(await gptWith({ 'ai.web_search.provider': 'gemini_grounding' }).getWebSearchProfile('medium'), null);

  // The self-hosted search does not need a Gemini chat model, but it cannot fall back to one.
  const retrieval = await gptWith({}).getWebSearchProfile('medium');
  assert.equal(retrieval.provider, 'searxng_then_gemini');
  assert.equal(retrieval.groundingFallback, false);
});

test('the chat reservation is sized from the level, with room for the search results', async () => {
  const { service } = build();
  const plain = await service.getChatBillingProfile();
  const profile = await service.getWebSearchProfile('medium');
  const searching = await service.getChatBillingProfile({ webSearch: profile });
  assert.equal(plain.extraInputTokens, 0);
  assert.equal(searching.maxOutputTokens, profile.maxOutputTokens);
  assert.equal(searching.thinkingBudget, profile.thinkingBudget);
  assert.ok(searching.extraInputTokens > 0);
  assert.ok(searching.systemPromptChars > plain.systemPromptChars);
});

test('a Gemini 2.5 Pro search turn is never given a budget below the model minimum', async () => {
  const pro = createAiService({
    apiKey: 'k',
    baseUrl: 'https://api.metisai.ir/openai/v1',
    promptService: { async getRuntimeConfig() { return { model: 'gemini-2.5-pro', timeoutMs: 30000 }; }, async getSystemPrompt() { return ''; } },
    settingsRepository: { async getAll() { return {}; } },
    logger: { log() {} }
  });
  const profile = await pro.getWebSearchProfile('low');
  assert.equal(profile.thinkingBudget, 128);
});
