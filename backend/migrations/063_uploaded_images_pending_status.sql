-- PREPARED ONLY. Not executed. Run only on an approved disposable DB first.
-- Minimum validation targets: MariaDB 10.11 and MySQL 8.0.29+ (InnoDB,
-- utf8mb4, strict SQL mode). These are test targets, not certified support.
-- Prerequisite: 060-062. Check SHOW CREATE TABLE and COLUMN_TYPE before use.
-- Append pending to the original ENUM to preserve its existing ordinals.
-- Do not edit an already-applied 061; CREATE IF NOT EXISTS cannot upgrade it.
-- No ALGORITHM/LOCK promise is made: behavior and lock time need engine tests.
-- DDL implicitly commits. A failed run must be inspected and rerun explicitly.
SET @uploaded_status_type = (
  SELECT COLUMN_TYPE FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'uploaded_images' AND COLUMN_NAME = 'status'
);
SET @uploaded_status_upgrade = IF(
  @uploaded_status_type = 'enum(''active'',''quarantined'',''deleted'',''owner_deleted'')',
  'ALTER TABLE uploaded_images MODIFY COLUMN status ENUM(''active'',''quarantined'',''deleted'',''owner_deleted'',''pending'') NOT NULL DEFAULT ''active''',
  -- No mutation of an unrecognized/custom ENUM. The mandatory postflight
  -- assertUploadedImageStatusSchema rejects it; this SELECT is not readiness.
  'SELECT 1 AS no_known_legacy_enum_to_upgrade'
);
PREPARE uploaded_status_upgrade_stmt FROM @uploaded_status_upgrade;
EXECUTE uploaded_status_upgrade_stmt;
DEALLOCATE PREPARE uploaded_status_upgrade_stmt;
-- Postflight: assertUploadedImageStatusSchema must pass. Never downgrade the
-- ENUM once pending records can exist, and never delete them to enable rollback.
