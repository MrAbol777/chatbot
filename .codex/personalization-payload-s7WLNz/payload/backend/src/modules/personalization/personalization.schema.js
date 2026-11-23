async function ensurePersonalizationSchema(db) {
  await db.query(`
    CREATE TABLE IF NOT EXISTS app_user_personalization (
      user_id VARCHAR(191) PRIMARY KEY,
      nickname VARCHAR(40) NULL,
      grade TINYINT NULL,
      interests JSON NULL,
      response_level ENUM('simple', 'normal', 'deep') NOT NULL DEFAULT 'normal',
      persona ENUM('friendly', 'patient_teacher', 'curious_coach') NOT NULL DEFAULT 'friendly',
      about_text VARCHAR(600) NULL,
      auto_summary VARCHAR(600) NULL,
      auto_summary_prev VARCHAR(600) NULL,
      auto_summary_updated_at DATETIME(6) NULL,
      auto_update_enabled TINYINT(1) NOT NULL DEFAULT 0,
      auto_update_consent_at DATETIME(6) NULL,
      memory_enabled TINYINT(1) NOT NULL DEFAULT 0,
      created_at DATETIME(6) NOT NULL,
      updated_at DATETIME(6) NOT NULL,
      INDEX idx_personalization_auto_update (auto_update_enabled),
      CONSTRAINT fk_personalization_user FOREIGN KEY (user_id)
        REFERENCES app_users(user_id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);
  await db.query(`
    CREATE TABLE IF NOT EXISTS app_user_memories (
      memory_id CHAR(36) PRIMARY KEY,
      user_id VARCHAR(191) NOT NULL,
      content VARCHAR(480) NOT NULL,
      created_at DATETIME(6) NOT NULL,
      INDEX idx_user_memories_user_created (user_id, created_at),
      CONSTRAINT fk_user_memories_user FOREIGN KEY (user_id)
        REFERENCES app_users(user_id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);
  await db.query(`
    CREATE TABLE IF NOT EXISTS app_personalization_runs (
      user_id VARCHAR(191) NOT NULL,
      run_date DATE NOT NULL,
      status ENUM('running', 'done', 'failed', 'rejected') NOT NULL,
      attempts TINYINT NOT NULL DEFAULT 1,
      updated_at DATETIME(6) NOT NULL,
      PRIMARY KEY (user_id, run_date),
      INDEX idx_personalization_runs_date (run_date, status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);
}

module.exports = { ensurePersonalizationSchema };
