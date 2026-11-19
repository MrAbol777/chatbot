'use strict';
// Deterministic transaction/fault simulator, not a SQL engine.
const crypto = require('node:crypto');
const { planManifest, planSha256, parseManifest } = require('./ownership-manifest');
const X = '11111111-1111-4111-8111-111111111111';
const Y = '22222222-2222-4222-8222-222222222222';
const I = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const stamp = new Date('2026-11-10T12:00:00Z');
function makeDb(hooks = {}) {
  const state = { users: ['A', 'B'], owners: [], images: [], runs: [], sources: {}, statements: [], engines: {}, destroyed: 0, released: 0 };
  const query = async (sql, p = []) => {
    const s = String(sql).replace(/\s+/g, ' ').trim();
    state.statements.push(s);
    await hooks.query?.(s, p, state);
    if (s.startsWith('SELECT TABLE_NAME AS table_name')) return [p[0].map(table_name => ({ table_name, engine: state.engines[table_name] || 'InnoDB' }))];
    if (s === 'SET TRANSACTION ISOLATION LEVEL SERIALIZABLE') return [{}];
    if (s.startsWith('SELECT user_id FROM app_users')) return [state.users.filter(id => p[0].includes(id)).map(user_id => ({ user_id }))];
    if (s.startsWith('SELECT conversation_id, owner_user_id')) return [state.owners.filter(r => p[0].includes(r.conversation_id))];
    if (s.startsWith('SELECT image_id, owner_user_id')) return [state.images.filter(r => p[0].includes(r.image_id))];
    if (s.startsWith('SELECT * FROM ')) {
      const table = /FROM (\w+)/.exec(s)[1];
      return [(state.sources[table] || []).filter(r => p[0].includes(r.conversation_id))];
    }
    if (s.startsWith('INSERT INTO ownership_manifest_runs')) {
      if (state.runs.some(r => r.run_id === p[0])) throw Object.assign(new Error('duplicate'), { code: 'ER_DUP_ENTRY' });
      state.runs.push({ run_id: p[0], status: 'pending', entries_json: p[5], outcome_json: null });
      return [{ affectedRows: 1 }];
    }
    if (s.startsWith('SELECT status, outcome_json FROM ownership_manifest_runs')) return [state.runs.filter(r => r.run_id === p[0])];
    if (s.startsWith('UPDATE ownership_manifest_runs')) {
      const row = state.runs.find(r => r.run_id === p[2] && r.status === 'pending');
      if (row) Object.assign(row, s.includes("status = 'committed'") ? { status: 'committed', outcome_json: p[0] } : { status: 'failed', error_code: p[0] });
      return [{ affectedRows: row ? 1 : 0 }];
    }
    if (s.startsWith('INSERT INTO conversation_owners')) {
      if (state.owners.some(r => r.conversation_id === p[0])) throw Object.assign(new Error('duplicate'), { code: 'ER_DUP_ENTRY' });
      state.owners.push({ conversation_id: p[0], owner_user_id: p[1], status: 'active', claim_source: 'manifest_approved' });
      return [{ affectedRows: 1 }];
    }
    if (s.startsWith('INSERT INTO uploaded_images')) {
      if (state.images.some(r => r.image_id === p[0])) throw Object.assign(new Error('duplicate'), { code: 'ER_DUP_ENTRY' });
      state.images.push({ image_id: p[0], owner_user_id: p[1], status: 'active', storage_key: p[2] });
      return [{ affectedRows: 1 }];
    }
    throw new Error('Unhandled manifest fixture SQL: ' + s);
  };
  return { state, query, async getConnection() {
    await hooks.connection?.(state);
    let saved;
    return { query, async beginTransaction() { await hooks.begin?.(state); saved = JSON.parse(JSON.stringify({ owners: state.owners, images: state.images, runs: state.runs })); },
      async commit() { await hooks.commit?.(state); saved = null; },
      async rollback() { if (saved) Object.assign(state, saved); saved = null; }, release() { state.released++; }, destroy() { saved = null; state.destroyed++; } };
  } };
}
const keys = crypto.generateKeyPairSync('ed25519');
function sign(payload) { return { payload, signature: crypto.sign(null, Buffer.from(JSON.stringify(payload)), keys.privateKey).toString('base64') }; }
function entry(id = X, overrides = {}) { return { kind: 'conversation', conversationId: id, ownerUserId: 'A', evidence: 'synthetic independently reviewed support evidence', approvedBy: 'reviewer', approvedAt: stamp.toISOString(), ...overrides }; }
async function prepared(db, rawEntries = [entry()], extra = {}) {
  const parsed = parseManifest(JSON.stringify({ version: 1, entries: rawEntries }));
  const fsApi = { readdir: async () => [], stat: async () => ({ isFile: () => true, size: 5 }), readFile: async () => Buffer.from('bytes') };
  const args = { db, ...parsed, approvalToken: parsed.sha256, writersQuiesced: true, publicKey: keys.publicKey, memoryDir: '/synthetic-memory', uploadsDir: '/synthetic-uploads', fsApi, now: () => stamp, ...extra };
  const plan = await planManifest(args);
  args.approval = sign({ manifestSha256: parsed.sha256, planSha256: planSha256(plan), approvedBy: 'independent-reviewer', approvedAt: stamp.toISOString(), expiresAt: '2026-11-10T13:00:00Z', changeTicket: 'synthetic-ticket', maintenanceWindow: 'synthetic-window' });
  db.state.statements.length = 0;
  return args;
}
module.exports = { makeDb, prepared, entry, sign, keys, stamp, X, Y, I };
