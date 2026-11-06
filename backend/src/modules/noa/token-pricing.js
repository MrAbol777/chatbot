'use strict';

// Exact (BigInt) arithmetic for cost-based Noa prices.
//
//   noaPerUsd  = tomanPerUsd × (1 + markup) ÷ tomanPerNoa
//   tokenNoa   = Σ (inputTokens × inputUsdPer1M + outputTokens × outputUsdPer1M) ÷ 1e6 × noaPerUsd
//   unitNoa    = usdUnitCost × noaPerUsd
//
// Every step rounds up, once, at the end: the price may exceed the exact cost
// by at most 0.000001 Noa, but it never falls below the cost plus markup.

const { formatFixed, parseFixed } = require('./fixed-point');
const { NOA_SCALE } = require('./noa.constants');

const USD_SCALE = 6;
const TOMAN_SCALE = 2;
const PERCENT_SCALE = 4;
const PERCENT_BASE = 100n * 10n ** BigInt(PERCENT_SCALE);
const MILLION = 1_000_000n;

const fixed = (value, scale, fieldName, options = {}) => parseFixed(String(value), {
  scale,
  fieldName,
  allowZero: true,
  ...options
});

const ceilDivide = (numerator, denominator) => {
  if (denominator <= 0n) throw new TypeError('denominator must be positive');
  if (numerator <= 0n) return 0n;
  return (numerator + denominator - 1n) / denominator;
};

const tokenCount = (value) => {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? BigInt(number) : 0n;
};

// Noa charged per US dollar of provider cost, markup included, at NOA_SCALE.
function computeNoaPerUsd({ tomanPerUsd, markupPercent, tomanPerNoa }) {
  const rate = fixed(tomanPerUsd, TOMAN_SCALE, 'tomanPerUsd', { allowZero: false });
  const markup = fixed(markupPercent, PERCENT_SCALE, 'markupPercent');
  const perNoa = fixed(tomanPerNoa, NOA_SCALE, 'tomanPerNoa', { allowZero: false });
  const numerator = rate.units * (PERCENT_BASE + markup.units)
    * 10n ** BigInt(NOA_SCALE) * 10n ** BigInt(NOA_SCALE);
  const denominator = 10n ** BigInt(TOMAN_SCALE) * PERCENT_BASE * perNoa.units;
  return formatFixed(ceilDivide(numerator, denominator), NOA_SCALE);
}

// Normalizes a model cost row (USD per one million tokens).
function modelCostUnits(cost) {
  return {
    input: fixed(cost.inputUsdPerMillion, USD_SCALE, 'inputUsdPerMillion').units,
    output: fixed(cost.outputUsdPerMillion, USD_SCALE, 'outputUsdPerMillion').units
  };
}

// Returns the Noa price (string, NOA_SCALE) of a set of model calls.
// `entries` are { model, inputTokens, outputTokens }; `costFor(model)` returns
// the model's { inputUsdPerMillion, outputUsdPerMillion }.
function computeTokenNoa({ entries, costFor, noaPerUsd }) {
  const perUsd = fixed(noaPerUsd, NOA_SCALE, 'noaPerUsd', { allowZero: false }).units;
  let usdMicroTokens = 0n;
  for (const entry of entries || []) {
    const cost = modelCostUnits(costFor(entry.model));
    usdMicroTokens += tokenCount(entry.inputTokens) * cost.input
      + tokenCount(entry.outputTokens) * cost.output;
  }
  // usdMicroTokens is USD × 1e6 (price scale) × 1e6 (per million tokens).
  // Multiplying by noaPerUsd (× 1e6) and dividing by 1e12 gives Noa × 1e6.
  return formatFixed(ceilDivide(usdMicroTokens * perUsd, MILLION * MILLION), NOA_SCALE);
}

// Noa unit price for an action whose provider cost per unit is known in USD.
function computeUnitNoa({ usdUnitCost, noaPerUsd }) {
  const cost = fixed(usdUnitCost, USD_SCALE, 'usdUnitCost', { allowZero: false }).units;
  const perUsd = fixed(noaPerUsd, NOA_SCALE, 'noaPerUsd', { allowZero: false }).units;
  return formatFixed(ceilDivide(cost * perUsd, 10n ** BigInt(USD_SCALE)), NOA_SCALE);
}

module.exports = {
  PERCENT_SCALE,
  TOMAN_SCALE,
  USD_SCALE,
  computeNoaPerUsd,
  computeTokenNoa,
  computeUnitNoa
};
