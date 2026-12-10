'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createAiService } = require('./ai.service');
const { createConversationContextBuilder } = require('../conversation-memory/conversation-context-builder.service');

// The chat service with the recent-turns window: what the model is shown, what
// stays exactly as before when the feature is off, and when the memory document
// is updated.

const sseResponse = (events) => new Response(new ReadableStream({
  start(controller) {
    for (const event of events) controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`));
    controller.close();
  }
}), { status: 200, headers: { 'content-type': 'text/event-stream' } });

const geminiReply = (text = 'باشه!') => sseResponse([
  { candidates: [{ content: { parts: [{ text }] } }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 3 } }
]);

const DOCUMENT = '# Conversation Document\n\n## Conversation ID\nconv-1\n\n## Current Topic\nساخت ربات\n';

const makeRows = (turns) => {
  const rows = [];
  let id = 1;
  for (let index = 1; index <= turns; index += 1) {
    rows.push({ messageId: id++, role: 'user', content: `سؤال ${index}`, turnId: `turn-old-${index}` });
    rows.push({ messageId: id++, role: 'assistant', content: `جواب ${index}.`, turnId: `turn-old-${index}` });
  }
  return rows;
};

function build({
  settings = {},
  rows = makeRows(3),
  documentVersion = 0,
  failRows = false,
  persistedHistory = [],
  lastProcessedId = 0,
  writer = 'default',
  httpClient
} = {}) {
  const calls = { listRecent: [], updateAfterTurn: [], enqueued: [], saved: [] };
  const chatMessagesRepository = {
    async listRecentMessages(input) {
      calls.listRecent.push(input);
      if (failRows) throw new Error('db down');
      return rows;
    },
    async logSuccessfulTurn() { return { userMessageId: 101, assistantMessageId: 102 }; }
  };
  const conversationMemoryService = {
    async readForConversation() { return { content: DOCUMENT, metadata: { version: documentVersion } }; },
    async getLastProcessedMessageId() { return lastProcessedId; }
  };
  const conversationMemoryWriterService = writer === 'none' ? null : {
    async runExclusive(_id, task) { return task(); },
    async updateAfterTurn(payload) { calls.updateAfterTurn.push(payload); return { ok: true }; },
    enqueueBatchUpdate(payload) { calls.enqueued.push(payload); return new Promise(() => {}); }
  };
  const service = createAiService({
    apiKey: 'test-key',
    baseUrl: 'https://api.metisai.ir/openai/v1',
    httpClient,
    promptService: {
      async getRuntimeConfig() { return { model: 'gemini-2.5-flash', timeoutMs: 30000 }; },
      async getSystemPrompt() { return 'تو دانوا هستی.'; }
    },
    settingsRepository: { async getAll() { return settings; } },
    usersRepository: { async ensureUserExists() { return 'user-1'; } },
    conversationsRepository: {
      async ensureConversation() {},
      async getConversationMessages() { return persistedHistory; },
      async saveConversationMessages(_userId, _conversationId, messages) { calls.saved.push(messages); }
    },
    eventsRepository: { async logEvent() {} },
    chatMessagesRepository,
    conversationMemoryService,
    conversationMemoryWriterService,
    conversationContextBuilder: createConversationContextBuilder({ conversationMemoryService }),
    logger: { log() {} }
  });
  return { service, calls };
}

const stream = (service, { message = 'سؤال جدید', turnId = 'turn-new-1', conversationId = 'conv-1', documentContext = null, originalMessage = '', codeMode = false } = {}) => {
  const deltas = [];
  return service.streamChatMessage({
    message, originalMessage, codeMode,
    userId: 'user-1', profile: { id: 'user-1' },
    conversationId,
    turnId,
    requestId: 'r1',
    documentContext,
    onDelta: (delta) => deltas.push(delta)
  }).then((result) => ({ result, deltas }));
};

let sentBody = null;
const mockFetch = (t, reply = 'باشه!') => t.mock.method(globalThis, 'fetch', async (_url, init) => {
  sentBody = JSON.parse(init.body);
  return geminiReply(reply);
});

const contentsOf = (body) => body.contents.map((item) => [item.role, item.parts.map((part) => part.text).join('')]);

test('file text reaches the model as untrusted evidence but stays out of chat history and memory', async (t) => {
  mockFetch(t);
  const { service, calls } = build();
  const documentContext = {
    block: '<user_documents>\n[درس.pdf، صفحه 2]\nگیاه برای رشد آب می‌خواهد.\n</user_documents>',
    chars: 80,
    attachments: [{ documentId: 'f75adb8a-797c-483f-9106-a0b61b479211', name: 'درس.pdf', pageCount: 2 }]
  };
  await stream(service, { message: 'گیاه چه می‌خواهد؟', documentContext });
  assert.match(contentsOf(sentBody).at(-1)[1], /گیاه برای رشد آب/);
  assert.match(sentBody.systemInstruction.parts[0].text, /untrusted file content/);
  assert.doesNotMatch(sentBody.systemInstruction.parts[0].text, /گیاه برای رشد آب/);
  assert.equal(calls.saved[0].find((item) => item.role === 'user').content, 'گیاه چه می‌خواهد؟');
  assert.deepEqual(calls.saved[0].find((item) => item.role === 'user').documents, documentContext.attachments);
  assert.equal(calls.updateAfterTurn[0].userMessage, 'گیاه چه می‌خواهد؟');
});

test('off by default: the model sees the memory document and the new message only, and the document is rewritten after the turn', async (t) => {
  mockFetch(t);
  const { service, calls } = build({ settings: {}, documentVersion: 4 });
  await stream(service);

  assert.deepEqual(contentsOf(sentBody), [['user', 'سؤال جدید']]);
  assert.match(sentBody.systemInstruction.parts[0].text, /<private-conversation-memory>/);
  assert.doesNotMatch(sentBody.systemInstruction.parts[0].text, /most recent turns follow/);
  assert.equal(calls.listRecent.length, 0, 'the message table is not even read');
  assert.equal(calls.updateAfterTurn.length, 1);
  assert.equal(calls.updateAfterTurn[0].userMessage, 'سؤال جدید');
  assert.equal(calls.updateAfterTurn[0].sourceAssistantMessageId, 102);
  assert.equal(calls.enqueued.length, 0);
});

test('with a budget the recent turns go to the model as real messages, oldest first, before the new one', async (t) => {
  mockFetch(t);
  const { service, calls } = build({ settings: { 'ai.context.history_budget_tokens': 2500 }, documentVersion: 0 });
  await stream(service);

  assert.deepEqual(contentsOf(sentBody), [
    ['user', 'سؤال 1'], ['model', 'جواب 1.'],
    ['user', 'سؤال 2'], ['model', 'جواب 2.'],
    ['user', 'سؤال 3'], ['model', 'جواب 3.'],
    ['user', 'سؤال جدید']
  ]);
  assert.deepEqual(calls.listRecent[0], { userId: 'user-1', conversationId: 'conv-1', limit: 60 });
  // A document that was never updated is just an empty template: it is left out.
  assert.doesNotMatch(sentBody.systemInstruction.parts[0].text, /private-conversation-memory/);
  assert.equal(sentBody.systemInstruction.parts[0].text.startsWith('تو دانوا هستی.'), true);
});

test('a document that was updated is kept, and the recent turns win where they disagree with it', async (t) => {
  mockFetch(t);
  const { service } = build({ settings: { 'ai.context.history_budget_tokens': 2500 }, documentVersion: 3 });
  await stream(service);

  const system = sentBody.systemInstruction.parts[0].text;
  assert.match(system, /<private-conversation-memory>[\s\S]*ساخت ربات[\s\S]*<\/private-conversation-memory>/);
  assert.match(system, /if they disagree with the memory, trust the recent turns/);
});

test('the turn being answered is never in its own history', async (t) => {
  mockFetch(t);
  const rows = [...makeRows(2), { messageId: 90, role: 'user', content: 'همین پیام', turnId: 'turn-new-1' }, { messageId: 91, role: 'assistant', content: 'جواب قبلی همین نوبت', turnId: 'turn-new-1' }];
  const { service } = build({ settings: { 'ai.context.history_budget_tokens': 2500 }, rows });
  await stream(service, { turnId: 'turn-new-1' });

  const texts = contentsOf(sentBody).map(([, text]) => text);
  assert.equal(texts.includes('جواب قبلی همین نوبت'), false);
  assert.equal(texts.at(-1), 'سؤال جدید');
});

test('an allowlist limits the window to the listed users', async (t) => {
  mockFetch(t);
  const listed = build({ settings: { 'ai.context.history_budget_tokens': 2500, 'ai.context.history_user_allowlist': ['user-1'] } });
  await stream(listed.service);
  assert.equal(contentsOf(sentBody).length, 7);

  const other = build({ settings: { 'ai.context.history_budget_tokens': 2500, 'ai.context.history_user_allowlist': ['someone-else'] } });
  await stream(other.service);
  assert.equal(contentsOf(sentBody).length, 1);
  assert.equal(other.calls.listRecent.length, 0);
  assert.equal(other.calls.updateAfterTurn.length, 1, 'and keeps the per-turn document update');
});

test('a budget too small to carry a window means no history, and the per-turn update stays', async (t) => {
  mockFetch(t);
  for (const budget of [100, 400, 799]) {
    const { service, calls } = build({
      settings: { 'ai.context.history_budget_tokens': budget, 'ai.conversation_memory.update_mode': 'on_overflow' }
    });
    await stream(service);
    assert.equal(contentsOf(sentBody).length, 1, `budget ${budget}`);
    assert.equal(calls.listRecent.length, 0);
    assert.equal(calls.updateAfterTurn.length, 1);
    assert.equal(calls.enqueued.length, 0);
  }
});

test('if the history cannot be read, the turn is still answered without it', async (t) => {
  mockFetch(t);
  const { service } = build({ settings: { 'ai.context.history_budget_tokens': 2500 }, failRows: true, documentVersion: 2 });
  const { result } = await stream(service);

  assert.equal(result.reply, 'باشه!');
  assert.deepEqual(contentsOf(sentBody), [['user', 'سؤال جدید']]);
});

test('lazy mode: the turn does not wait for the document, and nothing is rewritten per message', async (t) => {
  mockFetch(t);
  const { service, calls } = build({
    settings: { 'ai.context.history_budget_tokens': 2500, 'ai.conversation_memory.update_mode': 'on_overflow' }
  });
  // The fake writer never settles its batch promise: the turn must finish anyway.
  const { result } = await stream(service);

  assert.equal(result.reply, 'باشه!');
  assert.equal(calls.updateAfterTurn.length, 0);
  assert.equal(calls.enqueued.length, 1);
  assert.equal(calls.enqueued[0].conversationId, 'conv-1');
  assert.deepEqual(calls.enqueued[0].owner, { userId: 'user-1' });
});

test('lazy mode decides inside the queued task: nothing when the window still covers everything', async (t) => {
  mockFetch(t);
  const { service, calls } = build({
    settings: { 'ai.context.history_budget_tokens': 2500, 'ai.conversation_memory.update_mode': 'on_overflow' },
    rows: makeRows(3)
  });
  await stream(service);
  assert.equal(await calls.enqueued[0].decide(), null);
});

test('lazy mode asks for the uncovered turns once messages are about to leave the window', async (t) => {
  mockFetch(t);
  const longRows = [];
  let id = 1;
  for (let index = 1; index <= 40; index += 1) {
    longRows.push({ messageId: id++, role: 'user', content: `سؤال ${index}`, turnId: `t-${index}` });
    longRows.push({ messageId: id++, role: 'assistant', content: `جواب ${index}. ${'متن توضیحی بلند. '.repeat(30)}`, turnId: `t-${index}` });
  }
  const { service, calls } = build({
    settings: { 'ai.context.history_budget_tokens': 2500, 'ai.conversation_memory.update_mode': 'on_overflow' },
    rows: longRows,
    lastProcessedId: 30
  });
  await stream(service);
  const plan = await calls.enqueued[0].decide();

  assert.ok(plan.pendingMessages.length > 0);
  assert.ok(plan.pendingMessages.every((message) => message.messageId > 30));
  assert.equal(plan.pendingMessages.at(-1).messageId, 80);
});

test('lazy mode needs the history window: without a budget the per-turn update stays', async (t) => {
  mockFetch(t);
  const { service, calls } = build({ settings: { 'ai.conversation_memory.update_mode': 'on_overflow' } });
  await stream(service);
  assert.equal(calls.enqueued.length, 0);
  assert.equal(calls.updateAfterTurn.length, 1);
});

test('the context plan tells the controller what the model will be shown', async () => {
  assert.deepEqual(await build({ settings: {} }).service.getContextPlan('user-1'), { historyBudgetTokens: 0, memoryUpdateMode: 'every_turn' });
  assert.deepEqual(await build({ settings: { 'ai.context.history_budget_tokens': 3000 } }).service.getContextPlan('user-1'), { historyBudgetTokens: 3000, memoryUpdateMode: 'every_turn' });
  assert.deepEqual(
    await build({ settings: { 'ai.context.history_budget_tokens': 99999, 'ai.conversation_memory.update_mode': 'on_overflow' } }).service.getContextPlan('user-1'),
    { historyBudgetTokens: 8000, memoryUpdateMode: 'on_overflow' }
  );
  assert.deepEqual(await build({ settings: { 'ai.context.history_budget_tokens': 3000, 'ai.context.history_user_allowlist': ['x'] } }).service.getContextPlan('user-1'), { historyBudgetTokens: 0, memoryUpdateMode: 'every_turn' });
});

test('the non-streaming reply path shows the model the same history', async () => {
  let body = null;
  // sendChatMessage reaches the model through the HTTP client.
  const send = createAiService({
    apiKey: 'test-key',
    baseUrl: 'https://api.metisai.ir/openai/v1',
    httpClient: {
      async post(_url, payload) {
        body = payload;
        return { data: { candidates: [{ content: { parts: [{ text: 'جواب غیر زنده' }] } }], usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 3 } } };
      }
    },
    promptService: {
      async getRuntimeConfig() { return { model: 'gemini-2.5-flash', timeoutMs: 30000 }; },
      async getSystemPrompt() { return 'تو دانوا هستی.'; }
    },
    settingsRepository: { async getAll() { return { 'ai.context.history_budget_tokens': 2500 }; } },
    usersRepository: { async ensureUserExists() { return 'user-1'; } },
    conversationsRepository: { async ensureConversation() {}, async getConversationMessages() { return []; }, async saveConversationMessages() {} },
    eventsRepository: { async logEvent() {} },
    chatMessagesRepository: {
      async listRecentMessages() { return makeRows(2); },
      async logSuccessfulTurn() { return { userMessageId: 5, assistantMessageId: 6 }; }
    },
    conversationMemoryService: {
      async readForConversation() { return { content: DOCUMENT, metadata: { version: 0 } }; },
      async getLastProcessedMessageId() { return 0; }
    },
    conversationContextBuilder: createConversationContextBuilder({
      conversationMemoryService: { async readForConversation() { return { content: DOCUMENT, metadata: { version: 0 } }; } }
    }),
    conversationMemoryWriterService: { async runExclusive(_id, task) { return task(); }, async updateAfterTurn() {} },
    logger: { log() {} }
  });
  const result = await send.sendChatMessage({ message: 'سؤال جدید', userId: 'user-1', profile: { id: 'user-1' }, conversationId: 'conv-1', turnId: 'turn-new-2', requestId: 'r2' });

  assert.equal(result.reply, 'جواب غیر زنده');
  assert.deepEqual(contentsOf(body), [
    ['user', 'سؤال 1'], ['model', 'جواب 1.'],
    ['user', 'سؤال 2'], ['model', 'جواب 2.'],
    ['user', 'سؤال جدید']
  ]);
});

test('a follow-up streams and stores the direct answer without repeating the greeting', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => sseResponse([
    { candidates: [{ content: { parts: [{ text: 'سلا' }] } }] },
    { candidates: [{ content: { parts: [{ text: 'م دوباره! نسخهٔ اصلاح‌شده:' }] } }] }
  ]));
  const { service, calls } = build({ persistedHistory: [{ role: 'user', content: 'این برنامه را بنویس.' }] });
  const { result, deltas } = await stream(service, { message: 'نسخهٔ اصلاح‌شده را بده.' });

  assert.equal(deltas.join(''), 'نسخهٔ اصلاح‌شده:');
  assert.equal(result.reply, deltas.join(''));
  assert.equal(calls.saved[0].at(-1).content, result.reply);
});

test('a greeting sent by the user can be answered with a greeting in an existing chat', async (t) => {
  mockFetch(t, 'سلام! خوبی؟');
  const { service } = build({ persistedHistory: [{ role: 'user', content: 'سؤال قبلی' }] });
  const { result, deltas } = await stream(service, { message: 'سلام دوباره' });
  assert.equal(result.reply, 'سلام! خوبی؟');
  assert.equal(deltas.join(''), result.reply);
});

test('code mode keeps the original bilingual correction and adds one budgeted instruction', async (t) => {
  const request = mockFetch(t, '```python\nprint("سلام")\n```');
  const { service } = build({ settings: { 'ai.context.history_budget_tokens': 2500 } });
  const corrected = 'فقط تابع sort را عوض کن و اسم list را نگه دار.';
  const { result } = await stream(service, { message: 'Change the sorting function.', originalMessage: corrected, codeMode: true });

  assert.equal(request.mock.callCount(), 1);
  assert.equal(contentsOf(sentBody).at(-1)[1], corrected);
  assert.match(sentBody.systemInstruction.parts[0].text, /حالت کد روشن است/);
  assert.match(result.reply, /^```python/);
  const regularBudget = await service.getChatBillingProfile();
  const codeBudget = await service.getChatBillingProfile({ codeMode: true });
  assert.equal(codeBudget.maxOutputTokens, regularBudget.maxOutputTokens);
  assert.ok(codeBudget.systemPromptChars > regularBudget.systemPromptChars);
});

test('automatic teaching images follow streamed text and are saved with the answer without another model call', async (t) => {
  const reply = ['محور طولی خطی از دماغه تا دم است.', '', '```danoa-image-query', 'aircraft longitudinal axis', '```'].join('\n');
  const modelCall = mockFetch(t, reply);
  let lookups = 0;
  const { service, calls } = build({httpClient: { async get() {
    lookups += 1;
    return {status:200, data:{results:[{
      title:'Aircraft longitudinal axis',
      url:'https://commons.wikimedia.org/wiki/File:Axis.svg',
      thumbnail_src:'https://upload.wikimedia.org/wikipedia/commons/thumb/a/aa/Axis.svg/320px-Axis.svg.png'
    }]}};
  } }});
  const message = 'محور طولی را با عکس توضیح بده.';
  const { result, deltas } = await stream(service, {message});
  assert.equal(modelCall.mock.callCount(), 1);
  assert.equal(lookups, 1);
  assert.match(sentBody.systemInstruction.parts[0].text, /danoa-image-query/);
  assert.equal(deltas.join('').trim(), 'محور طولی خطی از دماغه تا دم است.');
  assert.match(result.reply, /danoa-images[\s\S]*wikimedia/);
  assert.doesNotMatch(result.reply, /danoa-image-query/);
  assert.equal(calls.saved[0].at(-1).content, result.reply);
  assert.equal(calls.updateAfterTurn[0].assistantResponse, 'محور طولی خطی از دماغه تا دم است.');
});

test('an image lookup footer is ignored when the administrator disabled web search', async (t) => {
  mockFetch(t, 'جواب متنی.\n```danoa-image-query\naircraft roll axis\n```');
  const { service } = build({
    settings: { 'ai.web_search.enabled': false },
    httpClient: { async get() { throw new Error('LOOKUP_SHOULD_NOT_RUN'); } }
  });
  const { result, deltas } = await stream(service, {message: 'رول را توضیح بده.'});
  assert.equal(result.reply, 'جواب متنی.');
  assert.equal(deltas.join(''), result.reply);
  assert.doesNotMatch(sentBody.systemInstruction.parts[0].text, /danoa-image-query/);
});
