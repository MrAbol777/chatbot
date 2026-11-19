#!/usr/bin/env node
'use strict';

// PREPARED ONLY. Default = read-only plan. Apply requires a protected trusted
// public key, a signed independent approval of both hashes, an approved maintenance
// window and --writers-quiesced. See docs/ownership-integration-testing.md.
// DATABASE_URL must explicitly target the separately approved database; no dotenv.
// --log is only a private export; durable outcomes live in ownership_manifest_runs.

const fs = require('fs-extra');
const path = require('node:path');
const mysql = require('mysql2/promise');
const { applyManifest, parseManifest, planManifest, planSha256 } = require('../../src/modules/ownership/ownership-manifest');

const argument = (name) => {
  const at = process.argv.indexOf(name);
  return at >= 0 ? process.argv[at + 1] : null;
};

(async () => {
  const file = process.argv[2];
  const url = typeof process.env.DATABASE_URL === 'string' ? process.env.DATABASE_URL.trim() : '';
  if (!file || file.startsWith('--') || !url.startsWith('mysql://')) {
    console.error('Usage: DATABASE_URL=mysql://... node scripts/ownership/apply-ownership-manifest.js MANIFEST.json [--uploads-dir DIR] [--apply --approval-token SHA256 [--log FILE]]');
    process.exit(2);
  }
  const { entries, sha256 } = parseManifest(await fs.readFile(file, 'utf8'));
  const uploadsDir = argument('--uploads-dir') || path.resolve(__dirname, '../../uploads');
  const memoryDir = argument('--memory-dir');
  if (!memoryDir) throw Object.assign(new Error('MEMORY_DIRECTORY_REQUIRED'), { code: 'MEMORY_DIRECTORY_REQUIRED' });
  let approval, publicKey;
  if (process.argv.includes('--apply')) {
    const approvalFile = argument('--approval-file');
    const keyFile = process.env.OWNERSHIP_APPROVAL_PUBLIC_KEY_FILE;
    if (!approvalFile || !keyFile || !process.argv.includes('--writers-quiesced')) throw Object.assign(new Error('SIGNED_HUMAN_APPROVAL_AND_QUIESCED_WRITERS_REQUIRED'), { code: 'SIGNED_HUMAN_APPROVAL_AND_QUIESCED_WRITERS_REQUIRED' });
    approval = JSON.parse(await fs.readFile(approvalFile, 'utf8'));
    publicKey = await fs.readFile(keyFile, 'utf8');
  }
  const pool = mysql.createPool({ uri: url, connectionLimit: 2, charset: 'utf8mb4' });
  try {
    if (process.argv.includes('--apply')) {
      const log = await applyManifest({ db: pool, entries, sha256, approvalToken: argument('--approval-token'), approval, publicKey, writersQuiesced: true, uploadsDir, memoryDir, fsApi: fs });
      console.log(JSON.stringify({ durableOutcome: 'committed', runId: log[0]?.runId, replay: log.every(l => l.replay === true), applied: log.filter((l) => l.written).length, skipped: log.filter((l) => !l.written).length, manifestSha256: sha256 }, null, 2));
      const out = argument('--log');
      if (out) {
        try { await fs.writeFile(out, log.map((line) => JSON.stringify(line)).join('\n') + '\n', { mode: 0o600, flag: 'wx' }); }
        catch (error) { console.error('Committed outcome is durable in the database; optional private export failed:', error.code || 'EXPORT_FAILED'); process.exitCode = 1; }
      }
    } else {
      const plan = await planManifest({ db: pool, entries, uploadsDir, memoryDir, fsApi: fs });
      const count = (status) => plan.filter((p) => p.status === status).length;
      console.log(JSON.stringify({ mode: 'plan (nothing was written)', manifestSha256: sha256, planSha256: planSha256(plan), ok: count('ok'), already: count('already'), refused: count('refuse'), refusals: plan.filter((p) => p.status === 'refuse').map((p) => ({ kind: p.kind, reason: p.reason })) }, null, 2));
    }
  } finally {
    await pool.end();
  }
})().catch((error) => {
  if (error.commitOutcome === 'unknown') console.error('COMMIT outcome unknown; reconcile the durable run before any new approval:', error.runId);
  console.error('Failed:', error?.code || (error instanceof Error ? error.message : String(error)));
  process.exit(1);
});
