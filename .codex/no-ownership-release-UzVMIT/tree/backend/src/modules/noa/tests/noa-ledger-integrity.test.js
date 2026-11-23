const test = require('node:test');
const assert = require('node:assert/strict');
const { analyzeWalletLedger, repairNoaLedgerWallet, auditNoaLedger } = require('../noa-ledger-integrity.service');
const { parseArguments } = require('../../../../scripts/reconcile-noa-ledger');

function entry(id, before, after, delta, extra = {}) {
  return { transaction_id: id, wallet_id: '1', entry_type: 'receipt_credit', amount: delta.replace('-', ''),
    available_before: before, available_after: after, available_delta: delta,
    reserved_before: '0.000000', reserved_after: '0.000000', reserved_delta: '0.000000',
    reservation_id: null, action_key: null, metadata: null, ...extra };
}
function snapshot() {
  return { wallet: { wallet_id: '1', available_balance: '100.000001', reserved_balance: '0.000000' },
    logs: [entry('credit-1', '0.000000', '50.000000', '50.000000'), entry('credit-2', '50.000001', '100.000001', '50.000000')], reservations: [] };
}
function fakeDatabase(initial = snapshot()) {
  let data = structuredClone(initial), transaction;
  const statements = [];
  const columns = ['transaction_id', 'wallet_id', 'reservation_id', 'entry_type', 'amount', 'available_delta', 'reserved_delta',
    'available_before', 'available_after', 'reserved_before', 'reserved_after', 'action_key', 'reference_type', 'reference_id',
    'idempotency_key_hash', 'payload_hash', 'actor_type', 'actor_id', 'metadata'];
  const connection = { beginTransaction: async () => { transaction = structuredClone(data); },
    commit: async () => { transaction = null; }, rollback: async () => { if (transaction) data = transaction; transaction = null; }, release() {},
    query: async (sql, params = []) => {
      statements.push(sql);
      if (sql === 'START TRANSACTION READ ONLY') { transaction = structuredClone(data); return [[]]; }
      if (sql.startsWith('SELECT wallet_id FROM')) return [[{ wallet_id: '1' }]];
      if (sql.includes('FROM app_noa_wallets')) return [[structuredClone(data.wallet)]];
      if (sql.includes('FROM app_noa_transaction_logs')) return [structuredClone(data.logs)];
      if (sql.includes('FROM app_noa_reservations')) return [structuredClone(data.reservations)];
      if (sql.includes('INSERT INTO app_noa_transaction_logs')) {
        data.logs.push(Object.fromEntries(columns.map((column, index) => [column, params[index]])));
        return [{ affectedRows: 1 }];
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    }
  };
  return { getConnection: async () => connection, query: connection.query, data: () => structuredClone(data), statements };
}

test('identifies an exact tiny historical gap without floating-point arithmetic', () => {
  const report = analyzeWalletLedger(snapshot());
  assert.equal(report.healthy, false);
  assert.equal(report.repairable, true);
  assert.equal(report.availableDifferenceNoa, '0.000001');
  assert.equal(report.pendingCorrections.length, 1);
});

test('repair appends an auditable historical correction and never changes any balance or old log', async () => {
  const db = fakeDatabase();
  const original = db.data();
  let backupCalled = false;
  const result = await repairNoaLedgerWallet(db, { walletId: '1', beforeApply: async (saved) => {
    backupCalled = true;
    assert.deepEqual(saved.wallet, original.wallet);
  } });
  assert.equal(backupCalled, true);
  assert.equal(result.applied, 1);
  assert.equal(result.after.healthy, true);
  assert.deepEqual(db.data().wallet, original.wallet);
  assert.deepEqual(db.data().logs.slice(0, 2), original.logs);
  const correction = db.data().logs.at(-1);
  assert.equal(correction.entry_type, 'ledger_correction');
  assert.equal(correction.available_delta, '0.000001');
  assert.deepEqual(JSON.parse(correction.metadata), { effectiveBeforeTransactionId: 'credit-2', ledgerOnly: true,
    previousTransactionId: 'credit-1', reason: 'historical_balance_gap', reconciliation: 'exact_historical_snapshot_boundary', version: 1, walletBalanceChanged: false });
  assert.equal(db.statements.some((sql) => /UPDATE|DELETE/.test(sql.replace(/FOR UPDATE/g, ''))), false);
  assert.ok(db.statements.some((sql) => sql.includes('app_noa_wallets') && sql.includes('FOR UPDATE')));
});

test('a repaired wallet remains healthy and a repeated repair is idempotent', async () => {
  const db = fakeDatabase();
  await repairNoaLedgerWallet(db, { walletId: '1' });
  const second = await repairNoaLedgerWallet(db, { walletId: '1' });
  assert.equal(second.applied, 0);
  assert.equal(second.replayed, true);
  assert.equal(db.data().logs.length, 3);
  assert.equal((await auditNoaLedger(db)).healthy, true);
});

test('reserved balance issues, unexplained sums, large gaps, and invalid arithmetic fail closed', async () => {
  for (const change of [
    (data) => { data.wallet.reserved_balance = '1.000000'; },
    (data) => { data.wallet.available_balance = '100.000002'; },
    (data) => { data.logs[1].available_before = '51.000000'; data.logs[1].available_after = '101.000000'; data.wallet.available_balance = '101.000000'; },
    (data) => { data.logs[0].available_delta = '49.000000'; },
    (data) => { data.reservations.push({ reservation_id: 'reservation', status: 'reserved', amount: '1.000000' }); }
  ]) {
    const data = snapshot(); change(data);
    const db = fakeDatabase(data);
    await assert.rejects(repairNoaLedgerWallet(db, { walletId: '1' }), { code: 'NOA_LEDGER_REPAIR_UNSAFE' });
    assert.deepEqual(db.data(), data);
  }
});

test('unlinked, duplicated, or modified ledger corrections cannot hide discrepancies', async () => {
  const repaired = fakeDatabase();
  await repairNoaLedgerWallet(repaired, { walletId: '1' });
  for (const change of [
    (data) => { const metadata = JSON.parse(data.logs[2].metadata); metadata.effectiveBeforeTransactionId = 'missing'; data.logs[2].metadata = JSON.stringify(metadata); },
    (data) => { data.logs.push({ ...data.logs[2], transaction_id: 'duplicate-correction' }); },
    (data) => { data.logs[2].actor_type = 'admin'; },
    (data) => { data.logs[2].available_after = '50.000002'; }
  ]) {
    const data = repaired.data(); change(data);
    assert.equal(analyzeWalletLedger(data).healthy, false);
    assert.equal(analyzeWalletLedger(data).repairable, false);
  }
});

test('backup failure rolls back before any correction is added', async () => {
  const db = fakeDatabase();
  await assert.rejects(repairNoaLedgerWallet(db, { walletId: '1', beforeApply: async () => { throw new Error('backup failed'); } }), /backup failed/);
  assert.equal(db.data().logs.length, 2);
});

test('negative admin-approved balances remain valid and ordinary entries after a correction keep continuity', async () => {
  const db = fakeDatabase();
  await repairNoaLedgerWallet(db, { walletId: '1' });
  const data = db.data();
  data.logs.push(entry('admin-debit', '100.000001', '-1.000000', '-101.000001', { entry_type: 'admin_balance_adjustment' }));
  data.wallet.available_balance = '-1.000000';
  assert.equal(analyzeWalletLedger(data).healthy, true);
});

test('CLI defaults to dry-run and an apply requires a backup directory', () => {
  assert.equal(parseArguments([]).apply, false);
  assert.throws(() => parseArguments(['--apply']), /backup-dir/);
  assert.equal(parseArguments(['--apply', '--backup-dir', 'private-backups']).apply, true);
});

test('an audit error rolls back the read-only snapshot before returning a connection to the pool', async () => {
  let rolledBack = 0, released = 0;
  const connection = { query: async (sql) => {
    if (sql === 'START TRANSACTION READ ONLY') return [[]];
    throw new Error('read failed');
  }, rollback: async () => { rolledBack += 1; }, release: () => { released += 1; } };
  await assert.rejects(auditNoaLedger({ getConnection: async () => connection }), /read failed/);
  assert.equal(rolledBack, 1);
  assert.equal(released, 1);
});
