const test = require('node:test');
const assert = require('node:assert/strict');
const { planRecovery, reconcileStaleChatOperations } = require('../chat-execution-recovery.service');
const { ensureChatExecutionRecoverySchema } = require('../chat-execution-recovery.schema');
const { ChatTurnRepository } = require('../../../repositories/ChatTurnRepository');
const { parseArguments } = require('../../../../scripts/recover-stale-chat');

function fixture({ reservationStatus = 'captured', hasProof = true, stale = true, differentOwner = false, failUpdate = false } = {}) {
  let state = {
    turn: { turn_id: 'turn-1', user_id: 'owner', conversation_id: 'conversation', status: 'streaming',
      noa_reservation_id: 'reservation', execution_owner: 'dead-process', execution_started_at: '2026-10-28 12:00:00', recovery_is_stale: stale ? 1 : 0 },
    wallet: { wallet_id: '1', user_id: differentOwner ? 'someone-else' : 'owner' },
    reservation: reservationStatus ? { reservation_id: 'reservation', wallet_id: '1', user_id: 'owner', status: reservationStatus } : null,
    attempts: [{ attempt_id: 'attempt-1', status: 'streaming' }], events: [],
    proof: hasProof ? { message_id: 12, content: 'پاسخ نهایی معتبر', model: 'test-model', token_usage: '{"totalTokens":42}', created_at: '2026-10-28 12:00:30' } : null
  };
  let original;
  const statements = [], settlements = [];
  const connection = {
    beginTransaction: async () => { original = structuredClone(state); },
    commit: async () => { original = null; }, rollback: async () => { if (original) state = original; original = null; }, release() {},
    query: async (sql, params = []) => {
      statements.push(sql);
      if (sql === 'START TRANSACTION READ ONLY') { original = structuredClone(state); return [[]]; }
      if (sql.startsWith('SELECT turn_id, noa_reservation_id')) return [[{ turn_id: 'turn-1', noa_reservation_id: state.turn.noa_reservation_id }]];
      if (sql.startsWith('SELECT wallet_id FROM app_noa_reservations')) return [state.reservation ? [{ wallet_id: '1' }] : []];
      if (sql.includes('FROM app_noa_wallets')) return [[structuredClone(state.wallet)]];
      if (sql.includes('FROM app_chat_turns WHERE turn_id')) return [[structuredClone(state.turn)]];
      if (sql.startsWith('SELECT * FROM app_noa_reservations')) return [state.reservation ? [structuredClone(state.reservation)] : []];
      if (sql.includes('FROM app_chat_messages')) {
        assert.match(sql, /message\.user_id = turn\.user_id/);
        assert.match(sql, /message\.conversation_id = turn\.conversation_id/);
        assert.match(sql, /message\.error_code IS NULL/);
        assert.match(sql, /message\.created_at >= COALESCE\(turn\.execution_started_at, reservation\.created_at/);
        assert.match(sql, /message\.created_at >= reservation\.created_at/);
        return [state.proof ? [structuredClone(state.proof)] : []];
      }
      if (sql.startsWith('UPDATE app_chat_turns SET status')) {
        if (failUpdate) return [{ affectedRows: 0 }];
        state.turn.status = params[0]; state.turn.execution_owner = null; state.turn.execution_lease_until = null;
        if (params[0] === 'completed') state.turn.reply = params[2];
        return [{ affectedRows: 1 }];
      }
      if (sql.startsWith('SELECT attempt_id')) return [state.attempts.filter((attempt) => attempt.status === 'streaming')];
      if (sql.startsWith('UPDATE app_chat_attempts SET status')) {
        state.attempts.forEach((attempt) => { attempt.status = sql.includes("status = 'completed'") ? 'completed' : 'failed'; });
        return [{ affectedRows: 1 }];
      }
      if (sql.startsWith('INSERT INTO app_chat_recovery_events')) { state.events.push(params); return [{ affectedRows: 1 }]; }
      throw new Error(`Unexpected SQL ${sql}`);
    }
  };
  const db = { getConnection: async () => connection,
    query: async (sql) => { statements.push(sql); return [state.turn.status === 'streaming' ? [{ turn_id: 'turn-1' }] : []]; } };
  const billing = {};
  for (const action of ['capture', 'release']) billing[action] = async (id, options) => {
    assert.equal(id, 'reservation'); assert.equal(options.connection, connection); assert.equal(options.userId, 'owner');
    settlements.push(action); state.reservation.status = action === 'capture' ? 'captured' : 'released';
    return { status: state.reservation.status };
  };
  return { db, billing, statements, settlements, state: () => structuredClone(state) };
}

test('captured output recovers only from a durable same-turn successful message, without another financial action', async () => {
  const f = fixture();
  const result = await reconcileStaleChatOperations(f.db, { noaBillingService: f.billing });
  assert.equal(result.recoveredCompleted, 1);
  assert.equal(f.state().turn.status, 'completed');
  assert.equal(f.state().turn.reply, 'پاسخ نهایی معتبر');
  assert.equal(f.state().turn.execution_owner, null);
  assert.deepEqual(f.settlements, []);
  assert.equal(f.state().events.length, 1);
  assert.equal((await reconcileStaleChatOperations(f.db, { noaBillingService: f.billing })).scanned, 0);
});

test('captured state without durable final proof becomes needs_review and remains captured', async () => {
  const f = fixture({ hasProof: false });
  const result = await reconcileStaleChatOperations(f.db, { noaBillingService: f.billing });
  assert.equal(result.needsReview, 1);
  assert.equal(f.state().turn.status, 'needs_review');
  assert.equal(f.state().reservation.status, 'captured');
  assert.deepEqual(f.settlements, []);
});

test('reserved state without output is released in the same transaction and failed', async () => {
  const f = fixture({ reservationStatus: 'reserved', hasProof: false });
  const result = await reconcileStaleChatOperations(f.db, { noaBillingService: f.billing });
  assert.equal(result.releasedFailed, 1);
  assert.deepEqual(f.settlements, ['release']);
  assert.equal(f.state().reservation.status, 'released');
  assert.equal(f.state().turn.status, 'failed');
  const walletLock = f.statements.findIndex((sql) => sql.includes('FROM app_noa_wallets'));
  const turnLock = f.statements.findIndex((sql) => sql.startsWith('SELECT *,') && sql.includes('FROM app_chat_turns'));
  assert.ok(walletLock < turnLock);
});

test('a durable final reply captures an existing reserved operation once; it never creates a new reservation', async () => {
  const f = fixture({ reservationStatus: 'reserved' });
  const result = await reconcileStaleChatOperations(f.db, { noaBillingService: f.billing });
  assert.equal(result.recoveredCompleted, 1);
  assert.deepEqual(f.settlements, ['capture']);
});

test('a token reservation with a durable reply is settled from that reply usage, never captured whole', async () => {
  const token = fixture({ reservationStatus: 'reserved' });
  const usages = [];
  token.billing.settle = async (id, options) => {
    assert.equal(id, 'reservation');
    usages.push(options.usage);
    return { status: 'captured' };
  };
  token.billing.capture = async () => { throw new Error('a token reservation must not be captured whole'); };
  // The reservation is token-priced and the durable reply carries Gemini usage.
  const db = token.db;
  const connection = await db.getConnection();
  const query = connection.query;
  connection.query = async (sql, params) => {
    const [rows] = await query(sql, params);
    if (sql.startsWith('SELECT * FROM app_noa_reservations')) return [rows.map((row) => ({ ...row, pricing_mode: 'token' }))];
    if (sql.includes('FROM app_chat_messages')) {
      return [rows.map((row) => ({ ...row, model: 'gemini-2.5-flash', token_usage: '{"promptTokenCount":3000,"candidatesTokenCount":400,"thoughtsTokenCount":100}' }))];
    }
    return [rows];
  };
  const result = await reconcileStaleChatOperations(db, { noaBillingService: token.billing });
  assert.equal(result.recoveredCompleted, 1);
  assert.deepEqual(usages, [[{ model: 'gemini-2.5-flash', inputTokens: 3000, outputTokens: 500, estimated: false, source: 'recovery' }]]);
});

test('active heartbeat and changed owner settlement are protected', async () => {
  const active = fixture({ stale: false });
  assert.equal((await reconcileStaleChatOperations(active.db, { noaBillingService: active.billing })).skipped, 1);
  assert.equal(active.state().turn.status, 'streaming');
  const different = fixture({ differentOwner: true });
  assert.equal((await reconcileStaleChatOperations(different.db, { noaBillingService: different.billing })).needsReview, 1);
  assert.deepEqual(different.settlements, []);
});

test('dry-run changes nothing and settlement rolls back if the turn state cannot be changed', async () => {
  const dry = fixture({ reservationStatus: 'reserved', hasProof: false });
  const before = dry.state();
  assert.equal((await reconcileStaleChatOperations(dry.db, { noaBillingService: dry.billing, dryRun: true })).releasedFailed, 1);
  assert.deepEqual(dry.state(), before);
  assert.deepEqual(dry.settlements, []);
  const conflict = fixture({ reservationStatus: 'reserved', hasProof: false, failUpdate: true });
  assert.equal((await reconcileStaleChatOperations(conflict.db, { noaBillingService: conflict.billing })).errors, 1);
  assert.equal(conflict.state().reservation.status, 'reserved');
  assert.equal(conflict.state().turn.status, 'streaming');
  assert.equal(conflict.state().events.length, 0);
});

test('released operations with a final proof require review instead of recharging', () => {
  const turn = { user_id: 'owner', noa_reservation_id: 'r' }, wallet = { wallet_id: '1', user_id: 'owner' };
  assert.equal(planRecovery({ turn, wallet, reservation: { status: 'released', user_id: 'owner', wallet_id: '1' }, proof: { content: 'final' } }).status, 'needs_review');
});

test('lease heartbeat and terminal writes are fenced; retry never claims needs_review', async () => {
  const calls = [];
  let affectedRows = 1;
  const repository = new ChatTurnRepository({ init: async () => {}, query: async (sql, params) => { calls.push({ sql, params }); return [{ affectedRows }]; } });
  assert.equal(await repository.acquireExecutionLease('turn-12345678', 'owner-lease'), true);
  assert.match(calls.at(-1).sql, /status = 'streaming'/);
  assert.match(calls.at(-1).sql, /execution_lease_until > CURRENT_TIMESTAMP/);
  assert.equal(await repository.heartbeatExecutionLease('turn-12345678', 'owner-lease'), true);
  assert.match(calls.at(-1).sql, /execution_owner = \?/);
  affectedRows = 0;
  assert.equal(await repository.heartbeatExecutionLease('turn-12345678', 'owner-lease'), false);
  await assert.rejects(repository.markTurn({ turnId: 'turn-12345678', status: 'completed', leaseOwner: 'wrong-owner' }), { code: 'CHAT_EXECUTION_LEASE_LOST' });
  await assert.rejects(repository.setNoaReservation('turn-12345678', 'reservation', { leaseOwner: 'wrong-owner' }), { code: 'CHAT_EXECUTION_LEASE_LOST' });
  await assert.rejects(repository.beginAttempt({ turnId: 'turn-12345678', attemptId: 'attempt-12345678', leaseOwner: 'wrong-owner' }), { code: 'CHAT_EXECUTION_LEASE_LOST' });
  await repository.claimTurnForExecution('turn-12345678');
  assert.match(calls.at(-1).sql, /status IN \('failed', 'cancelled'\)/);
});

test('recovery schema adds needs_review and lease columns idempotently', async () => {
  const statements = [];
  await ensureChatExecutionRecoverySchema({ query: async (sql) => {
    statements.push(sql);
    if (sql.startsWith('SHOW COLUMNS')) return [[{ Field: 'status', Type: "enum('streaming','completed','failed','cancelled')" }]];
    if (sql.startsWith('SHOW INDEX')) return [[]];
    return [{ affectedRows: 0 }];
  } });
  assert.ok(statements.some((sql) => sql.includes('ADD COLUMN execution_started_at')));
  assert.ok(statements.some((sql) => sql.includes("'needs_review'")));
  assert.ok(statements.some((sql) => sql.includes('CREATE TABLE IF NOT EXISTS app_chat_recovery_events')));
});

test('recovery CLI is read-only by default and apply requires a backup', () => {
  assert.deepEqual(parseArguments([]), { apply: false, ensureSchema: false, limit: 100, legacyStaleSeconds: 900 });
  assert.throws(() => parseArguments(['--apply']), /backup-dir/);
  assert.equal(parseArguments(['--ensure-schema']).apply, false);
  assert.throws(() => parseArguments(['--legacy-stale-seconds', '1']), /120/);
});
