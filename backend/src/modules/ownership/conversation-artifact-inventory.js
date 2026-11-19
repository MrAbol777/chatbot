'use strict';
const path = require('node:path');
const { validate: isUuid } = require('uuid');
const { CONVERSATION_SOURCES } = require('./conversation-evidence');
const { createMemoryFileProvenance } = require('../conversation-memory/memory-file-provenance');

// Bounded: only the conversation ids of ONE hash partition are kept (see historical-ownership-audit.js).
// Defaults make it a single, whole-dataset partition (the previous behaviour).
async function inventoryConversationArtifacts({
  select, memoryDir, fsApi, size, mask, includeIds,
  partitions = 1, partition = 0, partitionOf = () => 0, directoryNames = null
}) {
  const inPartition = (id) => partitionOf(String(id || '').trim().toLowerCase(), partitions) === partition;
  const artifacts = new Map();
  const tables = {};
  const add = (id, source, user) => {
    id = String(id || '').trim().toLowerCase();
    if (!isUuid(id) || !inPartition(id)) return;
    const a = artifacts.get(id) || { sources: new Set(), users: new Set(), files: [], registry: null };
    a.sources.add(source);
    if (user) a.users.add(String(user));
    artifacts.set(id, a);
    return a;
  };
  for (const [table, hasUser] of CONVERSATION_SOURCES) {
    let after = '';
    tables[table] = { present: true, conversations: 0 };
    for (;;) {
      const ids = await select(`SELECT DISTINCT conversation_id FROM ${table} WHERE conversation_id > ? ORDER BY conversation_id LIMIT ?`, [after, size], table);
      if (ids === null) { tables[table].present = false; break; }
      if (!ids.length) break;
      const wanted = ids.map(r => r.conversation_id);
      const rows = hasUser ? await select(`SELECT conversation_id, user_id FROM ${table} WHERE conversation_id IN (?)`, [wanted], table) : ids;
      for (const row of rows || []) add(row.conversation_id, table, row.user_id);
      tables[table].conversations += ids.filter((r) => inPartition(r.conversation_id)).length;
      after = String(ids.at(-1).conversation_id);
      if (ids.length < size) break;
    }
  }
  let registryPresent = true, after = '';
  for (;;) {
    const rows = await select("SELECT conversation_id, owner_user_id, status, claim_source FROM conversation_owners WHERE scope_user_id = '' AND conversation_id > ? ORDER BY conversation_id LIMIT ?", [after, size], 'conversation_owners');
    if (rows === null) { registryPresent = false; break; }
    if (!rows.length) break;
    for (const row of rows) { const a = add(row.conversation_id, 'conversation_owners'); if (a) a.registry = row; }
    after = String(rows.at(-1).conversation_id);
    if (rows.length < size) break;
  }
  const memory = { inspected: Boolean(memoryDir && fsApi), readable: null, primaryFiles: 0, backups: 0, orphanPrimary: 0, orphanBackups: 0, orphanBindings: 0, temporaryFiles: 0, verifiedFiles: 0, unverifiedFiles: 0 };
  if (memory.inspected) {
    const provenance = createMemoryFileProvenance({ fileStore: fsApi });
    // The directory is iterated, never held as one array; each pass keeps only its own partition's files.
    const iterate = directoryNames ? directoryNames(fsApi, memoryDir) : (async function* () { for (const n of await fsApi.readdir(memoryDir)) yield n; })();
    memory.readable = true;
    try {
    for await (const name of iterate) {
      const match = /^([0-9a-f-]{36})\.memory(?:\.v(\d+))?\.md$/i.exec(name);
      if (!match || path.basename(name) !== name || !isUuid(match[1])) {
        const extra = /^([0-9a-f-]{36})\.memory\.(?:md|v\d+\.md)(.*)$/i.exec(name);
        if (extra && path.basename(name) === name && isUuid(extra[1])) {
          if (extra[2] === '.owner.json') {
            add(extra[1], 'memory_binding');
            if (inPartition(extra[1]) && !(typeof fsApi.pathExists === 'function' && await fsApi.pathExists(path.join(memoryDir, name.slice(0, -'.owner.json'.length))))) memory.orphanBindings++;
          } else if (extra[2].endsWith('.tmp')) { if (add(extra[1], 'memory_temporary')) memory.temporaryFiles++; }
        }
        continue;
      }
      const id = match[1].toLowerCase(), backup = Boolean(match[2]);
      const a = add(id, backup ? 'memory_backup' : 'memory_primary');
      if (!a) continue; // another partition's file
      memory[backup ? 'backups' : 'primaryFiles']++;
      if (!a.sources.has('conversation_documents')) memory[backup ? 'orphanBackups' : 'orphanPrimary']++;
      let verified = false;
      if (a.registry?.status === 'active' && a.registry.owner_user_id) {
        try { await provenance.read(path.join(memoryDir, name), id, String(a.registry.owner_user_id)); verified = true; } catch (_error) { /* candidate bytes never enter output */ }
      }
      memory[verified ? 'verifiedFiles' : 'unverifiedFiles']++;
      a.files.push({ name, verified });
    }
    } catch (_error) {
      memory.readable = false;
    }
  }
  const evidence = { verified: 0, candidate: 0, conflicting: 0, missing: 0, blocked: 0 };
  const only = { updateOnly: 0, messageOnly: 0, turnOnly: 0 };
  const candidates = [], examples = [];
  for (const [id, a] of artifacts) {
    const reg = a.registry;
    const conflict = a.users.size > 1 || (reg?.owner_user_id && [...a.users].some(u => u !== String(reg.owner_user_id)));
    const blocked = reg && reg.status !== 'active';
    const verified = reg?.status === 'active' && reg.claim_source === 'server_created' && !conflict;
    const classification = conflict ? 'conflicting' : blocked ? 'blocked' : verified ? 'verified' : a.users.size || reg?.owner_user_id ? 'candidate' : 'missing';
    evidence[classification]++;
    for (const [key, table] of [['updateOnly', 'conversation_document_updates'], ['messageOnly', 'app_chat_messages'], ['turnOnly', 'app_chat_turns']]) if (a.sources.size === 1 && a.sources.has(table)) only[key]++;
    const item = { conversation: mask(id), classification, sources: [...a.sources].sort(), fileCount: a.files.length };
    if (examples.length < 5) examples.push(item);
    if (includeIds) candidates.push({ conversationId: id, classification, candidateUserIds: [...a.users].sort(), sources: item.sources, files: a.files });
  }
  return { report: { tables, registryPresent, totalGlobalIds: artifacts.size, memory, evidence, ...only, examples,
    limits: ['Inventory is not proof of non-use; registry first_use and legacy_single_row are candidate provenance.', 'Missing or unreadable sources make the inventory incomplete.', 'Historical message attribution requires independent human evidence.'] }, candidates };
}
module.exports = { inventoryConversationArtifacts };
