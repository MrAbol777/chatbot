'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createAiService } = require('./ai.service');
const { ConversationRepository } = require('../../repositories/ConversationRepository');
const { ChatMessageRepository } = require('../../repositories/ChatMessageRepository');

const leaseLost = () => Object.assign(new Error('lease lost'), { code: 'CHAT_EXECUTION_LEASE_LOST' });
const initial = [{ id: 'before-user', role: 'user', content: 'سؤال قبلی', timestamp: '2026-10-28T10:00:00Z' }];
const concurrent = { id: 'concurrent-assistant', role: 'assistant', content: 'پاسخ دیگری که بعداً ذخیره شد', timestamp: '2026-10-28T10:01:00Z' };
const input = { message: 'جواب بده', userId: 'owner', profile: { id: 'owner' }, conversationId: 'conversation', turnId: 'turn-fenced', imageIds: [] };

function fixture() {
  const connection = { name: 'shared-transaction' };
  const conversationStore = new Map();
  const writes = [];
  const proofs = [];
  const service = createAiService({
    apiKey: 'test-key', baseUrl: 'https://example.test/v1',
    openaiClient: { chat: { completions: { create: async () => ({ choices: [{ message: { content: 'پاسخ نهایی آزمون' } }], usage: { total_tokens: 20 } }) } } },
    httpClient: { post: async () => { throw new Error('Unexpected provider fallback'); } },
    promptService: { getRuntimeConfig: async () => ({ model: 'test-model', timeoutMs: 5000 }), getSystemPrompt: async () => 'Answer.' },
    usersRepository: { ensureUserExists: async () => 'owner' },
    conversationsRepository: {
      ensureConversation: async () => {},
      getConversationMessages: async (_owner, _id, options = {}) => {
        if (options.connection) { assert.equal(options.connection, connection); assert.equal(options.forUpdate, true); return [...initial, concurrent]; }
        return [...initial];
      },
      saveConversationMessages: async (_owner, _id, messages, options) => {
        assert.equal(options.connection, connection); writes.push(messages);
      }
    },
    chatMessagesRepository: {
      logSuccessfulTurn: async (data, options) => { assert.equal(options.connection, connection); proofs.push(data); return { userMessageId: 1, assistantMessageId: 2 }; },
      logMessage: async (data, options) => { assert.equal(options.connection, connection); proofs.push(data); return proofs.length; }
    },
    conversationStore, eventsRepository: { logEvent: async () => {} }, logger: { log() {} }
  });
  return { service, connection, conversationStore, writes, proofs };
}

const mockStream = (t) => t.mock.method(globalThis, 'fetch', async () => new Response(
  'data: {"choices":[{"delta":{"content":"پاسخ نهایی آزمون"}}]}\n\ndata: [DONE]\n\n',
  { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
));

test('lost execution lease rejects final nonstream, streaming, and vision persistence without durable writes', async (t) => {
  mockStream(t);
  for (const kind of ['text', 'stream', 'vision']) {
    const f = fixture();
    const withPersistence = async () => { throw leaseLost(); };
    const promise = kind === 'text' ? f.service.sendChatMessage({ ...input, withPersistence })
      : kind === 'stream' ? f.service.streamChatMessage({ ...input, withPersistence, onDelta: async () => {} })
        : f.service.persistVisionChatTurn({ userId: 'owner', conversationId: 'conversation', userMessage: 'این چیست؟', assistantText: 'نتیجه', turnId: 'turn-fenced', withPersistence });
    await assert.rejects(promise, { code: 'CHAT_EXECUTION_LEASE_LOST' });
    assert.equal(f.writes.length, 0, kind);
    assert.equal(f.proofs.length, 0, kind);
    assert.equal(f.conversationStore.size, 0, kind);
  }
});

test('final text/stream writes use one supplied transaction and preserve history saved during generation', async (t) => {
  mockStream(t);
  for (const kind of ['text', 'stream']) {
    const f = fixture();
    let transactions = 0;
    const withPersistence = async (work) => { transactions += 1; return work(f.connection); };
    if (kind === 'text') await f.service.sendChatMessage({ ...input, withPersistence });
    else await f.service.streamChatMessage({ ...input, withPersistence, onDelta: async () => {} });
    assert.equal(transactions, 1);
    assert.equal(f.writes.length, 1);
    assert.ok(f.writes[0].some((message) => message.id === concurrent.id));
    assert.equal(f.proofs.length, 1);
    assert.equal(f.proofs[0].turnId, 'turn-fenced');
    assert.equal(f.proofs[0].assistantResponse, 'پاسخ نهایی آزمون');
  }
});

test('a callback rollback after writes cannot publish a nonstream result to the conversation cache', async () => {
  const f = fixture();
  await assert.rejects(f.service.sendChatMessage({ ...input, withPersistence: async (work) => {
    await work(f.connection);
    throw leaseLost(); // Repository transaction rechecks the lease before commit.
  } }), { code: 'CHAT_EXECUTION_LEASE_LOST' });
  assert.equal(f.writes.length, 1);
  assert.equal(f.proofs.length, 1);
  assert.equal(f.conversationStore.size, 0);
});

test('vision output and proof share the connection; vision errors carry an error code', async () => {
  const f = fixture();
  await f.service.persistVisionChatTurn({ userId: 'owner', conversationId: 'conversation', userMessage: 'این چیست؟', assistantText: 'خواندن تصویر انجام نشد.',
    turnId: 'turn-vision', errorCode: 'VISION_TIMEOUT', withPersistence: (work) => work(f.connection) });
  assert.ok(f.writes[0].some((message) => message.id === concurrent.id));
  assert.equal(f.proofs.find((proof) => proof.role === 'assistant').errorCode, 'VISION_TIMEOUT');
  assert.equal(f.conversationStore.size, 1);
});

test('conversation and proof repositories honor the supplied connection without escaping to the global pool', async () => {
  const queries = [];
  const db = { init: async () => { throw new Error('Must not initialize another connection'); }, query: async () => { throw new Error('Must not use the global pool'); } };
  const connection = { query: async (sql, parameters) => {
    queries.push({ sql, parameters });
    return sql.startsWith('SELECT') ? [[{ messages: JSON.stringify(initial) }]] : [{ insertId: queries.length, affectedRows: 1 }];
  } };
  const conversations = new ConversationRepository(db);
  const proofs = new ChatMessageRepository(db);
  await conversations.getConversationMessages('owner', 'conversation', { connection, forUpdate: true });
  await conversations.saveConversationMessages('owner', 'conversation', initial, { connection });
  await proofs.logSuccessfulTurn({ userId: 'owner', conversationId: 'conversation', turnId: 'turn-fenced', userMessage: 'سؤال', assistantResponse: 'پاسخ' }, { connection });
  assert.equal(queries.length, 4);
  assert.match(queries[0].sql, /FOR UPDATE$/);
  assert.ok(queries.slice(2).every(({ sql }) => sql.includes('INSERT INTO app_chat_messages')));
});
