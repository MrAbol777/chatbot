'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createAiController } = require('./ai.controller');
const { recordModelUsage } = require('./usage-meter');

// Streaming chat with a fake billing service: proves when a token-billed turn
// is settled, with which usage, and that unit/shadow turns keep their flow.

const createStreamResponse = () => {
  const res = new EventEmitter();
  Object.assign(res, {
    locals: { requestId: 'request-token-1' },
    statusCode: 200,
    headers: {},
    events: [],
    destroyed: false,
    writableEnded: false,
    status(code) { this.statusCode = code; return this; },
    setHeader(name, value) { this.headers[name] = value; },
    flushHeaders() {},
    write(chunk) { this.events.push(JSON.parse(String(chunk))); return true; },
    json(payload) { this.payload = payload; return this; },
    end() { this.writableEnded = true; return this; }
  });
  return res;
};

const createStreamRequest = () => Object.assign(new EventEmitter(), {
  headers: { authorization: 'Bearer valid', accept: 'application/x-ndjson' },
  body: {
    message: 'سلام، یک داستان کوتاه بگو',
    conversationId: 'conversation-token',
    turnId: 'turn-token-0001',
    attemptId: 'attempt-token-0001'
  },
  aborted: false
});

const createTurns = () => {
  const turns = new Map();
  return {
    turns,
    async getTurn(turnId) { return turns.get(turnId) || null; },
    async beginTurn(input) {
      const turn = { turn_id: input.turnId, user_id: input.userId, conversation_id: input.conversationId, status: 'streaming' };
      turns.set(input.turnId, turn);
      return { turn, created: true };
    },
    async beginAttempt() { return true; },
    async finishAttempt() { return true; },
    async setNoaReservation(turnId, reservationId) { turns.get(turnId).noa_reservation_id = reservationId; return true; },
    async setIntent() { return true; },
    async markTurn({ turnId, status }) { turns.get(turnId).status = status; }
  };
};

// With a picture in the conversation the optimizer still runs, so these turns
// meter every kind of call.
const PICTURE_HISTORY = [{ role: 'user', content: 'قبلی', images: [{ url: 'data:image/png;base64,AA==' }] }];

function setup({ pricingMode = 'token', failAfterDelta = false, documentRepository = null, history = PICTURE_HISTORY } = {}) {
  const calls = [];
  const billing = {
    async reserve(input) {
      calls.push({ op: 'reserve', tokenEstimate: input.tokenEstimate || null, forceTokenPricing: input.forceTokenPricing, payloadHash: input.payloadHash });
      return { reservationId: 'reservation-1', status: 'reserved', pricingMode, totalNoa: '6.000000', freeNoa: '0.000000' };
    },
    async capture(id) {
      calls.push({ op: 'capture', id });
      return { reservationId: id, status: 'captured', pricingMode, totalNoa: '1.200000', freeNoa: '0.000000' };
    },
    async release(id) { calls.push({ op: 'release', id }); return { reservationId: id, status: 'released' }; },
    async settle(id, options) {
      calls.push({ op: 'settle', id, usage: options.usage });
      return { reservationId: id, status: 'captured', pricingMode, settledTotalNoa: '0.728850', settledFreeNoa: '0.000000' };
    },
    async recordShadowUsage(id, options) { calls.push({ op: 'shadow', id, usage: options.usage }); return '0.7'; }
  };
  const aiService = {
    async getChatBillingProfile() {
      return { model: 'gemini-2.5-flash', maxOutputTokens: 4096, thinkingBudget: 1024, systemPromptChars: 900 };
    },
    async streamChatMessage({ onDelta, documentContext }) {
      if (documentContext?.block) calls.push({ op: 'document_context', chars: documentContext.chars });
      // The chat model and the memory writer both run inside the turn.
      await onDelta('یکی بود');
      calls.push({ op: 'delta' });
      recordModelUsage({ model: 'gemini-2.5-flash', usage: { promptTokenCount: 3000, candidatesTokenCount: 400, thoughtsTokenCount: 100 } });
      if (failAfterDelta) throw Object.assign(new Error('UPSTREAM_FETCH_FAILED'), { code: 'UPSTREAM_FETCH_FAILED' });
      await onDelta(' یکی نبود');
      recordModelUsage({ model: 'gemini-2.5-flash-lite', usage: { promptTokenCount: 800, candidatesTokenCount: 60 } });
      return { reply: 'یکی بود یکی نبود', conversationId: 'conversation-token', model: 'gemini-2.5-flash', tokenUsage: null };
    }
  };
  const controller = createAiController({
    aiService,
    errorsRepository: { logError: async () => undefined },
    usersRepository: { findUserById: async () => ({ user_id: 'user-1' }) },
    chatTurnsRepository: createTurns(),
    conversationsRepository: { getConversationMessages: async () => history, ensureConversation: async () => null },
    documentRepository,
    inputOptimizerService: {
      async optimizeInput({ text }) {
        recordModelUsage({ model: 'gemini-2.5-flash-lite-preview', usage: { promptTokenCount: 500, candidatesTokenCount: 30 } });
        return { originalText: text, optimizedTextEn: text, needsClarification: false };
      }
    },
    intentRouterService: { async route() { return { ok: true, route: { intent: 'chat' }, metadata: null }; } },
    noaBillingService: billing,
    jwt: { verify: () => ({ sub: 'user-1', type: 'user' }) },
    jwtSecret: 'test-secret'
  });
  return { controller, calls };
}

test('a document is authorized before reservation and its context raises the token hold', async () => {
  const documentId = 'f75adb8a-797c-483f-9106-a0b61b479211';
  const repository = { async getContext({ ids, ownerUserId, conversationId }) {
    assert.deepEqual(ids, [documentId]);
    assert.equal(ownerUserId, 'user-1');
    assert.equal(conversationId, 'conversation-token');
    return { block: '<user_documents>text</user_documents>', chars: 12000, documents: [{ documentId, name: 'درس.pdf', pageCount: 1 }] };
  } };
  const { controller, calls } = setup({ documentRepository: repository });
  const request = createStreamRequest();
  request.body.documentIds = [documentId];
  request.body.attachedDocumentIds = [documentId];
  const response = createStreamResponse();
  await controller.postChat(request, response);
  const reserve = calls.find((call) => call.op === 'reserve');
  assert.equal(reserve.forceTokenPricing, true);
  assert.ok(reserve.tokenEstimate.minimumInputTokens >= 4000);
  assert.deepEqual(calls.find((call) => call.op === 'document_context'), { op: 'document_context', chars: 12000 });
  assert.equal(response.events.at(-1).type, 'done');
});

test('a foreign document fails before any Noa reservation', async () => {
  const repository = { async getContext() { throw Object.assign(new Error('missing'), { code: 'DOCUMENT_NOT_FOUND', statusCode: 404 }); } };
  const { controller, calls } = setup({ documentRepository: repository });
  const request = createStreamRequest();
  request.body.documentIds = ['f75adb8a-797c-483f-9106-a0b61b479211'];
  const response = createStreamResponse();
  await controller.postChat(request, response);
  assert.equal(response.statusCode, 404);
  assert.equal(calls.some((call) => call.op === 'reserve'), false);
});

test('a follow-up about an existing document stays in chat and skips the paid optimizer', async () => {
  const documentId = 'f75adb8a-797c-483f-9106-a0b61b479211';
  const repository = { async getContext() {
    return { block: '<user_documents>text</user_documents>', chars: 800, documents: [{ documentId, name: 'درس.pdf', pageCount: 1 }] };
  } };
  const { controller, calls } = setup({ documentRepository: repository });
  const request = createStreamRequest();
  request.body.message = 'از روی این فایل یک عکس بساز';
  request.body.documentIds = [documentId];
  const response = createStreamResponse();
  await controller.postChat(request, response);
  assert.equal(response.events.at(-1).type, 'done');
  assert.ok(calls.some((call) => call.op === 'document_context'));
  assert.equal(calls.find((call) => call.op === 'settle').usage.some((item) => item.model === 'gemini-2.5-flash-lite-preview'), false);
});

test('a token-billed stream is settled once, after the reply, with every call of the turn', async () => {
  const { controller, calls } = setup({ pricingMode: 'token' });
  const res = createStreamResponse();
  await controller.postChat(createStreamRequest(), res);

  const reserve = calls.find((call) => call.op === 'reserve');
  assert.equal(reserve.tokenEstimate.model, 'gemini-2.5-flash');
  assert.ok(reserve.tokenEstimate.ceilingOutputTokens >= 4096 + 1024);

  assert.equal(calls.some((call) => call.op === 'capture'), false);
  const settles = calls.filter((call) => call.op === 'settle');
  assert.equal(settles.length, 1);
  // Settled after the stream finished, never at the first delta.
  assert.ok(calls.indexOf(settles[0]) > calls.findIndex((call) => call.op === 'delta'));
  assert.deepEqual(settles[0].usage.map((entry) => [entry.model, entry.inputTokens, entry.outputTokens]), [
    ['gemini-2.5-flash-lite-preview', 500, 30],
    ['gemini-2.5-flash', 3000, 500],
    ['gemini-2.5-flash-lite', 800, 60]
  ]);
  const done = res.events.find((event) => event.type === 'done');
  assert.deepEqual(done.noaCharge, { pricingMode: 'token', chargedNoa: '0.728850', freeNoa: '0.000000' });
});

test('a plain text turn is not charged for an optimizer call it no longer makes', async () => {
  const { controller, calls } = setup({ history: [{ role: 'user', content: 'قبلی' }] });
  await controller.postChat(createStreamRequest(), createStreamResponse());
  const settle = calls.find((call) => call.op === 'settle');
  assert.deepEqual(settle.usage.map((entry) => entry.model), ['gemini-2.5-flash', 'gemini-2.5-flash-lite']);
});

test('a token-billed stream cut off after output is settled from what it used', async () => {
  const { controller, calls } = setup({ pricingMode: 'token', failAfterDelta: true });
  const res = createStreamResponse();
  await controller.postChat(createStreamRequest(), res);
  const settles = calls.filter((call) => call.op === 'settle');
  assert.equal(settles.length, 1);
  assert.deepEqual(settles[0].usage.map((entry) => entry.model), ['gemini-2.5-flash-lite-preview', 'gemini-2.5-flash']);
  assert.equal(calls.some((call) => call.op === 'release'), false);
  assert.equal(res.events.at(-1).type, 'error');
});

test('a unit-priced stream still captures at the first delta and records shadow usage', async () => {
  const { controller, calls } = setup({ pricingMode: 'unit' });
  const res = createStreamResponse();
  await controller.postChat(createStreamRequest(), res);
  const captureIndex = calls.findIndex((call) => call.op === 'capture');
  assert.ok(captureIndex >= 0);
  assert.ok(captureIndex < calls.findIndex((call) => call.op === 'delta'));
  assert.equal(calls.some((call) => call.op === 'settle'), false);
  await new Promise((resolve) => setImmediate(resolve));
  const shadow = calls.find((call) => call.op === 'shadow');
  assert.ok(shadow);
  assert.equal(shadow.usage.length, 3);
  assert.deepEqual(res.events.find((event) => event.type === 'done').noaCharge,
    { pricingMode: 'unit', chargedNoa: '6.000000', freeNoa: '0.000000' });
});
