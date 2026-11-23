'use strict';

const { ensureNoaPricingSchema } = require('./noa-pricing.schema');

const NOA_CORE_DDL = Object.freeze([
  `
    CREATE TABLE IF NOT EXISTS app_noa_pricing_configs (
      action_key VARCHAR(64) PRIMARY KEY,
      unit ENUM('message','image','second') NOT NULL,
      unit_price DECIMAL(24,6) NOT NULL,
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      version BIGINT UNSIGNED NOT NULL DEFAULT 1,
      updated_by_admin_id VARCHAR(191) NULL,
      created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
      updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
      CONSTRAINT chk_noa_pricing_price CHECK (unit_price > 0)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `,
  `
    CREATE TABLE IF NOT EXISTS app_noa_settings (
      setting_key VARCHAR(64) PRIMARY KEY,
      decimal_value DECIMAL(24,6) NOT NULL,
      fiat_currency VARCHAR(8) NOT NULL,
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      version BIGINT UNSIGNED NOT NULL DEFAULT 1,
      updated_by_admin_id VARCHAR(191) NULL,
      created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
      updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
      CONSTRAINT chk_noa_setting_value CHECK (decimal_value > 0)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `,
  `
    CREATE TABLE IF NOT EXISTS app_noa_bank_transfer_accounts (
      account_id TINYINT UNSIGNED PRIMARY KEY,
      card_number CHAR(16) NOT NULL,
      card_holder_name VARCHAR(191) NOT NULL,
      version BIGINT UNSIGNED NOT NULL DEFAULT 1,
      updated_by_admin_id VARCHAR(191) NULL,
      created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
      updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
      CONSTRAINT chk_noa_bank_transfer_account_id CHECK (account_id = 1),
      CONSTRAINT chk_noa_bank_transfer_card_number CHECK (card_number REGEXP '^[0-9]{16}$')
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `,
  `
    CREATE TABLE IF NOT EXISTS app_noa_wallets (
      wallet_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      user_id VARCHAR(191) NOT NULL,
      available_balance DECIMAL(24,6) NOT NULL DEFAULT 0,
      reserved_balance DECIMAL(24,6) NOT NULL DEFAULT 0,
      version BIGINT UNSIGNED NOT NULL DEFAULT 0,
      created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
      updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
      UNIQUE KEY uq_noa_wallet_user (user_id),
      CONSTRAINT fk_noa_wallet_user
        FOREIGN KEY (user_id) REFERENCES app_users(user_id) ON DELETE RESTRICT,
      CONSTRAINT chk_noa_wallet_reserved CHECK (reserved_balance >= 0)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `,
  `
    CREATE TABLE IF NOT EXISTS app_noa_reservations (
      reservation_id CHAR(36) PRIMARY KEY,
      wallet_id BIGINT UNSIGNED NOT NULL,
      user_id VARCHAR(191) NOT NULL,
      action_key VARCHAR(64) NOT NULL,
      unit VARCHAR(32) NOT NULL,
      quantity DECIMAL(20,6) NOT NULL,
      unit_price_snapshot DECIMAL(24,6) NOT NULL,
      pricing_version BIGINT UNSIGNED NOT NULL,
      amount DECIMAL(24,6) NOT NULL,
      idempotency_key_hash BINARY(32) NOT NULL,
      payload_hash BINARY(32) NOT NULL,
      reference_type VARCHAR(64) NOT NULL,
      reference_id VARCHAR(191) NOT NULL,
      status ENUM('reserved','captured','released') NOT NULL DEFAULT 'reserved',
      expires_at DATETIME(6) NULL,
      captured_at DATETIME(6) NULL,
      released_at DATETIME(6) NULL,
      release_reason VARCHAR(191) NULL,
      created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
      updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
      UNIQUE KEY uq_noa_reservation_idempotency (wallet_id, idempotency_key_hash),
      UNIQUE KEY uq_noa_reservation_reference (wallet_id, reference_type, reference_id),
      INDEX idx_noa_reservation_status_expiry (status, expires_at),
      INDEX idx_noa_reservation_user_created (user_id, created_at),
      CONSTRAINT fk_noa_reservation_wallet
        FOREIGN KEY (wallet_id) REFERENCES app_noa_wallets(wallet_id) ON DELETE RESTRICT,
      CONSTRAINT fk_noa_reservation_pricing
        FOREIGN KEY (action_key) REFERENCES app_noa_pricing_configs(action_key) ON DELETE RESTRICT,
      CONSTRAINT chk_noa_reservation_quantity CHECK (quantity > 0),
      CONSTRAINT chk_noa_reservation_unit_price CHECK (unit_price_snapshot > 0),
      CONSTRAINT chk_noa_reservation_amount CHECK (amount > 0)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `,
  `
    CREATE TABLE IF NOT EXISTS app_noa_transaction_logs (
      transaction_id CHAR(36) PRIMARY KEY,
      wallet_id BIGINT UNSIGNED NOT NULL,
      reservation_id CHAR(36) NULL,
      entry_type VARCHAR(32) NOT NULL,
      amount DECIMAL(24,6) NOT NULL,
      available_delta DECIMAL(24,6) NOT NULL,
      reserved_delta DECIMAL(24,6) NOT NULL,
      available_before DECIMAL(24,6) NOT NULL,
      available_after DECIMAL(24,6) NOT NULL,
      reserved_before DECIMAL(24,6) NOT NULL,
      reserved_after DECIMAL(24,6) NOT NULL,
      action_key VARCHAR(64) NULL,
      reference_type VARCHAR(64) NOT NULL,
      reference_id VARCHAR(191) NOT NULL,
      idempotency_key_hash BINARY(32) NOT NULL,
      payload_hash BINARY(32) NOT NULL,
      actor_type ENUM('user','admin','system','gateway') NOT NULL,
      actor_id VARCHAR(191) NULL,
      metadata JSON NULL,
      created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
      UNIQUE KEY uq_noa_log_idempotency (wallet_id, idempotency_key_hash, entry_type),
      UNIQUE KEY uq_noa_log_reservation_entry (reservation_id, entry_type),
      INDEX idx_noa_log_wallet_created (wallet_id, created_at, transaction_id),
      INDEX idx_noa_log_reference (reference_type, reference_id),
      CONSTRAINT fk_noa_log_wallet
        FOREIGN KEY (wallet_id) REFERENCES app_noa_wallets(wallet_id) ON DELETE RESTRICT,
      CONSTRAINT fk_noa_log_reservation
        FOREIGN KEY (reservation_id) REFERENCES app_noa_reservations(reservation_id) ON DELETE RESTRICT,
      CONSTRAINT chk_noa_log_amount CHECK (amount >= 0),
      CONSTRAINT chk_noa_log_reserved_balances CHECK (
        reserved_before >= 0 AND reserved_after >= 0
      )
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `,
  `
    CREATE TABLE IF NOT EXISTS app_noa_user_notifications (
      notification_id CHAR(36) PRIMARY KEY,
      user_id VARCHAR(191) NOT NULL,
      transaction_id CHAR(36) NOT NULL,
      message VARCHAR(500) NOT NULL,
      delivered_at DATETIME(6) NULL,
      created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
      INDEX idx_noa_user_notification_pending (user_id, delivered_at, created_at),
      CONSTRAINT fk_noa_user_notification_user
        FOREIGN KEY (user_id) REFERENCES app_users(user_id) ON DELETE RESTRICT,
      CONSTRAINT fk_noa_user_notification_transaction
        FOREIGN KEY (transaction_id) REFERENCES app_noa_transaction_logs(transaction_id) ON DELETE RESTRICT
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `,
  `
    CREATE TABLE IF NOT EXISTS app_noa_receipts (
      receipt_id CHAR(36) PRIMARY KEY,
      wallet_id BIGINT UNSIGNED NOT NULL,
      user_id VARCHAR(191) NOT NULL,
      transfer_reference VARCHAR(191) NOT NULL,
      transfer_reference_hash BINARY(32) NOT NULL,
      declared_toman DECIMAL(24,2) NULL,
      verified_toman DECIMAL(24,2) NULL,
      exchange_rate_snapshot DECIMAL(24,6) NULL,
      calculated_noa DECIMAL(24,6) NULL,
      approved_noa DECIMAL(24,6) NULL,
      manual_override TINYINT(1) NOT NULL DEFAULT 0,
      override_reason VARCHAR(500) NULL,
      status ENUM('pending','approved','rejected') NOT NULL DEFAULT 'pending',
      storage_key VARCHAR(255) NOT NULL,
      original_file_name VARCHAR(255) NULL,
      mime_type VARCHAR(64) NOT NULL,
      size_bytes BIGINT UNSIGNED NOT NULL,
      file_sha256 BINARY(32) NOT NULL,
      submit_idempotency_hash BINARY(32) NOT NULL,
      submit_payload_hash BINARY(32) NOT NULL,
      reviewed_by_admin_id VARCHAR(191) NULL,
      review_reason VARCHAR(500) NULL,
      approval_transaction_id CHAR(36) NULL,
      submitted_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
      reviewed_at DATETIME(6) NULL,
      updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
      UNIQUE KEY uq_noa_receipt_transfer_reference (transfer_reference_hash),
      UNIQUE KEY uq_noa_receipt_submit_idempotency (wallet_id, submit_idempotency_hash),
      UNIQUE KEY uq_noa_receipt_approval_transaction (approval_transaction_id),
      INDEX idx_noa_receipt_status_submitted (status, submitted_at, receipt_id),
      INDEX idx_noa_receipt_user_submitted (user_id, submitted_at, receipt_id),
      INDEX idx_noa_receipt_file_hash (file_sha256),
      CONSTRAINT fk_noa_receipt_wallet
        FOREIGN KEY (wallet_id) REFERENCES app_noa_wallets(wallet_id) ON DELETE RESTRICT,
      CONSTRAINT fk_noa_receipt_user
        FOREIGN KEY (user_id) REFERENCES app_users(user_id) ON DELETE RESTRICT,
      CONSTRAINT fk_noa_receipt_approval_transaction
        FOREIGN KEY (approval_transaction_id) REFERENCES app_noa_transaction_logs(transaction_id) ON DELETE RESTRICT,
      CONSTRAINT chk_noa_receipt_verified_toman CHECK (verified_toman IS NULL OR verified_toman > 0),
      CONSTRAINT chk_noa_receipt_approved_noa CHECK (approved_noa IS NULL OR approved_noa > 0)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `,
  `
    CREATE TABLE IF NOT EXISTS app_noa_daily_free_usage (
      user_id VARCHAR(191) NOT NULL,
      usage_date DATE NOT NULL,
      used_noa DECIMAL(24,6) NOT NULL DEFAULT 0,
      updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
      PRIMARY KEY (user_id, usage_date),
      CONSTRAINT chk_noa_daily_free_usage CHECK (used_noa >= 0)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `,
  `
    CREATE TABLE IF NOT EXISTS app_noa_daily_free_global (
      usage_date DATE PRIMARY KEY,
      used_noa DECIMAL(24,6) NOT NULL DEFAULT 0,
      updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
      CONSTRAINT chk_noa_daily_free_global CHECK (used_noa >= 0)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `,
  `
    CREATE TABLE IF NOT EXISTS app_noa_legacy_subscriptions_archive (
      archive_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      source_hash BINARY(32) NOT NULL,
      user_id VARCHAR(191) NOT NULL,
      plan_id VARCHAR(64) NULL,
      original_status VARCHAR(32) NULL,
      assigned_at DATETIME(6) NULL,
      expires_at DATETIME(6) NULL,
      source_payload JSON NOT NULL,
      migration_status ENUM('gifted','already_gifted','skipped_missing_user','skipped_inactive') NOT NULL,
      gift_transaction_id CHAR(36) NULL,
      archived_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
      UNIQUE KEY uq_noa_legacy_subscription_source (source_hash),
      INDEX idx_noa_legacy_subscription_user (user_id, archived_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `
]);

// Seed values depend on the Noa unit the database is in. Unit 1 is the original
// 10,000-toman Noa; unit 2 is the 1,000-toman Noa, where every Noa amount is ten
// times larger. A fresh install starts at the current unit; an existing install
// stays on unit 1 until scripts/convert-noa-unit.js converts it, so a seed row
// added later is never written in the wrong unit.
const NOA_UNIT_LEGACY = 1;
const NOA_UNIT_CURRENT = 2;
const NOA_UNIT_SEEDS = Object.freeze({
  [NOA_UNIT_LEGACY]: Object.freeze({
    prices: { text_chat: '0.120000', image_understanding: '0.120000', image_generation: '1.700000', image_to_image: '1.700000', video_generation: '0.800000' },
    tomanPerNoa: '10000.000000',
    dailyFreeNoa: '0.600000',
    dailyFreeGlobalCapNoa: '600.000000'
  }),
  [NOA_UNIT_CURRENT]: Object.freeze({
    prices: { text_chat: '1.200000', image_understanding: '1.200000', image_generation: '17.000000', image_to_image: '17.000000', video_generation: '8.000000' },
    tomanPerNoa: '1000.000000',
    dailyFreeNoa: '6.000000',
    dailyFreeGlobalCapNoa: '6000.000000'
  })
});
const PRICING_UNITS = Object.freeze({
  text_chat: 'message', image_understanding: 'image', image_generation: 'image', image_to_image: 'image', video_generation: 'second'
});

const pricingSeed = (actionKey, unitPrice) => [
  `INSERT IGNORE INTO app_noa_pricing_configs
     (action_key, unit, unit_price, is_active, version, created_at, updated_at)
   VALUES (?, ?, ?, 1, 1, CURRENT_TIMESTAMP(6), CURRENT_TIMESTAMP(6))`,
  [actionKey, PRICING_UNITS[actionKey], unitPrice]
];
const settingSeed = (settingKey, value, currency) => [
  `INSERT IGNORE INTO app_noa_settings
     (setting_key, decimal_value, fiat_currency, is_active, version, created_at, updated_at)
   VALUES (?, ?, ?, 1, 1, CURRENT_TIMESTAMP(6), CURRENT_TIMESTAMP(6))`,
  [settingKey, value, currency]
];

function noaSeedDml(unitVersion) {
  const seeds = NOA_UNIT_SEEDS[unitVersion];
  return [
    ...Object.entries(seeds.prices).map(([actionKey, price]) => pricingSeed(actionKey, price)),
    settingSeed('toman_per_noa', seeds.tomanPerNoa, 'TOMAN')
  ];
}

// Seeded after ensureDailyFreeSchema relaxes the "> 0" setting constraint, so
// an admin can later set either value to 0 to switch the free tier off.
function noaDailyFreeSeedDml(unitVersion) {
  const seeds = NOA_UNIT_SEEDS[unitVersion];
  return [
    settingSeed('daily_free_noa', seeds.dailyFreeNoa, 'NOA'),
    settingSeed('daily_free_global_cap_noa', seeds.dailyFreeGlobalCapNoa, 'NOA')
  ];
}

const NOA_SEED_DML = Object.freeze(noaSeedDml(NOA_UNIT_CURRENT));
const NOA_DAILY_FREE_SEED_DML = Object.freeze(noaDailyFreeSeedDml(NOA_UNIT_CURRENT));

async function tableExists(db, tableName) {
  const [rows] = await db.query(
    `SELECT 1
       FROM information_schema.TABLES
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?
      LIMIT 1`,
    [tableName]
  );
  return rows.length > 0;
}

async function columnInfo(db, tableName, columnName) {
  const [rows] = await db.query(
    `SELECT COLUMN_NAME, IS_NULLABLE
       FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?
      LIMIT 1`,
    [tableName, columnName]
  );
  return rows[0] || null;
}

async function indexExists(db, tableName, indexName) {
  const [rows] = await db.query(
    `SELECT 1
       FROM information_schema.STATISTICS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ?
      LIMIT 1`,
    [tableName, indexName]
  );
  return rows.length > 0;
}

async function ensureIntegrationColumn(db, tableName, definition) {
  if (!(await tableExists(db, tableName))) return;
  const column = await columnInfo(db, tableName, 'noa_reservation_id');
  if (!column) {
    await db.query(`ALTER TABLE \`${tableName}\` ADD COLUMN noa_reservation_id CHAR(36) NULL`);
  }
  const indexName = `idx_${tableName}_noa_reservation`;
  if (!(await indexExists(db, tableName, indexName))) {
    await db.query(`ALTER TABLE \`${tableName}\` ADD INDEX \`${indexName}\` (noa_reservation_id)`);
  }
  if (definition) await definition();
}

async function ensureImageOnlyReceiptSubmission(db) {
  if (!(await tableExists(db, 'app_noa_receipts'))) return;

  const [constraints] = await db.query(
    `SELECT CONSTRAINT_NAME
       FROM information_schema.TABLE_CONSTRAINTS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = 'app_noa_receipts'
        AND CONSTRAINT_NAME = 'chk_noa_receipt_declared_toman'
      LIMIT 1`
  );
  if (constraints.length > 0) {
    await db.query(
      'ALTER TABLE app_noa_receipts DROP CONSTRAINT chk_noa_receipt_declared_toman'
    );
  }

  const declaredToman = await columnInfo(
    db,
    'app_noa_receipts',
    'declared_toman'
  );
  if (declaredToman && String(declaredToman.IS_NULLABLE).toUpperCase() !== 'YES') {
    await db.query(
      'ALTER TABLE app_noa_receipts MODIFY COLUMN declared_toman DECIMAL(24,2) NULL'
    );
  }
}

async function constraintExists(db, tableName, constraintName) {
  const [rows] = await db.query(
    `SELECT 1 FROM information_schema.TABLE_CONSTRAINTS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND CONSTRAINT_NAME = ? LIMIT 1`,
    [tableName, constraintName]
  );
  return rows.length > 0;
}

async function ensureNegativeAdminBalances(db) {
  if (await constraintExists(db, 'app_noa_wallets', 'chk_noa_wallet_available')) {
    await db.query('ALTER TABLE app_noa_wallets DROP CONSTRAINT chk_noa_wallet_available');
  }
  if (await constraintExists(db, 'app_noa_transaction_logs', 'chk_noa_log_balances')) {
    await db.query('ALTER TABLE app_noa_transaction_logs DROP CONSTRAINT chk_noa_log_balances');
  }
  if (!(await constraintExists(db, 'app_noa_transaction_logs', 'chk_noa_log_reserved_balances'))) {
    await db.query(
      'ALTER TABLE app_noa_transaction_logs ADD CONSTRAINT chk_noa_log_reserved_balances CHECK (reserved_before >= 0 AND reserved_after >= 0)'
    );
  }
}

async function ensureNoticeLogAmount(db) {
  if (await constraintExists(db, 'app_noa_transaction_logs', 'chk_noa_log_amount')) {
    await db.query('ALTER TABLE app_noa_transaction_logs DROP CONSTRAINT chk_noa_log_amount');
  }
  await db.query(
    'ALTER TABLE app_noa_transaction_logs ADD CONSTRAINT chk_noa_log_amount CHECK (amount >= 0)'
  );
}

// Reservation `amount` is the wallet-charged part. The daily free part lives in
// `free_amount`, so the wallet ledger invariants keep working unchanged and a
// fully free reservation simply has amount = 0.
async function ensureDailyFreeSchema(db, unitVersion = NOA_UNIT_CURRENT) {
  if (!(await columnInfo(db, 'app_noa_reservations', 'free_amount'))) {
    await db.query(
      'ALTER TABLE app_noa_reservations ADD COLUMN free_amount DECIMAL(24,6) NOT NULL DEFAULT 0'
    );
  }
  if (!(await columnInfo(db, 'app_noa_reservations', 'free_usage_date'))) {
    await db.query('ALTER TABLE app_noa_reservations ADD COLUMN free_usage_date DATE NULL');
  }
  if (await constraintExists(db, 'app_noa_reservations', 'chk_noa_reservation_amount')) {
    await db.query('ALTER TABLE app_noa_reservations DROP CONSTRAINT chk_noa_reservation_amount');
  }
  if (!(await constraintExists(db, 'app_noa_reservations', 'chk_noa_reservation_amount_nonneg'))) {
    await db.query(
      'ALTER TABLE app_noa_reservations ADD CONSTRAINT chk_noa_reservation_amount_nonneg CHECK (amount >= 0 AND free_amount >= 0)'
    );
  }
  if (await constraintExists(db, 'app_noa_settings', 'chk_noa_setting_value')) {
    await db.query('ALTER TABLE app_noa_settings DROP CONSTRAINT chk_noa_setting_value');
  }
  if (!(await constraintExists(db, 'app_noa_settings', 'chk_noa_setting_value_nonneg'))) {
    await db.query(
      'ALTER TABLE app_noa_settings ADD CONSTRAINT chk_noa_setting_value_nonneg CHECK (decimal_value >= 0)'
    );
  }
  for (const [statement, params] of noaDailyFreeSeedDml(unitVersion)) {
    await db.query(statement, params);
  }
}

const LEGACY_RUNTIME_TABLES = Object.freeze([
  'app_plans',
  'app_plan_daily_usage',
  'app_plan_hourly_usage',
  'app_video_usage'
]);

async function archiveLegacyRuntimeTables(db) {
  for (const sourceTable of LEGACY_RUNTIME_TABLES) {
    if (!(await tableExists(db, sourceTable))) continue;
    const archiveTable = `app_noa_legacy_${sourceTable.replace(/^app_/, '')}_archive`;
    await db.query(`CREATE TABLE IF NOT EXISTS \`${archiveTable}\` LIKE \`${sourceTable}\``);
    await db.query(`INSERT IGNORE INTO \`${archiveTable}\` SELECT * FROM \`${sourceTable}\``);
  }
}

// A receipt image may back at most one non-rejected receipt, across all users.
// The unique index lives on a generated column that is NULL once rejected, so a
// wrongly rejected receipt can still be re-submitted.
async function ensureReceiptDuplicateGuard(db) {
  if (!(await tableExists(db, 'app_noa_receipts'))) return;
  if (!(await columnInfo(db, 'app_noa_receipts', 'active_file_hash'))) {
    await db.query(
      "ALTER TABLE app_noa_receipts ADD COLUMN active_file_hash BINARY(32) GENERATED ALWAYS AS (IF(status = 'rejected', NULL, file_sha256)) STORED"
    );
  }
  if (!(await indexExists(db, 'app_noa_receipts', 'uq_noa_receipt_active_file'))) {
    try {
      await db.query('ALTER TABLE app_noa_receipts ADD UNIQUE KEY uq_noa_receipt_active_file (active_file_hash)');
    } catch (error) {
      if (error?.code !== 'ER_DUP_ENTRY') throw error;
      console.warn('[NOA] Duplicate receipt images already exist; unique guard skipped. Resolve them manually.');
    }
  }
}

// Reads (and on first sight records) which Noa unit the database is in. A
// database that already has prices predates the marker and is on unit 1.
async function ensureNoaUnitVersion(db) {
  const [markers] = await db.query(
    "SELECT decimal_value FROM app_noa_settings WHERE setting_key = 'noa_unit_version' LIMIT 1"
  );
  if (markers[0]) return Number(markers[0].decimal_value);
  const [existing] = await db.query('SELECT COUNT(*) AS count FROM app_noa_pricing_configs');
  const unitVersion = Number(existing[0]?.count || 0) > 0 ? NOA_UNIT_LEGACY : NOA_UNIT_CURRENT;
  const [statement, params] = settingSeed('noa_unit_version', `${unitVersion}.000000`, 'NONE');
  await db.query(statement, params);
  const [stored] = await db.query(
    "SELECT decimal_value FROM app_noa_settings WHERE setting_key = 'noa_unit_version' LIMIT 1"
  );
  return Number(stored[0]?.decimal_value || unitVersion);
}

async function ensureNoaSchema(db) {
  for (const statement of NOA_CORE_DDL) {
    await db.query(statement);
  }
  // The marker row needs the relaxed (>= 0) settings constraint only for value
  // 0, which it never uses, so it can be written before ensureDailyFreeSchema.
  const unitVersion = await ensureNoaUnitVersion(db);
  if (!NOA_UNIT_SEEDS[unitVersion]) {
    throw new Error(`Unsupported Noa unit version ${unitVersion}.`);
  }
  for (const [statement, params] of noaSeedDml(unitVersion)) {
    await db.query(statement, params);
  }
  await ensureImageOnlyReceiptSubmission(db);
  await ensureNegativeAdminBalances(db);
  await ensureNoticeLogAmount(db);
  await ensureDailyFreeSchema(db, unitVersion);
  await ensureReceiptDuplicateGuard(db);
  await ensureNoaPricingSchema(db);

  await ensureIntegrationColumn(db, 'app_chat_turns');
  await ensureIntegrationColumn(db, 'image_generations');
  await ensureIntegrationColumn(db, 'app_video_generations');
}

module.exports = {
  LEGACY_RUNTIME_TABLES,
  NOA_CORE_DDL,
  NOA_SEED_DML,
  NOA_DAILY_FREE_SEED_DML,
  NOA_UNIT_CURRENT,
  NOA_UNIT_LEGACY,
  NOA_UNIT_SEEDS,
  archiveLegacyRuntimeTables,
  ensureDailyFreeSchema,
  ensureImageOnlyReceiptSubmission,
  ensureNegativeAdminBalances,
  ensureNoaSchema,
  ensureNoaUnitVersion,
  ensureReceiptDuplicateGuard
};
