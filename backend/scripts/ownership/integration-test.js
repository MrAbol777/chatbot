#!/usr/bin/env node
'use strict';
// PREPARED, NEVER RUN as part of Phase 1.3.2. This is deliberately not part of
// npm test. It writes only to a separately approved, initially EMPTY schema.
const { validateDisposableTarget } = require('./disposable-target');
async function main() {
  const target = validateDisposableTarget(process.env, process.argv);
  const assert = require('node:assert/strict');
  const crypto = require('node:crypto');
  const os = require('node:os'), path = require('node:path'), fs = require('fs-extra');
  const mysql = require('mysql2/promise');
  const { DatabaseClient } = require('../../src/repositories/DatabaseClient');
  const { ConversationRepository } = require('../../src/repositories/ConversationRepository');
  const { UserRepository } = require('../../src/repositories/UserRepository');
  const { ImageOwnershipRepository } = require('../../src/repositories/ImageOwnershipRepository');
  const { createConversationMemoryService, RECOVERY_MARKER_SQL } = require('../../src/modules/conversation-memory/conversation-memory.service');
  const { createImageAuthorizationService } = require('../../src/modules/uploads/image-authorization.service');
  const { inspectStoredImage, resolveRoot } = require('../../src/modules/uploads/stored-image-path');
  const { assertUploadedImageStatusSchema } = require('../../src/modules/ownership/ownership-schema');
  const { ensureImageStudioDraftBudgetSchema } = require('../../src/modules/ai/image-studio-draft-budget.schema');
  const { parseManifest, planManifest, planSha256, applyManifest } = require('../../src/modules/ownership/ownership-manifest');
  const connection = await mysql.createConnection({ uri: target.raw, multipleStatements: true, charset: 'utf8mb4' });
  const db = new DatabaseClient({ databaseUrl: target.raw, databaseHost: target.host });
  let root;
  const run = async (name, fn) => { await fn(); console.log('PASS ' + name); };
  try {
    const [[count]] = await connection.query('SELECT COUNT(*) AS n FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE()');
    assert.equal(Number(count.n), 0, 'target must be initially empty; create a new approved disposable schema for each run');
    const [[engine]] = await connection.query('SELECT VERSION() AS version, @@version_comment AS product, @@sql_mode AS sql_mode');
    assert.match(engine.sql_mode, /STRICT/);
    if (/mariadb/i.test(engine.version)) assert.ok(Number(engine.version.split('.')[0]) > 10 || (Number(engine.version.split('.')[0]) === 10 && Number(engine.version.split('.')[1]) >= 11));
    else {
      const [major, minor, patch] = engine.version.split('.').map(value => Number.parseInt(value, 10));
      assert.ok(major === 8 && (minor > 0 || patch >= 29), 'minimum MySQL target is 8.0.29');
    }
    // CLIENT_FOUND_ROWS: run this whole script twice, once with --found-rows=on (the mysql2 default) and once
    // with --found-rows=off, on EACH engine. With it off, an UPDATE that matches rows but changes nothing
    // reports affectedRows = 0; code that decides by the count alone is wrong in that mode.
    const foundRows = process.argv.includes('--found-rows=off') ? 'off' : 'on';
    console.log(JSON.stringify({ engine: engine.version, node: process.version, foundRows, syntheticOnly: true }));
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'danoa-sql-isolated-'));
    const driverFlag = async () => {
      // Replace the client's pool by one with the requested flag (same target, same credentials). Applied after
      // the first init so schema creation is unaffected.
      await db.pool.end();
      db.pool = mysql.createPool({ uri: target.raw, waitForConnections: true, connectionLimit: 10, charset: 'utf8mb4', ...(foundRows === 'off' ? { flags: ['-FOUND_ROWS'] } : {}) });
    };
    const migrate = async n => {
      const names = (await fs.readdir(path.resolve(__dirname, '../../migrations'))).filter(f => f.startsWith(n + '_'));
      assert.equal(names.length, 1);
      await connection.query(await fs.readFile(path.resolve(__dirname, '../../migrations', names[0]), 'utf8'));
    };
    await run('empty schema init and rerun; additive migrations 060-064 rerun', async () => {
      await db.init();
      await ensureImageStudioDraftBudgetSchema(db);
      db.initPromise = null;
      await db.init();
      for (let pass = 0; pass < 2; pass++) for (const n of ['060', '061', '062', '063', '064']) await migrate(n);
      await assertUploadedImageStatusSchema(db);
    });
    await run('existing four-value ENUM does not upgrade via 061; explicit 063 preserves every old state', async () => {
      await connection.query("ALTER TABLE uploaded_images MODIFY status ENUM('active','quarantined','deleted','owner_deleted') NOT NULL DEFAULT 'active'");
      for (const status of ['active', 'quarantined', 'deleted', 'owner_deleted']) await db.query("INSERT INTO uploaded_images VALUES (?, 'synthetic-owner', ?, 'image/png', 1, ?, NOW(), NOW())", [crypto.randomUUID(), status + '.png', status]);
      const [before] = await db.query('SELECT image_id, status FROM uploaded_images ORDER BY image_id');
      await migrate('061');
      await assert.rejects(assertUploadedImageStatusSchema(db), { code: 'OWNERSHIP_SCHEMA_UPGRADE_REQUIRED' });
      await migrate('063'); await migrate('063');
      await assertUploadedImageStatusSchema(db);
      const [after] = await db.query('SELECT image_id, status FROM uploaded_images ORDER BY image_id');
      assert.deepEqual(after, before);
    });
    await driverFlag();
    const A = 'synthetic-owner-A', B = 'synthetic-owner-B';
    for (const user of [A, B]) await db.query("INSERT INTO app_users (user_id,name,age,registered_at) VALUES (?, 'synthetic', 10, NOW())", [user]);
    const conversations = new ConversationRepository(db);
    let id;
    await run('server UUID creation; unknown concurrent client claims denied; unique key and tombstone', async () => {
      id = await conversations.createNewConversation(A);
      const unknown = crypto.randomUUID();
      const results = await Promise.allSettled([A, B].map(user => conversations.ensureConversation(user, unknown)));
      assert.ok(results.every(r => r.status === 'rejected'));
      await assert.rejects(conversations.ensureConversation(B, id), { code: 'CONVERSATION_NOT_FOUND' });
      await assert.rejects(db.query("INSERT INTO conversation_owners (conversation_id,scope_user_id,owner_user_id,status,claim_source,created_at,updated_at) VALUES (?, '', ?, 'active','synthetic',NOW(),NOW())", [id, B]), { code: 'ER_DUP_ENTRY' });
      const c1 = await db.getConnection(), c2 = await db.getConnection(), collision = crypto.randomUUID();
      const insert = c => c.query("INSERT INTO conversation_owners (conversation_id,scope_user_id,owner_user_id,status,claim_source,created_at,updated_at) VALUES (?, '', ?, 'active','synthetic',NOW(),NOW())", [collision, A]);
      try { const races = await Promise.allSettled([insert(c1), insert(c2)]); assert.equal(races.filter(r => r.status === 'fulfilled').length, 1); } finally { c1.release(); c2.release(); }
      await db.query("UPDATE conversation_owners SET status='tombstone' WHERE conversation_id=?", [collision]);
      conversations.ownership.generateId = () => collision;
      await assert.rejects(conversations.createNewConversation(B), { code: 'CONVERSATION_ALLOCATION_CONFLICT' });
      conversations.ownership.generateId = crypto.randomUUID;
    });
    const imageRepo = new ImageOwnershipRepository(db), imageId = crypto.randomUUID();
    await imageRepo.registerUploads({ ownerUserId: A, files: [{ imageId, storageKey: imageId + '.png', mimeType: 'image/png', sizeBytes: 1 }] });
    await imageRepo.activateUploads({ ownerUserId: A, imageIds: [imageId] });
    await run('atomic PATCH/PATCH and PATCH/revoke with real row locks; other recipients unchanged', async () => {
      await imageRepo.upsertGrant({ imageId, granteeUserId: B, grantedByUserId: A, canView: true, canUseInChat: true });
      const results = await Promise.all([imageRepo.updateGrant({ imageId, granteeUserId: B, canView: false }), imageRepo.updateGrant({ imageId, granteeUserId: B, canUseInChat: false })]);
      assert.deepEqual(results.sort(), ['updated', 'would_remove_all']);
      const row = await imageRepo.getGrant(imageId, B);
      assert.equal(Number(row.can_view) + Number(row.can_use_in_chat), 1);
      await imageRepo.upsertGrant({ imageId, granteeUserId: A, grantedByUserId: A, canView: true, canUseInChat: true });
      await Promise.all([imageRepo.updateGrant({ imageId, granteeUserId: B, canView: true }), imageRepo.revokeGrant({ imageId, granteeUserId: B })]);
      assert.ok((await imageRepo.getGrant(imageId, B)).revoked_at);
      assert.equal(Number((await imageRepo.getGrant(imageId, A)).can_use_in_chat), 1);
    });
    await run('TWO RECIPIENTS on a real engine: the recipient predicate of the grant join isolates B (view), C (chat) and D (none)', async () => {
      const C = 'synthetic-owner-C', D = 'synthetic-owner-D', shared = crypto.randomUUID();
      for (const user of [C, D]) await db.query("INSERT INTO app_users (user_id,name,age,registered_at) VALUES (?, 'synthetic', 10, NOW())", [user]);
      await imageRepo.registerUploads({ ownerUserId: A, files: [{ imageId: shared, storageKey: shared + '.png', mimeType: 'image/png', sizeBytes: 1 }] });
      await imageRepo.activateUploads({ ownerUserId: A, imageIds: [shared] });
      await imageRepo.upsertGrant({ imageId: shared, granteeUserId: B, grantedByUserId: A, canView: true, canUseInChat: false });
      await imageRepo.upsertGrant({ imageId: shared, granteeUserId: C, grantedByUserId: A, canView: false, canUseInChat: true });
      for (const [user, grantee] of [[B, B], [C, C]]) {
        const rows = await imageRepo.getImagesWithGrantFor([shared], user);
        assert.equal(rows.length, 1, 'exactly one row per image for a recipient (the join must not multiply)');
        assert.equal(rows[0].grantee_user_id, grantee);
      }
      const none = await imageRepo.getImagesWithGrantFor([shared], D);
      assert.equal(none.length, 1);
      assert.equal(none[0].grant_id, null, 'D must not receive B\'s or C\'s grant');
      const auth = createImageAuthorizationService({ imageRepository: imageRepo });
      const can = async (user, action) => (await auth.authorizeImageAccess(shared, user, action)).allowed;
      assert.deepEqual([await can(B, 'view'), await can(B, 'use_in_chat')], [true, false]);
      assert.deepEqual([await can(C, 'view'), await can(C, 'use_in_chat')], [false, true]);
      assert.deepEqual([await can(D, 'view'), await can(D, 'use_in_chat')], [false, false]);
      assert.equal(await imageRepo.updateGrant({ imageId: shared, granteeUserId: D, canView: true }), 'not_found', 'D has no grant to update');
      await imageRepo.revokeGrant({ imageId: shared, granteeUserId: B });
      assert.equal(await can(B, 'view'), false);
      assert.equal(await can(C, 'use_in_chat'), true, 'revoking B leaves C untouched');
    });
    await run('recovery marker UPDATE is conditional on the registry on a real engine (EXISTS subquery, affected rows)', async () => {
      const memory = createConversationMemoryService({ db, fileStore: fs, storageRoot: root, logger: { warn() {} } });
      await memory.readForConversation(id, { userId: A });
      const marker = (owner) => db.query(RECOVERY_MARKER_SQL, ['SYNTHETIC', new Date(), id, id.toLowerCase(), owner]);
      const [[wrongOwner]] = [await marker(B)]; assert.equal(wrongOwner.affectedRows, 0, 'another owner never marks');
      const [[rightOwner]] = [await marker(A)]; assert.equal(rightOwner.affectedRows, 1, 'the verified owner marks while active');
      await db.query("UPDATE conversation_owners SET status = 'quarantined' WHERE conversation_id = ?", [id]);
      const [[quarantined]] = [await marker(A)]; assert.equal(quarantined.affectedRows, 0, 'a quarantined conversation is not marked');
      await db.query("UPDATE conversation_owners SET status = 'tombstone' WHERE conversation_id = ?", [id]);
      const [[tombstoned]] = [await marker(A)]; assert.equal(tombstoned.affectedRows, 0, 'a tombstoned conversation is not marked');
      await db.query("UPDATE conversation_owners SET status = 'active' WHERE conversation_id = ?", [id]);
    });
    await run('owner-bound backup fallback, unbound legacy file denial and isolated restore copy', async () => {
      const memory = createConversationMemoryService({ db, fileStore: fs, storageRoot: root, logger: { warn() {} } });
      const first = await memory.readForConversation(id, { userId: A });
      await memory.saveUpdatedDocument({ conversationId: id, owner: { userId: A }, content: first.content.replace('هنوز مشخص نشده است.', 'موضوع ساختگی') });
      const restored = root + '-restored';
      await fs.copy(root, restored, { overwrite: false, errorOnExist: true });
      try {
        const primary = path.join(restored, id + '.memory.md');
        const service = createConversationMemoryService({ db, fileStore: { ...fs, readFile: async (p, ...args) => { if (p === primary) throw Object.assign(new Error('synthetic fault'), { code: 'EIO' }); return fs.readFile(p, ...args); } }, storageRoot: restored });
        assert.equal((await service.readForConversation(id, { userId: A })).content, first.content);
        await assert.rejects(service.readForConversation(id, { userId: B }), { code: 'CONVERSATION_NOT_FOUND' });
      } finally { await fs.remove(restored); }
    });
    await run('ZERO-ROW UPDATE: a grant UPDATE for a recipient with no grant affects 0 rows and reports not_found (both flag modes)', async () => {
      const lonely = crypto.randomUUID();
      await imageRepo.registerUploads({ ownerUserId: A, files: [{ imageId: lonely, storageKey: lonely + '.png', mimeType: 'image/png', sizeBytes: 1 }] });
      await imageRepo.activateUploads({ ownerUserId: A, imageIds: [lonely] });
      const [direct] = await db.query("UPDATE image_access_grants SET can_view = 1 WHERE image_id = ? AND grantee_user_id = ?", [lonely, 'synthetic-nobody']);
      assert.equal(direct.affectedRows, 0);
      assert.equal(await imageRepo.updateGrant({ imageId: lonely, granteeUserId: 'synthetic-nobody', canView: true }), 'not_found');
      assert.equal(await imageRepo.revokeGrant({ imageId: lonely, granteeUserId: 'synthetic-nobody' }), false);
    });
    await run('REPEATED recovery marker: the same UPDATE twice (identical values) is a valid repeat in BOTH flag modes', async () => {
      const memory = createConversationMemoryService({ db, fileStore: fs, storageRoot: root, logger: { warn() {} } });
      await memory.readForConversation(id, { userId: A });
      const args = (when) => ['SYNTHETIC', when, id, id.toLowerCase(), A];
      const same = new Date('2026-01-01T00:00:00Z');
      const [first] = await db.query(RECOVERY_MARKER_SQL, args(same));
      const [second] = await db.query(RECOVERY_MARKER_SQL, args(same));
      assert.equal(first.affectedRows, 1);
      // ON: matched rows = 1. OFF: changed rows = 0 (identical values). The service must accept both.
      assert.ok(second.affectedRows === 1 || (foundRows === 'off' && second.affectedRows === 0), 'unexpected affectedRows ' + second.affectedRows + ' with foundRows=' + foundRows);
      const primary = path.join(root, id + '.memory.md');
      const service = createConversationMemoryService({ db, fileStore: { ...fs, readFile: async (p, ...a) => { if (p === primary) throw Object.assign(new Error('synthetic fault'), { code: 'EIO' }); return fs.readFile(p, ...a); } }, storageRoot: root, logger: { warn() {} } });
      const one = await service.readForConversation(id, { userId: A });
      const two = await service.readForConversation(id, { userId: A }); // a repeat inside the same second
      assert.equal(one.content, two.content);
    });
    await run('DETERMINISTIC BARRIER: a grant PATCH blocks on a real row lock held by another connection and then sees the committed row', async () => {
      const lockImage = crypto.randomUUID(), C = 'synthetic-owner-C';
      await db.query("INSERT IGNORE INTO app_users (user_id,name,age,registered_at) VALUES (?, 'synthetic', 10, NOW())", [C]);
      await imageRepo.registerUploads({ ownerUserId: A, files: [{ imageId: lockImage, storageKey: lockImage + '.png', mimeType: 'image/png', sizeBytes: 1 }] });
      await imageRepo.activateUploads({ ownerUserId: A, imageIds: [lockImage] });
      await imageRepo.upsertGrant({ imageId: lockImage, granteeUserId: C, grantedByUserId: A, canView: true, canUseInChat: true });
      const holder = await db.getConnection();
      try {
        await holder.beginTransaction();
        await holder.query('SELECT grant_id FROM image_access_grants WHERE image_id = ? AND grantee_user_id = ? FOR UPDATE', [lockImage, C]);
        let finished = false;
        const waiting = imageRepo.updateGrant({ imageId: lockImage, granteeUserId: C, canUseInChat: false }).then((r) => { finished = true; return r; });
        await new Promise((resolve) => setTimeout(resolve, 700));
        assert.equal(finished, false, 'the PATCH must be waiting on the row lock');
        await holder.query('UPDATE image_access_grants SET can_view = 0 WHERE image_id = ? AND grantee_user_id = ?', [lockImage, C]);
        await holder.commit(); // the holder removed can_view; the waiting PATCH then removes can_use_in_chat
        assert.equal(await waiting, 'would_remove_all', 'evaluated against the COMMITTED row: nothing would be left');
        const row = await imageRepo.getGrant(lockImage, C);
        assert.equal(Number(row.can_view), 0);
        assert.equal(Number(row.can_use_in_chat), 1, 'the second removal did not undo or repeat the first');
      } finally { holder.release(); }
    });
    await run('manifest protected transaction, signed plan, durable commit, idempotent retry and halfway rollback', async () => {
      const keys = crypto.generateKeyPairSync('ed25519'), freshId = crypto.randomUUID();
      const parsed = parseManifest(JSON.stringify({ version: 1, entries: [{ kind: 'conversation', conversationId: freshId, ownerUserId: A, evidence: 'Synthetic isolated support approval evidence', approvedBy: 'synthetic-reviewer', approvedAt: new Date().toISOString() }] }));
      const args = { db: db.pool, ...parsed, approvalToken: parsed.sha256, publicKey: keys.publicKey, writersQuiesced: true, memoryDir: root, uploadsDir: root, fsApi: fs };
      const payload = { manifestSha256: parsed.sha256, planSha256: planSha256(await planManifest(args)), approvedBy: 'synthetic-reviewer', approvedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 3600000).toISOString(), changeTicket: 'synthetic-sql-test', maintenanceWindow: 'isolated-test' };
      args.approval = { payload, signature: crypto.sign(null, Buffer.from(JSON.stringify(payload)), keys.privateKey).toString('base64') };
      assert.equal((await applyManifest(args))[0].written, true);
      assert.equal((await applyManifest(args))[0].replay, true);
      const [[record]] = await db.query('SELECT status FROM ownership_manifest_runs WHERE run_id=?', [(await applyManifest(args))[0].runId]);
      assert.equal(record.status, 'committed');
      const next = crypto.randomUUID();
      const p2 = parseManifest(JSON.stringify({ version: 1, entries: [{ ...JSON.parse(JSON.stringify({ kind: 'conversation', conversationId: next, ownerUserId: A, evidence: 'Synthetic fault injection approval evidence', approvedBy: 'synthetic-reviewer', approvedAt: new Date().toISOString() })) }] }));
      const failing = { ...args, ...p2, approvalToken: p2.sha256 };
      const p = { ...payload, manifestSha256: p2.sha256, planSha256: planSha256(await planManifest(failing)) };
      failing.approval = { payload: p, signature: crypto.sign(null, Buffer.from(JSON.stringify(p)), keys.privateKey).toString('base64') };
      failing.db = { query: db.pool.query.bind(db.pool), getConnection: async () => {
        const c = await db.getConnection();
        return { query: async (sql, params) => { if (sql.startsWith("UPDATE ownership_manifest_runs SET status = 'committed'")) throw new Error('synthetic before-commit fault'); return c.query(sql, params); }, beginTransaction: c.beginTransaction.bind(c), commit: c.commit.bind(c), rollback: c.rollback.bind(c), release: c.release.bind(c), destroy: c.destroy.bind(c) };
      } };
      await assert.rejects(applyManifest(failing), /synthetic before-commit fault/);
      const [[counts]] = await db.query('SELECT COUNT(*) AS n FROM conversation_owners WHERE conversation_id=?', [next]);
      assert.equal(Number(counts.n), 0);
    });
    await run('Noa wallet/ledger RESTRICT blocks hard deletion and rolls back tombstones and grants', async () => {
      const [wallet] = await db.query('INSERT INTO app_noa_wallets (user_id,available_balance,reserved_balance) VALUES (?,10,0)', [A]);
      await db.query(`INSERT INTO app_noa_transaction_logs (transaction_id,wallet_id,entry_type,amount,available_delta,reserved_delta,available_before,available_after,reserved_before,reserved_after,reference_type,reference_id,idempotency_key_hash,payload_hash,actor_type)
        VALUES (?,?,'synthetic_credit',10,10,0,0,10,0,0,'synthetic','integration',UNHEX(SHA2('synthetic-noa',256)),UNHEX(SHA2('synthetic',256)),'system')`, [crypto.randomUUID(), wallet.insertId]);
      const [before] = await db.query('SELECT * FROM app_noa_wallets WHERE user_id=?', [A]);
      await assert.rejects(new UserRepository(db).deleteUserAndConversations(A), { code: 'ER_ROW_IS_REFERENCED_2' });
      assert.equal(await conversations.getConversationOwnerId(id), A);
      const [after] = await db.query('SELECT * FROM app_noa_wallets WHERE user_id=?', [A]);
      assert.deepEqual(after, before);
    });
    await run('stored-image path checks on a real file system (the symlink case needs a Linux host)', async () => {
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'danoa-fs-real-')), outside = path.join(os.tmpdir(), 'danoa-fs-outside-' + process.pid + '.png');
      try {
        const ok = crypto.randomUUID(), link = crypto.randomUUID(), folder = crypto.randomUUID(), gone = crypto.randomUUID();
        await fs.writeFile(path.join(dir, ok + '.png'), 'x'); await fs.writeFile(outside, 'outside'); await fs.mkdir(path.join(dir, folder + '.png'));
        await fs.symlink(outside, path.join(dir, link + '.png'));
        const rootReal = await resolveRoot(dir, fs);
        const verdict = (imageId, storageKey) => inspectStoredImage({ root: rootReal, storageKey, imageId, fsApi: fs });
        assert.equal(await verdict(ok, ok + '.png'), 'ok');
        assert.equal(await verdict(link, link + '.png'), 'invalid_path', 'a symlink is never followed');
        assert.equal(await verdict(folder, folder + '.png'), 'not_regular_file');
        assert.equal(await verdict(gone, gone + '.png'), 'missing_file');
        assert.equal(await verdict(ok, '../' + ok + '.png'), 'invalid_path');
        assert.equal(await verdict(ok, gone + '.png'), 'inconsistent_metadata');
        console.log('filesystem platform: ' + process.platform + (process.platform === 'linux' ? '' : ' (NOT the production OS: Linux behaviour remains unverified)'));
      } finally { await fs.remove(dir); await fs.remove(outside); }
    });
    console.log(JSON.stringify({ coverage: {
      covered: ['empty + legacy-ENUM schema', 'migrations 060-064 rerun on one connection', 'concurrent claims', 'multi-recipient grants', 'grant PATCH races and a deterministic row-lock barrier', 'zero-row UPDATE and repeated marker with foundRows=' + foundRows, 'manifest transaction and halfway rollback', 'Noa RESTRICT on hard deletion'],
      notCovered: ['COMMIT outcome unknown / connection loss before or after ack (needs a proxy that drops the socket)', 'a FULL database restore drill (this runner only copies memory FILES into a second directory)', 'power loss or process crash', 'DDL interrupted half-way (only whole-migration reruns are exercised)', 'Production engine version (unknown from code)']
    } }));
    console.log('SQL checks passed on this disposable target only. Production, crash/power-loss recovery and any fallback release remain unverified.');
  } finally {
    if (root) await fs.remove(root);
    await connection.end(); await db.close();
  }
}
if (require.main === module) main().catch(error => { console.error('Integration preparation/test stopped:', error.code || error.message); process.exitCode = 1; });
module.exports = { main };
