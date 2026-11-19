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
    users: [], guardians: [], children: [], conversations: [], owners: [], documents: [], documentUpdates: [], chatRows: [], chatTurns: [], images: [], grants: [],
    writes: {
      userUpdates: [], userInserts: [], childWrites: [], conversationInserts: [], conversationSaves: [],
      ownerInserts: [], imageInserts: []
    },
    counts: { ownerSelects: 0, holderSelects: 0, statements: 0 },
    options: { foundRows: true },
    nextId: 1,
    nextOwnerId: 1,
    nextGrantId: 1
  };
  const snapshot = () => clone({ users: state.users, guardians: state.guardians, children: state.children, conversations: state.conversations, owners: state.owners, documents: state.documents, documentUpdates: state.documentUpdates, chatRows: state.chatRows, images: state.images, grants: state.grants });

  // After a statement ran (its effect is kept) the connection may still "drop": hooks.afterQuery can throw.
  async function run(sql, params = []) {
    const result = await exec(sql, params);
    if (typeof hooks.afterQuery === 'function') await hooks.afterQuery(String(sql).replace(/\s+/g, ' ').trim(), params, result);
    return result;
  }

  async function exec(sql, params = []) {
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

    if (s.startsWith("UPDATE app_conversations SET title = ?, title_source = 'manual'")) {
      // setManualTitle: [title, now, now, user, conversation]
      const row = state.conversations.find((c) => c.user_id === params[3] && c.conversation_id === params[4]);
      if (row) row.title = params[0];
      return [{ affectedRows: row ? 1 : 0 }];
    }
    if (s.startsWith("UPDATE app_conversations SET title_generation_status = 'generating'")) {
      const row = state.conversations.find((c) => c.user_id === params[0] && c.conversation_id === params[1]);
      return [{ affectedRows: row ? 1 : 0 }];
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
    if (s.startsWith('SELECT conversation_id FROM conversation_documents WHERE conversation_id IN (?) UNION')) {
      const wanted = new Set((Array.isArray(params[0]) ? params[0] : [params[0]]).map((id) => String(id).toLowerCase()));
      state.counts.evidenceSelects = (state.counts.evidenceSelects || 0) + 1;
      const hit = [...state.documents, ...state.documentUpdates, ...state.chatRows].filter((r) => wanted.has(String(r.conversation_id).toLowerCase()));
      return [[...new Set(hit.map((r) => r.conversation_id))].map((conversation_id) => ({ conversation_id }))];
    }
    if (s.startsWith('INSERT INTO conversation_owners') && s.includes('SELECT DISTINCT LOWER(')) {
      // reservation at account deletion: [stamp, stamp, userId]; the source table is in the text.
      const source = s.includes('FROM app_conversations') ? state.conversations : s.includes('FROM app_chat_messages') ? state.chatRows : s.includes('FROM app_chat_turns') ? state.chatTurns : [];
      const ids = [...new Set(source.filter((r) => r.user_id === params[2] && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(r.conversation_id)).map((r) => r.conversation_id.toLowerCase()))];
      for (const id of ids) {
        if (state.owners.some((o) => o.scope_user_id === '' && o.conversation_id.toLowerCase() === id)) continue;
        state.owners.push({ id: state.nextOwnerId++, conversation_id: id, scope_user_id: '', owner_user_id: null, status: 'tombstone', claim_source: 'deleted_owner' });
      }
      return [{ affectedRows: ids.length }];
    }
    if (s.startsWith('INSERT INTO conversation_owners') && s.includes("'server_created'")) {
      if (state.owners.some(o => o.scope_user_id === '' && same(o.conversation_id, params[0]))) throw Object.assign(new Error('duplicate server id'), { code: 'ER_DUP_ENTRY' });
      state.owners.push({ id: state.nextOwnerId++, conversation_id: params[0], scope_user_id: '', owner_user_id: params[1], status: 'active', claim_source: 'server_created' });
      state.writes.ownerInserts.push([params[0], params[1], 'active', 'server_created']);
      return [{ affectedRows: 1 }];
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
    if (s.startsWith('SELECT d.status FROM conversation_documents d WHERE d.conversation_id = ?')) {
      // The registry condition applies only if the statement text carries it.
      const guarded = /AND EXISTS \(SELECT 1 FROM conversation_owners o WHERE o\.conversation_id = \? AND o\.scope_user_id = '' AND o\.status = 'active' AND o\.owner_user_id = \?\)/.test(s);
      const owner = state.owners.find((o) => o.scope_user_id === '' && same(o.conversation_id, params[1]));
      const doc = state.documents.find((d) => d.conversation_id === params[0]);
      if (!doc) return [[]];
      if (guarded && (!owner || owner.status !== 'active' || owner.owner_user_id !== params[2])) return [[]];
      return [[{ status: doc.status }]];
    }
    if (s.startsWith("UPDATE conversation_documents SET status = 'recovered_from_backup'")) {
      // [errorCode, now, conversationId, conversationIdLower, verifiedOwner]: the EXISTS on the registry is evaluated here too.
      const owner = state.owners.find((o) => o.scope_user_id === '' && same(o.conversation_id, params[3]));
      const doc = state.documents.find((d) => d.conversation_id === params[2]);
      // The registry condition applies ONLY if the statement text contains it (nothing is enforced that the SQL omits).
      const guarded = /AND EXISTS \(SELECT 1 FROM conversation_owners o WHERE o\.conversation_id = \? AND o\.scope_user_id = '' AND o\.status = 'active' AND o\.owner_user_id = \?\)/.test(s);
      if (!doc) return [{ affectedRows: 0 }];
      if (guarded && (!owner || owner.status !== 'active' || owner.owner_user_id !== params[4])) return [{ affectedRows: 0 }];
      // CLIENT_FOUND_ROWS emulation: ON (default) reports matched rows; OFF reports CHANGED rows only, so a repeat
      // that writes identical values reports 0. Set options.foundRows = false to exercise the second mode.
      const unchanged = doc.status === 'recovered_from_backup' && doc.last_error_code === params[0];
      Object.assign(doc, { status: 'recovered_from_backup', last_writer_status: 'read_recovered', last_error_code: params[0] });
      return [{ affectedRows: state.options.foundRows === false && unchanged ? 0 : 1 }];
    }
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
        state.images.push({ image_id: imageId, owner_user_id: owner, storage_key: storageKey, mime_type: mime, size_bytes: size, status: s.includes("'pending'") ? 'pending' : 'active' });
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
      // The recipient filter is taken FROM THE SQL TEXT, like a real engine: if the statement does not join on
      // the grantee, every grant of the image joins (one result row per grant). The fake adds no condition of its
      // own, so removing the predicate from the repository's SQL changes what is returned.
      const joinsOnGrantee = /LEFT JOIN image_access_grants g ON g\.image_id = i\.image_id AND g\.grantee_user_id = \?/.test(s);
      const out = [];
      for (const i of state.images.filter((row) => wanted.has(row.image_id.toLowerCase()))) {
        const joined = state.grants.filter((x) => same(x.image_id, i.image_id) && (!joinsOnGrantee || x.grantee_user_id === userId));
        if (joined.length === 0) { out.push({ ...i, grant_id: null, grantee_user_id: null, can_view: null, can_use_in_chat: null, revoked_at: null }); continue; }
        for (const g of joined) out.push({ ...i, grant_id: g.grant_id, grantee_user_id: g.grantee_user_id, can_view: g.can_view, can_use_in_chat: g.can_use_in_chat, revoked_at: g.revoked_at });
      }
      return [out];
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
    if (s.startsWith('UPDATE image_access_grants SET can_view = COALESCE(?, can_view)')) {
      // Accept only the exact authorization shape. A statement that lost the recipient (or revoked) predicate is
      // refused loudly: the fake never supplies a condition the SQL does not state.
      if (!/WHERE image_id = \? AND grantee_user_id = \? AND revoked_at IS NULL AND \(COALESCE\(\?, can_view\) \+ COALESCE\(\?, can_use_in_chat\)\) > 0$/.test(s)) throw new Error('fake db: grant UPDATE shape not recognised (recipient/revoked predicate missing?)');
      // One atomic statement: [view, use, stamp, image, grantee, view, use]. Evaluated against the CURRENT row.
      const [view, use, stamp, imageId, grantee, view2, use2] = params;
      const row = state.grants.find((g) => same(g.image_id, imageId) && g.grantee_user_id === grantee && !g.revoked_at);
      if (!row) return [{ affectedRows: 0 }];
      const nextView = view2 === null ? row.can_view : view2;
      const nextUse = use2 === null ? row.can_use_in_chat : use2;
      if (Number(nextView) + Number(nextUse) <= 0) return [{ affectedRows: 0 }];
      Object.assign(row, { can_view: view === null ? row.can_view : view, can_use_in_chat: use === null ? row.can_use_in_chat : use, updated_at: stamp });
      return [{ affectedRows: 1 }];
    }
    if (s.startsWith('UPDATE image_access_grants SET revoked_at = ?, updated_at = ? WHERE image_id')) {
      if (!/WHERE image_id = \? AND grantee_user_id = \? AND revoked_at IS NULL$/.test(s)) throw new Error('fake db: grant revoke shape not recognised (recipient/revoked predicate missing?)');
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
    if (s.startsWith("UPDATE uploaded_images SET status = 'active', updated_at = ? WHERE image_id IN (?)")) {
      const wanted = new Set(params[1].map((id) => String(id).toLowerCase()));
      let changed = 0;
      for (const i of state.images) if (wanted.has(i.image_id.toLowerCase()) && i.owner_user_id === params[2] && i.status === 'pending') { i.status = 'active'; changed += 1; }
      return [{ affectedRows: changed }];
    }
    if (s.startsWith("UPDATE uploaded_images SET status = 'deleted', updated_at = ? WHERE image_id IN (?)")) {
      const wanted = new Set(params[1].map((id) => String(id).toLowerCase()));
      let changed = 0;
      for (const i of state.images) if (wanted.has(i.image_id.toLowerCase()) && i.owner_user_id === params[2] && ['pending', 'active'].includes(i.status)) { i.status = 'deleted'; changed += 1; }
      return [{ affectedRows: changed }];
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
