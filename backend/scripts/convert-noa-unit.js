'use strict';

// Converts the Noa from 10,000 toman to 1,000 toman (every Noa amount × 10).
//
//   node scripts/convert-noa-unit.js
//       Read-only plan: wallets, totals, prices and blockers. Changes nothing.
//
//   node scripts/convert-noa-unit.js --apply --backup-dir <dir> --confirm-db-backup
//       Converts in one transaction. --confirm-db-backup states that a full
//       database backup was taken first (danoa-db-backup); --backup-dir receives
//       a JSON snapshot of every affected row, written before any change.
//
// Run it in a maintenance window: open reservations block the conversion, so
// stop new chat/image/video work and let the expiry sweep settle them first.
// Running it again after success is a no-op.

const fs = require('node:fs/promises');
const path = require('node:path');
const mysql = require('mysql2/promise');
const dotenv = require('dotenv');
const { auditNoaLedger } = require('../src/modules/noa/noa-ledger-integrity.service');
const { applyNoaUnitConversion, planNoaUnitConversion } = require('../src/modules/noa/noa-unit-conversion');

function parseArguments(argv) {
  const options = { apply: false, confirmDbBackup: false, backupDirectory: null };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--apply') options.apply = true;
    else if (argument === '--confirm-db-backup') options.confirmDbBackup = true;
    else if (argument === '--backup-dir') options.backupDirectory = argv[++index];
    else throw new Error(`Unknown argument: ${argument}`);
  }
  if (options.apply && (!options.backupDirectory || !options.confirmDbBackup)) {
    throw new Error('--apply requires --backup-dir <dir> and --confirm-db-backup.');
  }
  return options;
}

async function main(argv = process.argv.slice(2)) {
  const options = parseArguments(argv);
  const backendDirectory = path.resolve(__dirname, '..');
  dotenv.config({ path: path.join(backendDirectory, '.env') });
  dotenv.config({ path: path.join(backendDirectory, '.env.local'), override: true });
  const url = new URL(process.env.DATABASE_URL);
  if (url.protocol !== 'mysql:') throw new Error('DATABASE_URL must identify a MySQL database.');
  const pool = mysql.createPool({ host: process.env.LOCAL_DATABASE_HOST || process.env.DATABASE_HOST || url.hostname,
    port: Number(url.port) || 3306, user: decodeURIComponent(url.username), password: decodeURIComponent(url.password),
    database: url.pathname.slice(1), charset: 'utf8mb4', connectionLimit: 2, supportBigNumbers: true, bigNumberStrings: true });
  const db = { query: (...args) => pool.query(...args), getConnection: () => pool.getConnection() };
  try {
    const plan = await planNoaUnitConversion(db);
    if (!options.apply) {
      console.log(JSON.stringify({ mode: 'dry-run', ...plan }, null, 2));
      return plan;
    }
    if (!plan.ready) {
      console.log(JSON.stringify({ mode: 'apply', converted: false, ...plan }, null, 2));
      if (!plan.blockers.includes('ALREADY_CONVERTED')) process.exitCode = 1;
      return plan;
    }
    const backupDirectory = path.resolve(options.backupDirectory);
    await fs.mkdir(backupDirectory, { recursive: true });
    const result = await applyNoaUnitConversion(db, {
      beforeApply: async (snapshot) => {
        const filename = `noa-unit-conversion-${Date.now()}-before.json`;
        await fs.writeFile(path.join(backupDirectory, filename), JSON.stringify(snapshot, null, 2), { flag: 'wx', mode: 0o600 });
      }
    });
    const audit = await auditNoaLedger(db);
    console.log(JSON.stringify({
      mode: 'apply',
      ...result,
      ledgerAudit: { healthy: audit.healthy, walletsScanned: audit.walletsScanned, walletsWithIssues: audit.walletsWithIssues }
    }, null, 2));
    if (!audit.healthy) process.exitCode = 1;
    return result;
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(JSON.stringify({ code: error.code || 'NOA_UNIT_CONVERSION_FAILED', message: error.message }));
    process.exitCode = 1;
  });
}

module.exports = { main, parseArguments };
