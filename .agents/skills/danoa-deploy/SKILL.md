---
name: danoa-deploy
description: Compare local Danoa with its VPS, prepare or execute an approved release, back up before production changes, verify the deployed version, or roll back safely. Not ordinary feature development or permission to deploy.
---

# Danoa production deployment

Read `AGENTS.md`, `docs/operations.md`, `deploy/deploy.sh`, `docker-compose.yml`,
`Dockerfile` and the affected package scripts before production work. For data
changes also inspect the exact SQL/runner and `docs/data-model.md`; for logs or
user data read `docs/security-and-privacy.md`. Paths are repository-relative.
The user's explicit current scope overrides examples, not observed facts.

## 1. Authority and target

- A comparison/report request permits read-only inspection only. Report added,
  modified and deleted files, runtime effects, dependencies, migrations and
  risks; obtain approval before deploying that scope. Do not silently add later
  local edits. A local deletion is not authorization to delete its VPS copy.
- Existing approval for the same scope persists. Commit/push, provider
  activation, paid tests, backup deletion and production DB restore are separate
  actions unless explicitly authorized. Do not turn a planning/report request
  into any of them.
- Known connection reference: `ssh danoa-vps-claude` (root), previously
  `195.177.255.96:50000`; project `/root/danoa/chatbot-main`, Compose project
  `chatbot-main`, app `chatbot-app`, DB `chatbot-mysql`, domain `danoa.ir`.
  Confirm `ssh -G` and actual containers/paths before use; report discrepancies.
  Never infer or embed credentials, disable host-key checks or print private keys.
- Docker Compose behind Nginx is the reference, but a PM2 config also exists.
  Inspect the actual target; never start both stacks against the same DB.
- Record UTC timestamps (and Tehran times for the user), app image ID/digest,
  available revision label, container start times/health and disk before changes.
  If there is no Git metadata on the VPS, report that; use source hashes and the
  running image, not an invented production commit.

## 2. Review and build the exact scope

- Inspect local status/diff and compare a reviewed file manifest with production.
  Distinguish runtime files, tests/docs, generated artifacts, runtime data and
  intentional host-specific differences. Include required imports/assets and
  package/lockfile changes. Never upload the entire dirty worktree.
- If committing is authorized, stage only approved paths, show `git status` and
  `git diff --cached --stat` before commit, and verify the staged path list.
  Do not push without permission. Otherwise use an explicit hash manifest.
- Do not include unrelated edits (for example `SupportCenter.*`), stage folders
  such as `.release-stage/`/`.deploy-stage/`, backups, logs, `out/`, `dist/`,
  `node_modules`, uploads, runtime `data/`, real `.env` or private keys.
  Do not deploy a missing/unapproved deletion via `rsync --delete`.
- Build from a clean approved snapshot, or a private copy of the VPS baseline
  overlaid with the approved manifest. State which method was used. Verify
  protected files and all manifest hashes before changing the running app.
- Exclusions must be path-specific: `backend/storage/` is runtime data, but
  `backend/src/modules/video-generation/storage/` is source code. Preserve source
  fixtures/imports too. Validate packagers offline before using them on the VPS.
- Inspect Dockerfile/build arguments and registry availability. Keep the tested
  Node/dependency toolchain; `npm ci` must use the matching lockfile. Do not edit
  dependencies to mask test failures or change runtime `.env` to fix a build.

## 3. Lock, capacity and backups BEFORE production changes

- Hold the single host lock `/root/danoa/.release.lock` with `flock -n` for the
  complete mutation workflow, including upload into shared production paths,
  backup, settings/access changes, deployment and rollback. Do not remove/bypass
  a busy lock or acquire separate locks for each command. Read-only inspection
  can continue. A detached reviewed script must retain the lock until finished.
- Check actual free disk before backups, image pull/build and app replacement.
  If below about 2 GiB, stop and ask. Never run `docker system prune`,
  `docker volume prune` or `down -v`. Do not delete any backup, image, volume or
  remote-only file without explicit approval of exact targets; old retention
  discussions are not blanket deletion authority.
- Before changing production source, configuration, settings, SSH access or
  schema, create a fresh private source/config archive and full logical DB dump.
  Use a purpose/UTC name such as
  `/root/danoa/production-backups/pre-<purpose>-YYYYMMDDTHHMMSSZ` and `umask 077`.
  Private temporary staging/evidence preparation is not a production rollout.
- Keep recovery copies outside replaceable/served directories. Include necessary
  host-managed configuration securely; back up the specific file before editing
  it, including `authorized_keys` for SSH work. Never print backed-up secrets.
- Use the installed compatible `mariadb-dump`/`mysqldump`, transactional dump for
  InnoDB, routines/events/triggers and proper exit/pipe error checking. Handle
  nontransactional tables/DDL explicitly. Supply DB credentials through protected
  files or existing environment, never literal password command arguments.
  Never archive the live MariaDB data directory as a logical backup.
- Verify nonempty archives, `gzip -t`, SHA-256 and `sha256sum -c`; report exact
  backup paths/hashes before proceeding. Reuse only if explicitly permitted for
  this attempt and still valid. Preserve every existing backup.
- For app/data/media releases, include actual persistent app mounts: uploads,
  image-to-image, video inputs/results, generated images and conversation memory.
  Resolve mounts from the target. Coordinate writers for a consistent DB/media
  point; drain or record in-flight tasks, keep MySQL running, and resume exactly
  the services previously running on success or failure. Do not interrupt or
  resubmit active generation blindly. SSH-only changes need no app outage or
  unchanged-media copy; report the narrower backup scope.
- Distinguish archive integrity from recovery testing. Test restoration in an
  isolated disposable DB/storage when required, especially before migrations;
  disable ingress/workers/paid calls and verify counts, ownership relationships
  and Noa invariants. Never restore onto production as a test. If no restore
  drill is possible, report it and resolve the recovery gate before a migration.

## 4. Preserve data, money, media and routing

- Never replace the production DB, users, receipts, wallet balances, ledger or
  reservations with local state. Do not reset Noa, truncate tables, clear queues,
  convert units/subscriptions or replay capture/release as part of a code release.
- Preserve fixed-point precision and reserve/capture/release idempotency. If a
  provider task already exists, inspect/recover that task; a timeout or failed
  download is not permission for a second generation or new charge.
- Preserve actual `.env`, secrets, volume identities/mounts and media. Do not
  change video/image model routing, BananaAI/Metis settings, worker mode,
  timeouts, quotas, provider activation or search provider outside approved scope.
- A working default or root access does not authorize feature activation. Honor
  instructions that the owner will switch a provider manually. Do not silently
  enable Gemini fallback, disable existing search, or submit a paid live request.
- Never print full Compose rendering, container environments, raw provider
  payloads, private chat messages or DB dumps. Use `config --quiet`, selected
  non-sensitive inspect fields, bounded logs, request IDs and aggregate counts.

## 5. Deploy deliberately

- Inspect `deploy/deploy.sh` rather than running it blindly: it currently runs
  AI-runtime/video/Noa/image-to-image migrations and activates BananaAI without
  scope selection. Those commands can change routing/financial data. Use only
  reviewed steps authorized for this release; a script name is not a safety gate.
- No migration unless required and approved. Inspect runner side effects and
  current schema; add a new migration instead of modifying an applied one.
  Record each result and inspect partial DDL before retrying. Do not sync schemas
  by assumption. If there is no migration, explicitly report none.
- Build/validate the candidate before downtime. Retain/tag the exact previous
  image and necessary config for rollback; a mutable `latest` tag is insufficient.
- Validate Compose without printing secrets. Recreate only the app/approved
  services; use the same project, mounts and worker arrangement, with appropriate
  `--no-deps`/`--no-build` options. Do not restart MySQL or start a second worker.
  Preserve Nginx TLS/stream buffering; validate any approved Nginx edit first.
- When an approved release introduces SearXNG: start a verified pinned image
  privately before replacing the app; no host port. Preserve the existing search
  provider until its switch is authorized. Check from inside app three times
  with a synthetic Persian public query and five-second gaps: valid JSON, HTTP
  200, at least two nonempty responses. Record HTTP/JSON/empty/engine/timeout
  failures separately. HTTP connectivity alone proves neither search quality
  nor child safety. Keep any required host-private override pinned and document
  how it is reused; never fall back to a public/default secret or mutable image.

## 6. Prove this release, then hand off

- Select tests from the actual affected package scripts and feature test files;
  there is no complete root `npm test` or central lint. Run frontend build and
  affected tests, backend checks appropriate to auth/stream/admin/media changes,
  syntax/type checks and Compose/image verification. Never run DB-writing tests
  against production or trust `NODE_ENV=test` to isolate them.
- New failures are release blockers. Reproduce suspected pre-existing failures
  on a clean baseline; report the exact failure and evidence, not a guess. Do not
  weaken tests, conceal skips or claim that instruction-only checks test the app.
- Verify the actual running image/revision and manifest files/required symbols
  inside its container, not just files on the VPS host. Verify new dependencies
  and UI bundle changes. Static bundle presence is not an authenticated UI test.
- Check local/public health, readiness, static assets, restart counts, preserved
  env/mounts/config and a bounded sanitized post-start log window. `/healthz` is
  only liveness; a configuration-present endpoint is not a live provider test.
- If authorized, smoke login/session, chat/stream/history, Noa read, admin/audit
  and existing-media download as applicable. Do not generate paid media, send
  real SMS or impersonate a real user for verification. No approved test account
  or budget means skip/report that live test, not invent success.
- Stop at the first failed gate. Preserve evidence, identify what changed,
  perform the compatible authorized rollback and verify the previous app is
  healthy. Do not silently patch product/configuration on production or repeat
  failed steps without a diagnosed cause. Scope-expanding fixes need approval.
- Code rollback restores the pinned app/relevant configuration, not an old
  production DB. Preserve current user data, additive schema and media. A real
  DB restore needs a separately approved recovery point/data-loss plan.
- Final report: approved commit/manifest and running image, exact transferred
  files, backup paths/SHA-256/integrity/restore status, migrations/settings
  before-and-after, tests/skips, target health/log evidence, disk before/after,
  preserved Noa/data/video state, remaining limitations and status
  `deployed`, `rolled back` or `incomplete`. Never call an unverified release done.

