-- ════════════════════════════════════════════════════════════════════════════
--  NOT EXECUTED. NOT A MIGRATION. Needs the product owner's explicit approval.
-- ════════════════════════════════════════════════════════════════════════════
-- Historical conversations (UUID ids that have rows in app_conversations but no row in conversation_owners).
-- Run scripts/audit-historical-ownership.js first and read its report. Back up first. Run on a copy before
-- the live database. Each step is idempotent: ON DUPLICATE KEY UPDATE id = id never touches an existing row.
--
-- Rules (the same as the application's runtime rules):
--   * a conversation held by SEVERAL users is quarantined: nobody can use it until a person reviews it
--   * a conversation held by ONE user may be registered to that user ONLY after the report was reviewed and
--     the owner approved (an earlier identity weakness may have written a record under the wrong user)
--   * never "the oldest row"
--   * user-local ids ('default', client-made ids) are not touched
--
-- Rollback of what this file wrote (use the timestamp of the run):
--   DELETE FROM conversation_owners WHERE claim_source IN ('legacy_ambiguous','legacy_single_row') AND created_at >= '<run start>';

-- Step 1 (safe to run first): quarantine ambiguous conversations.
INSERT INTO conversation_owners (conversation_id, ownership_scope, scope_user_id, owner_user_id, status, claim_source, created_at, updated_at)
SELECT LOWER(c.conversation_id), 'global', '', NULL, 'quarantined', 'legacy_ambiguous', NOW(), NOW()
  FROM app_conversations c
 WHERE c.conversation_id REGEXP '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
 GROUP BY LOWER(c.conversation_id)
HAVING COUNT(DISTINCT c.user_id) > 1
ON DUPLICATE KEY UPDATE id = id;

-- Step 2 (ONLY after approval of the audit report): register single-holder conversations.
-- INSERT INTO conversation_owners (conversation_id, ownership_scope, scope_user_id, owner_user_id, status, claim_source, created_at, updated_at)
-- SELECT LOWER(c.conversation_id), 'global', '', MIN(c.user_id), 'active', 'legacy_single_row', NOW(), NOW()
--   FROM app_conversations c
--  WHERE c.conversation_id REGEXP '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
--  GROUP BY LOWER(c.conversation_id)
-- HAVING COUNT(DISTINCT c.user_id) = 1
-- ON DUPLICATE KEY UPDATE id = id;
