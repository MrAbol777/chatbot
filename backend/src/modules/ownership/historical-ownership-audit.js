'use strict';

// READ-ONLY audit of historical ownership. It runs SELECT statements only (every statement is
// checked before it is sent) and changes nothing: no rows, no files.
//
// Why it exists: before the ownership registries, a conversation id or an uploaded image had no
// recorded owner, and an earlier identity weakness (a chat request's profile.phone could pick the
// account a turn ran under) may have written some chat records under the wrong user. So the
// user_id of an old row is a CANDIDATE owner, not proof. The audit sorts what it finds into four
// evidence classes (supported / candidate / conflicting / noEvidence) per kind of record. A single
// app_conversations row never counts as proof of ownership.
//
// MEMORY: bounded, by construction.
//   * Database reads are paged by a stable key (LIMIT n, keyset cursor); holder counts and registry rows
//     are looked up per page, never accumulated for the whole dataset.
//   * Directory listings are iterated (fsApi.opendir) when available, never materialised as one array.
//   * Everything that must be matched ACROSS sources (an image id seen in chat messages, on disk and in
//     uploaded_images; a conversation id seen in seven tables and in the memory directory) is kept only for
//     ONE hash partition at a time: ids are split into `partitions` buckets by a deterministic function of
//     the id, and the sources are scanned once per bucket. Peak memory is about (dataset / partitions), at the
//     price of `partitions` read passes. `partition: k` runs bucket k alone (resumable / parallel, and each
//     run is independent); bucket 0 also carries the sections that need no matching.
//
// CONSISTENCY: a live database and a directory are NOT read from one snapshot. The result is exact only for
//   (a) a restored copy of the database together with a copy of the directories taken at the same moment, or
//   (b) a live system whose writers (chat, uploads, sign-up, account deletion) are quiesced for the whole scan.
// A cheap drift probe (row counts and latest update times, before and after) is reported as
// consistency.writesDetectedDuringScan; it can show that something changed, it cannot prove nothing did.
//
// Output is aggregate counts plus a few masked examples (hashes, never user ids, phone numbers, file names or
// message text). `includeIds` additionally hands the real ids to `onCandidate(kind, record)` (or collects them
// when no callback is given); that output is sensitive and is only as bounded as its consumer.

const crypto = require('node:crypto');
const path = require('node:path');
const { validate: isUuid } = require('uuid');
const { inventoryConversationArtifacts } = require('./conversation-artifact-inventory');
const { inspectStoredImage, resolveRoot } = require('../uploads/stored-image-path');

const UPLOAD_URL = /\/api\/uploads?\/images\/([0-9a-fA-F-]{36}|[0-9]{1,18})(?![0-9a-fA-F-])/g;
const FILE_NAME = /^([0-9a-fA-F-]{36}|[0-9]{1,18})\.(jpe?g|png|webp)$/i;

const mask = (value, salt) => crypto.createHash('sha256').update(`${salt}:${value}`).digest('hex').slice(0, 10);

// Deterministic bucket of an id. UUIDs are random, so their first 32 bits spread evenly.
function partitionOf(id, partitions) {
  if (!(partitions > 1)) return 0;
  const text = String(id).toLowerCase();
  if (/^[0-9a-f]{8}-/.test(text)) return parseInt(text.slice(0, 8), 16) % partitions;
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619) >>> 0;
  return hash % partitions;
}

function createReadOnlyQuery(db) {
  return async (sql, params = []) => {
    if (!/^\s*SELECT\b/i.test(String(sql))) throw new Error('The historical audit only runs SELECT statements.');
    const [rows] = await db.query(sql, params);
    return rows;
  };
}

const parseMessages = (raw) => {
  try {
    const value = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return Array.isArray(value) ? value : [];
  } catch (_error) {
    return [];
  }
};

// Iterates the entries of a directory without building one array when the file API can stream.
async function* directoryNames(fsApi, dir) {
  if (typeof fsApi.opendir === 'function') {
    const handle = await fsApi.opendir(dir);
    try {
      for await (const entry of handle) yield entry.name;
    } finally {
      try { await handle.close?.(); } catch (_error) { /* already closed by the iterator */ }
    }
    return;
  }
  for (const name of await fsApi.readdir(dir)) yield name;
}

const PROBES = [
  ['app_conversations', 'SELECT COUNT(*) AS n, MAX(id) AS max_id, MAX(updated_at) AS max_updated FROM app_conversations'],
  ['uploaded_images', 'SELECT COUNT(*) AS n, MAX(updated_at) AS max_updated FROM uploaded_images'],
  ['conversation_owners', 'SELECT COUNT(*) AS n, MAX(updated_at) AS max_updated FROM conversation_owners'],
  ['conversation_documents', 'SELECT COUNT(*) AS n, MAX(updated_at) AS max_updated FROM conversation_documents']
];

async function runHistoricalOwnershipAudit({
  db,
  uploadsDir = null,
  memoryDir = null,
  fsApi = null,
  batchSize = 500,
  partitions = 8,
  partition = null,
  maskSalt = 'danoa-ownership-audit',
  includeIds = false,
  onCandidate = null,
  exampleLimit = 5,
  onProgress = null
}) {
  const select = createReadOnlyQuery(db);
  const missingTables = new Set();
  const tryAll = async (sql, params, table) => {
    try { return await select(sql, params); }
    catch (error) {
      if (error?.code === 'ER_NO_SUCH_TABLE' || error?.errno === 1146) { if (table) missingTables.add(table); return null; }
      throw error;
    }
  };
  const size = Math.max(10, Math.min(5000, Number(batchSize) || 500));
  const parts = Math.max(1, Math.min(1024, Math.floor(Number(partitions)) || 1));
  const only = partition === null || partition === undefined ? null : Math.floor(Number(partition));
  if (only !== null && !(only >= 0 && only < parts)) throw new Error('partition must be in [0, partitions)');
  const bucketList = only === null ? Array.from({ length: parts }, (_, i) => i) : [only];
  const withGlobalSections = only === null || only === 0;
  const candidates = { oneOwner: [], multipleOwners: [], noReference: [] };
  const emit = (kind, record) => {
    if (!includeIds) return;
    if (typeof onCandidate === 'function') onCandidate(kind, record);
    else (candidates[kind] = candidates[kind] || []).push(record);
  };
  const progress = (event) => { if (typeof onProgress === 'function') onProgress(event); };

  const report = {
    readOnly: true,
    scope: { partitions: parts, partition: only, globalSectionsIncluded: withGlobalSections },
    conversations: {
      localIdConversations: 0,
      globalIds: 0,
      registered: { active: 0, quarantined: 0, tombstone: 0 },
      unregisteredSingleHolder: 0,
      unregisteredAmbiguous: 0,
      examples: { ambiguous: [], singleHolder: [] }
    },
    images: {
      filesOnDisk: 0,
      unreadableDirectory: false,
      nonRegularEntries: 0, // UUID-named directories, symlinks, devices: never counted as files
      filesWithNoReference: 0,
      oneCandidateOwner: { reliable: 0, contaminated: 0 },
      multipleCandidateOwners: 0,
      referencedButMissingFromDisk: 0,
      referenceSources: {},
      examples: { multipleOwners: [], noReference: [] }
    },
    registry: { present: true, byStatus: {}, byClaimSource: {}, tombstones: 0 },
    memoryDocuments: { total: 0, registered: { active: 0, quarantined: 0, tombstone: 0 }, withSingleHolderConversation: 0, withAmbiguousConversation: 0, orphanNoConversationRows: 0, examples: { orphan: [] } },
    uploadedImageRecords: {
      present: true,
      byStatus: {},
      pendingOlderThanOneHour: 0,
      filesOnDiskWithoutRecord: 0,
      // Every record's REGISTERED storage_key is resolved inside the uploads root (never the image_id).
      storageKeyCheck: { ok: 0, missing_file: 0, invalid_path: 0, inaccessible: 0, inconsistent_metadata: 0, not_regular_file: 0 },
      symlinkSafeCheck: true,
      recordsWithoutFileOnDisk: 0 // = storageKeyCheck.missing_file, kept for the earlier report shape
    },
    evidenceClasses: {
      supported: { conversations: 0, memoryDocuments: 0, images: 0 },
      candidate: { conversations: 0, memoryDocuments: 0, images: 0 },
      conflicting: { conversations: 0, memoryDocuments: 0, images: 0 },
      noEvidence: { conversations: 0, memoryDocuments: 0, images: 0 }
    },
    consistency: {
      snapshot: 'none',
      requirement: 'Exact only for a restored database copy plus a directory copy taken at the same moment, or for a live system with all writers quiesced during the whole scan.',
      startedAt: new Date().toISOString(),
      finishedAt: null,
      writesDetectedDuringScan: null
    },
    limits: [
      'A single app_conversations row (or one reference in a chat message) does NOT prove ownership.',
      'A historical user_id is a candidate owner, not proof of ownership.',
      'Chat records written under the wrong user by the earlier identity weakness cannot be told apart from honest ones by this audit.',
      'No record of OTP verification is kept per user, so "created without OTP" cannot be derived here.',
      'The database and the directories are read at different moments; see consistency.'
    ]
  };

  const probe = async () => {
    const out = {};
    for (const [table, sql] of PROBES) {
      const rows = await tryAll(sql, [], table);
      out[table] = rows ? JSON.stringify(rows[0] ?? null) : 'absent';
    }
    return out;
  };
  const probeBefore = await probe();

  // Holder counts for ONE page of conversation ids: a bounded lookup, never a dataset-wide Map.
  const holdersFor = async (ids) => {
    const out = new Map();
    const wanted = [...new Set(ids)];
    if (wanted.length === 0) return out;
    const rows = await select('SELECT conversation_id, COUNT(DISTINCT user_id) AS holders FROM app_conversations WHERE conversation_id IN (?) GROUP BY conversation_id', [wanted]);
    for (const row of rows) out.set(String(row.conversation_id).toLowerCase(), Number(row.holders));
    return out;
  };

  // ── global sections (no cross-source matching): once ─────────────────────
  if (withGlobalSections) {
    let after = '';
    for (;;) {
      const rows = await select(
        'SELECT conversation_id, COUNT(DISTINCT user_id) AS holders, MIN(user_id) AS only_user FROM app_conversations WHERE conversation_id > ? GROUP BY conversation_id ORDER BY conversation_id LIMIT ?',
        [after, size]
      );
      if (rows.length === 0) break;
      const globalRows = rows.filter((row) => isUuid(String(row.conversation_id).trim()));
      report.conversations.localIdConversations += rows.length - globalRows.length;
      report.conversations.globalIds += globalRows.length;
      let registry = new Map();
      if (globalRows.length > 0) {
        const registered = await tryAll(
          "SELECT conversation_id, status FROM conversation_owners WHERE scope_user_id = '' AND conversation_id IN (?)",
          [globalRows.map((row) => String(row.conversation_id).toLowerCase())]
        );
        if (registered === null) report.registry.present = false;
        registry = new Map((registered || []).map((row) => [String(row.conversation_id).toLowerCase(), row.status]));
      }
      for (const row of globalRows) {
        const id = String(row.conversation_id).toLowerCase();
        const holders = Number(row.holders);
        const status = registry.get(id);
        if (status) { report.conversations.registered[status] = (report.conversations.registered[status] || 0) + 1; continue; }
        if (holders > 1) {
          report.conversations.unregisteredAmbiguous += 1;
          if (report.conversations.examples.ambiguous.length < exampleLimit) report.conversations.examples.ambiguous.push({ conversation: mask(id, maskSalt), holders });
        } else {
          report.conversations.unregisteredSingleHolder += 1;
          if (report.conversations.examples.singleHolder.length < exampleLimit) report.conversations.examples.singleHolder.push({ conversation: mask(id, maskSalt) });
        }
      }
      after = String(rows[rows.length - 1].conversation_id);
      if (rows.length < size) break;
    }
    progress({ section: 'conversations', done: true });

    const registryRows = await tryAll('SELECT status, claim_source, COUNT(*) AS n FROM conversation_owners GROUP BY status, claim_source', []);
    if (registryRows === null) report.registry.present = false;
    else {
      for (const row of registryRows) {
        const n = Number(row.n);
        report.registry.byStatus[row.status] = (report.registry.byStatus[row.status] || 0) + n;
        report.registry.byClaimSource[row.claim_source] = (report.registry.byClaimSource[row.claim_source] || 0) + n;
        if (row.status === 'tombstone') report.registry.tombstones += n;
        if (row.status === 'active' && row.claim_source === 'server_created') report.evidenceClasses.supported.conversations += n;
      }
    }
    report.evidenceClasses.candidate.conversations = report.conversations.unregisteredSingleHolder;
    report.evidenceClasses.conflicting.conversations = report.conversations.unregisteredAmbiguous;

    // Memory documents: keyed by the conversation id alone, so each one needs a verified owner of that id.
    let docAfter = '';
    for (;;) {
      const docs = await tryAll('SELECT conversation_id FROM conversation_documents WHERE conversation_id > ? ORDER BY conversation_id LIMIT ?', [docAfter, size]);
      if (!docs || docs.length === 0) break;
      const ids = docs.map((row) => String(row.conversation_id).toLowerCase());
      const registered = new Map();
      if (report.registry.present) {
        const rows = await tryAll("SELECT conversation_id, status, claim_source FROM conversation_owners WHERE scope_user_id = '' AND conversation_id IN (?)", [ids]);
        for (const row of rows || []) registered.set(String(row.conversation_id).toLowerCase(), row);
      }
      const holdersByConversation = await holdersFor(ids);
      for (const id of ids) {
        report.memoryDocuments.total += 1;
        const entry = registered.get(id);
        const holders = holdersByConversation.get(id) || 0;
        if (entry) {
          report.memoryDocuments.registered[entry.status] = (report.memoryDocuments.registered[entry.status] || 0) + 1;
          if (entry.status === 'active') report.evidenceClasses.candidate.memoryDocuments += 1;
        } else if (holders === 0) {
          report.memoryDocuments.orphanNoConversationRows += 1;
          report.evidenceClasses.noEvidence.memoryDocuments += 1;
          if (report.memoryDocuments.examples.orphan.length < exampleLimit) report.memoryDocuments.examples.orphan.push({ conversation: mask(id, maskSalt) });
          emit('orphanMemory', { conversationId: id });
        } else if (holders > 1) {
          report.memoryDocuments.withAmbiguousConversation += 1;
          report.evidenceClasses.conflicting.memoryDocuments += 1;
        } else {
          report.memoryDocuments.withSingleHolderConversation += 1;
          report.evidenceClasses.candidate.memoryDocuments += 1;
        }
      }
      docAfter = String(docs[docs.length - 1].conversation_id);
      if (docs.length < size) break;
    }

    const recordStatuses = await tryAll('SELECT status, COUNT(*) AS n FROM uploaded_images GROUP BY status', [], 'uploaded_images');
    if (recordStatuses === null) report.uploadedImageRecords.present = false;
    else {
      for (const row of recordStatuses) report.uploadedImageRecords.byStatus[row.status] = Number(row.n);
      const stale = await tryAll("SELECT COUNT(*) AS n FROM uploaded_images WHERE status = 'pending' AND created_at < (NOW() - INTERVAL 1 HOUR)", []);
      report.uploadedImageRecords.pendingOlderThanOneHour = Number(stale?.[0]?.n || 0);
    }
  } else {
    // A single non-zero bucket still needs the presence flags of the registries.
    if ((await tryAll('SELECT COUNT(*) AS n FROM conversation_owners', [], 'conversation_owners')) === null) report.registry.present = false;
    if ((await tryAll('SELECT COUNT(*) AS n FROM uploaded_images', [], 'uploaded_images')) === null) report.uploadedImageRecords.present = false;
  }

  // ── per-bucket sections: images and conversation artifacts ───────────────
  const root = uploadsDir && fsApi ? await resolveRoot(uploadsDir, fsApi) : null;
  if (uploadsDir && fsApi && !root) report.images.unreadableDirectory = true;
  if (fsApi && typeof fsApi.lstat !== 'function') report.uploadedImageRecords.symlinkSafeCheck = false;
  const artifactReports = [];

  for (const bucket of bucketList) {
    // image id (lower-case) -> { users: Set, userRefs, cleanUserRefs }  -- this bucket's ids only
    const references = new Map();
    const note = (imageId, userId, isUser, clean, source) => {
      if (partitionOf(imageId, parts) !== bucket) return;
      const entry = references.get(imageId) || { users: new Set(), userRefs: 0, cleanUserRefs: 0 };
      if (userId) entry.users.add(String(userId));
      if (isUser) { entry.userRefs += 1; if (clean) entry.cleanUserRefs += 1; }
      references.set(imageId, entry);
      if (source) report.images.referenceSources[source] = (report.images.referenceSources[source] || 0) + 1;
    };

    let lastId = 0;
    for (;;) {
      const rows = await select('SELECT id, user_id, conversation_id, messages FROM app_conversations WHERE id > ? ORDER BY id LIMIT ?', [lastId, size]);
      if (rows.length === 0) break;
      const pageHolders = await holdersFor(rows.map((row) => String(row.conversation_id).toLowerCase()).filter((id) => isUuid(id)));
      for (const row of rows) {
        lastId = Number(row.id);
        const conversation = String(row.conversation_id).toLowerCase();
        const clean = !isUuid(conversation) || (pageHolders.get(conversation) || 1) <= 1;
        for (const message of parseMessages(row.messages)) {
          for (const image of Array.isArray(message?.images) ? message.images : []) {
            for (const match of String(image?.url || '').matchAll(UPLOAD_URL)) note(match[1].toLowerCase(), row.user_id, message?.role === 'user', clean, null);
          }
        }
      }
      if (rows.length < size) break;
    }

    // Older images may survive only in message/turn text. Such references remain candidates.
    for (const [table, cursor, fields] of [['app_chat_messages', 'message_id', 'content'], ['app_chat_turns', 'turn_id', 'user_message, reply']]) {
      let afterCursor = cursor === 'message_id' ? 0 : '';
      for (;;) {
        const rows = await tryAll(`SELECT ${cursor} AS audit_cursor, user_id, conversation_id, ${fields} FROM ${table} WHERE ${cursor} > ? ORDER BY ${cursor} LIMIT ?`, [afterCursor, size], table);
        if (!rows?.length) break;
        for (const row of rows) {
          afterCursor = row.audit_cursor;
          for (const value of [row.content, row.user_message, row.reply]) for (const match of String(value || '').matchAll(UPLOAD_URL)) note(match[1].toLowerCase(), row.user_id, false, false, table);
        }
        if (rows.length < size) break;
      }
    }

    // Files on disk of this bucket (iterated and filtered; the full listing is never held).
    const onDisk = new Set();
    if (root) {
      try {
        for await (const name of directoryNames(fsApi, uploadsDir)) {
          const match = FILE_NAME.exec(String(name));
          if (!match || path.basename(name) !== name) continue;
          const imageId = match[1].toLowerCase();
          if (partitionOf(imageId, parts) !== bucket) continue;
          // Only a regular file counts as a file (the same rule as storageKeyCheck); a symlink is never followed.
          if (typeof fsApi.lstat === 'function') {
            let stat = null;
            try { stat = await fsApi.lstat(path.join(root, name)); } catch (_error) { stat = null; }
            if (!stat || stat.isSymbolicLink() || !stat.isFile()) { report.images.nonRegularEntries += 1; continue; }
          }
          onDisk.add(imageId);
        }
      } catch (_error) {
        report.images.unreadableDirectory = true;
      }
    }
    for (const imageId of onDisk) {
      report.images.filesOnDisk += 1;
      const entry = references.get(imageId);
      if (!entry) {
        report.images.filesWithNoReference += 1;
        if (report.images.examples.noReference.length < exampleLimit) report.images.examples.noReference.push({ image: mask(imageId, maskSalt) });
        emit('noReference', { imageId });
      } else if (entry.users.size === 1) {
        const reliable = entry.cleanUserRefs > 0;
        report.images.oneCandidateOwner[reliable ? 'reliable' : 'contaminated'] += 1;
        emit('oneOwner', { imageId, candidateUserId: [...entry.users][0], provenance: reliable ? 'reliable' : 'contaminated' });
      } else {
        report.images.multipleCandidateOwners += 1;
        if (report.images.examples.multipleOwners.length < exampleLimit) report.images.examples.multipleOwners.push({ image: mask(imageId, maskSalt), candidates: entry.users.size });
        emit('multipleOwners', { imageId, candidateUserIds: [...entry.users] });
      }
    }
    if (root) for (const imageId of references.keys()) if (!onDisk.has(imageId)) report.images.referencedButMissingFromDisk += 1;

    // Image records of this bucket: the REGISTERED storage_key is what is checked, never the image_id.
    if (report.uploadedImageRecords.present) {
      const recorded = new Set();
      let imageAfter = '';
      for (;;) {
        const page = await tryAll('SELECT image_id, storage_key, status FROM uploaded_images WHERE image_id > ? ORDER BY image_id LIMIT ?', [imageAfter, size]);
        if (!page || page.length === 0) break;
        for (const row of page) {
          const imageId = String(row.image_id).toLowerCase();
          if (partitionOf(imageId, parts) !== bucket) continue;
          recorded.add(imageId);
          if (root && fsApi && typeof fsApi.lstat === 'function') {
            const verdict = await inspectStoredImage({ root, storageKey: row.storage_key, imageId, fsApi });
            report.uploadedImageRecords.storageKeyCheck[verdict] += 1;
            if (verdict === 'missing_file') report.uploadedImageRecords.recordsWithoutFileOnDisk += 1;
          }
        }
        imageAfter = String(page[page.length - 1].image_id);
        if (page.length < size) break;
      }
      for (const imageId of onDisk) if (!recorded.has(imageId)) report.uploadedImageRecords.filesOnDiskWithoutRecord += 1;
    }

    const inventory = await inventoryConversationArtifacts({
      select: tryAll, memoryDir, fsApi, size, mask: (id) => mask(id, maskSalt), includeIds,
      partitions: parts, partition: bucket, partitionOf, directoryNames
    });
    artifactReports.push(inventory.report);
    if (includeIds) for (const record of inventory.candidates) emit('conversationArtifacts', record);
    progress({ section: 'bucket', bucket, of: parts });
  }

  report.evidenceClasses.candidate.images = report.images.oneCandidateOwner.reliable + report.images.oneCandidateOwner.contaminated;
  report.evidenceClasses.conflicting.images = report.images.multipleCandidateOwners;
  report.evidenceClasses.noEvidence.images = report.images.filesWithNoReference;

  report.artifactInventory = mergeInventoryReports(artifactReports);
  report.missingTables = [...missingTables].sort();
  const probeAfter = await probe();
  report.consistency.finishedAt = new Date().toISOString();
  report.consistency.writesDetectedDuringScan = JSON.stringify(probeBefore) !== JSON.stringify(probeAfter);
  report.complete = Boolean(uploadsDir && fsApi) && report.registry.present && report.uploadedImageRecords.present && report.missingTables.length === 0 && !report.images.unreadableDirectory
    && report.artifactInventory.memory.inspected && report.artifactInventory.memory.readable && only === null && !report.consistency.writesDetectedDuringScan;
  return includeIds && typeof onCandidate !== 'function' ? { report, candidates } : { report };
}

// The per-bucket inventories add up: every counter is a sum, examples are capped.
function mergeInventoryReports(list) {
  const first = list[0];
  if (!first) return { tables: {}, registryPresent: true, totalGlobalIds: 0, memory: { inspected: false, readable: null }, evidence: {}, examples: [], limits: [] };
  const merged = JSON.parse(JSON.stringify(first));
  for (const next of list.slice(1)) {
    merged.totalGlobalIds += next.totalGlobalIds;
    for (const [table, info] of Object.entries(next.tables)) {
      merged.tables[table] = merged.tables[table] || { present: info.present, conversations: 0 };
      merged.tables[table].conversations += info.conversations;
      merged.tables[table].present = merged.tables[table].present && info.present;
    }
    for (const key of Object.keys(next.memory)) if (typeof next.memory[key] === 'number') merged.memory[key] += next.memory[key];
    merged.memory.readable = merged.memory.readable === false || next.memory.readable === false ? false : next.memory.readable;
    for (const key of Object.keys(next.evidence)) merged.evidence[key] = (merged.evidence[key] || 0) + next.evidence[key];
    for (const key of ['updateOnly', 'messageOnly', 'turnOnly']) merged[key] = (merged[key] || 0) + (next[key] || 0);
    for (const example of next.examples) if (merged.examples.length < 5) merged.examples.push(example);
    merged.registryPresent = merged.registryPresent && next.registryPresent;
  }
  return merged;
}

module.exports = { createReadOnlyQuery, directoryNames, mask, partitionOf, runHistoricalOwnershipAudit };
