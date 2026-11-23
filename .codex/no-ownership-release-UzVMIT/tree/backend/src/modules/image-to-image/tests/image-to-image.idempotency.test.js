'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createImageToImageRepository } = require('../image-to-image.repository');

function setup(row) {
  const calls = [];
  const connection = {
    beginTransaction: async () => calls.push('begin'), commit: async () => calls.push('commit'),
    rollback: async () => calls.push('rollback'), release: () => calls.push('release'),
    query: async (sql) => {
      calls.push('lookup');
      assert.match(sql, /SELECT \* FROM app_image_to_image_jobs.*FOR UPDATE/);
      return [row ? [row] : []];
    }
  };
  const repository = createImageToImageRepository({ getConnection: async () => connection }, {
    noaBillingService: { reserve: async () => ({ replayed: true, status: 'captured', reservationId: 'reservation-old' }) }
  });
  return { calls, run: () => repository.createWithReservation({ job: {
    id: 'new-unused-job', userId: 'user', idempotencyHash: 'key-hash', payloadHash: 'body-hash'
  }, reservationInput: {} }) };
}

test('concurrent image-edit replay returns committed job even when already charged', async () => {
  const fixture = setup({ id: 'existing-job', status: 'succeeded', payload_hash: 'body-hash', sources: '[]' });
  assert.equal((await fixture.run()).id, 'existing-job');
  assert.deepEqual(fixture.calls, ['begin', 'lookup', 'commit', 'release']);
});

test('missing or mismatched image-edit operation cannot reuse an old reservation to enqueue', async () => {
  for (const row of [null, { id: 'other', payload_hash: 'changed' }]) {
    const fixture = setup(row);
    await assert.rejects(fixture.run, { code: 'IMAGE_TO_IMAGE_RECOVERY_REQUIRED' });
    assert.deepEqual(fixture.calls, ['begin', 'lookup', 'rollback', 'release']);
  }
});
