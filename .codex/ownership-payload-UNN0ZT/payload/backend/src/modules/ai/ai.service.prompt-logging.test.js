'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createAiService } = require('./ai.service');
const { createConversationContextBuilder } = require('../conversation-memory/conversation-context-builder.service');

// What the prompt logs may contain (structure, not just a list of forbidden
// words), which provider they name, how a repair call is counted, which user id
// each rule is keyed by, and the guard modes through the real chat service.
// Every provider call is a mock.

const CANARY = {
  message: 'CANARY-MSG-111',
  reply: 'CANARY-REPLY-222',
  memory: 'CANARY-MEM-444',
  personalization: 'CANARY-PERS-555',
  apiKey: 'CANARY-KEY-666',
  resolvedUser: 'uid-CANARY-777',
  authUser: 'auth-CANARY-888',
  prompt: 'CANARY-PROMPT-999',
  conversation: 'conv-CANARY-000'
};

const sse = (events) => new Response(new ReadableStream({
  start(controller) {
    for (const event of events) controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`));
    controller.close();
  }
}), { status: 200, headers: { 'content-type': 'text/event-stream' } });

const geminiStream = (texts, usage = { promptTokenCount: 120, candidatesTokenCount: 30, thoughtsTokenCount: 5, totalTokenCount: 155 }) => sse([
  ...texts.slice(0, -1).map((text) => ({ candidates: [{ content: { parts: [{ text }] } }] })),
  { candidates: [{ content: { parts: [{ text: texts.at(-1) }] } }], usageMetadata: usage }
]);

const openAiStream = (texts, usage = { prompt_tokens: 80, completion_tokens: 20, total_tokens: 100 }) => sse([
  ...texts.map((text) => ({ choices: [{ delta: { content: text } }] })),
  { choices: [], usage }
]);

const DOCUMENT = `# Conversation Document\n\n## Conversation ID\nc\n\n## Current Topic\n${CANARY.memory}\n`;

function build({
  settings = {},
  baseUrl = 'https://api.metisai.ir/openai/v1',
  chatProvider = null,
  memoryVersion = 2,
  personalization = `USER PERSONALIZATION — ${CANARY.personalization}`,
  rows = [],
  postReplies = []
} = {}) {
  const logs = [];
  const saved = [];
  const posts = [];
  const listCalls = [];
  const queued = [...postReplies];
  const conversationMemoryService = {
    async readForConversation() { return { content: DOCUMENT, metadata: { version: memoryVersion } }; },
    async getLastProcessedMessageId() { return 0; }
  };
  const service = createAiService({
    apiKey: CANARY.apiKey,
    baseUrl,
    chatProvider,
    promptService: {
      async getRuntimeConfig() { return { model: 'gemini-2.5-flash', timeoutMs: 30000 }; },
      async getSystemPrompt() { return `تو دانوا هستی. ${CANARY.prompt}`; }
    },
    settingsRepository: { async getAll() { return settings; } },
    // A chat call must never look a user up or create one from a profile.
    usersRepository: { async ensureUserExists() { throw new Error('ensureUserExists must not be used by a chat call'); } },
    conversationsRepository: {
      async ensureConversation() {},
      async getConversationMessages() { return []; },
      async saveConversationMessages(_u, _c, messages) { saved.push(messages); }
    },
    eventsRepository: { async logEvent() {} },
    chatMessagesRepository: {
      async listRecentMessages(input) { listCalls.push(input); return rows; },
      async logSuccessfulTurn() { return { userMessageId: 11, assistantMessageId: 12 }; }
    },
    conversationMemoryService,
    conversationContextBuilder: createConversationContextBuilder({
      conversationMemoryService,
      personalizationService: personalization ? { async buildPromptBlock() { return personalization; } } : null
    }),
    webSearchService: {
      async retrieve() {
        return { status: 'results', queries: ['q'], sources: [{ title: 't', url: 'https://example.com/' }], contextBlock: '<web_search_results>\n[1] t\n</web_search_results>' };
      }
    },
    httpClient: {
      async post(url, payload) {
        posts.push({ url, payload });
        const next = queued.shift() ?? { text: 'پاسخ تستی', usage: { promptTokenCount: 50, candidatesTokenCount: 9 } };
        return { data: { candidates: [{ content: { parts: [{ text: next.text }] } }], usageMetadata: next.usage } };
      }
    },
    logger: { log(scope, message, meta) { logs.push({ scope, message, meta }); } }
  });
  return { service, logs, saved, posts, listCalls };
}

// The service is given the AUTHENTICATED id; the profile stands for the untrusted body of the request.
const stream = (service, { message = CANARY.message, userId = CANARY.authUser, profile = { id: CANARY.resolvedUser, phone: '09000000009' }, webSearch = null } = {}) => {
  const deltas = [];
  return service.streamChatMessage({
    message, userId, profile, conversationId: CANARY.conversation, turnId: 'turn-1', requestId: 'req-1', webSearch,
    onDelta: (delta) => deltas.push(delta)
  }).then((result) => ({ result, deltas }));
};
const send = (service, { message = CANARY.message, userId = CANARY.authUser, profile = { id: CANARY.resolvedUser, phone: '09000000009' } } = {}) =>
  service.sendChatMessage({ message, userId, profile, history: [], conversationId: CANARY.conversation, turnId: 'turn-1', requestId: 'req-1' });

const mockFetch = (t, makeResponse) => t.mock.method(globalThis, 'fetch', async (url, init) => makeResponse(String(url), JSON.parse(init.body)));
const promptLogs = (logs) => logs.filter((entry) => entry.message.startsWith('prompt_'));

// ─── structural privacy ────────────────────────────────────────────────────

const COMPOSED_KEYS = ['flags', 'historyTurns', 'memoryIncluded', 'messageCount', 'promptMode', 'promptVersion', 'requestId', 'systemChars', 'turnId', 'webSearchLevel', 'webSearchMode'];
const USAGE_LOG_KEYS = ['call', 'endpointHost', 'engine', 'model', 'promptMode', 'promptVersion', 'provider', 'requestId', 'tokenUsage', 'turnId'];
const FLAG_KEYS = ['composedRequested', 'historyEnabled', 'leakGuardMode', 'memoryUpdateMode', 'mode', 'optimizerChatEnabled'];
const TOKEN_KEYS = new Set(['promptTokenCount', 'candidatesTokenCount', 'thoughtsTokenCount', 'totalTokenCount', 'cachedContentTokenCount', 'prompt_tokens', 'completion_tokens', 'total_tokens']);
const PRIMITIVE = (value) => value === null || ['string', 'number', 'boolean'].includes(typeof value);

const assertLogStructure = (logs) => {
  const lines = promptLogs(logs);
  assert.ok(lines.length >= 2, 'the prompt lines exist');
  for (const { scope, message, meta } of lines) {
    assert.equal(scope, 'CHAT');
    assert.ok(['prompt_composed', 'prompt_turn_usage'].includes(message), `unexpected log line: ${message}`);
    assert.deepEqual(Object.keys(meta).sort(), message === 'prompt_composed' ? COMPOSED_KEYS : USAGE_LOG_KEYS);
    for (const [key, value] of Object.entries(meta)) {
      if (key === 'flags') {
        assert.deepEqual(Object.keys(value).sort(), FLAG_KEYS);
        for (const flag of Object.values(value)) assert.ok(PRIMITIVE(flag));
      } else if (key === 'tokenUsage') {
        if (value !== null) {
          for (const [name, amount] of Object.entries(value)) {
            assert.ok(TOKEN_KEYS.has(name), `token key ${name}`);
            assert.equal(typeof amount, 'number');
          }
        }
      } else {
        assert.ok(PRIMITIVE(value), `${key} must be a plain value`);
      }
      if (typeof value === 'string') assert.ok(value.length <= 80, `${key} is a long string`);
    }
    assert.equal(meta.requestId, 'req-1');
    assert.equal(meta.turnId, 'turn-1');
    assert.match(meta.promptVersion, /^arch1:legacy:[0-9a-f]{12}$/);
    if (message === 'prompt_turn_usage') {
      assert.match(meta.model, /^[A-Za-z0-9._-]+$/);
      assert.match(meta.provider, /^[a-z0-9_-]{1,32}$/);
      assert.match(meta.endpointHost, /^[a-z0-9.-]+$/);
      assert.ok(['primary', 'repair'].includes(meta.call));
    }
  }
  const text = JSON.stringify(lines);
  for (const [name, value] of Object.entries(CANARY)) {
    assert.equal(text.includes(value), false, `the prompt log lines must not contain the ${name}`);
  }
  assert.equal(text.includes('تو دانوا'), false);
  assert.equal(text.includes('Image Studio'), false);
};

test('privacy by structure, streamed: plain, memory and personalization turns', async (t) => {
  mockFetch(t, () => geminiStream([`بخش اول ${CANARY.reply}`, ' بخش دوم']));
  const { service, logs } = build();
  await stream(service);
  assertLogStructure(logs);
});

test('privacy by structure, streamed with history, search and Gemini grounding', async (t) => {
  mockFetch(t, () => geminiStream([`جواب ${CANARY.reply}`]));
  const rows = [
    { messageId: 1, role: 'user', content: `سؤال ${CANARY.message}`, turnId: 'o1' },
    { messageId: 2, role: 'assistant', content: `جواب ${CANARY.reply}`, turnId: 'o1' }
  ];
  const withHistory = build({ settings: { 'ai.context.history_budget_tokens': 2500 }, rows });
  await stream(withHistory.service);
  assertLogStructure(withHistory.logs);
  assert.equal(promptLogs(withHistory.logs).find((entry) => entry.message === 'prompt_composed').meta.historyTurns, 1);

  const searching = build();
  const profile = await searching.service.getWebSearchProfile('medium');
  await stream(searching.service, { webSearch: profile });
  assertLogStructure(searching.logs);
  const composed = promptLogs(searching.logs).find((entry) => entry.message === 'prompt_composed').meta;
  assert.equal(composed.webSearchLevel, 'medium');
  assert.equal(composed.webSearchMode, 'retrieval');

  const grounding = build();
  await stream(grounding.service, {
    webSearch: { level: 'low', model: 'gemini-2.5-flash', provider: 'gemini_grounding', timeoutMs: 30000, maxOutputTokens: 1536, thinkingBudget: 0 }
  });
  assertLogStructure(grounding.logs);
});

test('privacy by structure, non-streamed turn and both repair paths', async (t) => {
  const plain = build({ postReplies: [{ text: `سلام ${CANARY.reply}`, usage: { promptTokenCount: 50, candidatesTokenCount: 9 } }] });
  await send(plain.service);
  assertLogStructure(plain.logs);

  mockFetch(t, () => geminiStream([`چند لحظه صبر کن تا آماده کنم ${CANARY.reply}`]));
  const repaired = build({ postReplies: [{ text: `نتیجهٔ کامل ${CANARY.reply}`, usage: { promptTokenCount: 60, candidatesTokenCount: 12 } }] });
  await stream(repaired.service);
  assertLogStructure(repaired.logs);

  const nonStreamRepair = build({
    postReplies: [
      { text: `چند لحظه صبر کن تا آماده کنم ${CANARY.reply}`, usage: { promptTokenCount: 50, candidatesTokenCount: 9 } },
      { text: 'نتیجهٔ کامل', usage: { promptTokenCount: 70, candidatesTokenCount: 15 } }
    ]
  });
  await send(nonStreamRepair.service);
  assertLogStructure(nonStreamRepair.logs);
});

test('the log lines are the only new output, and log_composition=false removes all of them', async (t) => {
  mockFetch(t, () => geminiStream(['جواب']));
  const quiet = build({ settings: { 'ai.prompt.log_composition': false } });
  await stream(quiet.service);
  assert.deepEqual(promptLogs(quiet.logs), []);
  const loud = build();
  await stream(loud.service);
  assert.ok(promptLogs(loud.logs).length >= 2);
  const other = loud.logs.filter((entry) => !entry.message.startsWith('prompt_')).map((entry) => entry.message);
  assert.deepEqual([...new Set(other)].sort(), [...new Set(quiet.logs.map((entry) => entry.message))].sort(), 'no other line appeared or disappeared');
});

// ─── provider identity ─────────────────────────────────────────────────────

const usageLines = (logs) => promptLogs(logs).filter((entry) => entry.message === 'prompt_turn_usage').map((entry) => entry.meta);

test('provider: a Gemini model is reported as the endpoint it really calls', async (t) => {
  mockFetch(t, () => geminiStream(['جواب']));
  const { service, logs } = build({ chatProvider: 'openai', baseUrl: 'https://api.openai.com/v1' });
  await stream(service);
  const [usage] = usageLines(logs);
  assert.equal(usage.provider, 'metis', 'the Gemini endpoint is Metis whatever the OpenAI-compatible base URL says');
  assert.equal(usage.endpointHost, 'api.metisai.ir');
  assert.equal(usage.engine, 'gemini');
});

test('provider: an OpenAI-compatible model is reported from the configuration', async (t) => {
  const urls = [];
  mockFetch(t, (url) => { urls.push(url); return openAiStream(['جواب']); });
  const settings = { 'ai.chat.model': 'gpt-4o' };

  const configured = build({ settings, chatProvider: 'openai', baseUrl: 'https://api.openai.com/v1' });
  await stream(configured.service);
  const [a] = usageLines(configured.logs);
  assert.deepEqual([a.provider, a.endpointHost, a.engine, a.model], ['openai', 'api.openai.com', 'openai-compatible', 'gpt-4o']);
  assert.deepEqual(a.tokenUsage, { prompt_tokens: 80, completion_tokens: 20, total_tokens: 100 });
  assert.equal(urls[0], 'https://api.openai.com/v1/chat/completions');

  const metis = build({ settings, chatProvider: 'metis', baseUrl: 'https://api.metisai.ir/openai/v1' });
  await stream(metis.service);
  const [b] = usageLines(metis.logs);
  assert.deepEqual([b.provider, b.endpointHost], ['metis', 'api.metisai.ir']);

  const gateway = build({ settings, chatProvider: 'metis', baseUrl: 'https://llm.example.org/v1' });
  await stream(gateway.service);
  const [c] = usageLines(gateway.logs);
  assert.deepEqual([c.provider, c.endpointHost], ['metis', 'llm.example.org'], 'the configured name wins; the host is the real one');

  const derived = build({ settings, baseUrl: 'https://llm.example.org/v1' });
  await stream(derived.service);
  const [d] = usageLines(derived.logs);
  assert.deepEqual([d.provider, d.endpointHost], ['custom', 'llm.example.org'], 'no configured name: read from the host');
});

// ─── repair calls ──────────────────────────────────────────────────────────

test('repair, streamed: the answer and the repair are logged as two calls with their own usage, never summed', async (t) => {
  mockFetch(t, () => geminiStream(['چند لحظه صبر کن تا آماده کنم'], { promptTokenCount: 120, candidatesTokenCount: 30 }));
  const { service, logs, posts } = build({ postReplies: [{ text: 'این هم نتیجه.', usage: { promptTokenCount: 50, candidatesTokenCount: 9 } }] });
  const { result } = await stream(service);

  assert.equal(result.reply, 'این هم نتیجه.');
  assert.equal(posts.length, 1);
  const usages = usageLines(logs);
  assert.deepEqual(usages.map((line) => line.call), ['primary', 'repair']);
  assert.deepEqual(usages[0].tokenUsage, { promptTokenCount: 120, candidatesTokenCount: 30 });
  assert.deepEqual(usages[1].tokenUsage, { promptTokenCount: 50, candidatesTokenCount: 9 });
  assert.equal(usages[0].promptVersion, usages[1].promptVersion);
  const totals = usages.flatMap((line) => Object.entries(line.tokenUsage || {})).filter(([key]) => key === 'promptTokenCount').map(([, value]) => value);
  assert.deepEqual(totals, [120, 50], 'each call appears once with its own number; no 170');
  assert.equal(promptLogs(logs).filter((entry) => entry.message === 'prompt_composed').length, 1, 'the prompt is composed once');
});

test('repair, non-streamed: the same two lines', async () => {
  const { service, logs } = build({
    postReplies: [
      { text: 'چند لحظه صبر کن تا آماده کنم', usage: { promptTokenCount: 50, candidatesTokenCount: 9 } },
      { text: 'نتیجهٔ کامل', usage: { promptTokenCount: 70, candidatesTokenCount: 15 } }
    ]
  });
  const result = await send(service);
  assert.equal(result.reply, 'نتیجهٔ کامل');
  const usages = usageLines(logs);
  assert.deepEqual(usages.map((line) => [line.call, line.tokenUsage.promptTokenCount]), [['primary', 50], ['repair', 70]]);
});

test('no repair, no repair line; usage missing from the provider gives null, not a guess', async (t) => {
  mockFetch(t, () => sse([{ candidates: [{ content: { parts: [{ text: 'جواب' }] } }] }]));
  const { service, logs } = build();
  await stream(service);
  const usages = usageLines(logs);
  assert.equal(usages.length, 1);
  assert.equal(usages[0].call, 'primary');
  assert.equal(usages[0].tokenUsage, null);
});

// ─── which user id each rule uses ──────────────────────────────────────────

const composedFlags = (logs) => promptLogs(logs).find((entry) => entry.message === 'prompt_composed').meta.flags;

const ALL_RULES = {
  'ai.prompt.architecture': 'composed',
  'ai.prompt.composed_user_allowlist': [CANARY.authUser],
  'input_optimizer.chat_mode': 'off_for_allowlist',
  'input_optimizer.chat_user_allowlist': [CANARY.authUser],
  'ai.context.history_budget_tokens': 2500,
  'ai.context.history_user_allowlist': [CANARY.authUser]
};
const HISTORY_ROWS = [
  { messageId: 1, role: 'user', content: 'سؤال', turnId: 'o1' },
  { messageId: 2, role: 'assistant', content: 'جواب', turnId: 'o1' }
];

test('user ids: every rule is keyed by the authenticated id, and the profile in the request changes nothing', async (t) => {
  mockFetch(t, () => geminiStream(['جواب']));
  const { service, logs, listCalls } = build({ settings: ALL_RULES, rows: HISTORY_ROWS });
  await stream(service);
  assert.deepEqual(composedFlags(logs), {
    mode: 'legacy', composedRequested: true, leakGuardMode: 'legacy', optimizerChatEnabled: false,
    historyEnabled: true, memoryUpdateMode: 'every_turn'
  });
  assert.equal(listCalls.length, 1, 'the history window was loaded');
  assert.equal(listCalls[0].userId, CANARY.authUser, 'for the authenticated user');

  // The same lists naming the id that the request's profile claims: nothing matches.
  const claimed = build({
    settings: {
      ...ALL_RULES,
      'ai.prompt.composed_user_allowlist': [CANARY.resolvedUser],
      'input_optimizer.chat_user_allowlist': [CANARY.resolvedUser],
      'ai.context.history_user_allowlist': [CANARY.resolvedUser]
    },
    rows: HISTORY_ROWS
  });
  await stream(claimed.service);
  assert.deepEqual(composedFlags(claimed.logs), {
    mode: 'legacy', composedRequested: false, leakGuardMode: 'legacy', optimizerChatEnabled: true,
    historyEnabled: false, memoryUpdateMode: 'every_turn'
  });
  assert.equal(claimed.listCalls.length, 0);
});

test('user ids, non-streamed: the same', async () => {
  const { service, logs } = build({ settings: ALL_RULES, postReplies: [{ text: 'جواب', usage: {} }] });
  await send(service);
  assert.equal(composedFlags(logs).composedRequested, true);
  assert.equal(composedFlags(logs).historyEnabled, true);

  const claimed = build({
    settings: { ...ALL_RULES, 'ai.prompt.composed_user_allowlist': [CANARY.resolvedUser] },
    postReplies: [{ text: 'جواب', usage: {} }]
  });
  await send(claimed.service);
  assert.equal(composedFlags(claimed.logs).composedRequested, false);
});

test('user ids: a chat call without an authenticated id fails and touches nothing, whatever the profile says', async (t) => {
  mockFetch(t, () => geminiStream(['جواب']));
  for (const userId of [null, '', '   ', {}, []]) {
    const streamed = build();
    await assert.rejects(() => stream(streamed.service, { userId }), { code: 'AUTHENTICATED_USER_REQUIRED' }, JSON.stringify(userId));
    assert.equal(streamed.saved.length, 0);
    const plain = build();
    await assert.rejects(() => send(plain.service, { userId }), { code: 'AUTHENTICATED_USER_REQUIRED' }, JSON.stringify(userId));
    assert.equal(plain.saved.length, 0);
  }
  // No id at all (the key is absent), with a profile that names a real-looking user and phone.
  const absent = build();
  const claim = { profile: { id: CANARY.authUser, phone: '09000000001' }, message: 'x', conversationId: CANARY.conversation, turnId: 'turn-1', requestId: 'req-1' };
  await assert.rejects(() => absent.service.streamChatMessage({ ...claim, onDelta() {} }), { code: 'AUTHENTICATED_USER_REQUIRED' });
  await assert.rejects(() => absent.service.sendChatMessage(claim), { code: 'AUTHENTICATED_USER_REQUIRED' });
  await assert.rejects(() => absent.service.persistVisionChatTurn({ ...claim, userMessage: 'x', assistantText: 'y' }), { code: 'AUTHENTICATED_USER_REQUIRED' });
  await assert.rejects(() => absent.service.composeVisionChatReply({ ...claim, userMessage: 'x', visionAnalysis: 'y' }), { code: 'AUTHENTICATED_USER_REQUIRED' });
  assert.equal(absent.saved.length, 0);
});

// ─── guard modes through the real service ──────────────────────────────────

const FALSE_POSITIVE = 'Here are the user requirements:\n1. Sign up\n2. Log in';
const KEY_VALUE_LEAK = 'Conversation ID: abc\nConversation Objective: build a bot\nCurrent Topic: planets';

test('non-streamed chat with the precise guard: an ordinary answer is delivered, a real leak is not, the default is unchanged', async () => {
  const precise = { 'ai.guard.document_leak_mode': 'precise' };

  const ok = build({ settings: precise, postReplies: [{ text: FALSE_POSITIVE, usage: {} }] });
  const result = await send(ok.service);
  assert.equal(result.reply, FALSE_POSITIVE);
  assert.equal(ok.saved.length, 1);

  const leak = build({ settings: precise, postReplies: [{ text: KEY_VALUE_LEAK, usage: {} }] });
  await assert.rejects(() => send(leak.service), { code: 'INTERNAL_CONVERSATION_DOCUMENT_LEAK_BLOCKED' });
  assert.equal(leak.saved.length, 0);

  const legacy = build({ postReplies: [{ text: FALSE_POSITIVE, usage: {} }] });
  await assert.rejects(() => send(legacy.service), { code: 'INTERNAL_CONVERSATION_DOCUMENT_LEAK_BLOCKED' });
});

test('streamed chat with the precise guard: delivered in full, leaks blocked, nothing saved for a leak', async (t) => {
  const precise = { 'ai.guard.document_leak_mode': 'precise' };
  mockFetch(t, () => geminiStream(['Here are the user requirements:\n', '1. Sign up\n2. Log in']));
  const ok = build({ settings: precise });
  const { result, deltas } = await stream(ok.service);
  assert.equal(result.reply, FALSE_POSITIVE);
  assert.equal(deltas.join(''), FALSE_POSITIVE);

  mockFetch(t, () => geminiStream(['Conversation ID: abc\n', 'Conversation Objective: build a bot\n', 'Current Topic: planets']));
  const leak = build({ settings: precise });
  await assert.rejects(() => stream(leak.service), { code: 'INTERNAL_CONVERSATION_DOCUMENT_LEAK_BLOCKED' });
  assert.equal(leak.saved.length, 0);
});

test('invalid guard settings behave as legacy, streamed and non-streamed', async (t) => {
  for (const value of ['PRECISE', ' precise', 'strict', 123, null, {}, ['precise']]) {
    const settings = { 'ai.guard.document_leak_mode': value };
    mockFetch(t, () => geminiStream([FALSE_POSITIVE]));
    await assert.rejects(() => stream(build({ settings }).service), { code: 'INTERNAL_CONVERSATION_DOCUMENT_LEAK_BLOCKED' }, `streamed with ${JSON.stringify(value)}`);
    const nonStream = build({ settings, postReplies: [{ text: FALSE_POSITIVE, usage: {} }] });
    await assert.rejects(() => send(nonStream.service), { code: 'INTERNAL_CONVERSATION_DOCUMENT_LEAK_BLOCKED' }, `non-streamed with ${JSON.stringify(value)}`);
  }
});

test('invalid prompt flags fall back to the defaults in the real service', async (t) => {
  mockFetch(t, () => geminiStream(['جواب']));
  const settings = {
    'ai.prompt.architecture': 42,
    'ai.prompt.composed_user_allowlist': 'not-a-list',
    'ai.guard.document_leak_mode': { mode: 'precise' },
    'input_optimizer.chat_mode': ['off'],
    'input_optimizer.chat_user_allowlist': null,
    'ai.prompt.log_composition': 'maybe'
  };
  const { service, logs } = build({ settings });
  await stream(service);
  assert.deepEqual(composedFlags(logs), {
    mode: 'legacy', composedRequested: false, leakGuardMode: 'legacy', optimizerChatEnabled: true,
    historyEnabled: false, memoryUpdateMode: 'every_turn'
  });
});
