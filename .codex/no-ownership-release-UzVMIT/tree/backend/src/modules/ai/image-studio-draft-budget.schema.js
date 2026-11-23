'use strict';

async function ensureImageStudioDraftBudgetSchema(db) {
  await db.query(`CREATE TABLE IF NOT EXISTS app_image_draft_budget_daily (
    budget_date DATE NOT NULL,
    scope_key VARCHAR(220) NOT NULL,
    request_count INT UNSIGNED NOT NULL DEFAULT 0,
    reserved_tokens BIGINT UNSIGNED NOT NULL DEFAULT 0,
    used_tokens BIGINT UNSIGNED NOT NULL DEFAULT 0,
    updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    PRIMARY KEY (budget_date, scope_key)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  await db.query(`CREATE TABLE IF NOT EXISTS app_image_draft_operations (
    operation_hash CHAR(64) CHARACTER SET ascii PRIMARY KEY,
    user_id VARCHAR(191) NOT NULL,
    conversation_id VARCHAR(191) NOT NULL,
    payload_hash CHAR(64) CHARACTER SET ascii NOT NULL,
    budget_date DATE NOT NULL,
    status ENUM('pending','succeeded','cached','failed','unknown') NOT NULL,
    token_ceiling INT UNSIGNED NOT NULL,
    accounted_tokens BIGINT UNSIGNED NOT NULL DEFAULT 0,
    reply MEDIUMTEXT NULL,
    model VARCHAR(191) NULL,
    token_usage JSON NULL,
    accounting_basis VARCHAR(32) NULL,
    error_code VARCHAR(100) NULL,
    parent_operation_hash CHAR(64) CHARACTER SET ascii NULL,
    lease_until DATETIME(6) NULL,
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    INDEX idx_image_draft_cache (user_id, payload_hash, status, updated_at),
    INDEX idx_image_draft_pending (status, lease_until),
    INDEX idx_image_draft_user_created (user_id, created_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
}

module.exports = { ensureImageStudioDraftBudgetSchema };
