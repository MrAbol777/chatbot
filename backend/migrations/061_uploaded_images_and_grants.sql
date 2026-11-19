-- NOT APPLIED by the change that introduced it. Back up first.
--
-- Ownership of uploaded images, and per-recipient sharing permissions.
--   uploaded_images       who owns each image (the authenticated uploader) and its state
--   image_access_grants   can_view / can_use_in_chat for one image and one registered account
-- Portable (MariaDB 10.x and MySQL 5.7/8). Additive and idempotent (CREATE TABLE IF NOT EXISTS).
-- DatabaseClient.init creates the same tables at start-up; this file is the reviewable, manual form.
--
-- There is deliberately NO foreign key from these tables to app_users: deleting an account must not
-- delete (and so free) what it owned. Account deletion marks the images 'owner_deleted' and revokes
-- the grants the account received (UserRepository.deleteUserAndConversations).
--
-- Existing files in the uploads directory have NO row here and so are denied to everybody until an
-- approved backfill (see backend/scripts/ownership/README.md). Nothing is deleted.
--
-- Rollback: DO NOT drop these tables once any release that enforces them has served traffic. They hold
-- ownership, grants and the 'pending' / 'deleted' / 'owner_deleted' states that keep images closed; the
-- previous application code does not read them, so dropping them (or running that code) re-opens every
-- image to anyone who knows its id. Roll back to an OWNERSHIP-AWARE release instead, see
-- docs/ownership-rollback.md. DROP is acceptable only for a database that never ran any ownership-aware
-- release, and only with the product owner's explicit authorization.

CREATE TABLE IF NOT EXISTS uploaded_images (
  image_id CHAR(36) NOT NULL PRIMARY KEY,
  owner_user_id VARCHAR(191) NOT NULL,
  storage_key VARCHAR(191) NOT NULL,
  mime_type VARCHAR(64) NOT NULL,
  size_bytes BIGINT UNSIGNED NOT NULL,
  status ENUM('pending','active','quarantined','deleted','owner_deleted') NOT NULL DEFAULT 'active',
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL,
  INDEX idx_uploaded_images_owner (owner_user_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS image_access_grants (
  grant_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  image_id CHAR(36) NOT NULL,
  grantee_user_id VARCHAR(191) NOT NULL,
  can_view TINYINT(1) NOT NULL DEFAULT 0,
  can_use_in_chat TINYINT(1) NOT NULL DEFAULT 0,
  granted_by_user_id VARCHAR(191) NOT NULL,
  granted_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL,
  revoked_at DATETIME NULL,
  UNIQUE KEY uq_image_access_grants_image_grantee (image_id, grantee_user_id),
  INDEX idx_image_access_grants_grantee (grantee_user_id, revoked_at),
  INDEX idx_image_access_grants_owner (granted_by_user_id, granted_at),
  CONSTRAINT fk_image_access_grants_image FOREIGN KEY (image_id) REFERENCES uploaded_images(image_id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
