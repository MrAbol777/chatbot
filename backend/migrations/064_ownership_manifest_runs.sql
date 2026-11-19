-- Prepared only; not executed. Durable attempts and outcomes. Keep this table
-- through rollback; no FK cascade may erase its evidence with an account.
CREATE TABLE IF NOT EXISTS ownership_manifest_runs (
  run_id CHAR(64) CHARACTER SET ascii NOT NULL PRIMARY KEY,
  manifest_sha256 CHAR(64) CHARACTER SET ascii NOT NULL,
  plan_sha256 CHAR(64) CHARACTER SET ascii NOT NULL,
  approved_by VARCHAR(191) NOT NULL,
  approval_json LONGTEXT NOT NULL,
  entries_json LONGTEXT NOT NULL,
  status ENUM('pending','committed','failed') NOT NULL DEFAULT 'pending',
  outcome_json LONGTEXT NULL,
  error_code VARCHAR(100) NULL,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
