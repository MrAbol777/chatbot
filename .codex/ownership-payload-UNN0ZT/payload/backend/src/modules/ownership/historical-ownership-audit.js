'use strict';

// READ-ONLY audit of historical ownership. It runs SELECT statements only (every statement is
// checked before it is sent) and changes nothing: no rows, no files.
//
// Why it exists: before the ownership registries, a conversation id or an uploaded image had no
// recorded owner, and an earlier identity weakness (a chat request's profile.phone could pick the
// account a turn ran under) may have written some chat records under the wrong user. So the
// user_id of an old row is a CANDIDATE owner, not proof. The audit sorts what it finds:
//
//   conversations   registered | quarantined | tombstone  (already in the registry)
//                   unregistered, one holder        -> candidate owner, needs approval
//                   unregistered, several holders   -> ambiguous: quarantine, review by a person
//                   user-local ids (not UUIDs)      -> scoped by user already, nothing to decide
//   images          files in the uploads directory, matched with the chat messages that reference them:
//                   one candidate owner / several candidate owners / none
//                   provenance "reliable": referenced by a message the USER sent, in a conversation
//                   with a single holder
//                   provenance "contaminated": only referenced from conversations several users hold,
//                   or only from assistant messages
//
// Output is aggregate counts plus a few masked examples (hashes, never user ids or phone numbers).
// `includeIds: true` additionally returns the real ids as candidate lists, for an approved backfill.

const crypto = require('node:crypto');
const path = require('node:path');
const { validate: isUuid } = require('uuid');

const UPLOAD_URL = /\/api\/uploads?\/images\/([0-9a-fA-F-]{36}|[0-9]{1,18})(?![0-9a-fA-F-])/g;
const FILE_NAME = /^([0-9a-fA-F-]{36}|[0-9]{1,18})\.(jpe?g|png|webp)$/i;

const mask = (value, salt) => crypto.createHash('sha256').update(`${salt}:${value}`).digest('hex').slice(0, 10);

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

async function runHistoricalOwnershipAudit({
  db,
  uploadsDir = null,
  fsApi = null,
  batchSize = 500,
  maskSalt = 'danoa-ownership-audit',
  includeIds = false,
  exampleLimit = 5
}) {
  const select = createReadOnlyQuery(db);
  const size = Math.max(10, Math.min(5000, Number(batchSize) || 500));
  const report = {
    readOnly: true,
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
      filesWithNoReference: 0,
      oneCandidateOwner: { reliable: 0, contaminated: 0 },
      multipleCandidateOwners: 0,
      referencedButMissingFromDisk: 0,
      examples: { multipleOwners: [], noReference: [] }
    },
    limits: [
      'A historical user_id is a candidate owner, not proof of ownership.',
      'Chat records written under the wrong user by the earlier identity weakness cannot be told apart from honest ones by this audit.',
      'No record of OTP verification is kept per user, so "created without OTP" cannot be derived here.'
    ]
  };

  // ── conversations ────────────────────────────────────────────────────────
  const holdersByConversation = new Map(); // lower-cased conversation id -> number of distinct holders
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
      const registered = await select(
        "SELECT conversation_id, status FROM conversation_owners WHERE scope_user_id = '' AND conversation_id IN (?)",
        [globalRows.map((row) => String(row.conversation_id).toLowerCase())]
      );
      registry = new Map(registered.map((row) => [String(row.conversation_id).toLowerCase(), row.status]));
    }
    for (const row of globalRows) {
      const id = String(row.conversation_id).toLowerCase();
      const holders = Number(row.holders);
      holdersByConversation.set(id, holders);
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

  // ── images ───────────────────────────────────────────────────────────────
  // imageId (lower-case) -> { users: Set, userRefs: number, cleanRefs: number }
  const references = new Map();
  let lastId = 0;
  for (;;) {
    const rows = await select(
      'SELECT id, user_id, conversation_id, messages FROM app_conversations WHERE id > ? ORDER BY id LIMIT ?',
      [lastId, size]
    );
    if (rows.length === 0) break;
    for (const row of rows) {
      lastId = Number(row.id);
      const conversation = String(row.conversation_id).toLowerCase();
      const clean = !isUuid(conversation) || (holdersByConversation.get(conversation) || 1) <= 1;
      for (const message of parseMessages(row.messages)) {
        const urls = (Array.isArray(message?.images) ? message.images : []).map((image) => String(image?.url || ''));
        for (const url of urls) {
          for (const match of url.matchAll(UPLOAD_URL)) {
            const imageId = match[1].toLowerCase();
            const entry = references.get(imageId) || { users: new Set(), userRefs: 0, cleanUserRefs: 0 };
            entry.users.add(String(row.user_id));
            if (message?.role === 'user') {
              entry.userRefs += 1;
              if (clean) entry.cleanUserRefs += 1;
            }
            references.set(imageId, entry);
          }
        }
      }
    }
    if (rows.length < size) break;
  }

  const candidates = { oneOwner: [], multipleOwners: [], noReference: [] };
  const onDisk = new Set();
  if (uploadsDir && fsApi) {
    let names = [];
    try {
      names = await fsApi.readdir(uploadsDir);
    } catch (_error) {
      report.images.unreadableDirectory = true;
    }
    for (const name of names) {
      const match = FILE_NAME.exec(String(name));
      if (!match || path.basename(name) !== name) continue;
      const imageId = match[1].toLowerCase();
      onDisk.add(imageId);
      report.images.filesOnDisk += 1;
      const entry = references.get(imageId);
      if (!entry) {
        report.images.filesWithNoReference += 1;
        if (report.images.examples.noReference.length < exampleLimit) report.images.examples.noReference.push({ image: mask(imageId, maskSalt) });
        if (includeIds) candidates.noReference.push({ imageId });
      } else if (entry.users.size === 1) {
        const reliable = entry.cleanUserRefs > 0;
        report.images.oneCandidateOwner[reliable ? 'reliable' : 'contaminated'] += 1;
        if (includeIds) candidates.oneOwner.push({ imageId, candidateUserId: [...entry.users][0], provenance: reliable ? 'reliable' : 'contaminated' });
      } else {
        report.images.multipleCandidateOwners += 1;
        if (report.images.examples.multipleOwners.length < exampleLimit) report.images.examples.multipleOwners.push({ image: mask(imageId, maskSalt), candidates: entry.users.size });
        if (includeIds) candidates.multipleOwners.push({ imageId, candidateUserIds: [...entry.users] });
      }
    }
    for (const imageId of references.keys()) if (!onDisk.has(imageId)) report.images.referencedButMissingFromDisk += 1;
  }

  return includeIds ? { report, candidates } : { report };
}

module.exports = { createReadOnlyQuery, mask, runHistoricalOwnershipAudit };
