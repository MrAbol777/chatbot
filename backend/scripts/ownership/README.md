# Historical ownership — Phase 1.3.2

Prepared locally only. No real database connection, migration, Manifest application or production operation was performed.

- `../audit-historical-ownership.js`: read-only inventory. Use a SELECT-only account on an approved copy; supply the actual `--uploads-dir` and `--memory-dir`. It inventories all listed SQL conversation sources, primary memory files, backups, image records and old image references. Missing tables and unreadable directories are explicit. Candidate user IDs never become verified ownership. `--emit-candidates` is sensitive output and must be kept private.
- `apply-ownership-manifest.js`: default is a read-only plan. Apply additionally requires the manifest hash, a signed independent approval of the evidence plan, a protected trusted public key and quiesced writers. Outcomes are durable in `ownership_manifest_runs`; optional `--log` is only an exclusive-create private export.
- `backfill-conversation-owners.sql`: earlier denial-only quarantine proposal, not an approved execution path. No bulk assignment is allowed. Do not undo quarantines or remove registry rows to restore access.
- `integration-test.js`: executable preparation for an explicitly approved, empty, disposable loopback database. Never included in ordinary tests. See the exact prerequisites in [the integration plan](../../../docs/ownership-integration-testing.md).
- `run-offline-tests.js`: guarded offline regression suites. Blocks real SQL and external network calls.

The public UUID creation contract is server-authoritative. Unknown UUIDs cannot be claimed through chat or sync. The legacy single-holder setting has no effect. A Manifest assignment does not bind old memory bytes: unbound historical memory remains denied pending a separately reviewed recovery procedure.

See [rollback and compatibility](../../../docs/ownership-rollback.md). There is no identified, tested fallback artifact and no deployment authorization in these documents.

## Phase 1.3.3
- `../audit-historical-ownership.js` now checks each image record by its REGISTERED `storage_key` (lstat, no symlink followed, inside the real uploads root) and runs in bounded memory with `--partitions P [--partition K]`; candidates stream as JSON Lines (`--emit-candidates`). A live scan has no snapshot guarantee: see consistency in the report and docs/ownership-integration-testing.md.
- `bench-audit-memory.js`: synthetic memory benchmark (no database, no files, no network).
- `integration-test.js` gained the two-recipient grant gate, the recovery-marker gate and the stored-image path gate. Still never executed.
