'use strict';
const { validate: isUuid, v4: uuidv4 } = require('uuid');
const canonicalId = value => String(value ?? '').trim().toLowerCase();
const isGlobalConversationId = value => isUuid(String(value ?? '').trim());

// UUID possession and absence of historical evidence are never authority.
// Only allocateNew (server-generated id) or an independently approved manifest
// can establish ownership. Reads, chat, sync and retries never establish it.
class ConversationOwnershipRepository {
  constructor(db, { now = () => new Date(), generateId = uuidv4 } = {}) {
    this.db = db;
    this.now = now;
    this.generateId = generateId;
  }
  // Retained for older callers; the unsafe setting deliberately has no effect.
  setLegacyClaimProvider() {}
  isGlobalId(id) { return isGlobalConversationId(id); }
  async getOwnership(id) {
    await this.db.init();
    const [rows] = await this.db.query("SELECT conversation_id, owner_user_id, status, claim_source FROM conversation_owners WHERE conversation_id = ? AND scope_user_id = '' LIMIT 1", [canonicalId(id)]);
    return rows[0] || null;
  }
  async getActiveOwnerId(id) {
    const row = await this.getOwnership(id);
    return row?.status === 'active' && row.owner_user_id ? String(row.owner_user_id) : null;
  }
  async resolveMany({ conversationIds, userId }) {
    const ids = [...new Set((conversationIds || []).map(canonicalId).filter(Boolean))];
    const user = String(userId ?? '').trim();
    if (!ids.length) return new Map();
    if (!user) return new Map(ids.map(id => [id, { access: 'denied', reason: 'no_user' }]));
    await this.db.init();
    const [rows] = await this.db.query("SELECT conversation_id, owner_user_id, status FROM conversation_owners WHERE scope_user_id = '' AND conversation_id IN (?)", [ids]);
    const known = new Map(rows.map(row => [canonicalId(row.conversation_id), row]));
    return new Map(ids.map(id => {
      const row = known.get(id);
      return [id, row?.status === 'active' && String(row.owner_user_id) === user
        ? { access: 'owner', reason: 'owner' }
        : { access: 'denied', reason: !row ? 'unregistered' : row.status !== 'active' ? row.status : 'other_owner' }];
    }));
  }
  async authorize({ conversationId, userId }) {
    return (await this.resolveMany({ conversationIds: [conversationId], userId })).get(canonicalId(conversationId)) || { access: 'denied', reason: 'unknown' };
  }
  async allocateNew(userId) {
    const user = String(userId ?? '').trim();
    if (!user) throw Object.assign(new Error('AUTHENTICATED_USER_REQUIRED'), { code: 'AUTHENTICATED_USER_REQUIRED' });
    await this.db.init();
    const connection = await this.db.getConnection();
    try {
      await connection.beginTransaction();
      // Serialize creation with account deletion. A principal checked earlier in
      // the request may have been deleted before registration reaches the DB.
      const [users] = await connection.query('SELECT user_id FROM app_users WHERE user_id = ? LIMIT 1 FOR UPDATE', [user]);
      if (!users.length) throw Object.assign(new Error('AUTHENTICATED_USER_REQUIRED'), { code: 'AUTHENTICATED_USER_REQUIRED' });
      // No caller-supplied UUID. A plain INSERT and the unique key protect *all*
      // existing rows, including a tombstone owned by the same account.
      for (let attempt = 0; attempt < 5; attempt++) {
        const id = canonicalId(this.generateId());
        if (!isUuid(id)) throw new Error('INVALID_SERVER_CONVERSATION_ID');
        const stamp = this.now();
        try {
          await connection.query(`INSERT INTO conversation_owners (conversation_id, ownership_scope, scope_user_id, owner_user_id, status, claim_source, created_at, updated_at)
            VALUES (?, 'global', '', ?, 'active', 'server_created', ?, ?)`, [id, user, stamp, stamp]);
          await connection.commit();
          return id;
        } catch (error) {
          if (error?.code !== 'ER_DUP_ENTRY') throw error;
        }
      }
      throw Object.assign(new Error('CONVERSATION_ALLOCATION_CONFLICT'), { code: 'CONVERSATION_ALLOCATION_CONFLICT' });
    } catch (error) { await connection.rollback(); throw error; }
    finally { connection.release(); }
  }
  // Run within account deletion's transaction. Incomplete historical evidence
  // cannot free an id: all unregistered ids remain denied even without a tombstone.
  async reserveIdsHeldBy(userId, executor = this.db) {
    const stamp = this.now();
    const uuid = "'^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'";
    for (const table of ['app_conversations', 'app_chat_messages', 'app_chat_turns', 'app_chat_feedback', 'input_optimizations', 'image_generations', 'app_image_draft_operations']) {
      try { await executor.query(`INSERT INTO conversation_owners (conversation_id, ownership_scope, scope_user_id, owner_user_id, status, claim_source, created_at, updated_at)
        SELECT DISTINCT LOWER(c.conversation_id), 'global', '', NULL, 'tombstone', 'deleted_owner', ?, ?
        FROM ${table} c WHERE c.user_id = ? AND c.conversation_id REGEXP ${uuid}
        ON DUPLICATE KEY UPDATE id = id`, [stamp, stamp, String(userId)]); }
      catch (error) {
        // This feature creates its table lazily. Other missing tables/errors
        // fail closed, rolling the account deletion back.
        if (table !== 'app_image_draft_operations' || error?.code !== 'ER_NO_SUCH_TABLE') throw error;
      }
    }
  }
  async tombstoneOwnedBy(userId, executor = this.db) {
    await executor.query("UPDATE conversation_owners SET status = 'tombstone', updated_at = ? WHERE owner_user_id = ? AND status = 'active'", [this.now(), String(userId)]);
  }
}
module.exports = { ConversationOwnershipRepository, canonicalConversationId: canonicalId, isGlobalConversationId };
