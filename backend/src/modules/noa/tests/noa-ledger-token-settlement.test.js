'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { analyzeWalletLedger } = require('../noa-ledger-integrity.service');

let sequence = 0;
const log = (entryType, amount, availableBefore, availableAfter, reservedBefore, reservedAfter, reservationId = 'r1') => ({
  transaction_id: `t${sequence += 1}`,
  wallet_id: 1,
  reservation_id: entryType === 'credit' ? null : reservationId,
  entry_type: entryType,
  amount,
  available_before: availableBefore,
  available_after: availableAfter,
  available_delta: (Number(availableAfter) - Number(availableBefore)).toFixed(6),
  reserved_before: reservedBefore,
  reserved_after: reservedAfter,
  reserved_delta: (Number(reservedAfter) - Number(reservedBefore)).toFixed(6)
});

// Credit 10, hold 2, spend 0.5, return 1.5.
const settledLogs = () => [
  log('credit', '10.000000', '0.000000', '10.000000', '0.000000', '0.000000'),
  log('reserve', '2.000000', '10.000000', '8.000000', '0.000000', '2.000000'),
  log('capture', '0.500000', '8.000000', '8.000000', '2.000000', '1.500000'),
  log('release', '1.500000', '8.000000', '9.500000', '1.500000', '0.000000')
];
const wallet = { wallet_id: 1, available_balance: '9.500000', reserved_balance: '0.000000' };

test('a token settlement (capture used part, release the rest) is healthy', () => {
  const result = analyzeWalletLedger({
    wallet,
    logs: settledLogs(),
    reservations: [{ reservation_id: 'r1', status: 'captured', amount: '2.000000', pricing_mode: 'token', settled_amount: '0.500000' }]
  });
  assert.equal(result.healthy, true, JSON.stringify(result.issues));
});

test('a token settlement that spends everything needs no release entry', () => {
  const logs = settledLogs().slice(0, 2).concat(log('capture', '2.000000', '8.000000', '8.000000', '2.000000', '0.000000'));
  const result = analyzeWalletLedger({
    wallet: { ...wallet, available_balance: '8.000000' },
    logs,
    reservations: [{ reservation_id: 'r1', status: 'captured', amount: '2.000000', pricing_mode: 'token', settled_amount: '2.000000' }]
  });
  assert.equal(result.healthy, true, JSON.stringify(result.issues));
});

test('a settlement that disagrees with its recorded amount is flagged', () => {
  const result = analyzeWalletLedger({
    wallet,
    logs: settledLogs(),
    reservations: [{ reservation_id: 'r1', status: 'captured', amount: '2.000000', pricing_mode: 'token', settled_amount: '0.400000' }]
  });
  assert.ok(result.issues.some((issue) => issue.code === 'RESERVATION_SETTLEMENT_MISMATCH'));

  // The same ledger is invalid for a unit reservation, which never splits.
  const unit = analyzeWalletLedger({
    wallet,
    logs: settledLogs(),
    reservations: [{ reservation_id: 'r1', status: 'captured', amount: '2.000000', pricing_mode: 'unit', settled_amount: null }]
  });
  assert.ok(unit.issues.some((issue) => issue.code === 'RESERVATION_SETTLEMENT_MISMATCH'));
});
