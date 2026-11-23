'use strict';
// Operations-only probe. Run exclusively in the network namespace of the
// disposable restored database, without production env or application mounts.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const mysql = require('/app/backend/node_modules/mysql2/promise');
const { ConversationRepository } = require('/app/backend/src/repositories/ConversationRepository');
const { ImageOwnershipRepository } = require('/app/backend/src/repositories/ImageOwnershipRepository');
const { createImageAuthorizationService } = require('/app/backend/src/modules/uploads/image-authorization.service');

(async () => {
  assert.equal(process.env.MARIADB_DATABASE, 'restore_check');
  const pool = mysql.createPool({ host: '127.0.0.1', user: 'root', password: process.env.MARIADB_ROOT_PASSWORD,
    database: 'restore_check', charset: 'utf8mb4', connectionLimit: 4 });
  const suffix = crypto.randomUUID();
  const a = 'release-test-a-' + suffix, b = 'release-test-b-' + suffix;
  const race = crypto.randomUUID(), legacy = crypto.randomUUID(), shared = crypto.randomUUID(), image = crypto.randomUUID();
  const db = { init: async () => {}, query: (...args) => pool.query(...args), getConnection: () => pool.getConnection() };
  const counts = async () => {
    const result = {};
    for (const table of ['app_users','app_conversations','app_noa_wallets','app_noa_reservations','app_noa_transaction_logs']) {
      const [rows] = await pool.query('SELECT COUNT(*) AS n FROM ' + table);
      result[table] = String(rows[0].n);
    }
    return result;
  };
  let before;
  const passed = [];
  try {
    const [[name]] = await pool.query('SELECT DATABASE() AS name');
    assert.equal(name.name, 'restore_check');
    before = await counts();
    await pool.query('INSERT INTO app_users (user_id,name,age,registered_at) VALUES (?, ?, 18, NOW()), (?, ?, 18, NOW())',
      [a,'Synthetic release A',b,'Synthetic release B']);
    const conv = new ConversationRepository(db);
    const outcomes = await Promise.all([conv.authorizeConversation({conversationId:race,userId:a}),conv.authorizeConversation({conversationId:race,userId:b})]);
    assert.equal(outcomes.filter(x=>x==='owner').length,1);
    const winner = outcomes[0]==='owner'?a:b, loser=winner===a?b:a;
    await conv.ensureConversation(winner,race);
    await assert.rejects(()=>conv.ensureConversation(loser,race),{code:'CONVERSATION_NOT_FOUND'});
    passed.push('concurrent_claim_has_exactly_one_owner_and_loser_cannot_write');

    await pool.query("INSERT INTO app_conversations (user_id,conversation_id,title,messages,created_at,updated_at) VALUES (?,?,'','[]',NOW(),NOW())",[a,legacy]);
    assert.equal(await conv.authorizeConversation({conversationId:legacy,userId:a}),'denied');
    conv.ownership.setLegacyClaimProvider(async()=>true);
    assert.equal(await conv.authorizeConversation({conversationId:legacy,userId:a}),'owner');
    assert.equal(await conv.authorizeConversation({conversationId:legacy,userId:b}),'denied');
    passed.push('legacy_claim_is_opt_in_and_never_transfers_ownership');

    await pool.query("INSERT INTO app_conversations (user_id,conversation_id,title,messages,created_at,updated_at) VALUES (?,?,'','[]',NOW(),NOW()), (?,?,'','[]',NOW(),NOW())",[a,shared,b,shared]);
    assert.equal(await conv.authorizeConversation({conversationId:shared,userId:a}),'denied');
    assert.equal(await conv.authorizeConversation({conversationId:shared,userId:b}),'denied');
    const [[state]] = await pool.query('SELECT status FROM conversation_owners WHERE conversation_id=?',[shared]);
    assert.equal(state.status,'quarantined');
    passed.push('ambiguous_legacy_is_quarantined_for_both_users');

    const images = new ImageOwnershipRepository(db);
    const auth = createImageAuthorizationService({imageRepository:images});
    await images.registerUploads({ownerUserId:a,files:[{imageId:image,storageKey:image+'.png',mimeType:'image/png',sizeBytes:10}]});
    assert.equal((await auth.authorizeImageAccess(image,a,'view')).allowed,true);
    assert.equal((await auth.authorizeImageAccess(image,b,'view')).allowed,false);
    await images.upsertGrant({imageId:image,granteeUserId:b,grantedByUserId:a,canView:true,canUseInChat:false});
    assert.equal((await auth.authorizeImageAccess(image,b,'view')).allowed,true);
    assert.equal((await auth.authorizeImageAccess(image,b,'use_in_chat')).allowed,false);
    await images.updateGrant({imageId:image,granteeUserId:b,canView:true,canUseInChat:true});
    assert.equal((await auth.authorizeImageAccess(image,b,'use_in_chat')).allowed,true);
    await images.revokeGrant({imageId:image,granteeUserId:b});
    assert.equal((await auth.authorizeImageAccess(image,b,'view')).allowed,false);
    passed.push('real_sql_grants_separate_view_from_use_and_revoke_immediately');

    await conv.ownership.tombstoneOwnedBy(winner);
    assert.equal(await conv.authorizeConversation({conversationId:race,userId:loser}),'denied');
    await images.setImageStatus(image,'owner_deleted');
    assert.equal((await auth.authorizeImageAccess(image,a,'view')).allowed,false);
    passed.push('tombstones_and_deleted_owner_images_stay_inaccessible');
  } finally {
    // Every cleanup target is one of this probe's random synthetic identifiers.
    await pool.query('DELETE FROM image_access_grants WHERE image_id=?',[image]);
    await pool.query('DELETE FROM uploaded_images WHERE image_id=?',[image]);
    await pool.query('DELETE FROM conversation_owners WHERE conversation_id IN (?)',[[race,legacy,shared]]);
    await pool.query('DELETE FROM app_users WHERE user_id IN (?)',[[a,b]]);
    if (before) assert.deepEqual(await counts(),before);
    await pool.end();
  }
  console.log(JSON.stringify({database:'disposable_restore_only',passed,fixture_cleanup:'verified',noa_counts:'unchanged'}));
})().catch(()=>{console.error('Isolated ownership SQL probe failed; no private values emitted.');process.exitCode=1;});
