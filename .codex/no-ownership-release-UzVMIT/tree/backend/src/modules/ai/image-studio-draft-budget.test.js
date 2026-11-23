'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createImageStudioDraftBudgetService } = require('./image-studio-draft-budget.service');
const { createAiService } = require('./ai.service');

// Atomic in-memory port: exercises budget orchestration without modifying a
// live wallet/database or making a real provider request.
function store() {
  const operations = new Map();
  const counters = new Map();
  const counter = (date, scope) => {
    const key = `${date}:${scope}`;
    if (!counters.has(key)) counters.set(key, { requests: 0, reserved: 0, used: 0 });
    return counters.get(key);
  };
  return {
    operations, counters,
    recoverExpired: async () => 0,
    claim: async (input) => {
      const existing = operations.get(input.operationHash);
      if (existing) {
        if (existing.payloadHash !== input.payloadHash) return { status: 'conflict' };
        return existing.status === 'succeeded' ? { status: 'cached', result: existing.result } : { status: existing.status };
      }
      const cached = [...operations.values()].find((operation) => operation.userId === input.userId && operation.payloadHash === input.payloadHash && ['pending', 'succeeded'].includes(operation.status));
      if (cached) return cached.status === 'pending' ? { status: 'pending' } : { status: 'cached', result: cached.result };
      const global = counter(input.date, 'global');
      const user = counter(input.date, input.userId);
      for (const [value, requests, tokens, reason] of [
        [global, input.limits.globalRequests, input.limits.globalTokens, 'global_limit'],
        [user, input.limits.userRequests, input.limits.userTokens, 'user_limit']
      ]) if (value.requests >= requests || value.used + value.reserved + input.tokenCeiling > tokens) return { status: reason };
      for (const value of [global, user]) { value.requests += 1; value.reserved += input.tokenCeiling; }
      operations.set(input.operationHash, { ...input, status: 'pending' });
      return { status: 'admitted' };
    },
    finish: async (input) => {
      const operation = operations.get(input.operationHash);
      if (operation.status !== 'pending') return { changed: false };
      const tokens = input.actualTokens ?? operation.tokenCeiling;
      for (const value of [counter(operation.date, 'global'), counter(operation.date, operation.userId)]) { value.reserved -= operation.tokenCeiling; value.used += tokens; }
      Object.assign(operation, { ...input, accountedTokens: tokens, status: input.status });
      return { changed: true };
    }
  };
}
const input = (id = 'operation-1', userId = 'owner', topic = 'robot') => ({ userId, conversationId: 'conversation', operationId: id,
  messages: [{ role: 'system', content: 'prepare a draft' }, { role: 'user', content: topic }],
  modelSnapshot: { model: 'test-model', temperature: 0.2 } });
const success = { reply: '{"prompt":"a robot circuit"}', model: 'test-model', tokenUsage: { total_tokens: 32 } };

test('successful free preparation records usage/model, releases its ceiling, and never touches a user wallet', async () => {
  const repository = store();
  const service = createImageStudioDraftBudgetService({ repository, env: {} });
  let calls = 0;
  const result = await service.run({ ...input(), call: async (limits) => {
    calls += 1;
    assert.equal(limits.allowFallback, false);
    assert.equal(limits.maxOutputTokens, 1536);
    assert.equal(limits.timeoutMs, 20000);
    return success;
  } });
  assert.equal(result.reply, success.reply);
  assert.equal(calls, 1);
  const operation = [...repository.operations.values()][0];
  assert.equal(operation.result.model, 'test-model');
  assert.equal(operation.accountedTokens, 32);
  assert.equal([...repository.counters.values()][0].reserved, 0);
  assert.equal([...repository.counters.values()][0].used, 32);
});

test('user and global caps reject before provider execution and daily limits roll over in UTC', async () => {
  for (const scope of ['USER', 'GLOBAL']) {
    const repository = store();
    let now = new Date('2026-10-28T23:59:00Z');
    const service = createImageStudioDraftBudgetService({ repository, env: { [`IMAGE_DRAFT_${scope}_DAILY_REQUESTS`]: '1' }, now: () => now });
    let calls = 0;
    const call = async () => { calls += 1; return success; };
    await service.run({ ...input(), call });
    await assert.rejects(service.run({ ...input('operation-2', scope === 'USER' ? 'owner' : 'another-user', 'castle'), call }),
      (error) => error.reason === `${scope.toLowerCase()}_limit`);
    assert.equal(calls, 1);
    now = new Date('2026-10-29T00:00:01Z');
    await service.run({ ...input('operation-3', 'owner', 'new day'), call });
    assert.equal(calls, 2);
  }
});

test('concurrent identical operations share one provider execution and replay the persisted result', async () => {
  const repository = store();
  const service = createImageStudioDraftBudgetService({ repository, env: {} });
  let release;
  let started;
  const active = new Promise((resolve) => { started = resolve; });
  let calls = 0;
  const call = async () => { calls += 1; started(); await new Promise((resolve) => { release = resolve; }); return success; };
  const first = service.run({ ...input(), call });
  await active;
  await assert.rejects(service.run({ ...input(), call }), (error) => error.reason === 'pending');
  await assert.rejects(service.run({ ...input('different-id-same-context'), call }), (error) => error.reason === 'pending');
  release();
  await first;
  assert.equal((await service.run({ ...input(), call })).cached, true);
  assert.equal((await service.run({ ...input('new-id-same-context'), call })).cached, true);
  assert.equal(calls, 1);
});

test('changed context, model, or user never reuses a different draft', async () => {
  const repository = store();
  const service = createImageStudioDraftBudgetService({ repository, env: {} });
  let calls = 0;
  const call = async () => { calls += 1; return success; };
  await service.run({ ...input(), call });
  await assert.rejects(service.run({ ...input('operation-1', 'owner', 'a castle'), call }), (error) => error.reason === 'conflict');
  await service.run({ ...input('operation-2', 'owner', 'a castle'), call });
  await service.run({ ...input('operation-3'), modelSnapshot: { model: 'new-model' }, call });
  await service.run({ ...input('operation-1', 'different-user'), call });
  assert.equal(calls, 4);
});

test('unknown provider failures consume an attempt and conservative cost, without a free retry or stuck reservation', async () => {
  const repository = store();
  const service = createImageStudioDraftBudgetService({ repository, env: {} });
  let calls = 0;
  const call = async () => { calls += 1; throw Object.assign(new Error('timeout after acceptance'), { code: 'UPSTREAM_TIMEOUT' }); };
  await assert.rejects(service.run({ ...input(), call }), (error) => error.reason === 'provider_failure');
  const operation = [...repository.operations.values()][0];
  assert.equal(operation.status, 'failed');
  assert.equal(operation.accountedTokens, operation.tokenCeiling);
  assert.equal([...repository.counters.values()][0].reserved, 0);
  await assert.rejects(service.run({ ...input(), call }), (error) => error.reason === 'failed');
  assert.equal(calls, 1);
});

test('invalid provider output is accounted but not cached as a successful result', async () => {
  const repository = store();
  const service = createImageStudioDraftBudgetService({ repository, env: {} });
  const call = async () => success;
  await assert.rejects(service.run({ ...input(), call, validate: () => { throw new Error('bad JSON'); } }), (error) => error.reason === 'invalid_reply');
  assert.equal([...repository.operations.values()][0].status, 'failed');
  assert.equal([...repository.operations.values()][0].accountedTokens, 32);
});

test('token caps, missing persistent storage, and oversized context fail closed before any provider call', async () => {
  let calls = 0;
  const call = async () => { calls += 1; return success; };
  for (const service of [
    createImageStudioDraftBudgetService({ repository: null, env: {} }),
    createImageStudioDraftBudgetService({ repository: store(), env: { IMAGE_DRAFT_USER_DAILY_TOKENS: '1' } }),
    createImageStudioDraftBudgetService({ repository: store(), env: { IMAGE_DRAFT_GLOBAL_DAILY_TOKENS: '1' } })
  ]) await assert.rejects(service.run({ ...input(), call }));
  const service = createImageStudioDraftBudgetService({ repository: store(), env: {} });
  await assert.rejects(service.run({ ...input('op', 'owner', 'a'.repeat(50000)), call }), (error) => error.reason === 'input_limit');
  assert.equal(calls, 0);
});

test('a bounded draft call never falls back to a second provider request after an ambiguous SDK timeout', async () => {
  let sdkCalls = 0;
  let fallbackCalls = 0;
  const service = createAiService({ apiKey: 'test', baseUrl: 'https://example.test/v1',
    promptService: { getRuntimeConfig: async () => ({ model: 'test-model', timeoutMs: 20000 }) },
    logger: { log() {} },
    openaiClient: { chat: { completions: { create: async (payload, options) => {
      sdkCalls += 1;
      assert.equal(payload.max_tokens, 1536);
      assert.equal(options.timeout, 20000);
      assert.equal(options.maxRetries, 0);
      throw Object.assign(new Error('ambiguous timeout'), { code: 'UPSTREAM_TIMEOUT' });
    } } } },
    httpClient: { post: async () => { fallbackCalls += 1; throw new Error('must not retry'); } }
  });
  await assert.rejects(service.callOpenAI(input().messages, { allowFallback: false, maxOutputTokens: 1536, timeoutMs: 20000 }), { code: 'UPSTREAM_TIMEOUT' });
  assert.equal(sdkCalls, 1);
  assert.equal(fallbackCalls, 0);
});

test('Gemini draft calls carry the output limit and preserve the provider usage snapshot', async () => {
  let calls = 0;
  const service = createAiService({ apiKey: 'test', baseUrl: 'https://example.test/v1',
    promptService: { getRuntimeConfig: async () => ({ model: 'gemini-test', timeoutMs: 20000 }) },
    logger: { log() {} }, openaiClient: {},
    httpClient: { post: async (_url, payload, options) => {
      calls += 1;
      assert.equal(payload.generationConfig.maxOutputTokens, 1536);
      assert.equal(payload.generationConfig.responseMimeType, 'application/json');
      assert.equal(options.timeout, 20000);
      return { data: { candidates: [{ content: { parts: [{ text: '{"prompt":"robot"}' }] } }], usageMetadata: { totalTokenCount: 40 } } };
    } }
  });
  const result = await service.callOpenAI(input().messages, { allowFallback: false, maxOutputTokens: 1536, timeoutMs: 20000, responseFormat: 'json_object' });
  assert.equal(result.tokenUsage.totalTokenCount, 40);
  assert.equal(calls, 1);
  assert.deepEqual(await service.getChatModelSnapshot(), { model: 'gemini-test', temperature: 0.6, engine: 'metis-gemini' });
});
