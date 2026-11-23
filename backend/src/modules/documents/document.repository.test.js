'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { DocumentRepository } = require('./document.repository');

const id = 'f75adb8a-797c-483f-9106-a0b61b479211';
const row = { document_id: id, file_name: 'درس.pdf', page_count: 1, pages_json: JSON.stringify([{ page: 1, text: 'این یک متن فارسی درباره گیاه و درس علوم است.' }]) };

test('document lookup is scoped to both owner and conversation before text reaches the model', async () => {
  const calls = [];
  const db = { init: async () => {}, async query(sql, params) { calls.push({ sql, params }); return [[row]]; } };
  const repo = new DocumentRepository(db);
  const result = await repo.getContext({ ids: [id], ownerUserId: 'u1', conversationId: 'c1', question: 'گیاه' });
  assert.match(calls[0].sql, /owner_user_id = \? AND conversation_id = \?/);
  assert.deepEqual(calls[0].params, [[id], 'u1', 'c1']);
  assert.match(result.block, /صفحه 1/);
  const missing = new DocumentRepository({ init: async () => {}, query: async () => [[]] });
  await assert.rejects(missing.getContext({ ids: [id], ownerUserId: 'u2', conversationId: 'c1', question: 'گیاه' }), { code: 'DOCUMENT_NOT_FOUND' });
});

test('rejects malformed and oversized document id sets before database reads', async () => {
  const repo = new DocumentRepository({ init: async () => { throw new Error('should not read DB'); } });
  await assert.rejects(repo.getContext({ ids: ['bad'], ownerUserId: 'u1', conversationId: 'c1' }), { code: 'DOCUMENT_IDS_INVALID' });
  await assert.rejects(repo.getContext({ ids: [id, id, id, id], ownerUserId: 'u1', conversationId: 'c1' }), { code: 'DOCUMENT_IDS_INVALID' });
});
