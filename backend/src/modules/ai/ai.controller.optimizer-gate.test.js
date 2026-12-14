'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { createAiController } = require('./ai.controller');

// The experimental switch for the Input Optimizer in CHAT (input_optimizer.chat_mode).
// It only runs when a picture is part of the conversation; for plain text the
// chat model gets the original words either way. Switching it off must not touch
// anything but the chat path.

const MESSAGE = 'سلام، یک داستان کوتاه بگو';
const ENGLISH = 'Hello, tell me a short story';

const createResponse = () => {
  const res = new EventEmitter();
  Object.assign(res, {
    locals: { requestId: 'request-gate-1' },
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

const createRequest = () => Object.assign(new EventEmitter(), {
  headers: { authorization: 'Bearer valid', accept: 'application/x-ndjson' },
  body: { message: MESSAGE, conversationId: 'conversation-gate', turnId: 'turn-gate-0001', attemptId: 'attempt-gate-0001' },
  aborted: false
});

const createTurns = () => {
  const turns = new Map();
  return {
    async getTurn(turnId) { return turns.get(turnId) || null; },
    async beginTurn(input) {
      const turn = { turn_id: input.turnId, user_id: input.userId, conversation_id: input.conversationId, status: 'streaming' };
      turns.set(input.turnId, turn);
      return { turn, created: true };
    },
    async beginAttempt() { return true; },
    async finishAttempt() { return true; },
    async setNoaReservation() { return true; },
    async setIntent() { return true; },
    async markTurn({ turnId, status }) { turns.get(turnId).status = status; }
  };
};

const PICTURE_HISTORY = [{ role: 'user', content: 'این عکس رو ببین', images: [{ url: 'data:image/png;base64,AA==' }] }];
const DRAWN_HISTORY = [{ role: 'assistant', content: 'آماده شد', images: [{ url: '/api/images/result/task-1' }] }];

function setup({ getPromptFlags, history = PICTURE_HISTORY, message = MESSAGE, clarify = false } = {}) {
  const seen = { optimizerCalls: [], chatMessages: [], flagUsers: [] };
  const aiService = {
    async getChatBillingProfile() {
      return { model: 'gemini-2.5-flash', maxOutputTokens: 4096, thinkingBudget: 1024, systemPromptChars: 900 };
    },
    async streamChatMessage({ message, originalMessage, onDelta }) {
      seen.chatMessages.push({ message, originalMessage });
      await onDelta('یکی بود');
      return { reply: 'یکی بود', conversationId: 'conversation-gate', model: 'gemini-2.5-flash', tokenUsage: null };
    }
  };
  if (getPromptFlags) {
    aiService.getPromptFlags = async (userId) => {
      seen.flagUsers.push(userId);
      return getPromptFlags(userId);
    };
  }
  const controller = createAiController({
    aiService,
    errorsRepository: { logError: async () => undefined },
    usersRepository: { findUserById: async () => ({ user_id: 'user-1' }) },
    chatTurnsRepository: createTurns(),
    conversationsRepository: { getConversationMessages: async () => history, ensureConversation: async () => null },
    inputOptimizerService: {
      async optimizeInput(input) {
        seen.optimizerCalls.push(input);
        return { originalText: input.text, optimizedTextEn: ENGLISH, needsClarification: clarify, clarificationQuestionFa: clarify ? 'کدوم عکس؟' : null };
      }
    },
    intentRouterService: { async route() { return { ok: true, route: { intent: 'chat' }, metadata: null }; } },
    noaBillingService: {
      async reserve() { return { reservationId: 'r1', status: 'reserved', pricingMode: 'unit', totalNoa: '1.000000', freeNoa: '0.000000' }; },
      async capture(id) { return { reservationId: id, status: 'captured', pricingMode: 'unit', totalNoa: '1.000000', freeNoa: '0.000000' }; },
      async release(id) { return { reservationId: id, status: 'released' }; },
      async settle(id) { return { reservationId: id, status: 'captured' }; },
      async recordShadowUsage() { return '0'; }
    },
    jwt: { verify: () => ({ sub: 'user-1', type: 'user' }) },
    jwtSecret: 'test-secret'
  });
  return { controller, seen, message };
}

const send = async (options) => {
  const harness = setup(options);
  const res = createResponse();
  const request = createRequest();
  request.body.message = harness.message;
  await harness.controller.postChat(request, res);
  return { ...harness, res };
};

test('with a picture in the conversation the optimizer runs and the chat model gets the English text', async () => {
  const { seen, res } = await send();
  assert.equal(seen.optimizerCalls.length, 1);
  assert.equal(seen.optimizerCalls[0].operationType, 'chat');
  assert.deepEqual(seen.chatMessages, [{ message: ENGLISH, originalMessage: MESSAGE }]);
  assert.equal(res.events.at(-1).type, 'done');
});

test('chat_mode on: the optimizer runs, for the authenticated user', async () => {
  const { seen } = await send({ getPromptFlags: () => ({ optimizerChatEnabled: true }) });
  assert.deepEqual(seen.flagUsers, ['user-1']);
  assert.equal(seen.optimizerCalls.length, 1);
  assert.equal(seen.chatMessages[0].message, ENGLISH);
});

test('experiment off: the optimizer is not called and the chat model gets the original text; the answer still streams', async () => {
  const { seen, res } = await send({ getPromptFlags: () => ({ optimizerChatEnabled: false }) });
  assert.equal(seen.optimizerCalls.length, 0);
  assert.deepEqual(seen.chatMessages, [{ message: MESSAGE, originalMessage: MESSAGE }]);
  const types = res.events.map((event) => event.type);
  assert.deepEqual(types.filter((type) => type !== 'title'), ['meta', 'delta', 'done']);
  assert.equal(res.events.at(-1).reply, 'یکی بود');
});

test('a failing flag lookup keeps the optimizer on', async () => {
  const { seen, res } = await send({ getPromptFlags: () => { throw new Error('settings down'); } });
  assert.equal(seen.optimizerCalls.length, 1);
  assert.equal(res.events.at(-1).type, 'done');
});

test('a flag answer without the field keeps the optimizer on', async () => {
  const { seen } = await send({ getPromptFlags: () => ({}) });
  assert.equal(seen.optimizerCalls.length, 1);
});

const PLAIN_MESSAGES = [
  ['a greeting', 'سلام خوبی؟'],
  ['a how-to', 'چطور دسته‌ی PS4 رو به لپ‌تاپ وصل کنم؟'],
  ['a short reference to the last answer', 'همون رو ساده‌تر بگو'],
  ['a story', MESSAGE],
  ['a code request', 'یه بازی حدس عدد با پایتون بنویس'],
  ['a price question', 'قیمت دلار امروز چنده؟'],
  ['mixed Persian and English', 'کد HTML یک دکمه رو بده'],
  ['a tapped answer from the question panel', 'با چی می‌خوای وصلش کنی؟ بلوتوث'],
  ['a hard-to-read typo', 'سلمممم چحوری']
];

for (const [name, text] of PLAIN_MESSAGES) {
  test(`plain text, no picture: ${name} skips the optimizer and reaches the chat model word for word`, async () => {
    const { seen, res } = await send({ history: [], message: text });
    assert.equal(seen.optimizerCalls.length, 0);
    assert.deepEqual(seen.chatMessages, [{ message: text, originalMessage: text }]);
    assert.equal(res.events.at(-1).type, 'done');
  });
}

test('text-only history does not count as a picture', async () => {
  const { seen } = await send({ history: [{ role: 'user', content: 'سلام' }, { role: 'assistant', content: 'سلام!' }] });
  assert.equal(seen.optimizerCalls.length, 0);
});

test('a picture drawn earlier in the conversation keeps the optimizer on', async () => {
  const { seen } = await send({ history: DRAWN_HISTORY });
  assert.equal(seen.optimizerCalls.length, 1);
  assert.equal(seen.chatMessages[0].message, ENGLISH);
});

test('with a picture, an unclear request is still asked back instead of answered', async () => {
  const { seen, res } = await send({ clarify: true });
  assert.equal(seen.optimizerCalls.length, 1);
  assert.equal(seen.chatMessages.length, 0);
  assert.equal(res.events.at(-1).type, 'done');
});

test('a picture request is still sent to the studio, without the optimizer', async () => {
  const { seen } = await send({ history: [], message: 'یه عکس از گربه بساز' });
  assert.equal(seen.optimizerCalls.length, 0);
  assert.equal(seen.chatMessages.length, 0);
});

test('the switch exists only on the chat path: no studio or optimizer file reads it', () => {
  const root = path.join(__dirname, '..', '..');
  const allowed = new Set([
    path.join('src', 'modules', 'ai', 'ai.controller.js'),
    path.join('src', 'modules', 'ai', 'ai.service.js'),
    path.join('src', 'modules', 'settings', 'defaults.js')
  ]);
  const offenders = [];
  const walk = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) { walk(full); continue; }
      if (!entry.name.endsWith('.js') || entry.name.endsWith('.test.js')) continue;
      const relative = path.relative(path.join(root, '..'), full);
      if (relative.startsWith(path.join('src', 'modules', 'prompting')) || allowed.has(relative)) continue;
      const text = fs.readFileSync(full, 'utf8');
      if (/optimizerChatEnabled|input_optimizer\.chat_mode|input_optimizer\.chat_user_allowlist/.test(text)) offenders.push(relative);
    }
  };
  walk(root);
  assert.deepEqual(offenders, []);
});
