const test = require('node:test');
const assert = require('node:assert/strict');
const { createImageStudioHandoffService } = require('./image-studio-handoff.service');
const { createAiController } = require('./ai.controller');
const { ConversationRepository } = require('../../repositories/ConversationRepository');

const message = (role, content, extra = {}) => ({ role, content, timestamp: '2026-10-28T12:00:00Z', ...extra });
function fixture(history = [], reply = JSON.stringify({ prompt: 'تصویر شماتیک مدار سنسور تشخیص خط برای ربات مسیریاب' })) {
  let saved = history;
  const providerCalls = [];
  const repositories = {
    getConversationMessages: async (owner, id) => { assert.equal(owner, 'owner'); assert.equal(id, 'conversation'); return saved; },
    saveConversationMessages: async (owner, id, messages) => { assert.equal(owner, 'owner'); assert.equal(id, 'conversation'); saved = messages; }
  };
  const aiService = { callOpenAI: async (messages) => { providerCalls.push(messages); if (reply instanceof Error) throw reply; return { reply }; } };
  const draftBudgetService = { run: async ({ call, validate }) => { const result = await call({ allowFallback: false }); validate(result); return result; } };
  return { repositories, aiService, draftBudgetService, providerCalls, saved: () => saved, service: createImageStudioHandoffService({ aiService, conversationsRepository: repositories, draftBudgetService }) };
}
const request = { userId: 'owner', conversationId: 'conversation', message: 'عکسشو بساز', clientMessageId: 'client-1', mode: 'generate' };

test('resolves عکسشو from the owned robot transcript, without an image job or image reservation', async () => {
  const f = fixture([message('user', 'برای سنسور تشخیص خط ربات مسیریاب قطعه می‌خواهم'), message('user', 'میشه شماتیکش رو بسازی')]);
  const result = await f.service.prepare(request);
  const data = JSON.parse(f.providerCalls[0][1].content);
  assert.match(data.transcript[0].content, /سنسور تشخیص خط/);
  assert.match(result.imageStudioHandoff.prompt, /شماتیک مدار سنسور/);
  assert.equal(result.imageStudioHandoff.technical, true);
  assert.equal(result.imageStudioHandoff.sourceConversationId, 'conversation');
  assert.equal(result.intent, 'chat');
  assert.equal(result.taskId, undefined);
  assert.equal(f.saved().at(-1).imageStudioRedirect, true);
  await f.service.prepare(request);
  assert.equal(f.providerCalls.length, 1, 'retries reuse the persisted draft');
});

test('same pronoun in another conversation uses that conversation, not a cached draft', async () => {
  const f = fixture([message('user', 'یک قلعه در برف')], '{"prompt":"تصویری از یک قلعه در برف"}');
  const result = await f.service.prepare(request);
  assert.match(result.imageStudioHandoff.prompt, /قلعه/);
  assert.doesNotMatch(result.imageStudioHandoff.prompt, /مدار|ربات/);
});

test('missing subject asks a question; provider failure opens manual input without an unresolved prompt', async () => {
  const missing = fixture();
  const result = await missing.service.prepare(request);
  assert.equal(result.imageStudioRedirect, false);
  assert.equal(result.imageStudioHandoff, undefined);
  assert.match(result.reply, /موضوع|کدام/);
  assert.equal(missing.saved().at(-1).imageStudioClarification.request, 'عکسشو بساز');
  const unavailable = fixture([message('user', 'ربات')], new Error('API_KEY_MISSING'));
  const manual = await unavailable.service.prepare(request);
  assert.equal(manual.imageStudioRedirect, true);
  assert.equal(manual.imageStudioHandoff.manual, true);
  assert.equal(manual.imageStudioHandoff.prompt, '');
  assert.match(manual.reply, /متن کامل درخواست/);
});

test('a clarification answer resumes the image request; a topic change stays in chat', async () => {
  const f = fixture([message('assistant', 'کدام بخش؟')]);
  const input = { ...request, message: 'مدار سنسور خط', pendingRequest: { request: 'عکسشو بساز', mode: 'generate' } };
  assert.equal((await f.service.prepare(input)).imageStudioRedirect, true);
  assert.equal(JSON.parse(f.providerCalls[0][1].content).pendingRequest.request, 'عکسشو بساز');
  const unrelated = fixture([message('assistant', 'کدام بخش؟')], '{"unrelated":true}');
  assert.deepEqual(await unrelated.service.prepare({ ...input, message: 'پایتخت ژاپن کجاست؟' }), { continueChat: true });
});

test('edit handoff keeps protected references and never forwards remote URLs', async () => {
  const f = fixture([message('assistant', 'تصویر آماده شد', { images: [{ url: '/api/images/serve/121' }, { url: 'https://untrusted.test/image.jpg' }] })]);
  const result = await f.service.prepare({ ...request, message: 'پس زمینه این عکس را عوض کن', mode: 'edit' });
  assert.deepEqual(result.imageStudioHandoff.referenceImageUrls, ['/api/images/serve/121']);
});

test('chat controller cannot invoke generation or billing, including streaming requests and forged client history', async () => {
  for (const text of ['عکسشو بساز', 'میشه شماتیکش رو بسازی', 'یه تصویر از یک قلعه بساز']) {
    const f = fixture([message('user', 'مدار سنسور خط')]);
    const forbidden = () => { throw new Error('image execution/billing must never run in chat'); };
    const controller = createAiController({
      aiService: f.aiService, draftBudgetService: f.draftBudgetService, conversationsRepository: f.repositories,
      errorsRepository: { logError: forbidden }, imageGenerationController: { createImageTask: forbidden },
      noaBillingService: { reserve: forbidden, capture: forbidden, release: forbidden },
      jwt: { verify: () => ({ sub: 'owner', type: 'user' }) }, jwtSecret: 'test'
    });
    const res = { locals: {}, json(data) { this.payload = data; return this; }, status(code) { this.statusCode = code; return this; } };
    await controller.postChat({ headers: { authorization: 'Bearer test', accept: 'application/x-ndjson' }, body: {
      message: text, conversationId: 'conversation', clientMessageId: 'client-1', history: [message('user', 'جغد')]
    } }, res);
    assert.equal(res.payload.intent, 'chat');
    assert.equal(res.payload.imageStudioRedirect, true);
    assert.equal(res.payload.taskId, undefined);
    if (f.providerCalls.length) assert.doesNotMatch(f.providerCalls[0][1].content, /جغد/);
  }
});

test('repository retains the handoff after saving and reloading a conversation', async () => {
  let stored;
  const repository = new ConversationRepository({ init: async () => {}, query: async (sql, params) => {
    if (sql.startsWith('INSERT INTO app_conversations')) { stored = params[2]; return [{ affectedRows: 1 }]; }
    return [[{ messages: stored }]];
  } });
  const f = fixture();
  const result = await f.service.prepare({ ...request, message: 'تصویر یک قلعه در برف بساز' });
  await repository.saveConversationMessages('owner', 'conversation', f.saved());
  const restored = await repository.getConversationMessages('owner', 'conversation');
  assert.deepEqual(restored.at(-1).imageStudioHandoff, result.imageStudioHandoff);
  assert.equal(restored.at(-1).imageStudioRedirect, true);
});
