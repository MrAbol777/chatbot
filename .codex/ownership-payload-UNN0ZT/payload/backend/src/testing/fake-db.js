'use strict';

// An in-memory stand-in for DatabaseClient, for tests only. It understands exactly the statements
// the real repositories run (users, conversations, the ownership registries, memory-document
// metadata, uploaded images and their grants), keeps the uniqueness rules the schema has, and
// takes a snapshot on beginTransaction so a rollback really undoes what a transaction did.
//
// It does NOT parse SQL: a statement is recognised by its text. A change to a repository's SQL
// that this file does not recognise throws, so the tests fail loudly instead of passing silently.
// What it cannot show is that the SQL is valid MariaDB/MySQL: that needs a real database.

const clone = (value) => JSON.parse(JSON.stringify(value));
const same = (a, b) => String(a ?? '').toLowerCase() === String(b ?? '').toLowerCase();

function createFakeDb({ hooks = {} } = {}) {
  const state = {
    users: [], guardians: [], children: [], conversations: [], owners: [], documents: [], images: [], grants: [],
    writes: {
      userUpdates: [], userInserts: [], childWrites: [], conversationInserts: [], conversationSaves: [],
      ownerInserts: [], imageInserts: []
    },
    counts: { ownerSelects: 0, holderSelects: 0, statements: 0 },
    nextId: 1,
    nextOwnerId: 1,
    nextGrantId: 1
  };
  const snapshot = () => clone({ users: state.users, guardians: state.guardians, children: state.children, conversations: state.conversations, owners: state.owners, documents: state.documents, images: state.images, grants: state.grants });

  async function run(sql, params = []) {
    const s = String(sql).replace(/\s+/g, ' ').trim();
    state.counts.statements += 1;
    if (typeof hooks.beforeQuery === 'function') await hooks.beforeQuery(s, params);

    // ── users, guardians, children ────────────────────────────────────────────
    if (s.includes('FROM app_users u') && s.includes('WHERE u.user_id')) return [state.users.filter((u) => u.user_id === params[0])];
    if (s.startsWith('SELECT * FROM app_users WHERE user_id')) return [state.users.filter((u) => u.user_id === params[0]).slice(0, 1)];
    if (s.startsWith('SELECT user_id FROM app_users WHERE user_id')) return [state.users.filter((u) => u.user_id === params[0]).slice(0, 1).map((u) => ({ user_id: u.user_id }))];
    if (s.startsWith('SELECT * FROM app_users WHERE phone')) return [state.users.filter((u) => u.phone === params[0]).slice(0, 1)];
    if (s.startsWith('UPDATE app_users SET name')) {
      state.writes.userUpdates.push({ user_id: params[4], name: params[0], age: params[1], phone: params[2] });
      const user = state.users.find((u) => u.user_id === params[4]);
      if (user) Object.assign(user, { name: params[0], age: params[1], phone: params[2] });
      return [{ affectedRows: 1 }];
    }
    if (s.startsWith('INSERT INTO app_users')) {
      state.writes.userInserts.push(params[0]);
      state.users.push({ user_id: params[0], name: params[1], age: params[2], phone: params[3], is_banned: 0 });
      return [{ affectedRows: 1 }];
    }
    if (s.startsWith('DELETE FROM app_users WHERE user_id')) {
      const before = state.users.length;
      state.users = state.users.filter((u) => u.user_id !== params[0]);
      // ON DELETE CASCADE of app_conversations and app_children; the ownership tables have no such key.
      state.conversations = state.conversations.filter((c) => c.user_id !== params[0]);
      state.children = state.children.filter((c) => c.child_id !== params[0]);
      return [{ affectedRows: before - state.users.length }];
    }
    if (s.startsWith('SELECT guardian_id FROM app_guardians')) return [state.guardians.filter((g) => g.phone === params[0])];
    if (s.startsWith('INSERT INTO app_guardians')) { state.guardians.push({ guardian_id: params[0], phone: params[1] }); return [{ affectedRows: 1 }]; }
    if (s.startsWith('UPDATE app_guardians')) return [{ affectedRows: 1 }];
    if (s.startsWith('INSERT INTO app_children')) {
      state.writes.childWrites.push(params[0]);
      const row = { child_id: params[0], guardian_id: params[1], name: params[2], age: params[3], avatar: params[4], grade: params[5], safety_level: params[6], guardian_consent_at: params[7] };
      const at = state.children.findIndex((c) => c.child_id === params[0]);
      if (at >= 0) state.children[at] = row; else state.children.push(row);
      return [{ affectedRows: 1 }];
    }
    if (s.startsWith('SELECT COUNT(*) AS c FROM app_conversations WHERE user_id')) return [[{ c: state.conversations.filter((c) => c.user_id === params[0]).length }]];

    // ── conversations ─────────────────────────────────────────────────────────
    if (s.startsWith('INSERT INTO app_conversations') && s.includes('messages = VALUES(messages)') && s.includes('title = CASE')) {
      // replaceUserConversations: [user, conversation, title, pinned, messages, created, updated]
      const row = state.conversations.find((c) => c.user_id === params[0] && c.conversation_id === params[1]);
      if (row) { row.messages = params[4]; row.title = params[2]; }
      else { state.conversations.push({ id: state.nextId++, user_id: params[0], conversation_id: params[1], title: params[2], messages: params[4] }); state.writes.conversationInserts.push([params[0], params[1]]); }
      return [{ affectedRows: 1 }];
    }
    if (s.startsWith('INSERT INTO app_conversations') && s.includes('messages = VALUES(messages)')) {
      const row = state.conversations.find((c) => c.user_id === params[0] && c.conversation_id === params[1]);
      state.writes.conversationSaves.push([params[0], params[1]]);
      if (row) row.messages = params[2];
      else { state.conversations.push({ id: state.nextId++, user_id: params[0], conversation_id: params[1], messages: params[2] }); state.writes.conversationInserts.push([params[0], params[1]]); }
      return [{ affectedRows: 1 }];
    }
    if (s.startsWith('INSERT INTO app_conversations')) {
      if (!state.conversations.some((c) => c.user_id === params[0] && c.conversation_id === params[1])) {
        state.conversations.push({ id: state.nextId++, user_id: params[0], conversation_id: params[1], messages: params[3] });
        state.writes.conversationInserts.push([params[0], params[1]]);
      }
      return [{ affectedRows: 1 }];
    }
    if (s.startsWith('SELECT * FROM app_conversations WHERE user_id')) {
      return [state.conversations.filter((c) => c.user_id === String(params[0])).map((c) => ({ conversation_id: c.conversation_id, title: c.title || '', messages: c.messages, pinned: 0 }))];
    }
    if (s.startsWith('SELECT messages FROM app_conversations WHERE user_id')) {
      return [state.conversations.filter((c) => c.user_id === String(params[0]) && c.conversation_id === params[1]).slice(0, 1).map((c) => ({ messages: c.messages }))];
    }

    // ── conversation ownership registry ───────────────────────────────────────
    if (s.startsWith('SELECT conversation_id, owner_user_id, status FROM conversation_owners') && s.includes('IN (?)')) {
      state.counts.ownerSelects += 1;
      const wanted = new Set((Array.isArray(params[0]) ? params[0] : [params[0]]).map((id) => String(id).toLowerCase()));
      return [state.owners.filter((o) => o.scope_user_id === '' && wanted.has(o.conversation_id.toLowerCase())).map((o) => ({ conversation_id: o.conversation_id, owner_user_id: o.owner_user_id, status: o.status }))];
    }
    if (s.startsWith('SELECT conversation_id, COUNT(DISTINCT user_id) AS holders')) {
      state.counts.holderSelects += 1;
      const wanted = new Set((Array.isArray(params[0]) ? params[0] : [params[0]]).map((id) => String(id).toLowerCase()));
      const groups = new Map();
      for (const c of state.conversations) {
        const key = c.conversation_id.toLowerCase();
        if (!wanted.has(key)) continue;
        const entry = groups.get(key) || { conversation_id: c.conversation_id, users: new Set() };
        entry.users.add(c.user_id);
        groups.set(key, entry);
      }
      return [[...groups.values()].map((g) => ({ conversation_id: g.conversation_id, holders: g.users.size, only_user: [...g.users].sort()[0] }))];
    }
    if (s.startsWith('INSERT INTO conversation_owners') && s.includes('ON DUPLICATE KEY UPDATE id = id')) {
      // Rows of 6 parameters: id, owner, status, source, created, updated (scope is the literal 'global' / '').
      for (let at = 0; at < params.length; at += 6) {
        const [conversationId, owner, status, source] = params.slice(at, at + 6);
        const exists = state.owners.some((o) => o.scope_user_id === '' && o.conversation_id.toLowerCase() === String(conversationId).toLowerCase());
        if (exists) continue; // the UNIQUE key (conversation_id, scope_user_id) refuses; id = id changes nothing
        state.owners.push({ id: state.nextOwnerId++, conversation_id: conversationId, scope_user_id: '', owner_user_id: owner, status, claim_source: source });
        state.writes.ownerInserts.push([conversationId, owner, status, source]);
      }
      return [{ affectedRows: 1 }];
    }
    if (s.startsWith('SELECT owner_user_id, status FROM conversation_owners WHERE conversation_id')) {
      state.counts.ownerSelects += 1;
      return [state.owners.filter((o) => o.scope_user_id === '' && same(o.conversation_id, params[0])).slice(0, 1).map((o) => ({ owner_user_id: o.owner_user_id, status: o.status }))];
    }
    if (s.startsWith('SELECT conversation_id, owner_user_id, status, claim_source FROM conversation_owners WHERE conversation_id')) {
      return [state.owners.filter((o) => o.scope_user_id === '' && same(o.conversation_id, params[0])).slice(0, 1).map((o) => ({ ...o }))];
    }
    if (s.startsWith("UPDATE conversation_owners SET status = 'tombstone'")) {
      let changed = 0;
      for (const o of state.owners) if (o.owner_user_id === params[1] && o.status === 'active') { o.status = 'tombstone'; changed += 1; }
      return [{ affectedRows: changed }];
    }

    // ── memory document metadata ──────────────────────────────────────────────
    if (s.startsWith('CREATE TABLE')) return [{}];
    if (s.startsWith('SELECT * FROM conversation_documents WHERE conversation_id')) return [state.documents.filter((d) => d.conversation_id === params[0]).slice(0, 1)];
    if (s.startsWith('INSERT INTO conversation_documents')) {
      const row = { conversation_id: params[0], storage_key: params[2], version: params[3], status: params[4] };
      const at = state.documents.findIndex((d) => d.conversation_id === params[0]);
      if (at >= 0) state.documents[at] = { ...state.documents[at], ...row }; else state.documents.push(row);
      return [{ affectedRows: 1 }];
    }
    if (s.startsWith('INSERT INTO conversation_document_updates') || s.startsWith('DELETE FROM conversation_document')) return [{ affectedRows: 1 }];

    // ── uploaded images and grants ────────────────────────────────────────────
    if (s.startsWith('INSERT INTO uploaded_images')) {
      const rows = [];
      for (let at = 0; at < params.length; at += 7) rows.push(params.slice(at, at + 7));
      for (const row of rows) {
        if (state.images.some((i) => i.image_id === row[0])) throw Object.assign(new Error('Duplicate entry'), { code: 'ER_DUP_ENTRY' });
      }
      if (typeof hooks.failImageInsert === 'function' && hooks.failImageInsert(rows)) throw Object.assign(new Error('simulated insert failure'), { code: 'ER_SIMULATED' });
      for (const [imageId, owner, storageKey, mime, size] of rows) {
        state.images.push({ image_id: imageId, owner_user_id: owner, storage_key: storageKey, mime_type: mime, size_bytes: size, status: 'active' });
        state.writes.imageInserts.push([imageId, owner]);
      }
      return [{ affectedRows: rows.length }];
    }
    if (s.startsWith('SELECT image_id, owner_user_id, storage_key, mime_type, size_bytes, status FROM uploaded_images WHERE image_id')) {
      return [state.images.filter((i) => same(i.image_id, params[0])).slice(0, 1).map((i) => ({ ...i }))];
    }
    if (s.startsWith('SELECT i.image_id, i.owner_user_id') && s.includes('LEFT JOIN image_access_grants')) {
      const [userId, ids] = params;
      const wanted = new Set((Array.isArray(ids) ? ids : [ids]).map((id) => String(id).toLowerCase()));
      return [state.images.filter((i) => wanted.has(i.image_id.toLowerCase())).map((i) => {
        const g = state.grants.find((x) => same(x.image_id, i.image_id) && x.grantee_user_id === userId);
        return { ...i, grant_id: g ? g.grant_id : null, can_view: g ? g.can_view : null, can_use_in_chat: g ? g.can_use_in_chat : null, revoked_at: g ? g.revoked_at : null };
      })];
    }
    if (s.startsWith('SELECT grant_id, image_id, grantee_user_id') && s.includes('AND grantee_user_id = ?')) {
      return [state.grants.filter((g) => same(g.image_id, params[0]) && g.grantee_user_id === params[1]).slice(0, 1).map((g) => ({ ...g }))];
    }
    if (s.startsWith('SELECT grant_id, image_id, grantee_user_id') && s.includes('WHERE image_id = ? ORDER BY')) {
      return [state.grants.filter((g) => same(g.image_id, params[0])).map((g) => ({ ...g }))];
    }
    if (s.startsWith('INSERT INTO image_access_grants')) {
      const [imageId, grantee, canView, canUse, by, stamp] = params;
      if (!state.images.some((i) => same(i.image_id, imageId))) throw Object.assign(new Error('foreign key'), { code: 'ER_NO_REFERENCED_ROW_2' });
      const row = state.grants.find((g) => same(g.image_id, imageId) && g.grantee_user_id === grantee);
      if (row) {
        if (row.revoked_at) row.granted_at = stamp;
        Object.assign(row, { can_view: canView, can_use_in_chat: canUse, granted_by_user_id: by, revoked_at: null, updated_at: stamp });
      } else {
        state.grants.push({ grant_id: state.nextGrantId++, image_id: imageId, grantee_user_id: grantee, can_view: canView, can_use_in_chat: canUse, granted_by_user_id: by, granted_at: stamp, updated_at: stamp, revoked_at: null });
      }
      return [{ affectedRows: 1 }];
    }
    if (s.startsWith('UPDATE image_access_grants SET can_view')) {
      const row = state.grants.find((g) => same(g.image_id, params[3]) && g.grantee_user_id === params[4] && !g.revoked_at);
      if (!row) return [{ affectedRows: 0 }];
      Object.assign(row, { can_view: params[0], can_use_in_chat: params[1], updated_at: params[2] });
      return [{ affectedRows: 1 }];
    }
    if (s.startsWith('UPDATE image_access_grants SET revoked_at = ?, updated_at = ? WHERE image_id')) {
      const row = state.grants.find((g) => same(g.image_id, params[2]) && g.grantee_user_id === params[3] && !g.revoked_at);
      if (!row) return [{ affectedRows: 0 }];
      Object.assign(row, { revoked_at: params[0], updated_at: params[1] });
      return [{ affectedRows: 1 }];
    }
    if (s.startsWith('UPDATE image_access_grants SET revoked_at = COALESCE')) {
      let changed = 0;
      for (const g of state.grants) if (g.grantee_user_id === params[2] && !g.revoked_at) { g.revoked_at = params[0]; changed += 1; }
      return [{ affectedRows: changed }];
    }
    if (s.startsWith('SELECT g.grant_id, g.image_id') && s.includes('JOIN uploaded_images i')) {
      const [owner, limit, offset] = params;
      const rows = state.grants
        .filter((g) => state.images.some((i) => same(i.image_id, g.image_id) && i.owner_user_id === owner && i.status === 'active'))
        .sort((a, b) => (b.granted_at - a.granted_at) || (b.grant_id - a.grant_id))
        .slice(offset, offset + limit);
      return [rows.map((g) => ({ ...g }))];
    }
    if (s.startsWith('UPDATE uploaded_images SET status = ?')) {
      const row = state.images.find((i) => same(i.image_id, params[2]));
      if (row) row.status = params[0];
      return [{ affectedRows: row ? 1 : 0 }];
    }
    if (s.startsWith("UPDATE uploaded_images SET status = 'owner_deleted'")) {
      let changed = 0;
      for (const i of state.images) if (i.owner_user_id === params[1] && i.status === 'active') { i.status = 'owner_deleted'; changed += 1; }
      return [{ affectedRows: changed }];
    }

    throw new Error(`fake db: unhandled statement: ${s.slice(0, 120)}`);
  }

  const db = {
    state,
    async init() {},
    query: (sql, params) => run(sql, params),
    async getConnection() {
      let saved = null;
      return {
        query: (sql, params) => run(sql, params),
        async beginTransaction() { saved = snapshot(); },
        async commit() { saved = null; },
        async rollback() { if (saved) Object.assign(state, saved); saved = null; },
        release() {}
      };
    }
  };
  return db;
}

module.exports = { createFakeDb };
