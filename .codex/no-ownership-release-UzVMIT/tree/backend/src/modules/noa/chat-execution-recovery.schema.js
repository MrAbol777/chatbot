'use strict';

async function ensureChatExecutionRecoverySchema(db) {
  const [columns] = await db.query('SHOW COLUMNS FROM app_chat_turns');
  const existing = new Map(columns.map((column) => [column.Field, column]));
  const additions = {
    execution_owner: 'VARCHAR(191) NULL',
    execution_lease_until: 'DATETIME(6) NULL',
    execution_started_at: 'DATETIME(6) NULL',
    heartbeat_at: 'DATETIME(6) NULL',
    recovery_reason: 'VARCHAR(191) NULL',
    recovered_at: 'DATETIME(6) NULL'
  };
  for (const [name, definition] of Object.entries(additions)) {
    if (!existing.has(name)) await db.query(`ALTER TABLE app_chat_turns ADD COLUMN ${name} ${definition}`);
  }
  if (!String(existing.get('status')?.Type || '').includes('needs_review')) {
    await db.query("ALTER TABLE app_chat_turns MODIFY COLUMN status ENUM('streaming','completed','cancelled','failed','needs_review') NOT NULL DEFAULT 'streaming'");
  }
  const [indexes] = await db.query("SHOW INDEX FROM app_chat_turns WHERE Key_name = 'idx_chat_turn_execution_lease'");
  if (!indexes.length) await db.query('ALTER TABLE app_chat_turns ADD INDEX idx_chat_turn_execution_lease (status, execution_lease_until)');
  await db.query(`CREATE TABLE IF NOT EXISTS app_chat_recovery_events (
    event_id CHAR(36) PRIMARY KEY,
    turn_id VARCHAR(64) NOT NULL,
    event_key BINARY(32) NOT NULL,
    previous_status VARCHAR(32) NOT NULL,
    next_status VARCHAR(32) NOT NULL,
    reason VARCHAR(191) NOT NULL,
    noa_reservation_id CHAR(36) NULL,
    reservation_status VARCHAR(32) NULL,
    settlement_action VARCHAR(32) NOT NULL,
    proof_message_id BIGINT NULL,
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    UNIQUE KEY uq_chat_recovery_event (turn_id, event_key),
    INDEX idx_chat_recovery_created (created_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
}

module.exports = { ensureChatExecutionRecoverySchema };
