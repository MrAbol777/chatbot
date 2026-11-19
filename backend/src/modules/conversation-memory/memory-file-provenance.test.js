'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const fs = require('fs-extra');
const { createMemoryFileProvenance } = require('./memory-file-provenance');

// Memory-file provenance: a file is readable only when its sidecar binds it to THIS conversation, THIS owner
// AND the exact bytes. The owner check and the hash check are tested independently of each other, so deleting
// either one fails a test of its own.

const X = '11111111-aaaa-4aaa-8aaa-111111111111';
const Y = '22222222-bbbb-4bbb-8bbb-222222222222';
const BYTES = 'synthetic private memory bytes';
const digest = (content) => crypto.createHash('sha256').update(content).digest('hex');

async function world(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'danoa-provenance-'));
  t.after(() => fs.remove(root));
  const file = path.join(root, `${X}.memory.md`);
  const provenance = createMemoryFileProvenance({ fileStore: fs });
  await fs.writeFile(file, BYTES);
  await provenance.bind(file, X, 'A', BYTES);
  const proofPath = `${file}.owner.json`;
  const writeProof = (patch) => fs.readFile(proofPath, 'utf8').then((raw) => fs.writeFile(proofPath, JSON.stringify({ ...JSON.parse(raw), ...patch })));
  return { root, file, provenance, proofPath, writeProof };
}
const denied = { code: 'MEMORY_PROVENANCE_REQUIRED' };

test('baseline: the bound owner reads the exact bytes', async (t) => {
  const w = await world(t);
  assert.equal(await w.provenance.read(w.file, X, 'A'), BYTES);
});

test('OWNER CHECK, on its own: a VALID hash with the WRONG owner is refused', async (t) => {
  const w = await world(t);
  // the bytes and the hash in the sidecar are perfectly valid; only the owner asking differs
  await assert.rejects(w.provenance.read(w.file, X, 'B'), denied);
  await assert.rejects(w.provenance.read(w.file, X, ''), denied);
  await assert.rejects(w.provenance.read(w.file, X, 'a'), denied, 'owner ids are compared exactly');
  // and the sidecar naming a different owner than the caller, with a correct hash, is refused for the caller too
  await w.writeProof({ ownerUserId: 'B', sha256: digest(BYTES) });
  await assert.rejects(w.provenance.read(w.file, X, 'A'), denied);
  assert.equal(await w.provenance.read(w.file, X, 'B'), BYTES, 'the sidecar is honoured only for the owner it names');
});

test('HASH CHECK, on its own: the CORRECT owner with changed bytes (or a wrong/short/missing hash) is refused', async (t) => {
  const w = await world(t);
  await fs.writeFile(w.file, BYTES + ' tampered');
  await assert.rejects(w.provenance.read(w.file, X, 'A'), denied);
  await fs.writeFile(w.file, BYTES);
  assert.equal(await w.provenance.read(w.file, X, 'A'), BYTES, 'restoring the exact bytes restores access');
  for (const sha256 of [digest('other'), '', digest(BYTES).slice(1), digest(BYTES).toUpperCase(), undefined, null, 0]) {
    await w.writeProof({ sha256 });
    await assert.rejects(w.provenance.read(w.file, X, 'A'), denied, `sha256=${String(sha256)}`);
  }
});

test('CONVERSATION BINDING: the sidecar of one conversation never opens the file of another', async (t) => {
  const w = await world(t);
  const other = path.join(w.root, `${Y}.memory.md`);
  await fs.writeFile(other, BYTES);
  await fs.copy(w.proofPath, `${other}.owner.json`); // a copied sidecar: right owner, right hash, wrong conversation
  await assert.rejects(w.provenance.read(other, Y, 'A'), denied);
  await assert.rejects(w.provenance.read(w.file, Y, 'A'), denied);
});

test('SIDECAR SHAPE: missing, unreadable, wrong version, extra-field-free and malformed sidecars are all refused', async (t) => {
  const w = await world(t);
  await w.writeProof({ version: 2 });
  await assert.rejects(w.provenance.read(w.file, X, 'A'), denied);
  await w.writeProof({ version: 1 });
  assert.equal(await w.provenance.read(w.file, X, 'A'), BYTES);
  await fs.writeFile(w.proofPath, 'not json');
  await assert.rejects(w.provenance.read(w.file, X, 'A'), denied);
  await fs.remove(w.proofPath);
  await assert.rejects(w.provenance.read(w.file, X, 'A'), denied, 'bytes without a sidecar are never trusted');
});

test('bind(): the sidecar is written atomically for exactly the given owner, conversation and bytes', async (t) => {
  const w = await world(t);
  const proof = JSON.parse(await fs.readFile(w.proofPath, 'utf8'));
  assert.deepEqual(proof, { version: 1, conversationId: X, ownerUserId: 'A', sha256: digest(BYTES) });
  assert.deepEqual((await fs.readdir(w.root)).filter((n) => n.endsWith('.tmp')), [], 'no temporary sidecar is left behind');
});
