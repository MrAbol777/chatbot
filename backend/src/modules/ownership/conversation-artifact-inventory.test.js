'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('fs-extra'), path = require('node:path'), os = require('node:os');
const { inventoryConversationArtifacts } = require('./conversation-artifact-inventory');
const { createMemoryFileProvenance } = require('../conversation-memory/memory-file-provenance');
const id = n => `${String(n).padStart(8, '0')}-aaaa-4aaa-8aaa-${String(n).padStart(12, '0')}`;
test('inventory covers update-only, message-only, turn-only, orphan primary/backups, conflicts and verified byte bindings without writes', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'danoa-inventory-132-'));
  t.after(() => fs.remove(root));
  const tables = {
    conversation_document_updates: [{ conversation_id: id(1) }], app_chat_messages: [{ conversation_id: id(2), user_id: 'A' }], app_chat_turns: [{ conversation_id: id(3), user_id: 'A' }],
    app_conversations: [{ conversation_id: id(6), user_id: 'A' }, { conversation_id: id(6), user_id: 'B' }],
    conversation_owners: [{ conversation_id: id(7), owner_user_id: 'A', status: 'active', claim_source: 'server_created' }]
  };
  for (const [n, suffix] of [[4, '.memory.md'], [5, '.memory.v9.md'], [7, '.memory.md']]) await fs.writeFile(path.join(root, id(n) + suffix), 'synthetic private bytes');
  await createMemoryFileProvenance({ fileStore: fs }).bind(path.join(root, id(7) + '.memory.md'), id(7), 'A', 'synthetic private bytes');
  const before = (await fs.readdir(root)).sort();
  const select = async (sql, params) => {
    assert.match(sql, /^SELECT/);
    const table = /FROM (\w+)/.exec(sql)[1], rows = tables[table] || [];
    if (sql.startsWith('SELECT DISTINCT')) return [...new Set(rows.map(r => r.conversation_id))].filter(c => c > params[0]).sort().map(conversation_id => ({ conversation_id }));
    if (table === 'conversation_owners') return rows.filter(r => r.conversation_id > params[0]);
    return rows.filter(r => params[0].includes(r.conversation_id));
  };
  const { report, candidates } = await inventoryConversationArtifacts({ select, memoryDir: root, fsApi: fs, size: 500, mask: () => 'masked', includeIds: true });
  assert.equal(report.updateOnly, 1); assert.equal(report.messageOnly, 1); assert.equal(report.turnOnly, 1);
  assert.equal(report.memory.primaryFiles, 2); assert.equal(report.memory.backups, 1);
  assert.equal(report.memory.orphanPrimary, 2); assert.equal(report.memory.orphanBackups, 1);
  assert.equal(report.memory.verifiedFiles, 1); assert.equal(report.memory.unverifiedFiles, 2);
  assert.equal(report.evidence.conflicting, 1); assert.equal(report.evidence.verified, 1);
  assert.equal(report.evidence.missing, 3);
  assert.equal(JSON.stringify(report).includes('synthetic private bytes'), false);
  assert.equal(JSON.stringify(report).includes(id(7)), false);
  assert.equal(candidates.length, 7);
  assert.deepEqual((await fs.readdir(root)).sort(), before);
});
test('missing source/registry and unreadable filesystem are explicit incomplete inventory', async () => {
  const { report } = await inventoryConversationArtifacts({ select: async () => null, memoryDir: '/synthetic-unreadable', fsApi: { readdir: async () => { throw new Error('synthetic EACCES'); } }, size: 500, mask: () => 'masked' });
  assert.equal(report.registryPresent, false);
  assert.equal(report.tables.app_chat_turns.present, false);
  assert.equal(report.memory.readable, false);
});
test('proof-only and interrupted temporary memory artifacts are inventoried without granting ownership', async () => {
  const { report } = await inventoryConversationArtifacts({ select: async () => [], memoryDir: '/synthetic', fsApi: { readdir: async () => [id(8) + '.memory.md.owner.json', id(9) + '.memory.md.123.tmp'] }, size: 500, mask: () => 'masked' });
  assert.equal(report.memory.orphanBindings, 1);
  assert.equal(report.memory.temporaryFiles, 1);
  assert.equal(report.totalGlobalIds, 2);
  assert.equal(report.evidence.missing, 2);
});
