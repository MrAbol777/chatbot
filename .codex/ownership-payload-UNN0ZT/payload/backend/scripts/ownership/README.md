# Historical ownership: audit and (unexecuted) backfill

Nothing in this folder runs by itself, and nothing here has been run against any database.

## What exists
- `../audit-historical-ownership.js`: read-only audit (SELECT statements only, enforced in code).
  It reports conversations and uploaded images that have no recorded owner, and sorts them into
  one candidate owner / several candidate owners / none, and into reliable / contaminated provenance.
- `backfill-conversation-owners.sql`: conversation registry backfill. Step 1 (quarantine ambiguous ids)
  is safe; step 2 (register single-holder ids) is commented out and needs the owner's approval.

## Rules
- A historical `user_id` is a candidate owner, not proof (an earlier identity weakness may have
  written chat records under the wrong account).
- Never pick "the oldest row". Never assign ownership from a UUID alone.
- Images without a verified owner stay inaccessible (the application denies them). No file is deleted.
- No automatic grants.

## Images
There is no SQL backfill for images on purpose. The audit lists, per file in the uploads directory, the
users whose chat messages reference it. After the owner approves a rule (for example: "one candidate owner,
referenced by a message that user sent, in a conversation held only by that user"), a one-off script
reads the candidate list (`--emit-candidates`, private data) and INSERTs `uploaded_images` rows with the
file's real size and mime type, in a transaction, on a copy first. Everything else stays denied.

## Order for a deployment (see docs/image-sharing-api.md)
1. Back up (database + uploads), as `danoa-db-backup` describes.
2. Deploy: start-up creates the empty registries and the index.
3. Run the audit on a copy; review it with the product owner.
4. Run backfill step 1; decide about step 2 and the images; run the approved steps on a copy, then live.
