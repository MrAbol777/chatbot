'use strict';

// The registry of who owns a conversation id.
//
// Rules (see docs/image-sharing-api.md for the same ideas applied to images):
//   - A conversation id that is a UUID is GLOBAL: one immutable owner. The row of
//     conversation_owners is the source of truth, and its UNIQUE key
//     (conversation_id, scope_user_id) arbitrates simultaneous claims: the first
//     INSERT wins, nobody can replace it, and a loser never writes anything.
//   - Every other id ("default", legacy ids, anything typed by a client) is
//     USER-LOCAL: it is scoped by user_id in every query of the application and
//     has no memory document, so it never enters this registry.
//   - A conversation that already has rows in app_conversations but no registry
//     row (history from before the registry) is NEVER assigned by "the oldest
//     row". With several holders it is quarantined (nobody can use it until a
//     person reviews it); with one holder it is claimed only when the setting
//     ownership.legacy_single_row_claim is on, otherwise it stays unregistered
//     and denied until an approved backfill.
//   - Deleting an account turns what it owned into a tombstone, which nobody can
//     claim or use.

const { validate: isUuid } = require('uuid');

const SOURCES = Object.freeze({
  firstUse: 'first_use',
  legacySingleRow: 'legacy_single_row',
  legacyAmbiguous: 'legacy_ambiguous'
});

const canonicalId = (value) => String(value ?? '').trim().toLowerCase();
const isGlobalConversationId = (value) => isUuid(String(value ?? '').trim());

class ConversationOwnershipRepository {
  constructor(db, { legacyClaimEnabled = async () => false, now = () => new Date() } = {}) {
    this.db = db;
    this.legacyClaimEnabled = legacyClaimEnabled;
    this.now = now;
  }

  // The settings repository is built after this one; it plugs its reader in later.
  setLegacyClaimProvider(provider) {
    this.legacyClaimEnabled = typeof provider === 'function' ? provider : async () => false;
  }

  isGlobalId(conversationId) {
    return isGlobalConversationId(conversationId);
  }

  async getOwnership(conversationId) {
    await this.db.init();
    const [rows] = await this.db.query(
      "SELECT conversation_id, owner_user_id, status, claim_source FROM conversation_owners WHERE conversation_id = ? AND scope_user_id = '' LIMIT 1",
      [canonicalId(conversationId)]
    );
    return rows[0] || null;
  }

  // The active owner of a conversation, or null (no record, quarantined, tombstone).
  async getActiveOwnerId(conversationId) {
    const row = await this.getOwnership(conversationId);
    return row && row.status === 'active' && row.owner_user_id ? String(row.owner_user_id) : null;
  }

  // Decides, for ONE user and many GLOBAL conversation ids, what each id means:
  //   'owner'  the user owns it (claimed now or before)
  //   'denied' somebody else owns it, or it is quarantined / a tombstone / unregistered
  // Never more than a handful of statements, however many ids there are.
  async resolveMany({ conversationIds, userId, claim = true }) {
    const user = String(userId ?? '').trim();
    const ids = [...new Set((Array.isArray(conversationIds) ? conversationIds : []).map(canonicalId).filter(Boolean))];
    const result = new Map();
    if (ids.length === 0) return result;
    if (!user) {
      for (const id of ids) result.set(id, { access: 'denied', reason: 'no_user' });
      return result;
    }
    await this.db.init();

    const read = async (wanted) => {
      const [rows] = await this.db.query(
        "SELECT conversation_id, owner_user_id, status FROM conversation_owners WHERE scope_user_id = '' AND conversation_id IN (?)",
        [wanted]
      );
      return new Map(rows.map((row) => [canonicalId(row.conversation_id), row]));
    };
    const judge = (row) => {
      if (!row) return null;
      if (row.status === 'tombstone') return { access: 'denied', reason: 'tombstone' };
      if (row.status !== 'active') return { access: 'denied', reason: row.status };
      return String(row.owner_user_id) === user ? { access: 'owner', reason: 'owner' } : { access: 'denied', reason: 'other_owner' };
    };

    let known = await read(ids);
    const missing = [];
    for (const id of ids) {
      const verdict = judge(known.get(id));
      if (verdict) result.set(id, verdict); else missing.push(id);
    }
    if (missing.length === 0) return result;
    if (!claim) {
      for (const id of missing) result.set(id, { access: 'denied', reason: 'unregistered' });
      return result;
    }

    // Who held these ids before the registry existed? One grouped query.
    const [holderRows] = await this.db.query(
      'SELECT conversation_id, COUNT(DISTINCT user_id) AS holders, MIN(user_id) AS only_user FROM app_conversations WHERE conversation_id IN (?) GROUP BY conversation_id',
      [missing]
    );
    const holders = new Map(holderRows.map((row) => [canonicalId(row.conversation_id), row]));
    let legacyAllowed = null;
    const inserts = [];
    for (const id of missing) {
      const held = holders.get(id);
      if (!held) {
        inserts.push([id, user, 'active', SOURCES.firstUse]);
      } else if (Number(held.holders) > 1) {
        inserts.push([id, null, 'quarantined', SOURCES.legacyAmbiguous]);
      } else if (String(held.only_user) === user) {
        if (legacyAllowed === null) legacyAllowed = Boolean(await this.legacyClaimEnabled());
        if (legacyAllowed) inserts.push([id, user, 'active', SOURCES.legacySingleRow]);
        else result.set(id, { access: 'denied', reason: 'legacy_unregistered' });
      } else {
        result.set(id, { access: 'denied', reason: 'legacy_unregistered' });
      }
    }

    if (inserts.length > 0) {
      const stamp = this.now();
      const placeholders = inserts.map(() => "(?, 'global', '', ?, ?, ?, ?, ?)").join(', ');
      const params = inserts.flatMap(([id, owner, status, source]) => [id, owner, status, source, stamp, stamp]);
      // The unique key decides. An existing row is never touched: id = id is a no-op.
      await this.db.query(
        `INSERT INTO conversation_owners (conversation_id, ownership_scope, scope_user_id, owner_user_id, status, claim_source, created_at, updated_at)
         VALUES ${placeholders}
         ON DUPLICATE KEY UPDATE id = id`,
        params
      );
      known = await read(inserts.map(([id]) => id));
      for (const [id] of inserts) {
        result.set(id, judge(known.get(id)) || { access: 'denied', reason: 'unregistered' });
      }
    }
    return result;
  }

  async authorize({ conversationId, userId, claim = true }) {
    const id = canonicalId(conversationId);
    const verdicts = await this.resolveMany({ conversationIds: [id], userId, claim });
    return verdicts.get(id) || { access: 'denied', reason: 'unknown' };
  }

  // Account deletion: what the user owned stays owned, by nobody.
  async tombstoneOwnedBy(userId, executor = this.db) {
    const stamp = this.now();
    await executor.query(
      "UPDATE conversation_owners SET status = 'tombstone', updated_at = ? WHERE owner_user_id = ? AND status = 'active'",
      [stamp, String(userId)]
    );
  }
}

module.exports = {
  ConversationOwnershipRepository,
  OWNERSHIP_SOURCES: SOURCES,
  canonicalConversationId: canonicalId,
  isGlobalConversationId
};
