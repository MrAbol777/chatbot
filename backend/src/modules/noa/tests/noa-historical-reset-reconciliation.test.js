'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { classify } = require('../../../../scripts/reconcile-historical-noa-reset');

test('classifies only an evidenced final zero-balance reset', () => {
  const snapshot = {
    wallet: { available_balance: '0.000000', reserved_balance: '0.000000', updated_at_text: '2026-08-11 15:08:34.000000' },
    logs: [{ transaction_id: 'old', available_after: '5.000000', reserved_after: '0.000000', created_at_text: '2026-08-10 10:00:00.000000' }]
  };
  const report = { healthy: false, issues: [{ code: 'LATEST_SNAPSHOT_MISMATCH' }, { code: 'AVAILABLE_SUM_MISMATCH' }], availableDifferenceNoa: '-5.000000' };
  assert.equal(classify(snapshot, report).kind, 'final_reset');
  assert.equal(classify({ ...snapshot, wallet: { ...snapshot.wallet, available_balance: '1.000000' } }, report), null);
  assert.equal(classify({ ...snapshot, wallet: { ...snapshot.wallet, updated_at_text: '2026-08-12 15:08:34.000000' } }, report), null);
});

test('bridges only a single zero reopening across the reset instant', () => {
  const snapshot = {
    wallet: { available_balance: '2.000000', reserved_balance: '0.000000' },
    logs: [
      { transaction_id: 'prior', available_after: '5.000000', created_at_text: '2026-08-10 10:00:00.000000' },
      { transaction_id: 'later', available_before: '0.000000', created_at_text: '2026-08-12 10:00:00.000000' }
    ]
  };
  const report = { healthy: false, issues: [{ code: 'AVAILABLE_CHAIN_GAP' }, { code: 'AVAILABLE_SUM_MISMATCH' }],
    availableDifferenceNoa: '-5.000000', pendingCorrections: [{ previousTransactionId: 'prior', effectiveBeforeTransactionId: 'later', availableDelta: '-5.000000', reservedDelta: '0.000000' }] };
  assert.equal(classify(snapshot, report).kind, 'bridge_gap');
  assert.equal(classify({ ...snapshot, logs: [snapshot.logs[0], { ...snapshot.logs[1], available_before: '1.000000' }] }, report), null);
  assert.equal(classify({ ...snapshot, logs: [{ ...snapshot.logs[0], created_at_text: '2026-08-12 10:00:00.000000' }, snapshot.logs[1]] }, report), null);
});
