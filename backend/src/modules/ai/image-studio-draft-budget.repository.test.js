'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createImageStudioDraftBudgetRepository } = require('./image-studio-draft-budget.repository');

function transactionStore() {
  let state = { operations: new Map(), counters: new Map() };
  let tail = Promise.resolve();
  let injectFailure = null;
  const locks = [];
  const query = async (sql, params = []) => {
    const normalized = sql.replace(/\s+/g, ' ').trim();
    if (injectFailure?.(normalized, params)) { injectFailure = null; throw new Error('simulated counter write failure'); }
    if (normalized.startsWith('INSERT IGNORE INTO app_image_draft_budget_daily')) {
      const key = `${params[0]}:${params[1]}`;
      if (!state.counters.has(key)) state.counters.set(key, { budget_date: params[0], scope_key: params[1], request_count: 0, reserved_tokens: 0, used_tokens: 0 });
      return [{ affectedRows: 1 }];
    }
    if (normalized.startsWith('SELECT * FROM app_image_draft_budget_daily')) {
      assert.match(normalized, /FOR UPDATE$/);
      locks.push(params[1]);
      return [[{ ...state.counters.get(`${params[0]}:${params[1]}`) }]];
    }
    if (normalized.startsWith('SELECT user_id,budget_date FROM app_image_draft_operations')) {
      const row = state.operations.get(params[0]); return [row ? [{ user_id: row.user_id, budget_date: row.budget_date }] : []];
    }
    if (normalized.startsWith('SELECT operation_hash FROM app_image_draft_operations')) {
      return [[...state.operations.values()].filter((row) => row.status === 'pending' && row.expired).map((row) => ({ operation_hash: row.operation_hash }))];
    }
    if (normalized.startsWith('SELECT * FROM app_image_draft_operations WHERE operation_hash')) {
      assert.match(normalized, /FOR UPDATE$/);
      const row = state.operations.get(params[0]); return [row ? [{ ...row }] : []];
    }
    if (normalized.startsWith('SELECT * FROM app_image_draft_operations WHERE user_id')) {
      return [[...state.operations.values()].filter((row) => row.user_id === params[0] && row.payload_hash === params[1] && ['succeeded', 'cached', 'pending'].includes(row.status)).slice(0, 1)];
    }
    if (normalized.startsWith('INSERT INTO app_image_draft_operations')) {
      const cached = normalized.includes("'cached',0,0");
      state.operations.set(params[0], { operation_hash: params[0], user_id: params[1], conversation_id: params[2], payload_hash: params[3], budget_date: params[4],
        status: cached ? 'cached' : 'pending', token_ceiling: cached ? 0 : params[5], accounted_tokens: 0,
        reply: cached ? params[5] : null, model: params[6] || null, token_usage: cached ? params[7] : null });
      return [{ affectedRows: 1 }];
    }
    if (normalized.startsWith('UPDATE app_image_draft_budget_daily SET request_count')) {
      const row = state.counters.get(`${params[1]}:${params[2]}`); row.request_count += 1; row.reserved_tokens += params[0];
      return [{ affectedRows: 1 }];
    }
    if (normalized.startsWith('UPDATE app_image_draft_budget_daily SET reserved_tokens')) {
      const row = state.counters.get(`${params[2]}:${params[3]}`);
      if (row.reserved_tokens < params[4]) return [{ affectedRows: 0 }];
      row.reserved_tokens -= params[0]; row.used_tokens += params[1]; return [{ affectedRows: 1 }];
    }
    if (normalized.startsWith('UPDATE app_image_draft_operations SET status')) {
      const row = state.operations.get(params[7]);
      if (row.status !== 'pending') return [{ affectedRows: 0 }];
      Object.assign(row, { status: params[0], accounted_tokens: params[1], reply: params[2], model: params[3], token_usage: params[4], accounting_basis: params[5], error_code: params[6] });
      return [{ affectedRows: 1 }];
    }
    throw new Error(`Unexpected budget SQL: ${normalized}`);
  };
  const db = {
    query,
    async getConnection() {
      const previous = tail;
      let unlock;
      tail = new Promise((resolve) => { unlock = resolve; });
      await previous;
      let snapshot;
      return {
        beginTransaction: async () => { snapshot = structuredClone(state); },
        query,
        commit: async () => {},
        rollback: async () => { state = snapshot; },
        release: () => unlock()
      };
    }
  };
  return { repository: createImageStudioDraftBudgetRepository(db), state: () => state, locks,
    failOnce: (predicate) => { injectFailure = predicate; } };
}
const admission = (operationHash, payloadHash = operationHash, userId = 'owner') => ({ operationHash, payloadHash, userId,
  conversationId: 'conversation', date: '2026-10-28', tokenCeiling: 1000, cacheSeconds: 3600, leaseSeconds: 90,
  limits: { userRequests: 1, globalRequests: 2, userTokens: 2000, globalTokens: 4000 } });

test('concurrent admissions cannot overspend a daily user budget and lock global before user', async () => {
  const fixture = transactionStore();
  const results = await Promise.all([fixture.repository.claim(admission('one')), fixture.repository.claim(admission('two'))]);
  assert.deepEqual(results.map((result) => result.status).sort(), ['admitted', 'user_limit']);
  assert.deepEqual(fixture.locks, ['global', 'user:owner', 'global', 'user:owner']);
  assert.equal(fixture.state().operations.size, 1);
  assert.equal(fixture.state().counters.get('2026-10-28:global').request_count, 1);
  assert.equal(fixture.state().counters.get('2026-10-28:global').reserved_tokens, 1000);
});

test('settlement is idempotent and cache replay consumes no second budget reservation', async () => {
  const fixture = transactionStore();
  await fixture.repository.claim(admission('one'));
  const settlement = { operationHash: 'one', status: 'succeeded', result: { reply: '{"prompt":"robot"}', model: 'test-model', tokenUsage: { total_tokens: 42 } }, actualTokens: 42 };
  assert.equal((await fixture.repository.finish(settlement)).changed, true);
  assert.equal((await fixture.repository.finish(settlement)).changed, false);
  const replay = await fixture.repository.claim(admission('two', 'one'));
  assert.equal(replay.status, 'cached');
  assert.equal(replay.result.model, 'test-model');
  const counter = fixture.state().counters.get('2026-10-28:global');
  assert.deepEqual({ requests: counter.request_count, reserved: counter.reserved_tokens, used: counter.used_tokens }, { requests: 1, reserved: 0, used: 42 });
  assert.equal(fixture.state().operations.get('two').accounted_tokens, 0);
  assert.equal((await fixture.repository.claim(admission('two', 'different context'))).status, 'conflict');
});

test('a failed transactional write rolls back the admission and both counters', async () => {
  const fixture = transactionStore();
  fixture.failOnce((sql, params) => sql.startsWith('UPDATE app_image_draft_budget_daily SET request_count') && params[2] === 'user:owner');
  await assert.rejects(fixture.repository.claim(admission('one')), /simulated counter write failure/);
  assert.equal(fixture.state().operations.size, 0);
  assert.equal(fixture.state().counters.size, 0);
  assert.equal((await fixture.repository.claim(admission('one'))).status, 'admitted');
});

test('an interrupted provider attempt is accounted conservatively and cannot execute again', async () => {
  const fixture = transactionStore();
  await fixture.repository.claim(admission('one'));
  fixture.state().operations.get('one').expired = true;
  assert.equal(await fixture.repository.recoverExpired(), 1);
  const operation = fixture.state().operations.get('one');
  assert.equal(operation.status, 'unknown');
  assert.equal(operation.accounting_basis, 'conservative_unknown');
  assert.equal(operation.accounted_tokens, 1000);
  assert.equal(fixture.state().counters.get('2026-10-28:global').reserved_tokens, 0);
  assert.equal((await fixture.repository.claim(admission('one'))).status, 'unknown');
});
