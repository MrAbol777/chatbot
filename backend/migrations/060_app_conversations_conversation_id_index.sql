-- NOT APPLIED by the change that introduced it. Back up first, as for any production migration.
--
-- Index on app_conversations.conversation_id. It is used to find the historical holders of a
-- conversation id (ownership claims for conversations that pre-date conversation_owners, and the
-- historical ownership audit). Without it those lookups scan the table.
--
-- Portable: works on MariaDB 10.x and MySQL 5.7/8 (no ADD INDEX IF NOT EXISTS, which is MariaDB-only);
-- it uses the INFORMATION_SCHEMA + PREPARE pattern of 003_guest_message_limits.sql.
-- The same index is also ensured at start-up by DatabaseClient.init (ensureCompositeIndex, which
-- checks SHOW INDEX first), so applying this by hand first only moves the work out of start-up.
-- Additive and idempotent: no data is touched.
--
-- Rollback: the index is a performance aid only (holder lookups); dropping it changes no ownership data, but
-- the claim and audit queries slow down. Keep it unless the product owner asks otherwise.

SET @conversation_id_index_exists = (
  SELECT COUNT(*)
  FROM INFORMATION_SCHEMA.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'app_conversations'
    AND INDEX_NAME = 'idx_app_conversations_conversation_id'
);
SET @add_conversation_id_index_sql = IF(
  @conversation_id_index_exists = 0,
  'ALTER TABLE app_conversations ADD INDEX idx_app_conversations_conversation_id (conversation_id)',
  'SELECT 1'
);
PREPARE add_conversation_id_index_stmt FROM @add_conversation_id_index_sql;
EXECUTE add_conversation_id_index_stmt;
DEALLOCATE PREPARE add_conversation_id_index_stmt;
