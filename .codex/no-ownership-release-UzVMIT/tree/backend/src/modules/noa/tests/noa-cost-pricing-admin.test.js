'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { createNoaAdminRouter } = require('../noa.admin.routes');
const { noaError } = require('../noa.errors');

async function withServer(role, pricingService, run) {
  const audits = [];
  const app = express();
  app.use(express.json());
  app.use('/api/admin/noa', createNoaAdminRouter({
    billingService: {},
    pricingService,
    receiptService: {},
    receiptStorage: {},
    requireAdminAuth: (req, _res, next) => { req.admin = { id: 'admin-7', username: 'finance', role }; next(); },
    appendAudit: async (entry) => { audits.push(entry); },
    logger: { error() {} }
  }));
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}/api/admin/noa`;
  try {
    await run(base, audits);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

const json = (method, body) => ({ method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

test('cost pricing endpoints are limited to finance roles', async () => {
  await withServer('support', { getOverview: async () => ({}) }, async (base) => {
    const response = await fetch(`${base}/cost-pricing`);
    assert.equal(response.status, 403);
    assert.equal((await response.json()).error, 'NOA_FINANCE_ROLE_REQUIRED');
  });
});

test('policy, manual rate and model cost updates reach the service and are audited', async () => {
  const calls = [];
  const service = {
    getOverview: async () => ({ alerts: [] }),
    updatePolicy: async (input) => { calls.push(['policy', input]); return { chatPricingMode: input.chatPricingMode, version: 2 }; },
    setManualRate: async (input) => { calls.push(['manual', input]); return { rateId: '9', tomanPerUsd: '271200.00' }; },
    upsertModelCost: async (input) => { calls.push(['model', input]); return { modelKey: input.modelKey }; },
    reviewRate: async (input) => { calls.push(['review', input]); return { rateId: input.rateId, status: 'accepted' }; }
  };
  await withServer('finance', service, async (base, audits) => {
    assert.deepEqual(await (await fetch(`${base}/cost-pricing`)).json(), { alerts: [] });

    const policy = await fetch(`${base}/cost-pricing/policy`, json('PUT', { chatPricingMode: 'token', markupPercent: 25, expectedVersion: 1 }));
    assert.equal(policy.status, 200);
    assert.deepEqual(calls[0][1].markupPercent, '25');
    assert.equal(calls[0][1].chatPricingMode, 'token');
    assert.equal(calls[0][1].rateMinToman, undefined);
    assert.equal(calls[0][1].adminId, 'admin-7');

    await fetch(`${base}/cost-pricing/usd-rates/manual`, json('POST', { tomanPerUsd: '271200', lock: true }));
    assert.deepEqual(calls[1][1], { tomanPerUsd: '271200', note: undefined, lock: true, adminId: 'admin-7' });

    await fetch(`${base}/cost-pricing/model-costs/${encodeURIComponent('anthropic/claude-haiku-5.5')}`,
      json('PUT', { inputUsdPerMillion: '0.10', outputUsdPerMillion: 0.5 }));
    assert.equal(calls[2][1].modelKey, 'anthropic/claude-haiku-5.5');
    assert.equal(calls[2][1].outputUsdPerMillion, '0.5');

    await fetch(`${base}/cost-pricing/usd-rates/41/review`, json('POST', { decision: 'accept' }));
    assert.deepEqual(calls[3][1], { rateId: '41', decision: 'accept', adminId: 'admin-7' });

    assert.deepEqual(audits.map((entry) => entry.action), [
      'noa_pricing_policy_updated', 'noa_usd_rate_manual', 'noa_model_cost_updated', 'noa_usd_rate_reviewed'
    ]);
  });
});

test('service errors keep the Noa error shape', async () => {
  const error = noaError('NOA_USD_RATE_OUT_OF_BOUNDS', 'bounds', 400);
  await withServer('superadmin', { setManualRate: async () => { throw error; } }, async (base) => {
    const response = await fetch(`${base}/cost-pricing/usd-rates/manual`, json('POST', { tomanPerUsd: '1' }));
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error, 'NOA_USD_RATE_OUT_OF_BOUNDS');
  });
});
