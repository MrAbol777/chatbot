'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseManifest, applyManifest, planManifest } = require('./ownership-manifest');
const { makeDb, prepared, entry, sign, X, Y, I } = require('./manifest-test-fixture');

test('exact manifest ids, independent evidence and approver metadata are mandatory', () => {
  const raw = e => JSON.stringify({ version: 1, entries: [e] });
  assert.equal(parseManifest(raw(entry())).entries[0].id, X);
  for (const e of [entry('*'), entry('default'), entry('1234'), entry(X, { ownerUserId: '%' }), entry(X, { evidence: '' }), entry(X, { approvedBy: '' }), entry(X, { approvedAt: 'bad' }), entry(X, { wildcard: true })]) assert.throws(() => parseManifest(raw(e)));
  assert.throws(() => parseManifest(JSON.stringify({ version: 1, entries: [entry(), entry()] })), { code: 'ENTRY_DUPLICATE' });
  assert.throws(() => parseManifest(JSON.stringify({ version: 1, entries: [] })), { code: 'MANIFEST_EMPTY' });
  assert.throws(() => parseManifest(raw(entry(X, { kind: 'image', conversationId: undefined, imageId: I, fileName: '../x.png' }))), { code: 'ENTRY_FILE_NAME' });
});
test('hash possession without signed independent approval never reaches the database', async () => {
  const db = makeDb(), args = await prepared(db);
  delete args.approval;
  await assert.rejects(applyManifest(args), { code: 'SIGNED_HUMAN_APPROVAL_REQUIRED' });
  assert.equal(db.state.statements.length, 0);
});
test('tampered, mismatched, expired and evidence-free signed approvals are refused', async () => {
  for (const kind of ['tampered', 'mismatch', 'expired', 'missing-ticket']) {
    const db = makeDb(), args = await prepared(db);
    if (kind === 'tampered') args.approval.payload.approvedBy = 'attacker';
    else args.approval = sign({ ...args.approval.payload, ...(kind === 'mismatch' ? { manifestSha256: '0'.repeat(64) } : kind === 'expired' ? { expiresAt: '2026-11-10T11:00:00Z' } : { changeTicket: '' }) });
    await assert.rejects(applyManifest(args));
    assert.equal(db.state.runs.length, 0);
  }
});
test('freeze attestation and a real transaction connection are required', async () => {
  const db = makeDb(), args = await prepared(db);
  await assert.rejects(applyManifest({ ...args, writersQuiesced: false }), { code: 'QUIESCED_WRITERS_REQUIRED' });
  await assert.rejects(applyManifest({ ...args, db: { query: db.query } }), { code: 'TRANSACTION_CONNECTION_REQUIRED' });
  assert.equal(db.state.runs.length, 0);
});
test('a nontransactional audit or historical table prevents any ownership attempt', async () => {
  const db = makeDb(), args = await prepared(db);
  db.state.engines.ownership_manifest_runs = 'MyISAM';
  await assert.rejects(applyManifest(args), { code: 'MANIFEST_REQUIRES_INNODB_SCHEMA' });
  assert.equal(db.state.runs.length, 0);
  assert.equal(db.state.owners.length, 0);
});
test('plan is read-only and cross-table turn-only conflicting evidence refuses assignment', async () => {
  const db = makeDb();
  db.state.sources.app_chat_turns = [{ conversation_id: X, user_id: 'B' }];
  const args = await prepared(db);
  const [plan] = await planManifest(args);
  assert.equal(plan.status, 'refuse');
  assert.equal(plan.reason, 'conflicting_historical_evidence');
  assert.equal(db.state.statements.every(s => s.startsWith('SELECT')), true);
  await assert.rejects(applyManifest(args), { code: 'MANIFEST_CONTAINS_REFUSALS' });
  assert.equal(db.state.runs[0].status, 'failed');
});
test('owner assignments and exact durable outcomes commit together; no grant is created', async () => {
  const db = makeDb(), args = await prepared(db, [entry(), entry(Y), entry(X, { kind: 'image', conversationId: undefined, imageId: I, fileName: I + '.png' })]);
  const logs = await applyManifest(args);
  assert.deepEqual(logs.map(r => r.written), [true, true, true]);
  assert.equal(db.state.owners.length, 2);
  assert.equal(db.state.images.length, 1);
  assert.equal(db.state.runs[0].status, 'committed');
  assert.deepEqual(JSON.parse(db.state.runs[0].outcome_json), logs);
  assert.ok(logs.every(r => r.evidence && r.runId && r.changeTicket));
  assert.equal(db.state.statements.some(s => s.includes('image_access_grants')), false);
  assert.ok(db.state.statements.includes('SET TRANSACTION ISOLATION LEVEL SERIALIZABLE'));
  assert.ok(db.state.statements.filter(s => s.startsWith('SELECT') && /FROM (app_users|app_chat_turns|conversation_owners)/.test(s)).every(s => s.endsWith('FOR UPDATE')));
});
test('same signed approval is idempotent and returns the durable result without new assignments', async () => {
  const db = makeDb(), args = await prepared(db);
  await applyManifest(args);
  const second = await applyManifest(args);
  assert.equal(second[0].written, false);
  assert.equal(second[0].replay, true);
  assert.equal(db.state.owners.length, 1);
  assert.equal(db.state.runs.length, 1);
});
test('changed ownership evidence between plan and transaction invalidates approval', async () => {
  const db = makeDb({ connection: async state => { state.sources.app_chat_turns = [{ conversation_id: X, user_id: 'B' }]; } });
  const args = await prepared(db);
  await assert.rejects(applyManifest(args), { code: 'APPROVED_PLAN_CHANGED' });
  assert.equal(db.state.owners.length, 0);
  assert.equal(db.state.runs[0].status, 'failed');
});
test('changed file bytes invalidate the approved plan', async () => {
  const db = makeDb();
  let bytes = 'first';
  const fsApi = { readdir: async () => [X + '.memory.md'], readFile: async () => Buffer.from(bytes) };
  const args = await prepared(db, [entry()], { fsApi });
  bytes = 'changed';
  await assert.rejects(applyManifest(args), { code: 'APPROVED_PLAN_CHANGED' });
  assert.equal(db.state.owners.length, 0);
});
test('tombstones and existing foreign owners are refused even with approval', async () => {
  for (const status of ['tombstone', 'quarantined', 'active']) {
    const db = makeDb();
    db.state.owners.push({ conversation_id: X, owner_user_id: 'B', status });
    const args = await prepared(db);
    await assert.rejects(applyManifest(args), { code: 'MANIFEST_CONTAINS_REFUSALS' });
    assert.equal(db.state.owners[0].owner_user_id, 'B');
    assert.equal(db.state.owners[0].status, status);
  }
});
test('duplicate INSERT aborts instead of trusting FOUND_ROWS', async () => {
  const db = makeDb({ query: async s => { if (s.startsWith('INSERT INTO conversation_owners')) throw Object.assign(new Error('synthetic duplicate'), { code: 'ER_DUP_ENTRY' }); } });
  const args = await prepared(db);
  await assert.rejects(applyManifest(args), { code: 'ER_DUP_ENTRY' });
  assert.equal(db.state.runs[0].status, 'failed');
  assert.equal(db.state.owners.length, 0);
});
for (const fault of ['INSERT INTO uploaded_images', "UPDATE ownership_manifest_runs SET status = 'committed'"]) test('mid-transaction fault rolls ownership and outcomes back: ' + fault, async () => {
  const db = makeDb({ query: async s => { if (s.startsWith(fault)) throw new Error('synthetic write fault'); } });
  const args = await prepared(db, [entry(), entry(X, { kind: 'image', conversationId: undefined, imageId: I, fileName: I + '.png' })]);
  await assert.rejects(applyManifest(args), /synthetic write fault/);
  assert.equal(db.state.owners.length, 0);
  assert.equal(db.state.images.length, 0);
  assert.equal(db.state.runs[0].status, 'failed');
});
test('missing durable outcome prevents commit even if UPDATE returns no error', async () => {
  const db = makeDb({ query: async (s, p, state) => { if (s.startsWith("UPDATE ownership_manifest_runs SET status = 'committed'")) state.runs[0].status = 'failed'; } });
  const args = await prepared(db);
  await assert.rejects(applyManifest(args), { code: 'MANIFEST_OUTCOME_NOT_RECORDED' });
  assert.equal(db.state.owners.length, 0);
});
test('lost commit acknowledgement is not reported as rollback; replay reconciles durable committed outcome', async () => {
  const db = makeDb({ commit: async () => { throw Object.assign(new Error('synthetic acknowledgement lost'), { code: 'ECONNRESET' }); } });
  const args = await prepared(db);
  await assert.rejects(applyManifest(args), { code: 'ECONNRESET' });
  assert.equal(db.state.destroyed, 1);
  assert.equal(db.state.released, 0, 'an uncertain transaction is never returned to the pool');
  assert.equal(db.state.runs[0].status, 'committed');
  assert.equal(db.state.owners.length, 1);
  const [line] = await applyManifest(args);
  assert.equal(line.replay, true);
  assert.equal(line.written, false);
});
test('a pending attempt is durable and cannot be blindly retried', async () => {
  const db = makeDb({ query: async s => { if (s.startsWith('UPDATE ownership_manifest_runs')) throw new Error('synthetic audit outage'); }, begin: async () => { throw new Error('synthetic begin fault'); } });
  const args = await prepared(db);
  await assert.rejects(applyManifest(args), /synthetic begin fault/);
  assert.equal(db.state.runs[0].status, 'pending');
  await assert.rejects(applyManifest(args), { code: 'MANIFEST_RUN_UNRESOLVED' });
});
