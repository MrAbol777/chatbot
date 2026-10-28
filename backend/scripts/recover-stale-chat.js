'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const mysql = require('mysql2/promise');
const dotenv = require('dotenv');
const { ensureChatExecutionRecoverySchema } = require('../src/modules/noa/chat-execution-recovery.schema');
const { reconcileStaleChatOperations } = require('../src/modules/noa/chat-execution-recovery.service');
const { createNoaRepository } = require('../src/modules/noa/noa.repository');
const { createNoaBillingService } = require('../src/modules/noa/noa-billing.service');

function parseArguments(argv) {
  const options = { apply: false, ensureSchema: false, limit: 100, legacyStaleSeconds: 900 };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--apply') options.apply = true;
    else if (argument === '--ensure-schema') options.ensureSchema = true;
    else if (argument === '--backup-dir') options.backupDirectory = argv[++index];
    else if (argument === '--turn-id') options.turnId = argv[++index];
    else if (argument === '--limit') options.limit = Number(argv[++index]);
    else if (argument === '--legacy-stale-seconds') options.legacyStaleSeconds = Number(argv[++index]);
    else throw new Error(`Unknown argument: ${argument}`);
  }
  if (!Number.isInteger(options.limit) || options.limit < 1 || options.limit > 1000) throw new Error('--limit must be an integer from 1 to 1000.');
  if (!Number.isInteger(options.legacyStaleSeconds) || options.legacyStaleSeconds < 120 || options.legacyStaleSeconds > 86400) throw new Error('--legacy-stale-seconds must be from 120 to 86400.');
  if (options.turnId && !/^[0-9a-zA-Z][0-9a-zA-Z._:-]{0,63}$/.test(options.turnId)) throw new Error('Invalid --turn-id.');
  if (options.apply && !options.backupDirectory) throw new Error('--apply requires --backup-dir for pre-recovery snapshots.');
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
    // Both options are explicit. A plain invocation only selects and rolls back
    // read-only snapshots; it neither migrates nor settles anything.
    if (options.ensureSchema) await ensureChatExecutionRecoverySchema(db);
    const backupDirectory = options.backupDirectory && path.resolve(options.backupDirectory);
    if (options.apply) await fs.mkdir(backupDirectory, { recursive: true });
    const result = await reconcileStaleChatOperations(db, { ...options, dryRun: !options.apply,
      noaBillingService: options.apply ? createNoaBillingService({ repository: createNoaRepository(db) }) : undefined,
      beforeApply: options.apply ? async (snapshot) => {
        const filename = `chat-${snapshot.turn.turn_id}-${Date.now()}-before-recovery.json`;
        await fs.writeFile(path.join(backupDirectory, filename), JSON.stringify({ recordedAt: new Date().toISOString(), snapshot }, null, 2), { flag: 'wx', mode: 0o600 });
      } : undefined });
    console.log(JSON.stringify({ mode: options.apply ? 'apply' : 'dry-run', schemaEnsured: options.ensureSchema, ...result }, null, 2));
    if (result.errors) process.exitCode = 1;
    return result;
  } finally { await pool.end(); }
}

if (require.main === module) main().catch((error) => { console.error(JSON.stringify({ code: error.code || 'CHAT_RECOVERY_FAILED', message: error.message })); process.exitCode = 1; });

module.exports = { main, parseArguments };
