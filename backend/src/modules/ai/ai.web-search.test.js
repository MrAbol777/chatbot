'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createAiController } = require('./ai.controller');
const { recordModelUsage } = require('./usage-meter');

// Streaming chat with web search and a fake billing service. A search turn has
// no price of its own: it is one chat reservation, forced to token pricing and
// paid from the wallet only, settled from every token the turn used.

const createStreamResponse = () => {
  const res = new EventEmitter();
  Object.assign(res, {
    locals: { requestId: 'request-search-1' },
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

const createStreamRequest = (body = {}) => Object.assign(new EventEmitter(), {
  headers: { authorization: 'Bearer valid', accept: 'application/x-ndjson' },
  body: {
    message: 'قیمت دلار امروز چنده؟',
    conversationId: 'conversation-search',
    turnId: 'turn-search-0001',
    attemptId: 'attempt-search-0001',
    webSearch: { level: 'medium' },
    ...body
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

const PROFILE = { level: 'medium', model: 'gemini-2.5-flash', timeoutMs: 90000, maxOutputTokens: 2048, thinkingBudget: 512 };

function setup({
  profile = PROFILE,
  priceable = true,
  failReserve = null,
  streamBehavior = 'ok',
  routedIntent = 'chat'
} = {}) {
  const calls = [];
  const billing = {
    async canPriceByTokens() { calls.push({ op: 'can-price' }); return priceable; },
    async reserve(input) {
      calls.push({ op: 'reserve', input });
      if (failReserve) throw failReserve;
      return { reservationId: 'chat-1', status: 'reserved', pricingMode: 'token', totalNoa: '6.000000', freeNoa: '0.000000' };
    },
    async capture(id) { calls.push({ op: 'capture', id }); return { reservationId: id, status: 'captured', pricingMode: 'token' }; },
    async release(id, options) { calls.push({ op: 'release', id, reason: options?.reason }); return { reservationId: id, status: 'released' }; },
    async settle(id, options) {
      calls.push({ op: 'settle', id, usage: options.usage });
      return { reservationId: id, status: 'captured', pricingMode: 'token', settledTotalNoa: '4.100000', settledFreeNoa: '0.000000' };
    },
    async recordShadowUsage() { return '0'; }
  };
  const aiService = {
    async getWebSearchProfile(level) {
      calls.push({ op: 'profile', level });
      return profile ? { ...profile, level } : null;
    },
    async getChatBillingProfile(options) {
      calls.push({ op: 'billing-profile', webSearch: options?.webSearch?.level || null });
      const searching = Boolean(options?.webSearch);
      return {
        model: 'gemini-2.5-flash',
        maxOutputTokens: searching ? options.webSearch.maxOutputTokens : 4096,
        thinkingBudget: searching ? options.webSearch.thinkingBudget : 1024,
        systemPromptChars: 900,
        extraInputTokens: searching ? 4000 : 0
      };
    },
    async streamChatMessage({ onDelta, webSearch }) {
      calls.push({ op: 'stream', webSearch: webSearch ? webSearch.level : null });
      if (streamBehavior === 'fail-before-output') {
        throw Object.assign(new Error('UPSTREAM_FETCH_FAILED'), { code: 'UPSTREAM_FETCH_FAILED' });
      }
      if (streamBehavior === 'cancel-before-output') {
        // The search request was sent and paid for; the user pressed stop.
        recordModelUsage({ model: 'gemini-2.5-flash', usage: { promptTokenCount: 900 } });
        throw Object.assign(new Error('PROVIDER_REQUEST_ABORTED'), { code: 'PROVIDER_REQUEST_ABORTED', name: 'AbortError' });
      }
      await onDelta('حدود ۲۷۱ هزار تومان');
      calls.push({ op: 'delta' });
      // Thinking and the search results the model read back are in the usage.
      recordModelUsage({
        model: 'gemini-2.5-flash',
        usage: { promptTokenCount: 12, toolUsePromptTokenCount: 600, candidatesTokenCount: 300, thoughtsTokenCount: 500 }
      });
      if (streamBehavior === 'fail-after-output') {
        throw Object.assign(new Error('UPSTREAM_FETCH_FAILED'), { code: 'UPSTREAM_FETCH_FAILED' });
      }
      return {
        reply: 'حدود ۲۷۱ هزار تومان',
        conversationId: 'conversation-search',
        model: 'gemini-2.5-flash',
        tokenUsage: null,
        ...(webSearch ? {
          webSearch: streamBehavior === 'no-search'
            ? { level: webSearch.level, queries: [], sources: [] }
            : {
              level: webSearch.level,
              queries: ['قیمت دلار'],
              sources: [{ title: 'alanchand.com', url: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/abc' }]
            }
        } : {})
      };
    }
  };
  const controller = createAiController({
    aiService,
    errorsRepository: { logError: async () => undefined },
    usersRepository: { findUserById: async () => ({ user_id: 'user-1' }) },
    chatTurnsRepository: createTurns(),
    conversationsRepository: { getConversationMessages: async () => [], ensureConversation: async () => null },
    inputOptimizerService: {
      async optimizeInput({ text }) { return { originalText: text, optimizedTextEn: text, needsClarification: false }; }
    },
    intentRouterService: { async route() { return { ok: true, route: { intent: routedIntent }, metadata: null }; } },
    noaBillingService: billing,
    jwt: { verify: () => ({ sub: 'user-1', type: 'user' }) },
    jwtSecret: 'test-secret'
  });
  return { controller, calls };
}

const ops = (calls, op) => calls.filter((call) => call.op === op);
const reserveInput = (calls) => ops(calls, 'reserve')[0].input;

test('a search turn is one reservation forced to token pricing and paid from the wallet only', async () => {
  const { controller, calls } = setup();
  const res = createStreamResponse();
  await controller.postChat(createStreamRequest(), res);

  assert.equal(ops(calls, 'reserve').length, 1);
  const input = reserveInput(calls);
  assert.equal(input.actionKey, 'text_chat');
  assert.equal(input.forceTokenPricing, true);
  assert.equal(input.walletOnly, true);
  // The ceiling is sized from the level, with room for the search results.
  assert.equal(ops(calls, 'billing-profile')[0].webSearch, 'medium');
  assert.ok(input.tokenEstimate.ceilingOutputTokens >= 2048 + 512);
  assert.ok(input.tokenEstimate.ceilingInputTokens >= 4000);
  assert.equal(ops(calls, 'stream')[0].webSearch, 'medium');
});

test('the turn is settled once from every token it used, and nothing else is charged', async () => {
  const { controller, calls } = setup();
  const res = createStreamResponse();
  await controller.postChat(createStreamRequest(), res);

  const settles = ops(calls, 'settle');
  assert.equal(settles.length, 1);
  assert.ok(calls.indexOf(settles[0]) > calls.findIndex((call) => call.op === 'delta'));
  // Search results (600) are input; thinking (500) joins the answer (300) as output.
  assert.deepEqual(settles[0].usage.map((entry) => [entry.model, entry.inputTokens, entry.outputTokens]), [
    ['gemini-2.5-flash', 612, 800]
  ]);
  assert.equal(ops(calls, 'capture').length, 0);
  assert.equal(ops(calls, 'release').length, 0);

  const done = res.events.find((event) => event.type === 'done');
  assert.equal(done.noaCharge.chargedNoa, '4.100000');
  assert.equal(done.webSearch.level, 'medium');
  assert.deepEqual(done.webSearch.queries, ['قیمت دلار']);
  assert.equal(done.webSearch.sources.length, 1);
  // The answer carries no price of its own.
  assert.equal('chargedNoa' in done.webSearch, false);
  assert.ok(res.events.some((event) => event.type === 'status' && event.phase === 'working'));
});

test('an answer that did not search is still settled by its tokens', async () => {
  const { controller, calls } = setup({ streamBehavior: 'no-search' });
  const res = createStreamResponse();
  await controller.postChat(createStreamRequest({ webSearch: { level: 'low' } }), res);

  assert.equal(ops(calls, 'settle').length, 1);
  assert.deepEqual(res.events.find((event) => event.type === 'done').webSearch.sources, []);
});

test('a failed stream with no output releases the reservation', async () => {
  const { controller, calls } = setup({ streamBehavior: 'fail-before-output' });
  const res = createStreamResponse();
  await controller.postChat(createStreamRequest(), res);

  assert.deepEqual(ops(calls, 'release').map((call) => call.id), ['chat-1']);
  assert.equal(ops(calls, 'settle').length, 0);
  assert.equal(res.events.at(-1).type, 'error');
});

test('pressing stop during a search still settles it from what it used, so stop cannot make searches free', async () => {
  const { controller, calls } = setup({ streamBehavior: 'cancel-before-output' });
  const res = createStreamResponse();
  await controller.postChat(createStreamRequest(), res);

  const settles = ops(calls, 'settle');
  assert.equal(settles.length, 1);
  assert.deepEqual(settles[0].usage.map((entry) => entry.inputTokens), [900]);
  assert.equal(ops(calls, 'release').length, 0);
  assert.equal(res.events.at(-1).type, 'cancelled');
});

test('a plain chat stopped before its first word is still released', async () => {
  const { controller, calls } = setup({ streamBehavior: 'cancel-before-output' });
  const res = createStreamResponse();
  await controller.postChat(createStreamRequest({ webSearch: undefined }), res);

  assert.equal(ops(calls, 'settle').length, 0);
  assert.deepEqual(ops(calls, 'release').map((call) => call.id), ['chat-1']);
});

test('the same turn asked at another level is a different operation', async () => {
  const hashes = [];
  for (const level of ['low', 'high']) {
    const { controller, calls } = setup();
    await controller.postChat(createStreamRequest({ webSearch: { level } }), createStreamResponse());
    hashes.push(reserveInput(calls).payloadHash);
  }
  assert.notEqual(hashes[0], hashes[1]);
});

test('a stream cut off after output is settled from what it used', async () => {
  const { controller, calls } = setup({ streamBehavior: 'fail-after-output' });
  const res = createStreamResponse();
  await controller.postChat(createStreamRequest(), res);

  assert.equal(ops(calls, 'settle').length, 1);
  assert.equal(ops(calls, 'release').length, 0);
});

test('not enough balance is a 402 and the model never runs', async () => {
  const failure = Object.assign(new Error('NOA_INSUFFICIENT_FUNDS'), {
    code: 'NOA_INSUFFICIENT_FUNDS',
    statusCode: 402,
    details: { balanceNoa: '1.000000', requiredNoa: '3.800000', shortfallNoa: '2.800000' }
  });
  const { controller, calls } = setup({ failReserve: failure });
  const res = createStreamResponse();
  await controller.postChat(createStreamRequest(), res);

  assert.equal(res.statusCode, 402);
  assert.equal(res.payload.shortfallNoa, '2.800000');
  assert.equal(ops(calls, 'stream').length, 0);
});

test('a turn that cannot be priced by tokens is refused before anything is held', async () => {
  const { controller, calls } = setup({ priceable: false });
  const res = createStreamResponse();
  await controller.postChat(createStreamRequest(), res);

  assert.equal(res.statusCode, 409);
  assert.equal(res.payload.error, 'WEB_SEARCH_UNAVAILABLE');
  assert.equal(ops(calls, 'reserve').length, 0);
  assert.equal(ops(calls, 'stream').length, 0);
});

test('search switched off (no profile) is refused before anything is held', async () => {
  const { controller, calls } = setup({ profile: null });
  const res = createStreamResponse();
  await controller.postChat(createStreamRequest(), res);

  assert.equal(res.statusCode, 409);
  assert.equal(res.payload.error, 'WEB_SEARCH_UNAVAILABLE');
  assert.equal(ops(calls, 'reserve').length, 0);
});

test('an unknown level is a 400', async () => {
  for (const webSearch of [{ level: 'max' }, 'ultra', true, { level: 5 }]) {
    const { controller, calls } = setup();
    const res = createStreamResponse();
    await controller.postChat(createStreamRequest({ webSearch }), res);
    assert.equal(res.statusCode, 400, JSON.stringify(webSearch));
    assert.equal(res.payload.error, 'WEB_SEARCH_INVALID_LEVEL');
    assert.equal(ops(calls, 'reserve').length, 0);
  }
});

test('search needs the streamed reply', async () => {
  const { controller, calls } = setup();
  const res = createStreamResponse();
  const req = createStreamRequest();
  req.headers.accept = 'application/json';
  await controller.postChat(req, res);

  assert.equal(res.statusCode, 400);
  assert.equal(res.payload.error, 'WEB_SEARCH_STREAM_REQUIRED');
  assert.equal(ops(calls, 'reserve').length, 0);
});

test('a turn the router sends away from chat runs without the search', async () => {
  const { controller, calls } = setup({ routedIntent: 'image_understanding' });
  const res = createStreamResponse();
  await controller.postChat(createStreamRequest(), res);

  assert.equal(ops(calls, 'stream').length, 0);
  assert.equal(res.events.find((event) => event.type === 'done')?.webSearch, undefined);
});

test('an attached picture ignores the search flag: a plain, unforced reservation', async () => {
  const { controller, calls } = setup();
  const res = createStreamResponse();
  await controller.postChat(createStreamRequest({ imageIds: ['a1b2c3d4e5f60718293a4b5c6d7e8f90'] }), res);

  const input = reserveInput(calls);
  assert.equal(input.forceTokenPricing, undefined);
  assert.equal(input.walletOnly, undefined);
  assert.equal(ops(calls, 'profile').length, 0);
});

test('a chat without the flag never touches search', async () => {
  const { controller, calls } = setup();
  const res = createStreamResponse();
  await controller.postChat(createStreamRequest({ webSearch: undefined }), res);

  const input = reserveInput(calls);
  assert.equal(input.forceTokenPricing, undefined);
  assert.equal(input.walletOnly, undefined);
  assert.equal(ops(calls, 'stream')[0].webSearch, null);
  assert.equal(res.events.find((event) => event.type === 'done').webSearch, undefined);
  assert.equal(res.events.some((event) => event.type === 'status'), false);
});

test('the options endpoint lists levels without any price, only when search can be charged', async () => {
  const { controller } = setup();
  const res = createStreamResponse();
  await controller.getWebSearchOptions(createStreamRequest(), res);
  assert.deepEqual(res.payload, {
    enabled: true,
    levels: [
      { level: 'low', label: 'سریع' },
      { level: 'medium', label: 'متوسط' },
      { level: 'high', label: 'عمیق' }
    ]
  });

  const unpriced = setup({ priceable: false });
  const emptyRes = createStreamResponse();
  await unpriced.controller.getWebSearchOptions(createStreamRequest(), emptyRes);
  assert.deepEqual(emptyRes.payload, { enabled: false, levels: [] });

  const off = setup({ profile: null });
  const offRes = createStreamResponse();
  await off.controller.getWebSearchOptions(createStreamRequest(), offRes);
  assert.deepEqual(offRes.payload, { enabled: false, levels: [] });
});
