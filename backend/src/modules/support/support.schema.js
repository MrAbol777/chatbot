async function ensureSupportSchema(db) {
  await db.query(`
    CREATE TABLE IF NOT EXISTS app_support_tickets (
      ticket_id CHAR(36) PRIMARY KEY,
      ticket_code VARCHAR(32) NOT NULL,
      user_id VARCHAR(191) NOT NULL,
      subject VARCHAR(255) NOT NULL,
      context JSON NULL,
      category ENUM('technical', 'account', 'billing', 'suggestion', 'other') NOT NULL DEFAULT 'technical',
      priority ENUM('normal', 'high', 'urgent') NOT NULL DEFAULT 'normal',
      status ENUM('open', 'in_progress', 'waiting_user', 'resolved', 'closed') NOT NULL DEFAULT 'open',
      assigned_admin_username VARCHAR(191) NULL,
      last_message_at DATETIME(6) NOT NULL,
      created_at DATETIME(6) NOT NULL,
      updated_at DATETIME(6) NOT NULL,
      resolved_at DATETIME(6) NULL,
      UNIQUE KEY uq_support_ticket_code (ticket_code),
      INDEX idx_support_tickets_user_updated (user_id, updated_at),
      INDEX idx_support_tickets_status_updated (status, updated_at),
      INDEX idx_support_tickets_assignee_status (assigned_admin_username, status),
      CONSTRAINT fk_support_tickets_user FOREIGN KEY (user_id)
        REFERENCES app_users(user_id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS app_support_messages (
      message_id CHAR(36) PRIMARY KEY,
      ticket_id CHAR(36) NOT NULL,
      author_type ENUM('user', 'admin', 'system') NOT NULL,
      author_id VARCHAR(191) NULL,
      body TEXT NOT NULL,
      is_internal TINYINT(1) NOT NULL DEFAULT 0,
      created_at DATETIME(6) NOT NULL,
      INDEX idx_support_messages_ticket_created (ticket_id, created_at),
      CONSTRAINT fk_support_messages_ticket FOREIGN KEY (ticket_id)
        REFERENCES app_support_tickets(ticket_id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);

  await ensureSupportAdminSchema(db);
}

async function indexExists(db, tableName, indexName) {
  const [rows] = await db.query(
    `SELECT 1 FROM information_schema.STATISTICS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ? LIMIT 1`,
    [tableName, indexName]
  );
  return Array.isArray(rows) && rows.length > 0;
}

// Admin-side additions (idempotent): canned replies + indexes for the admin ticket list/stats.
const SUPPORT_ADMIN_INDEXES = Object.freeze([
  ['app_support_tickets', 'idx_support_tickets_status_last_message', '(status, last_message_at)'],
  ['app_support_tickets', 'idx_support_tickets_last_message', '(last_message_at)'],
  ['app_support_messages', 'idx_support_messages_ticket_author', '(ticket_id, author_type, is_internal, created_at)']
]);

async function ensureSupportAdminSchema(db) {
  await db.query(`
    CREATE TABLE IF NOT EXISTS app_support_reply_templates (
      template_id CHAR(36) PRIMARY KEY,
      title VARCHAR(120) NOT NULL,
      body TEXT NOT NULL,
      category VARCHAR(32) NULL,
      created_by VARCHAR(191) NULL,
      created_at DATETIME(6) NOT NULL,
      updated_at DATETIME(6) NOT NULL,
      INDEX idx_support_templates_category (category),
      INDEX idx_support_templates_updated (updated_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);

  for (const [tableName, indexName, columns] of SUPPORT_ADMIN_INDEXES) {
    if (!(await indexExists(db, tableName, indexName))) {
      await db.query(`ALTER TABLE \`${tableName}\` ADD INDEX \`${indexName}\` ${columns}`);
    }
  }
}

module.exports = { ensureSupportSchema, ensureSupportAdminSchema, SUPPORT_ADMIN_INDEXES };
