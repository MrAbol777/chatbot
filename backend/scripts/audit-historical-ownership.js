#!/usr/bin/env node
'use strict';

// READ-ONLY historical ownership audit.
//
//   DATABASE_URL=mysql://user:password@host:3306/db node scripts/audit-historical-ownership.js \
//       [--uploads-dir DIR] [--memory-dir DIR] [--partitions P] [--partition K] [--batch N] [--emit-candidates FILE]
//
// Run it against a COPY of the data (a restored backup) or a read replica, with a database user that
// can only SELECT. It sends SELECT statements only (the audit refuses to send anything else), changes no
// row and no file, and prints aggregate counts with masked examples. It does not use DatabaseClient on
// purpose: DatabaseClient.init() creates tables and indexes, and this tool must not.
//
// Memory: ids that must be matched across sources are processed one hash bucket at a time. --partitions P
// (default 8) splits them into P buckets (peak memory about dataset/P, P read passes). --partition K runs
// bucket K alone (K = 0 also reports the sections that need no matching); run K = 0..P-1 and add the counters.
// Consistency: use a restored database copy + a directory copy from the same moment, or quiesce all writers.
//
// --emit-candidates FILE writes the REAL ids of candidates (sensitive personal data) as JSON Lines, one record
// per line, flushed as it goes (never held in memory). The file is created exclusively (mode 0600). Handle it
// as private data. Without the flag nothing but counts leaves the process.

const fs = require('fs-extra');
const nodeFs = require('node:fs');
const path = require('node:path');
const mysql = require('mysql2/promise');
const { runHistoricalOwnershipAudit } = require('../src/modules/ownership/historical-ownership-audit');

const argument = (name) => {
  const at = process.argv.indexOf(name);
  return at >= 0 ? process.argv[at + 1] : null;
};

(async () => {
  const url = typeof process.env.DATABASE_URL === 'string' ? process.env.DATABASE_URL.trim() : '';
  if (!url.startsWith('mysql://')) {
    console.error('DATABASE_URL (mysql://...) is required. Use a copy of the data, never the live database.');
    process.exit(2);
  }
  const uploadsDir = argument('--uploads-dir') || path.resolve(__dirname, '../uploads');
  const memoryDir = argument('--memory-dir') || path.resolve(__dirname, '../data/conversation-memory');
  const emit = argument('--emit-candidates');
  const partitions = argument('--partitions') === null ? 8 : Number(argument('--partitions'));
  const partition = argument('--partition') === null ? null : Number(argument('--partition'));
  const batchSize = argument('--batch') === null ? 500 : Number(argument('--batch'));
  const pool = mysql.createPool({ uri: url, connectionLimit: 1, charset: 'utf8mb4' });
  let out = null;
  try {
    if (emit) out = nodeFs.openSync(emit, 'wx', 0o600); // exclusive: never overwrites an existing file
    const result = await runHistoricalOwnershipAudit({
      db: pool, uploadsDir, memoryDir, fsApi: fs, batchSize, partitions, partition,
      includeIds: Boolean(emit),
      onCandidate: out === null ? null : (kind, record) => nodeFs.writeSync(out, JSON.stringify({ kind, ...record }) + '\n'),
      onProgress: (event) => { if (event.section === 'bucket') console.error(`bucket ${event.bucket + 1}/${event.of} done`); }
    });
    console.log(JSON.stringify(result.report, null, 2));
    if (emit) console.error('Candidate ids written (private data, JSON Lines) to the file you named.');
  } finally {
    if (out !== null) nodeFs.closeSync(out);
    await pool.end();
  }
})().catch((error) => {
  console.error('Audit failed:', error instanceof Error ? error.message : String(error));
  process.exit(1);
});
