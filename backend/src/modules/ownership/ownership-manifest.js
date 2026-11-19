'use strict';

// Approved-manifest backfill of historical ownership. NOTHING here runs by itself and it has not been
// run against any database.
//
// Exact ids only. Apply requires an out-of-band trusted Ed25519 approval of
// the manifest AND evidence plan, quiesced writers, SERIALIZABLE locking reads,
// plain INSERTs and durable transaction-linked outcomes. Real-engine guarantees
// remain an integration gate. Historical memory byte binding is a separate,
// unresolved recovery decision; assigning its UUID does not attest its files.

const crypto = require('node:crypto');
const path = require('node:path');
const { validate: isUuid } = require('uuid');

const MAX_ENTRIES = 5000;
const SOURCE = 'manifest_approved';
const EXTENSIONS = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };
const COMMON = ['kind', 'ownerUserId', 'evidence', 'approvedBy', 'approvedAt'];
const ALLOWED = { conversation: [...COMMON, 'conversationId'], image: [...COMMON, 'imageId', 'fileName'] };

const fail = (code, message) => Object.assign(new Error(message || code), { code });
const text = (value) => (typeof value === 'string' ? value.trim() : '');

// Parses and validates the manifest text. Throws on the first problem (nothing partial is accepted).
function parseManifest(raw) {
  const sha256 = crypto.createHash('sha256').update(String(raw)).digest('hex');
  let manifest;
  try {
    manifest = JSON.parse(String(raw));
  } catch (_error) {
    throw fail('MANIFEST_NOT_JSON');
  }
  if (!manifest || manifest.version !== 1 || !Array.isArray(manifest.entries)) throw fail('MANIFEST_SHAPE');
  if (manifest.entries.length === 0) throw fail('MANIFEST_EMPTY');
  if (manifest.entries.length > MAX_ENTRIES) throw fail('MANIFEST_TOO_LARGE');
  const seen = new Set();
  const entries = manifest.entries.map((entry, index) => {
    const where = `entry ${index}`;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw fail('ENTRY_SHAPE', where);
    const allowed = ALLOWED[entry.kind];
    if (!allowed) throw fail('ENTRY_KIND', where);
    for (const key of Object.keys(entry)) if (!allowed.includes(key)) throw fail('ENTRY_UNKNOWN_FIELD', `${where}: ${key}`);
    const id = text(entry.kind === 'conversation' ? entry.conversationId : entry.imageId).toLowerCase();
    if (!isUuid(id)) throw fail('ENTRY_ID', `${where}: an exact UUID is required (no patterns, no wildcards)`);
    const ownerUserId = text(entry.ownerUserId);
    if (!ownerUserId || /[*%?]/.test(ownerUserId)) throw fail('ENTRY_OWNER', where);
    if (text(entry.evidence).length < 10) throw fail('ENTRY_EVIDENCE', `${where}: say how the owner was verified`);
    if (!text(entry.approvedBy)) throw fail('ENTRY_APPROVER', where);
    if (!Number.isFinite(Date.parse(text(entry.approvedAt)))) throw fail('ENTRY_APPROVED_AT', where);
    let fileName = null;
    if (entry.kind === 'image') {
      fileName = text(entry.fileName);
      const ext = path.extname(fileName).toLowerCase();
      if (!fileName || path.basename(fileName) !== fileName || !EXTENSIONS[ext] || path.basename(fileName, ext).toLowerCase() !== id) {
        throw fail('ENTRY_FILE_NAME', `${where}: the file name must be <imageId><ext> with no directory`);
      }
    }
    const key = `${entry.kind}:${id}`;
    if (seen.has(key)) throw fail('ENTRY_DUPLICATE', where);
    seen.add(key);
    return { kind: entry.kind, id, ownerUserId, evidence: text(entry.evidence), approvedBy: text(entry.approvedBy), approvedAt: text(entry.approvedAt), fileName };
  });
  return { entries, sha256 };
}

// Plan snapshots include every actual SQL source and exact filesystem bytes.
// Absence is never proof of new ownership; a human must independently approve it.
const { CONVERSATION_SOURCES } = require('./conversation-evidence');
const { hash, planSha256, verifyManifestApproval } = require('./manifest-approval');
async function planManifest({ db, entries, uploadsDir = null, memoryDir = null, fsApi = null, locking = false }) {
  const suffix = locking ? ' FOR UPDATE' : '';
  const select = async (sql, params) => {
    if (!/^\s*SELECT\b/i.test(sql)) throw fail('PLAN_IS_READ_ONLY');
    const [rows] = await db.query(sql + suffix, params);
    return rows;
  };
  const results = [];
  for (const entry of [...entries].sort((a, b) => (a.kind + a.id).localeCompare(b.kind + b.id))) {
    const [user] = await select('SELECT user_id FROM app_users WHERE user_id IN (?)', [[entry.ownerUserId]]);
    const base = { kind: entry.kind, id: entry.id };
    const snapshots = { entry, user: user || null, sources: {}, files: [] };
    let existing = null;
    const holders = new Set();
    if (entry.kind === 'conversation') {
      [existing] = await select("SELECT conversation_id, owner_user_id, status FROM conversation_owners WHERE scope_user_id = '' AND conversation_id IN (?)", [[entry.id]]);
      for (const [table, hasUser] of CONVERSATION_SOURCES) {
        let rows;
        try { rows = await select(`SELECT * FROM ${table} WHERE conversation_id IN (?) ORDER BY conversation_id`, [[entry.id]]); }
        catch (error) {
          if (table === 'app_image_draft_operations' && error?.code === 'ER_NO_SUCH_TABLE') rows = null;
          else throw error;
        }
        snapshots.sources[table] = rows === null ? null : rows.map(r => JSON.stringify(r)).sort();
        if (hasUser) for (const row of rows || []) if (row.user_id) holders.add(String(row.user_id));
      }
      if (!memoryDir || !fsApi) throw fail('MEMORY_DIRECTORY_REQUIRED');
      const names = (await fsApi.readdir(memoryDir)).filter(name => name.toLowerCase().startsWith(entry.id + '.memory.') && path.basename(name) === name).sort();
      for (const name of names) {
        const bytes = await fsApi.readFile(path.join(memoryDir, name));
        snapshots.files.push({ name, sha256: hash(bytes), bytes: bytes.length });
      }
    } else {
      [existing] = await select('SELECT image_id, owner_user_id, status FROM uploaded_images WHERE image_id IN (?)', [[entry.id]]);
      if (!uploadsDir || !fsApi) throw fail('UPLOADS_DIRECTORY_REQUIRED');
      try {
        const file = path.join(uploadsDir, entry.fileName), stat = await fsApi.stat(file);
        if (stat.isFile() && stat.size > 0) snapshots.files.push({ name: entry.fileName, sha256: hash(await fsApi.readFile(file)), bytes: stat.size });
      } catch (error) { if (error?.code !== 'ENOENT') throw error; }
    }
    snapshots.existing = existing || null;
    let status = 'ok', reason = 'independently_approved_evidence_required';
    if (!user) { status = 'refuse'; reason = 'owner_account_not_found'; }
    else if (existing) {
      status = existing.status === 'active' && String(existing.owner_user_id) === entry.ownerUserId ? 'already' : 'refuse';
      reason = status === 'already' ? 'same_owner_already_recorded' : `already_registered_${existing.status}`;
    } else if (holders.size > 1 || (holders.size === 1 && !holders.has(entry.ownerUserId))) { status = 'refuse'; reason = 'conflicting_historical_evidence'; }
    else if (entry.kind === 'image' && !snapshots.files.length) { status = 'refuse'; reason = 'file_missing'; }
    results.push({ ...base, status, reason, evidenceSha256: hash(snapshots), ...(entry.kind === 'image' && snapshots.files.length ? { sizeBytes: snapshots.files[0].bytes } : {}) });
  }
  const keyed = new Map(results.map(r => [r.kind + ':' + r.id, r]));
  return entries.map(e => keyed.get(e.kind + ':' + e.id));
}

async function applyManifest({ db, entries, sha256, approvalToken, approval, publicKey, writersQuiesced = false, uploadsDir, memoryDir, fsApi, now = () => new Date() }) {
  if (!approvalToken || approvalToken !== sha256) throw fail('APPROVAL_TOKEN_MISMATCH');
  const authorized = verifyManifestApproval({ approval, publicKey, sha256, now: now() });
  // Files cannot be locked by InnoDB. A signed maintenance window plus an
  // explicit operator attestation is mandatory, in addition to SQL row/gap locks.
  if (writersQuiesced !== true) throw fail('QUIESCED_WRITERS_REQUIRED');
  if (typeof db.getConnection !== 'function') throw fail('TRANSACTION_CONNECTION_REQUIRED');
  const transactionalTables = [...CONVERSATION_SOURCES.map(([table]) => table), 'app_users', 'conversation_owners', 'uploaded_images', 'ownership_manifest_runs'];
  const [engines] = await db.query('SELECT TABLE_NAME AS table_name, ENGINE AS engine FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN (?)', [transactionalTables]);
  const byTable = new Map(engines.map(row => [row.table_name, row.engine]));
  for (const table of transactionalTables) {
    if (table === 'app_image_draft_operations' && !byTable.has(table)) continue;
    if (String(byTable.get(table)).toLowerCase() !== 'innodb') throw fail('MANIFEST_REQUIRES_INNODB_SCHEMA');
  }
  const stamp = now(), runId = authorized.runId;
  // A pending record survives a crash or a failed/uncertain COMMIT. Operators
  // must reconcile pending runs; they are never silently retried.
  try {
    await db.query(`INSERT INTO ownership_manifest_runs (run_id, manifest_sha256, plan_sha256, approved_by, approval_json, entries_json, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)`, [runId, sha256, authorized.planSha256, authorized.approvedBy, JSON.stringify(approval), JSON.stringify(entries), stamp, stamp]);
  } catch (error) {
    if (error?.code !== 'ER_DUP_ENTRY') throw error;
    const [runs] = await db.query('SELECT status, outcome_json FROM ownership_manifest_runs WHERE run_id = ?', [runId]);
    if (runs[0]?.status !== 'committed') throw fail('MANIFEST_RUN_UNRESOLVED');
    return JSON.parse(runs[0].outcome_json).map(r => ({ ...r, written: false, replay: true }));
  }
  let connection, commitAttempted = false, discardConnection = false;
  try {
    connection = await db.getConnection();
    await connection.query('SET TRANSACTION ISOLATION LEVEL SERIALIZABLE');
    await connection.beginTransaction();
    const [attempts] = await connection.query('SELECT status, outcome_json FROM ownership_manifest_runs WHERE run_id = ? FOR UPDATE', [runId]);
    if (attempts[0]?.status !== 'pending') throw fail('MANIFEST_RUN_UNRESOLVED');
    const plan = await planManifest({ db: connection, entries, uploadsDir, memoryDir, fsApi, locking: true });
    if (planSha256(plan) !== authorized.planSha256) throw fail('APPROVED_PLAN_CHANGED');
    if (plan.some(p => p.status === 'refuse')) throw fail('MANIFEST_CONTAINS_REFUSALS');
    const log = [];
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i], verdict = plan[i];
      if (verdict.status === 'ok') {
        // Plain INSERT: ER_DUP_ENTRY aborts everything. FOUND_ROWS cannot turn a
        // no-op into an apparent assignment, and tombstones cannot be overwritten.
        if (entry.kind === 'conversation') {
          await connection.query(`INSERT INTO conversation_owners (conversation_id, ownership_scope, scope_user_id, owner_user_id, status, claim_source, created_at, updated_at)
            VALUES (?, 'global', '', ?, 'active', '${SOURCE}', ?, ?)`, [entry.id, entry.ownerUserId, stamp, stamp]);
        } else {
          const ext = path.extname(entry.fileName).toLowerCase();
          await connection.query(`INSERT INTO uploaded_images (image_id, owner_user_id, storage_key, mime_type, size_bytes, status, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, 'active', ?, ?)`, [entry.id, entry.ownerUserId, entry.fileName, EXTENSIONS[ext], verdict.sizeBytes, stamp, stamp]);
        }
      }
      log.push({ ...verdict, written: verdict.status === 'ok', runId, manifestSha256: sha256, planSha256: authorized.planSha256, ownerUserId: entry.ownerUserId, evidence: entry.evidence, approvedBy: authorized.approvedBy, changeTicket: authorized.changeTicket });
    }
    await connection.query("UPDATE ownership_manifest_runs SET status = 'committed', outcome_json = ?, updated_at = ? WHERE run_id = ? AND status = 'pending'", [JSON.stringify(log), stamp, runId]);
    const [recorded] = await connection.query('SELECT status, outcome_json FROM ownership_manifest_runs WHERE run_id = ? FOR UPDATE', [runId]);
    if (recorded[0]?.status !== 'committed' || recorded[0]?.outcome_json !== JSON.stringify(log)) throw fail('MANIFEST_OUTCOME_NOT_RECORDED');
    commitAttempted = true;
    await connection.commit();
    return log;
  } catch (error) {
    if (commitAttempted) { error.commitOutcome = 'unknown'; error.runId = runId; discardConnection = true; }
    let rolledBack = false;
    try { if (connection && !commitAttempted) { await connection.rollback(); rolledBack = true; } } catch (_rollbackError) { discardConnection = true; /* pending means unresolved */ }
    // After a COMMIT transport failure do not write 'failed': commit may have
    // succeeded. The durable row is either committed with outcomes or pending.
    if (!commitAttempted && (!connection || rolledBack)) {
      try { await db.query("UPDATE ownership_manifest_runs SET status = 'failed', error_code = ?, updated_at = ? WHERE run_id = ? AND status = 'pending'", [String(error.code || 'APPLY_FAILED').slice(0, 100), now(), runId]); } catch (_auditError) { /* durable pending record remains */ }
    }
    throw error;
  } finally {
    // Never return a connection with an unresolved transaction to the pool.
    if (discardConnection && connection) connection.destroy();
    else connection?.release();
  }
}
module.exports = { MAX_ENTRIES, SOURCE, applyManifest, parseManifest, planManifest, planSha256 };
