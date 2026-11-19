'use strict';
const crypto = require('node:crypto');
const digest = content => crypto.createHash('sha256').update(content).digest('hex');
const provenanceError = () => Object.assign(new Error('MEMORY_PROVENANCE_REQUIRED'), { code: 'MEMORY_PROVENANCE_REQUIRED' });

// Stored beside each primary/backup. Only the trusted memory writer creates a
// binding, from registry authorization and bytes it wrote/verified. An old UUID
// filename, app_conversations row or claim_source is not a file ownership proof.
function createMemoryFileProvenance({ fileStore }) {
  const read = async (filePath, conversationId, ownerUserId) => {
    let proof;
    try { proof = JSON.parse(await fileStore.readFile(filePath + '.owner.json', 'utf8')); }
    catch (_error) { throw provenanceError(); }
    if (proof.version !== 1 || proof.conversationId !== conversationId || proof.ownerUserId !== ownerUserId) throw provenanceError();
    const content = await fileStore.readFile(filePath, 'utf8');
    if (proof.sha256 !== digest(content)) throw provenanceError();
    return content;
  };
  const bind = async (filePath, conversationId, ownerUserId, content) => {
    const tmp = filePath + '.' + crypto.randomUUID() + '.proof.tmp';
    const proof = { version: 1, conversationId, ownerUserId, sha256: digest(content) };
    await fileStore.writeFile(tmp, JSON.stringify(proof), { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    await fileStore.rename(tmp, filePath + '.owner.json');
  };
  return { read, bind };
}
module.exports = { createMemoryFileProvenance, provenanceError };
