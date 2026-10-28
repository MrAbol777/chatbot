const test = require('node:test');
const assert = require('node:assert/strict');
const { ChatTurnRepository } = require('./ChatTurnRepository');

test('setNoaReservation links a turn to its immutable Noa reservation', async () => {
  let queryArgs = null;
  const db = {
    init: async () => undefined,
    query: async (sql, args) => {
      assert.match(sql, /noa_reservation_id = \?/);
      queryArgs = args;
      return [{ affectedRows: 1 }];
    }
  };
  const repository = new ChatTurnRepository(db);
  assert.equal(await repository.setNoaReservation('turn-12345678', 'reservation-1'), true);
  assert.equal(queryArgs[0], 'reservation-1');
  assert.equal(queryArgs[2], 'turn-12345678');
});

test('claimTurnForExecution only claims terminal retryable turns', async () => {
  const db = {
    init: async () => undefined,
    query: async (sql) => {
      assert.match(sql, /status IN \('failed', 'cancelled'\)/);
      return [{ affectedRows: 1 }];
    }
  };
  const repository = new ChatTurnRepository(db);
  assert.equal(await repository.claimTurnForExecution('turn-12345678'), true);
});

test('setIntent persists the final post-routing intent on the claimed turn', async () => {
  let queryArgs = null;
  const db = {
    query: async (sql, args) => {
      assert.match(sql, /SET intent = \?/);
      queryArgs = args;
      return [{ affectedRows: 1 }];
    }
  };
  const repository = new ChatTurnRepository(db);
  assert.equal(await repository.setIntent('turn-12345678', 'image_understanding'), true);
  assert.equal(queryArgs[0], 'image_understanding');
  assert.equal(queryArgs[2], 'turn-12345678');
});

test('withExecutionLease commits final persistence only under the active owned turn lock', async () => {
  const calls = [];
  const connection = {
    beginTransaction: async () => calls.push('begin'),
    commit: async () => calls.push('commit'), rollback: async () => calls.push('rollback'), release: () => calls.push('release'),
    query: async (sql, args) => {
      assert.match(sql, /FOR UPDATE/);
      assert.match(sql, /execution_lease_until > CURRENT_TIMESTAMP/);
      assert.deepEqual(args, ['turn-12345678']);
      calls.push('lock');
      return [[{ status: 'streaming', execution_owner: 'owned-lease', execution_is_live: 1 }]];
    }
  };
  const repository = new ChatTurnRepository({ getConnection: async () => connection });
  const result = await repository.withExecutionLease('turn-12345678', 'owned-lease', async (actual) => {
    assert.equal(actual, connection);
    calls.push('persist');
    return { saved: true };
  });
  assert.deepEqual(result, { saved: true });
  assert.deepEqual(calls, ['begin', 'lock', 'persist', 'lock', 'commit', 'release']);
});

test('withExecutionLease rejects missing, expired, recovered, or differently-owned turns before persistence', async () => {
  for (const turn of [undefined,
    { status: 'streaming', execution_owner: 'other', execution_is_live: 1 },
    { status: 'streaming', execution_owner: 'owned-lease', execution_is_live: 0 },
    { status: 'needs_review', execution_owner: 'owned-lease', execution_is_live: 1 },
    { status: 'completed', execution_owner: 'owned-lease', execution_is_live: 1 }]) {
    const calls = [];
    const connection = { beginTransaction: async () => {}, query: async () => [turn ? [turn] : []],
      commit: async () => calls.push('commit'), rollback: async () => calls.push('rollback'), release: () => calls.push('release') };
    const repository = new ChatTurnRepository({ getConnection: async () => connection });
    await assert.rejects(repository.withExecutionLease('turn-12345678', 'owned-lease', async () => calls.push('persist')), { code: 'CHAT_EXECUTION_LEASE_LOST' });
    assert.deepEqual(calls, ['rollback', 'release']);
  }
});

test('withExecutionLease rolls back if the callback fails or its lease expires before commit', async () => {
  for (const callbackFails of [true, false]) {
    const calls = [];
    let checks = 0;
    const connection = { beginTransaction: async () => {},
      query: async () => [[{ status: 'streaming', execution_owner: 'owned-lease', execution_is_live: ++checks === 1 ? 1 : 0 }]],
      commit: async () => calls.push('commit'), rollback: async () => calls.push('rollback'), release: () => calls.push('release') };
    const repository = new ChatTurnRepository({ getConnection: async () => connection });
    await assert.rejects(repository.withExecutionLease('turn-12345678', 'owned-lease', async () => {
      calls.push('persist');
      if (callbackFails) throw new Error('persistence failed');
    }), callbackFails ? /persistence failed/ : { code: 'CHAT_EXECUTION_LEASE_LOST' });
    assert.deepEqual(calls, ['persist', 'rollback', 'release']);
  }
});
