-- ════════════════════════════════════════════════════════════════════════════
--  NOT EXECUTED. NOT A MIGRATION. Needs the product owner's explicit approval.
-- ════════════════════════════════════════════════════════════════════════════
-- This file holds ONE optional, denial-only step. There is deliberately NO bulk step that assigns an owner:
--
--   * a single app_conversations row is a CANDIDATE owner, not proof (an earlier identity weakness may have
--     written chat records under the wrong account), so owners are assigned only from an approved manifest of
--     exact ids: scripts/ownership/apply-ownership-manifest.js (plan by default; apply needs the manifest's
--     SHA-256 as an approval token). See docs/ownership-rollback.md.
--   * "the oldest row", a UUID alone, or "every single-holder conversation" never assign anything.
--
-- The application already quarantines an ambiguous conversation the first time somebody asks for it, so this
-- step only makes that happen up front. It only ever DENIES (owner_user_id is NULL). Back up first. Run on a
-- copy before the live database. Idempotent: ON DUPLICATE KEY UPDATE id = id never touches an existing row.
--
-- Undo (what this file wrote, using the timestamp of the run):
--   DELETE FROM conversation_owners WHERE claim_source = 'legacy_ambiguous' AND status = 'quarantined' AND created_at >= '<run start>';
-- (Do this only deliberately: removing a quarantine row makes the id claimable again by a first-use claim.)

INSERT INTO conversation_owners (conversation_id, ownership_scope, scope_user_id, owner_user_id, status, claim_source, created_at, updated_at)
SELECT LOWER(c.conversation_id), 'global', '', NULL, 'quarantined', 'legacy_ambiguous', NOW(), NOW()
  FROM app_conversations c
 WHERE c.conversation_id REGEXP '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
 GROUP BY LOWER(c.conversation_id)
HAVING COUNT(DISTINCT c.user_id) > 1
ON DUPLICATE KEY UPDATE id = id;
