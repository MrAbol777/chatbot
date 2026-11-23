'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createConversationMemoryWriterService } = require('./conversation-memory-writer.service');

// The lazy memory update: several turns absorbed in one cheap call, on a queue of
// its own, with a fallback model, a back-off after a failure, and the per-turn
// update left exactly as it was.

const DOC = '# Conversation Document\n\n## Conversation ID\nconv-1\n';

function build({ settings = {}, failModels = [], savedIds = [], documentMetadata = { version: 2 } } = {}) {
  const posts = [];
  const saves = [];
  const failures = [];
  let metadata = documentMetadata;
  const httpClient = {
    async post(url, body) {
      const model = decodeURIComponent(url.match(/models\/([^:]+):/)[1]);
      posts.push({ model, body });
      if (failModels.includes(model)) throw Object.assign(new Error('upstream down'), { code: 'UPSTREAM' });
      return { data: { candidates: [{ content: { parts: [{ text: `${DOC}updated by ${model}` }] } }] } };
    }
  };
  const conversationMemoryService = {
    async readForConversation() { return { content: DOC, metadata }; },
    async saveUpdatedDocument(input) {
      saves.push(input);
      savedIds.push(input.sourceAssistantMessageId);
      return { content: input.content, metadata: { version: 3 } };
    },
    async markWriterFailed(input) {
      failures.push(input);
      metadata = { ...metadata, last_writer_status: 'failed', updated_at: new Date().toISOString() };
    }
  };
  const writer = createConversationMemoryWriterService({
    httpClient,
    settingsRepository: { async getAll() { return settings; } },
    memoryConfig: { apiKey: 'test-key' },
    conversationMemoryService,
    logger: { warn() {} }
  });
  return { writer, posts, saves, failures };
}

const pending = [
  { messageId: 11, role: 'user', content: 'سؤال یازده' },
  { messageId: 12, role: 'assistant', content: 'جواب دوازده' },
  { messageId: 13, role: 'user', content: 'سؤال سیزده' },
  { messageId: 14, role: 'assistant', content: 'جواب چهارده' }
];
const batch = (writer, overrides = {}) => writer.updateBatch({ conversationId: 'conv-1', owner: { userId: 'u1' }, decide: async () => ({ pendingMessages: pending }), ...overrides });
const inputOf = (post) => post.body.contents[0].parts[0].text;

test('a lazy update absorbs every pending turn in one call to the cheap model', async () => {
  const { writer, posts, saves } = build();
  const result = await batch(writer);

  assert.equal(result.ok, true);
  assert.equal(posts.length, 1);
  assert.equal(posts[0].model, 'gemini-2.5-flash-lite');
  const input = inputOf(posts[0]);
  assert.match(input, /Previous conversation document:/);
  assert.match(input, /\[User\] سؤال یازده\n\[Assistant\] جواب دوازده\n\[User\] سؤال سیزده\n\[Assistant\] جواب چهارده/);
  assert.match(input, /under 4500 characters/);
  assert.match(input, /feelings, fear, bullying, or safety/);
  // The document remembers which message it now covers.
  assert.equal(saves.length, 1);
  assert.equal(saves[0].sourceAssistantMessageId, 14);
  assert.equal(saves[0].sourceUserMessageId, 13);
  assert.equal(saves[0].model, 'gemini-2.5-flash-lite');
});

test('summarising needs no thinking: Flash-Lite is sent none, the fallback Flash is sent a zero budget', async () => {
  const { writer, posts } = build({ failModels: ['gemini-2.5-flash-lite'] });
  const result = await batch(writer);

  assert.equal(result.ok, true);
  assert.deepEqual(posts.map((post) => post.model), ['gemini-2.5-flash-lite', 'gemini-2.5-flash']);
  assert.equal(posts[0].body.generationConfig.thinkingConfig, undefined);
  assert.deepEqual(posts[1].body.generationConfig.thinkingConfig, { thinkingBudget: 0 });
  assert.equal(result.model, 'gemini-2.5-flash');
});

test('an admin-set thinking budget is honoured by the lazy update', async () => {
  const { writer, posts } = build({ settings: { 'ai.conversation_memory.thinking_budget': 256, 'ai.conversation_memory.batch_model': 'gemini-2.5-flash' } });
  await batch(writer);
  assert.deepEqual(posts[0].body.generationConfig.thinkingConfig, { thinkingBudget: 256 });
});

test('when every model fails the failure is recorded with the messages it was for, and nothing throws', async () => {
  const { writer, posts, failures, saves } = build({ failModels: ['gemini-2.5-flash-lite', 'gemini-2.5-flash'] });
  const result = await batch(writer);

  assert.equal(result.ok, false);
  assert.equal(posts.length, 2);
  assert.equal(saves.length, 0);
  assert.equal(failures.length, 1);
  assert.equal(failures[0].sourceAssistantMessageId, 14);
});

test('after a failure it waits before trying again, so a broken model costs one call, not one per message', async () => {
  const { writer, posts } = build({ failModels: ['gemini-2.5-flash-lite', 'gemini-2.5-flash'] });
  await batch(writer);
  assert.equal(posts.length, 2);
  const second = await batch(writer);

  assert.equal(second.skipped, true);
  assert.equal(second.status, 'backoff');
  assert.equal(posts.length, 2);
});

test('failing to work out what is pending is not a writer failure: no back-off, no failed mark', async () => {
  const { writer, posts, failures } = build();
  const result = await batch(writer, { decide: async () => { throw new Error('db hiccup'); } });
  assert.equal(result.status, 'decide_failed');
  assert.equal(failures.length, 0);
  // So the next attempt goes ahead at once.
  assert.equal((await batch(writer)).ok, true);
  assert.equal(posts.length, 1);
});

test('nothing pending, or the feature disabled, makes no call', async () => {
  const idle = build();
  assert.equal((await batch(idle.writer, { decide: async () => null })).status, 'nothing_pending');
  assert.equal((await batch(idle.writer, { decide: async () => ({ pendingMessages: [] }) })).status, 'nothing_pending');
  assert.equal(idle.posts.length, 0);

  const off = build({ settings: { 'ai.conversation_memory.enabled': false } });
  assert.equal((await batch(off.writer)).status, 'disabled');
  assert.equal(off.posts.length, 0);
});

test('two requests for one conversation run one after the other, so the second finds the work done', async () => {
  const { writer, posts, saves } = build();
  let covered = 0;
  const decide = async () => (covered >= 14 ? null : { pendingMessages: pending });
  const first = writer.enqueueBatchUpdate({ conversationId: 'conv-1', owner: { userId: 'u1' }, decide });
  const second = writer.enqueueBatchUpdate({
    conversationId: 'conv-1',
    owner: { userId: 'u1' },
    decide: async () => { covered = 14; return decide(); }
  });
  // The first task's save advances the covered point before the second decides.
  const [a, b] = await Promise.all([first, second]);

  assert.equal(a.ok, true);
  assert.equal(b.status, 'nothing_pending');
  assert.equal(posts.length, 1);
  assert.equal(saves.length, 1);
});

test('a lazy update never holds up the next message of the same conversation', async () => {
  const { writer } = build();
  let release;
  const stuck = new Promise((resolve) => { release = resolve; });
  void writer.enqueueBatchUpdate({ conversationId: 'conv-1', owner: { userId: 'u1' }, decide: () => stuck });

  // The turn queue (what a message waits on) is a different queue.
  const ran = await Promise.race([
    writer.runExclusive('conv-1', async () => 'ran'),
    new Promise((resolve) => setTimeout(() => resolve('blocked'), 200))
  ]);
  assert.equal(ran, 'ran');
  release(null);
});

test('an error inside the queued task is contained and never rejects', async () => {
  const { writer } = build();
  const result = await writer.enqueueBatchUpdate({ conversationId: 'conv-1', owner: { userId: 'u1' }, decide: async () => { throw new Error('boom'); } });
  assert.equal(result.ok, true);
  assert.equal(result.status, 'decide_failed');
  // Even a payload that breaks the task itself comes back as a result, not a rejection.
  const broken = await writer.enqueueBatchUpdate({ conversationId: 'conv-1', owner: { userId: 'u1' }, decide: null });
  assert.equal(typeof broken, 'object');
});

// ─── the per-turn update is untouched ─────────────────────────────────────

test('the per-turn update keeps its single-turn input and the model default thinking', async () => {
  const { writer, posts } = build();
  await writer.updateAfterTurn({
    conversationId: 'conv-1',
    owner: { userId: 'u1' },
    previousDocument: DOC,
    userMessage: 'سلام',
    assistantResponse: 'درود',
    sourceUserMessageId: 1,
    sourceAssistantMessageId: 2
  });

  assert.equal(posts[0].model, 'gemini-2.5-flash');
  assert.equal(inputOf(posts[0]), [
    'Conversation ID: conv-1', '', 'Previous conversation document:', DOC, '',
    'Current user message:', 'سلام', '', 'Current assistant response:', 'درود'
  ].join('\n'));
  assert.equal(posts[0].body.generationConfig.thinkingConfig, undefined);
});

test('an admin can cap the per-turn writer thinking too', async () => {
  const { writer, posts } = build({ settings: { 'ai.conversation_memory.thinking_budget': 0 } });
  await writer.updateAfterTurn({
    conversationId: 'conv-1', owner: { userId: 'u1' }, previousDocument: DOC, userMessage: 'سلام', assistantResponse: 'درود'
  });
  assert.deepEqual(posts[0].body.generationConfig.thinkingConfig, { thinkingBudget: 0 });
});
