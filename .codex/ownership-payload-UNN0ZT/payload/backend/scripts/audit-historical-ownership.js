#!/usr/bin/env node
'use strict';

// READ-ONLY historical ownership audit.
//
//   DATABASE_URL=mysql://user:password@host:3306/db node scripts/audit-historical-ownership.js [--uploads-dir DIR] [--emit-candidates FILE]
//
// Run it against a COPY of the data (a restored backup) or a read replica, with a database user that
// can only SELECT. It sends SELECT statements only (the audit refuses to send anything else), changes no
// row and no file, and prints aggregate counts with masked examples. It does not use DatabaseClient on
// purpose: DatabaseClient.init() creates tables and indexes, and this tool must not.
//
// --emit-candidates FILE writes the REAL ids of the candidate owners (sensitive personal data) for an approved
// backfill; without it nothing but counts leaves the process. Handle that file as private data.

const fs = require('fs-extra');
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
  const emit = argument('--emit-candidates');
  const pool = mysql.createPool({ uri: url, connectionLimit: 1, charset: 'utf8mb4' });
  try {
    const result = await runHistoricalOwnershipAudit({ db: pool, uploadsDir, fsApi: fs, includeIds: Boolean(emit) });
    console.log(JSON.stringify(result.report, null, 2));
    if (emit) {
      await fs.writeFile(emit, JSON.stringify(result.candidates, null, 2), { mode: 0o600 });
      console.error(`Candidate ids written to ${emit} (private data).`);
    }
  } finally {
    await pool.end();
  }
})().catch((error) => {
  console.error('Audit failed:', error instanceof Error ? error.message : String(error));
  process.exit(1);
});
