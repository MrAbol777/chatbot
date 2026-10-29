---
name: danoa-db-backup
description: Back up or restore Danoa database and media, verify a recovery set, and review migration safety for MariaDB/MySQL and Noa credits. Use before production migrations or for explicit recovery requests.
---

# Danoa database and recovery

All paths are relative to the repository root. Read `docs/operations.md`,
`docker-compose.yml`, and the affected migration runner/schema. Read
`docs/data-model.md` and `docs/security-and-privacy.md` when data structure or
handling matters. Preserve existing user authorization and complete local
preparation before requesting any essential missing target information.

## Define the recovery set

- Resolve the actual host, DB/schema, Compose project, volumes, bind mounts,
  source revision, and backup destination. Never infer volume names from a prefix;
  inspect the mounted sources without printing container environment variables.
- Include the database plus all persistent app media: `app-uploads`,
  `image-to-image`, `video-inputs`, `video-results`, and bind-mounted
  `data/generated-images` and `data/conversation-memory` in the default Compose.
  Inspect extra mounts/config files and include necessary runtime state. For PM2,
  resolve actual configured storage directories instead of Docker defaults.
- Keep recovery copies outside replaceable release directories and served web
  roots. Restrict access (`umask 077` on Linux), check free space, and apply the
  target's encryption/off-host policy. Treat DB/media backups as private user data.
- Record secret references separately; use the existing protected secret backup
  mechanism if needed. Do not put secret values in a manifest, Git, or chat.

## Produce a consistent backup

1. Hold the same host release lock used by `danoa-deploy`. Do not independently
   reacquire it from a child process if the calling release already owns it.
2. Coordinate writers: app APIs, embedded/dedicated workers, other DB writers,
   and schema changes. Prefer an authorized maintenance window or an established
   consistent snapshot procedure. An InnoDB transaction dump alone does not make
   changing media files and database metadata a coordinated recovery point.
3. Record previously running services, pause the necessary writers, and drain or
   record in-flight provider jobs without cancelling/resubmitting them. Keep DB
   running for a logical dump. Resume the recorded services on both success and
   failure; do not start previously disabled workers or features.
4. Use the installed compatible `mariadb-dump`/`mysqldump` with transactional dump,
   routines/events/triggers as applicable to the account and schema. Confirm table
   engines and DDL quiescence; use a suitable snapshot/lock procedure if tables
   are nontransactional. Never copy the live MariaDB data directory with `tar`.
5. Keep credentials in protected option files, the existing container environment,
   or a secret manager. Never echo them or put literal passwords in CLI arguments.
   Disable shell tracing around secret access. Use `set -o pipefail` in Bash for
   dump/compression pipelines so a failed dump cannot appear successful.
6. Archive the resolved media sources with metadata/ownership needed for restore.
   Detect failures and partial files; publish the backup manifest only after all
   components succeed. Do not delete earlier backups as part of creating a new one.

## Verify before claiming recoverability

- Check dump/archive exit codes, nonempty files, archive integrity, sizes, and
  cryptographic hashes. Record UTC timestamp, source DB/release, mount mapping,
  consistency method, and exact restore procedure in a private manifest.
- Import into an explicitly disposable, isolated DB with separate credentials,
  volume, and project name. Restore media into isolated directories. Never use
  the production schema or point a test app at production storage.
- Disable workers, schedulers, outgoing provider/SMS/payment calls and public
  ingress during the drill. Check representative table/row counts, Noa ledger
  invariants, conversation/media relationships, and ownership/access behavior.
  Avoid publishing private sample content in the validation report.
- Distinguish `backup created`, `archive integrity checked`, and `restore tested`.
  If no isolated environment is available, report that restore is untested; do not
  represent file existence as a successful recovery drill. Before a production
  migration, resolve a missing recovery gate or an explicit owner decision.

## Migration review

Inspect the runner as well as SQL. `db:migrate-noa` can archive legacy tables and
convert subscriptions into Noa credit; video/AI runners can update model/routing
data. Migration script names do not imply additive-only changes. Confirm the
base schema and prerequisite migrations; repeated runs and partially applied
MySQL DDL need explicit assessment. Add a new migration instead of editing an
applied one. Verify old/new app compatibility and ledger preservation.

## Production restore

A backup or deployment request does not by itself authorize overwriting current
production data. For a requested production restore, establish the selected
recovery point, affected users/data, accepted data loss window, and target first.
Preserve a fresh copy of current state before replacement, hold the release lock,
stop writers, and use the tested recovery procedure. Reconcile externally running
provider tasks and payments before resuming; do not replay billing or submit jobs
blindly. Verify DB/media consistency, access, and app health before reopening writes.

Report the private recovery location, scope, consistency window, hashes/integrity
result, restore drill result, migration compatibility, and unresolved limitations.
