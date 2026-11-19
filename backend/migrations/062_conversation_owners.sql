-- NOT APPLIED by the change that introduced it. Back up first.
--
-- The registry of who owns a conversation id.
--   ownership_scope 'global'  the id is a UUID: ONE immutable owner. scope_user_id is '' and the UNIQUE key
--                             (conversation_id, scope_user_id) lets only the first claim win, atomically.
--   ownership_scope 'user'    reserved for user-local ids ("default", legacy ids): unique per user. These ids
--                             are scoped by user_id in every query already, so the application does not write
--                             them here today; the key is shaped so that adding them never conflicts.
--   status 'active'           the owner may use it
--          'quarantined'      several users held it before the registry existed: nobody may use it until reviewed
--          'tombstone'        the owner's account was deleted: nobody may use or claim it
-- owner_user_id is NULL for a quarantined conversation. No foreign key to app_users, on purpose (a deleted
-- account must leave a tombstone, not a free id).
-- Portable (MariaDB 10.x and MySQL 5.7/8). Additive and idempotent. DatabaseClient.init creates the same table.
--
-- Conversations that already exist have NO row here. They are NOT assigned by "the oldest row": see
-- backend/scripts/ownership/ for the read-only audit and the (unexecuted) backfill plan.
--
-- Rollback: DO NOT drop this table once an ownership-aware release has run. It holds owners, quarantines and
-- the tombstones that keep deleted accounts' UUIDs (and their memory documents) closed. Older code does not
-- read it. Roll back to an ownership-aware release instead, see docs/ownership-rollback.md.
-- claim_source values written by the application: first_use, legacy_single_row, legacy_ambiguous,
-- prior_use_evidence (memory/chat traces without conversation rows), deleted_owner (reserved at account
-- deletion), manifest_approved (approved manifest backfill).

CREATE TABLE IF NOT EXISTS conversation_owners (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  conversation_id VARCHAR(191) NOT NULL,
  ownership_scope ENUM('global','user') NOT NULL DEFAULT 'global',
  scope_user_id VARCHAR(191) NOT NULL DEFAULT '',
  owner_user_id VARCHAR(191) NULL,
  status ENUM('active','quarantined','tombstone') NOT NULL DEFAULT 'active',
  claim_source VARCHAR(32) NOT NULL,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL,
  UNIQUE KEY uq_conversation_owners_scope (conversation_id, scope_user_id),
  INDEX idx_conversation_owners_owner (owner_user_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
