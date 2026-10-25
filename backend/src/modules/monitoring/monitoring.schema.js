'use strict';

async function ensureColumn(db, table, column, definition) {
  const [rows] = await db.query(`SHOW COLUMNS FROM \`${table}\` LIKE ?`, [column]);
  if (rows.length === 0) await db.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${definition}`);
}

async function ensureIndex(db, table, indexName, columnsSql) {
  const [rows] = await db.query(`SHOW INDEX FROM \`${table}\` WHERE Key_name = ?`, [indexName]);
  if (rows.length === 0) await db.query(`ALTER TABLE \`${table}\` ADD INDEX \`${indexName}\` (${columnsSql})`);
}

async function ensureMonitoringSchema(db) {
  await db.query(`
    CREATE TABLE IF NOT EXISTS app_request_metrics (
      id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      request_id VARCHAR(64) NOT NULL,
      method VARCHAR(12) NOT NULL,
      route VARCHAR(191) NOT NULL,
      status_code SMALLINT UNSIGNED NOT NULL,
      duration_ms INT UNSIGNED NOT NULL,
      created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
      INDEX idx_request_metrics_created (created_at),
      INDEX idx_request_metrics_route_created (route, created_at),
      INDEX idx_request_metrics_status_created (status_code, created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);

  // Triage state for grouped errors; failing here must not block boot either.
  try {
    await db.query(`
      CREATE TABLE IF NOT EXISTS app_error_group_status (
        fingerprint CHAR(40) PRIMARY KEY,
        status VARCHAR(16) NOT NULL,
        updated_by VARCHAR(191) NULL,
        updated_at DATETIME NOT NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
    `);
  } catch (error) {
    console.warn('[monitoring] error group status table could not be ensured', {
      code: error?.code || 'MONITORING_SCHEMA_UPGRADE_FAILED',
      message: error instanceof Error ? error.message : String(error)
    });
  }

  // Per-user traceability. Failing here must never block boot: writers fall
  // back to the legacy column set when these columns are missing.
  try {
    await ensureColumn(db, 'app_request_metrics', 'user_id', 'VARCHAR(191) NULL');
    await ensureIndex(db, 'app_request_metrics', 'idx_request_metrics_user_created', '`user_id`, `created_at`');
    await ensureIndex(db, 'app_request_metrics', 'idx_request_metrics_request', '`request_id`');

    await ensureColumn(db, 'app_app_errors', 'user_id', 'VARCHAR(191) NULL');
    await ensureColumn(db, 'app_app_errors', 'request_id', 'VARCHAR(64) NULL');
    await ensureColumn(db, 'app_app_errors', 'fingerprint', 'CHAR(40) NULL');
    await ensureIndex(db, 'app_app_errors', 'idx_app_errors_fingerprint_created', '`fingerprint`, `created_at`');
    await ensureIndex(db, 'app_app_errors', 'idx_app_errors_user_created', '`user_id`, `created_at`');
    await ensureIndex(db, 'app_app_errors', 'idx_app_errors_request', '`request_id`');
  } catch (error) {
    console.warn('[monitoring] traceability columns could not be ensured', {
      code: error?.code || 'MONITORING_SCHEMA_UPGRADE_FAILED',
      message: error instanceof Error ? error.message : String(error)
    });
  }
}

module.exports = { ensureMonitoringSchema };
