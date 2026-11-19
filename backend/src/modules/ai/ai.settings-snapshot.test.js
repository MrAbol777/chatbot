'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createAiController } = require('./ai.controller');
const { createAiService } = require('./ai.service');
const { createConversationContextBuilder } = require('../conversation-memory/conversation-context-builder.service');

// One chat request reads the settings once (a snapshot shared by all of its
// reads); the next request reads them afresh, so a changed flag takes effect at
// once. Everything is mocked: no network, no database.

const sseText = (text) => new Response(new ReadableStream({
  start(controller) {
    controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({
      candidates: [{ content: { parts: [{ text }] } }],
      usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 5 }
    })}\n\n`));
    controller.close();
  }
}), { status: 200 });

function harness({ settings = {} } = {}) {
  const state = { settings: { ...settings }, getAll: 0, runtimeConfig: 0, models: [], logs: [] };
  const memory = {
    async readForConversation() { return { content: '# Conversation Document\n\n## Conversation ID\nc\n', metadata: { version: 2 } }; },
    async getLastProcessedMessageId() { return 0; }
  };
  const turns = new Map();
  const aiService = createAiService({
    apiKey: 'k',
    baseUrl: 'https://api.metisai.ir/openai/v1',
    httpClient: { post: async () => ({ data: {} }) },
    promptService: {
      async getRuntimeConfig() { state.runtimeConfig += 1; return { model: 'gemini-2.5-flash', timeoutMs: 30000 }; },
      async getSystemPrompt() { return 'تو دانوا هستی.'; }
    },
    settingsRepository: { async getAll() { state.getAll += 1; return { ...state.settings }; } },
    usersRepository: { async ensureUserExists() { return 'user-1'; } },
    conversationsRepository: { async ensureConversation() {}, async getConversationMessages() { return []; }, async saveConversationMessages() {} },
    eventsRepository: { async logEvent() {} },
    chatMessagesRepository: { async listRecentMessages() { return []; }, async logSuccessfulTurn() { return {}; } },
    conversationMemoryService: memory,
    conversationContextBuilder: createConversationContextBuilder({ conversationMemoryService: memory }),
    logger: { log(_scope, message, meta) { state.logs.push({ message, meta }); } }
  });
  const controller = createAiController({
    aiService,
    errorsRepository: { logError: async () => {} },
    usersRepository: { findUserById: async () => ({ user_id: 'user-1' }) },
    chatTurnsRepository: {
      async getTurn(id) { return turns.get(id) || null; },
      async beginTurn(input) { const turn = { turn_id: input.turnId, user_id: input.userId, status: 'streaming' }; turns.set(input.turnId, turn); return { turn, created: true }; },
      async beginAttempt() { return true; }, async finishAttempt() { return true; }, async setNoaReservation() { return true; },
      async setIntent() { return true; }, async markTurn() {}
    },
    conversationsRepository: { getConversationMessages: async () => [], ensureConversation: async () => null },
    inputOptimizerService: { async optimizeInput({ text }) { return { originalText: text, optimizedTextEn: text, needsClarification: false }; } },
    intentRouterService: { async route() { return { ok: true, route: { intent: 'chat' }, metadata: null }; } },
    noaBillingService: {
      async reserve() { return { reservationId: 'r1', status: 'reserved', pricingMode: 'token', totalNoa: '1' }; },
      async capture(id) { return { reservationId: id, status: 'captured' }; },
      async release(id) { return { reservationId: id, status: 'released' }; },
      async settle(id) { return { reservationId: id, status: 'captured', settledTotalNoa: '1', settledFreeNoa: '0' }; },
      async recordShadowUsage() {}
    },
    jwt: { verify: () => ({ sub: 'user-1', type: 'user' }) },
    jwtSecret: 's'
  });
  const turn = async (n) => {
    const res = Object.assign(new EventEmitter(), {
      locals: { requestId: `q${n}` }, headers: {}, events: [], destroyed: false, writableEnded: false,
      status() { return this; }, setHeader() {}, flushHeaders() {},
      write(chunk) { this.events.push(JSON.parse(String(chunk))); return true; }, json() { return this; }, end() { this.writableEnded = true; return this; }
    });
    const req = Object.assign(new EventEmitter(), {
      headers: { authorization: 'Bearer v', accept: 'application/x-ndjson' },
      body: { message: 'سلام', conversationId: 'c1', turnId: `turn-snapshot-${String(n).padStart(4, '0')}`, attemptId: `attempt-snapshot-${String(n).padStart(4, '0')}`, profile: { name: 'a', age: 10, phone: '09120000000' } },
      aborted: false
    });
    await controller.postChat(req, res);
    return res;
  };
  return { state, aiService, turn };
}

const mockModelFetch = (t, state) => t.mock.method(globalThis, 'fetch', async (url) => {
  const model = /models\/([^:]+):/.exec(String(url))?.[1] || String(url);
  state.models.push(model);
  return sseText('سلام!');
});

// ─── the snapshot itself ───────────────────────────────────────────────────

test('a snapshot reads each source once, however often it is asked', async () => {
  const { aiService, state } = harness();
  const snapshot = aiService.createSettingsSnapshot();
  await Promise.all([snapshot.getAll(), snapshot.getAll(), snapshot.getRuntimeConfig(), snapshot.getRuntimeConfig()]);
  await snapshot.getAll();
  assert.equal(state.getAll, 1);
  assert.equal(state.runtimeConfig, 1);
});

test('without a snapshot every read goes to the repository, so a change is seen at once', async () => {
  const { aiService, state } = harness({ settings: {} });
  assert.equal((await aiService.getPromptFlags('user-1')).leakGuardMode, 'legacy');
  state.settings['ai.guard.document_leak_mode'] = 'precise';
  assert.equal((await aiService.getPromptFlags('user-1')).leakGuardMode, 'precise');
  assert.equal(state.getAll, 2);
});

test('a snapshot is a snapshot: later changes are not seen through it, and a new one sees them', async () => {
  const { aiService, state } = harness({ settings: {} });
  const first = aiService.createSettingsSnapshot();
  assert.equal((await aiService.getPromptFlags('user-1', { source: first })).leakGuardMode, 'legacy');
  state.settings['ai.guard.document_leak_mode'] = 'precise';
  assert.equal((await aiService.getPromptFlags('user-1', { source: first })).leakGuardMode, 'legacy', 'same request, same values');
  const second = aiService.createSettingsSnapshot();
  assert.equal((await aiService.getPromptFlags('user-1', { source: second })).leakGuardMode, 'precise', 'next request, fresh values');
});

test('a failed settings read: the flags fall back to the defaults, and the snapshot hands every reader the same promise', async () => {
  const { aiService } = harness();
  let calls = 0;
  const failing = {
    getAll() { calls += 1; return Promise.reject(new Error('db down')); },
    getRuntimeConfig: () => Promise.resolve({ model: 'gemini-2.5-flash', timeoutMs: 30000 })
  };
  const flags = await aiService.getPromptFlags('user-1', { source: failing });
  assert.equal(flags.mode, 'legacy');
  assert.equal(flags.optimizerChatEnabled, true);
  assert.equal(calls, 1);
  const snapshot = aiService.createSettingsSnapshot();
  assert.ok(snapshot.getAll() === snapshot.getAll(), 'one promise for every reader');
});

// ─── a whole request ───────────────────────────────────────────────────────

test('a complete streamed chat turn reads the settings once and the runtime config once', async (t) => {
  const { state, turn } = harness();
  mockModelFetch(t, state);
  const res = await turn(1);
  assert.equal(res.events.at(-1).type, 'done');
  assert.equal(state.getAll, 1);
  assert.equal(state.runtimeConfig, 1);
});

test('the same holds with the history window switched on', async (t) => {
  const { state, turn } = harness({ settings: { 'ai.context.history_budget_tokens': 2500 } });
  mockModelFetch(t, state);
  await turn(1);
  assert.equal(state.getAll, 1);
});

test('each request has its own snapshot: two turns read twice, and a flag changed between them takes effect on the second', async (t) => {
  const { state, turn } = harness({ settings: {} });
  mockModelFetch(t, state);
  await turn(1);
  state.settings['ai.chat.model'] = 'gemini-2.5-flash-lite';
  state.settings['ai.guard.document_leak_mode'] = 'precise';
  await turn(2);
  assert.equal(state.getAll, 2);
  assert.deepEqual(state.models, ['gemini-2.5-flash', 'gemini-2.5-flash-lite'], 'the new model is used at once');
  const modes = state.logs.filter((entry) => entry.message === 'prompt_composed').map((entry) => entry.meta.flags.leakGuardMode);
  assert.deepEqual(modes, ['legacy', 'precise'], 'the new guard mode is used at once');
});

test('a controller whose service has no snapshot support still works (it reads as before)', async () => {
  const calls = [];
  const controller = createAiController({
    aiService: {
      async getChatBillingProfile(options) { calls.push(['billing', options.settingsSource]); return { model: 'm', maxOutputTokens: 1, thinkingBudget: 0, systemPromptChars: 1 }; },
      async getContextPlan(userId, source) { calls.push(['plan', source]); return null; },
      async streamChatMessage({ onDelta, settingsSource }) {
        calls.push(['stream', settingsSource]);
        await onDelta('x');
        return { reply: 'x', conversationId: 'c1', model: 'm', tokenUsage: null };
      }
    },
    errorsRepository: { logError: async () => {} },
    usersRepository: { findUserById: async () => ({ user_id: 'user-1' }) },
    chatTurnsRepository: {
      async getTurn() { return null; },
      async beginTurn(input) { return { turn: { turn_id: input.turnId, user_id: input.userId, status: 'streaming' }, created: true }; },
      async beginAttempt() { return true; }, async finishAttempt() { return true; }, async setNoaReservation() { return true; },
      async setIntent() { return true; }, async markTurn() {}
    },
    conversationsRepository: { getConversationMessages: async () => [], ensureConversation: async () => null },
    intentRouterService: { async route() { return { ok: true, route: { intent: 'chat' }, metadata: null }; } },
    noaBillingService: {
      async reserve() { return { reservationId: 'r1', status: 'reserved', pricingMode: 'unit', totalNoa: '1' }; },
      async capture(id) { return { reservationId: id, status: 'captured', pricingMode: 'unit', totalNoa: '1' }; },
      async release(id) { return { reservationId: id, status: 'released' }; },
      async recordShadowUsage() {}
    },
    jwt: { verify: () => ({ sub: 'user-1', type: 'user' }) },
    jwtSecret: 's'
  });
  const res = Object.assign(new EventEmitter(), {
    locals: { requestId: 'q' }, headers: {}, events: [], destroyed: false, writableEnded: false,
    status() { return this; }, setHeader() {}, flushHeaders() {}, write(chunk) { this.events.push(JSON.parse(String(chunk))); return true; }, json() { return this; }, end() { this.writableEnded = true; return this; }
  });
  const req = Object.assign(new EventEmitter(), {
    headers: { authorization: 'Bearer v', accept: 'application/x-ndjson' },
    body: { message: 'سلام', conversationId: 'c1', turnId: 'turn-nosnap-0001', attemptId: 'attempt-nosnap-0001' }, aborted: false
  });
  await controller.postChat(req, res);
  assert.equal(res.events.at(-1).type, 'done');
  assert.deepEqual(calls, [['billing', undefined], ['plan', undefined], ['stream', undefined]]);
});
