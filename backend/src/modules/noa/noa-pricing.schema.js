'use strict';

// Cost-based Noa pricing: the live USD rate, provider costs per model and per
// action, and the single pricing policy row (markup, chat mode, rate guards).
// Everything here is additive and idempotent, like the rest of noa.schema.js.

const PRICING_DDL = Object.freeze([
  `
    CREATE TABLE IF NOT EXISTS app_noa_pricing_policy (
      policy_id TINYINT UNSIGNED PRIMARY KEY,
      markup_percent DECIMAL(9,4) NOT NULL,
      chat_pricing_mode ENUM('fixed','shadow','token') NOT NULL DEFAULT 'shadow',
      fallback_model_key VARCHAR(191) NOT NULL,
      rate_min_toman DECIMAL(24,2) NOT NULL,
      rate_max_toman DECIMAL(24,2) NOT NULL,
      max_rate_jump_percent DECIMAL(9,4) NOT NULL,
      rate_stale_after_minutes INT UNSIGNED NOT NULL,
      manual_rate_locked TINYINT(1) NOT NULL DEFAULT 0,
      version BIGINT UNSIGNED NOT NULL DEFAULT 1,
      updated_by_admin_id VARCHAR(191) NULL,
      created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
      updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
      CONSTRAINT chk_noa_pricing_policy_id CHECK (policy_id = 1),
      CONSTRAINT chk_noa_pricing_policy_markup CHECK (markup_percent >= 0 AND markup_percent <= 500),
      CONSTRAINT chk_noa_pricing_policy_rates CHECK (rate_min_toman > 0 AND rate_max_toman > rate_min_toman),
      CONSTRAINT chk_noa_pricing_policy_jump CHECK (max_rate_jump_percent > 0 AND max_rate_jump_percent <= 100)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `,
  `
    CREATE TABLE IF NOT EXISTS app_noa_usd_rates (
      rate_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      toman_per_usd DECIMAL(24,2) NOT NULL,
      source VARCHAR(32) NOT NULL,
      status ENUM('accepted','rejected','pending_review') NOT NULL,
      reason VARCHAR(191) NULL,
      details JSON NULL,
      observed_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
      created_by_admin_id VARCHAR(191) NULL,
      reviewed_by_admin_id VARCHAR(191) NULL,
      reviewed_at DATETIME(6) NULL,
      INDEX idx_noa_usd_rates_status_observed (status, observed_at, rate_id),
      INDEX idx_noa_usd_rates_observed (observed_at, rate_id),
      CONSTRAINT chk_noa_usd_rate_positive CHECK (toman_per_usd > 0)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `,
  `
    CREATE TABLE IF NOT EXISTS app_noa_model_costs (
      model_key VARCHAR(191) PRIMARY KEY,
      input_usd_per_million DECIMAL(24,6) NOT NULL,
      output_usd_per_million DECIMAL(24,6) NOT NULL,
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      note VARCHAR(255) NULL,
      version BIGINT UNSIGNED NOT NULL DEFAULT 1,
      updated_by_admin_id VARCHAR(191) NULL,
      created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
      updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
      CONSTRAINT chk_noa_model_cost_values CHECK (input_usd_per_million >= 0 AND output_usd_per_million >= 0)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `,
  `
    CREATE TABLE IF NOT EXISTS app_noa_action_costs (
      action_key VARCHAR(64) PRIMARY KEY,
      usd_unit_cost DECIMAL(24,6) NULL,
      auto_price TINYINT(1) NOT NULL DEFAULT 0,
      note VARCHAR(255) NULL,
      version BIGINT UNSIGNED NOT NULL DEFAULT 1,
      updated_by_admin_id VARCHAR(191) NULL,
      created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
      updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
      CONSTRAINT fk_noa_action_cost_pricing
        FOREIGN KEY (action_key) REFERENCES app_noa_pricing_configs(action_key) ON DELETE RESTRICT,
      CONSTRAINT chk_noa_action_cost_value CHECK (usd_unit_cost IS NULL OR usd_unit_cost > 0)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `
]);

// 25% markup, chat starts in shadow mode (fixed price charged, token price
// recorded for comparison), rate accepted between 150k and 600k toman, a jump
// above 10% waits for an admin, and a rate older than 24h raises an alert.
const POLICY_SEED_DML = `
  INSERT IGNORE INTO app_noa_pricing_policy
    (policy_id, markup_percent, chat_pricing_mode, fallback_model_key, rate_min_toman,
     rate_max_toman, max_rate_jump_percent, rate_stale_after_minutes, manual_rate_locked,
     version, created_at, updated_at)
  VALUES (1, '25.0000', 'shadow', 'gemini-2.5-flash', '150000.00', '600000.00', '10.0000',
          1440, 0, 1, CURRENT_TIMESTAMP(6), CURRENT_TIMESTAMP(6))
`;

// Provider prices in USD per one million tokens, as listed by Metis and
// IranRouter in October 2026. gemini-2.5-flash is no longer listed by Metis;
// Google's list price is used and should be checked against the Metis invoice.
const MODEL_COST_SEEDS = Object.freeze([
  ['gemini-2.5-flash', '0.300000', '2.500000', 'Google list price; not in the Metis catalog'],
  ['gemini-2.5-flash-lite', '0.100000', '0.400000', 'Metis'],
  ['gemini-2.5-flash-lite-preview', '0.100000', '0.400000', 'Assumed equal to gemini-2.5-flash-lite'],
  ['gemini-2.5-pro', '1.250000', '10.000000', 'Metis'],
  ['gemini-3-flash-preview', '0.500000', '3.000000', 'Metis'],
  ['gemini-3.1-flash-lite', '0.250000', '1.500000', 'Metis'],
  ['gemini-3.1-flash-lite-preview', '0.250000', '1.500000', 'Metis'],
  ['gemini-3.5-flash', '1.500000', '9.000000', 'Metis'],
  ['gemini-3.5-flash-lite', '0.300000', '2.500000', 'Metis'],
  ['gemini-3.6-flash', '1.500000', '7.500000', 'Metis'],
  ['gpt-5.6-luna', '0.100000', '0.600000', 'Metis'],
  ['gpt-5-mini', '0.250000', '2.000000', 'Metis'],
  ['gpt-5-nano', '0.050000', '0.400000', 'Metis'],
  ['gpt-4o-mini', '0.150000', '0.600000', 'Metis'],
  ['gpt-4.1-mini', '0.400000', '1.600000', 'Metis'],
  ['deepseek-v4-flash', '0.140000', '0.280000', 'Metis'],
  ['claude-haiku-4.5', '1.000000', '5.000000', 'Metis'],
  ['openai/gpt-6-luna', '0.100000', '0.500000', 'IranRouter'],
  ['anthropic/claude-haiku-5.5', '0.100000', '0.500000', 'IranRouter; verify against the official price']
]);

// Image, video and vision keep a fixed Noa price until an admin enters their
// provider cost in USD and turns automatic pricing on.
const ACTION_COST_SEED_KEYS = Object.freeze([
  'text_chat', 'image_understanding', 'image_generation', 'image_to_image', 'video_generation'
]);

const RESERVATION_COLUMNS = Object.freeze([
  // 'unit' = quantity × unit price; 'token' = provider cost of the turn.
  ['pricing_mode', "VARCHAR(16) NOT NULL DEFAULT 'unit'"],
  // Token reservations: Noa per USD (markup included) and the rate it came from.
  ['token_noa_per_usd', 'DECIMAL(24,6) NULL'],
  ['usd_rate_id', 'BIGINT UNSIGNED NULL'],
  // The full-turn ceiling; the reserved amount may be lower when the balance is.
  ['ceiling_amount', 'DECIMAL(24,6) NULL'],
  // Settlement of a token reservation: total charge and its wallet/free split.
  ['settled_total', 'DECIMAL(24,6) NULL'],
  ['settled_amount', 'DECIMAL(24,6) NULL'],
  ['settled_free_amount', 'DECIMAL(24,6) NULL'],
  // Cost above what was reserved; written off and kept for the margin report.
  ['uncollected_amount', 'DECIMAL(24,6) NULL'],
  ['usage_snapshot', 'JSON NULL'],
  // Shadow mode: what the token price would have been for a unit reservation.
  ['shadow_token_amount', 'DECIMAL(24,6) NULL']
]);

async function columnExists(db, tableName, columnName) {
  const [rows] = await db.query(
    `SELECT 1 FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ? LIMIT 1`,
    [tableName, columnName]
  );
  return rows.length > 0;
}

async function ensureNoaPricingSchema(db) {
  for (const statement of PRICING_DDL) {
    await db.query(statement);
  }
  await db.query(POLICY_SEED_DML);
  for (const [modelKey, input, output, note] of MODEL_COST_SEEDS) {
    await db.query(
      `INSERT IGNORE INTO app_noa_model_costs
        (model_key, input_usd_per_million, output_usd_per_million, is_active, note, version, created_at, updated_at)
       VALUES (?, ?, ?, 1, ?, 1, CURRENT_TIMESTAMP(6), CURRENT_TIMESTAMP(6))`,
      [modelKey, input, output, note]
    );
  }
  for (const actionKey of ACTION_COST_SEED_KEYS) {
    await db.query(
      `INSERT IGNORE INTO app_noa_action_costs (action_key, usd_unit_cost, auto_price, version, created_at, updated_at)
       SELECT action_key, NULL, 0, 1, CURRENT_TIMESTAMP(6), CURRENT_TIMESTAMP(6)
         FROM app_noa_pricing_configs WHERE action_key = ?`,
      [actionKey]
    );
  }
  for (const [columnName, definition] of RESERVATION_COLUMNS) {
    if (!(await columnExists(db, 'app_noa_reservations', columnName))) {
      await db.query(`ALTER TABLE app_noa_reservations ADD COLUMN ${columnName} ${definition}`);
    }
  }
}

module.exports = {
  ACTION_COST_SEED_KEYS,
  MODEL_COST_SEEDS,
  PRICING_DDL,
  RESERVATION_COLUMNS,
  ensureNoaPricingSchema
};
