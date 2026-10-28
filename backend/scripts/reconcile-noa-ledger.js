'use strict';

// Dry-run by default. This script never invokes DatabaseClient.init() or schema
// migrations and never changes a wallet's balance or an existing ledger entry.
const fs = require('node:fs/promises');
const path = require('node:path');
const dotenv = require('dotenv');
const mysql = require('mysql2/promise');
const { auditNoaLedger, repairNoaLedgerWallet } = require('../src/modules/noa/noa-ledger-integrity.service');

function parseArguments(argv) {
  const options = { apply: false, maxCorrectionNoa: '0.000100' };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--apply') options.apply = true;
    else if (argument === '--wallet-id') options.walletId = argv[++index];
    else if (argument === '--max-correction-noa') options.maxCorrectionNoa = argv[++index];
    else if (argument === '--backup-dir') options.backupDirectory = argv[++index];
    else throw new Error(`Unknown argument: ${argument}`);
  }
  if (options.walletId && !/^\d+$/.test(options.walletId)) throw new Error('--wallet-id must be numeric.');
  if (options.apply && !options.backupDirectory) throw new Error('--apply requires --backup-dir for a pre-repair snapshot.');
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
    const before = await auditNoaLedger(db, options);
    if (!options.apply) { console.log(JSON.stringify({ mode: 'dry-run', ...before }, null, 2)); return before; }
    const targets = before.wallets.filter((wallet) => !wallet.healthy);
    if (targets.some((wallet) => !wallet.repairable)) throw new Error('At least one selected wallet requires manual investigation. Nothing was repaired.');
    const backupDirectory = path.resolve(options.backupDirectory);
    await fs.mkdir(backupDirectory, { recursive: true });
    const results = [];
    for (const wallet of targets) {
      results.push(await repairNoaLedgerWallet(db, { ...options, walletId: wallet.walletId,
        beforeApply: async (snapshot, report) => {
          const filename = `noa-wallet-${wallet.walletId}-${Date.now()}-before-reconciliation.json`;
          // wx prevents accidental overwrite of earlier financial evidence.
          await fs.writeFile(path.join(backupDirectory, filename), JSON.stringify({ recordedAt: new Date().toISOString(), snapshot, report }, null, 2), { flag: 'wx', mode: 0o600 });
        } }));
    }
    const after = await auditNoaLedger(db, options);
    console.log(JSON.stringify({ mode: 'apply', walletBalancesChanged: false, appliedCorrections: results.reduce((sum, result) => sum + result.applied, 0), results, after }, null, 2));
    if (!after.healthy) process.exitCode = 1;
    return after;
  } finally { await pool.end(); }
}

if (require.main === module) main().catch((error) => { console.error(JSON.stringify({ code: error.code || 'NOA_LEDGER_RECONCILIATION_FAILED', message: error.message })); process.exitCode = 1; });

module.exports = { main, parseArguments };
