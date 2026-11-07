'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { computeNoaPerUsd, computeTokenNoa, computeUnitNoa } = require('../token-pricing');

const flash = { inputUsdPerMillion: '0.30', outputUsdPerMillion: '2.50' };

test('Noa per dollar includes the markup and rounds up', () => {
  assert.equal(computeNoaPerUsd({ tomanPerUsd: '271200', markupPercent: '25', tomanPerNoa: '1000' }), '339.000000');
  assert.equal(computeNoaPerUsd({ tomanPerUsd: '270500', markupPercent: '25', tomanPerNoa: '1000' }), '338.125000');
  assert.equal(computeNoaPerUsd({ tomanPerUsd: '270500', markupPercent: '0', tomanPerNoa: '10000' }), '27.050000');
  // 100000 × 1.2 ÷ 7 = 17142.857142857… rounds up, never down.
  assert.equal(computeNoaPerUsd({ tomanPerUsd: '100000', markupPercent: '20', tomanPerNoa: '7' }), '17142.857143');
});

test('a typical Gemini 2.5 Flash turn costs about 0.73 Noa at 271,200 toman', () => {
  const noa = computeTokenNoa({
    entries: [{ model: 'gemini-2.5-flash', inputTokens: 3000, outputTokens: 500 }],
    costFor: () => flash,
    noaPerUsd: '339'
  });
  assert.equal(noa, '0.728850');
});

test('calls on different models are summed before a single round-up', () => {
  const costs = {
    'gemini-2.5-flash': flash,
    'gemini-2.5-flash-lite': { inputUsdPerMillion: '0.10', outputUsdPerMillion: '0.40' }
  };
  const noa = computeTokenNoa({
    entries: [
      { model: 'gemini-2.5-flash', inputTokens: 3000, outputTokens: 1500 },
      { model: 'gemini-2.5-flash-lite', inputTokens: 800, outputTokens: 60 },
      { model: 'gemini-2.5-flash-lite', inputTokens: 1, outputTokens: 0 }
    ],
    costFor: (model) => costs[model],
    noaPerUsd: '339'
  });
  // (900 + 3750 + 80.1 + 24) / 1e6 × 339 = 1.61163999 → rounds up once.
  assert.equal(noa, '1.611640');
});

test('no usage costs nothing; invalid token counts are ignored', () => {
  assert.equal(computeTokenNoa({ entries: [], costFor: () => flash, noaPerUsd: '339' }), '0.000000');
  assert.equal(computeTokenNoa({
    entries: [{ model: 'x', inputTokens: -5, outputTokens: 'abc' }],
    costFor: () => flash,
    noaPerUsd: '339'
  }), '0.000000');
});

test('a unit price follows its dollar cost', () => {
  assert.equal(computeUnitNoa({ usdUnitCost: '0.039', noaPerUsd: '339' }), '13.221000');
  assert.equal(computeUnitNoa({ usdUnitCost: '0.000001', noaPerUsd: '0.5' }), '0.000001');
  assert.throws(() => computeUnitNoa({ usdUnitCost: '0', noaPerUsd: '339' }), { code: 'NOA_INVALID_DECIMAL' });
});
