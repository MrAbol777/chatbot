---
name: danoa-deploy
description: Prepare, execute, verify, or roll back a Danoa VPS release using its Docker/Nginx or existing PM2 setup. Use for deployment requests and release readiness, not ordinary feature development.
---

# Danoa deployment

All paths below are relative to the repository root. Follow `AGENTS.md` and the
user's existing authorization. A request to write this skill or assess readiness
does not authorize a deployment. A request to deploy authorizes the normal
release steps within the agreed environment; do not repeatedly request approval.

## Establish the release

1. Read `deploy/deploy.sh`, `docker-compose.yml`, `Dockerfile`,
   `docs/operations.md`, and the relevant sections of
   `docs/danoa-vps-video-deployment.md`. For a PM2 host, also read
   `ecosystem.config.cjs`; do not start Docker and PM2 against the same app/DB.
2. Identify the intended host, environment, project directory, Compose project
   (or PM2 process owner), domain, source revision, and currently running image
   or release. `/opt/chatbot` and `danoa.ir` are documented defaults, not proof
   of the user's intended target. Never invent SSH credentials or target details.
3. Inspect local and remote changes without exposing secrets. Release a reviewed
   commit or a manifest of explicitly included changes. Do not upload an entire
   dirty working tree, `.env`, `data/`, uploads, logs, backups, or `node_modules`.
   Avoid a blanket `rsync --delete` or overwriting host-managed config.
4. Use `danoa-verify` to collect release checks before touching production.
   Establish a recoverable previous image/release and compatible configuration.
   A mutable Docker tag by itself is not rollback evidence.

## Serialize production changes

Acquire one host-side lock shared by both agents before any upload to a shared
release directory, backup, migration, feature change, or restart. Keep the same
lock for the entire release and rollback, not one SSH command at a time.

For an authorized Linux host, use `flock -n` with a stable, absolute lock path
outside replaceable release directories, chosen once per deployment target. Run
all mutation steps in that single locked shell/session, or invoke one reviewed
release script under that lock. Do not delete an active lock file or bypass a
busy lock. If `flock` is unavailable, arrange an equivalent atomic lock first.
Read-only diagnostics may continue while another agent owns the lock.

## Deploy deliberately

1. Inspect disk space, Docker/PM2 status, DB connectivity, and storage mounts.
   Validate Compose with `docker compose config --quiet`; full rendered config
   and `docker inspect` output can expose environment secrets.
2. Build the candidate before service downtime. Pin/tag both candidate and previous
   app images so replacing the mutable Compose build tag cannot lose rollback.
   Check that the candidate includes required prompt/static assets.
3. Use `danoa-db-backup` to create and verify the pre-migration recovery set.
   Coordinate a consistent maintenance window if writers need to be paused;
   record and resume exactly the services that were previously running.
4. Inspect the exact migration runners and database state. Apply only the required
   migrations, in dependency order, using the candidate image and the confirmed
   target DB. Record each result. An interrupted migration requires inspection
   before retry; MySQL DDL can commit outside an enclosing transaction.
5. Inspect the current deploy script before running it. At authoring time it
   unconditionally runs AI-runtime, video, Noa, and image-to-image migration
   runners and activates BananaAI. It does not create a backup, run tests, acquire
   a release lock, or provide automatic rollback. Do not execute the whole script
   if these data/provider changes exceed the requested release; use its reviewed
   steps selectively. Do not silently change provider routing or feature flags.
6. Recreate only the app/services needed for the release. Preserve the Compose
   project identity and all mounts. The default Compose app uses embedded workers;
   do not also start a dedicated worker unless the configured mode requires it.
7. For Nginx changes, preserve the previous configuration, run `nginx -t`, then
   reload only after validation. Do not replace working TLS with bootstrap config.

## Prove success on the target

- Check bounded local and public HTTPS probes, redirects, static assets, and
  container health/restart counts. Confirm the running image matches the candidate.
- `/healthz` is liveness only. `/api/health` reports configuration/worker state;
  `/api/health/upstream` checks configuration, not actual provider connectivity.
  Check DB connectivity explicitly and validate a representative authenticated
  read using an authorized test account.
- For enabled video, run `check:video-generation-readiness` inside the deployed
  app and inspect `/api/health/video-generation`, storage access, and worker state.
  Interpret disabled features against the intended configuration, not as failures
  that justify enabling them.
- Use bounded browser smoke checks for relevant flows. A real OTP, paid chat,
  image/video generation, or payment is a separate side effect: use mocks or
  an already authorized test budget/account. Never repeat an ambiguous submit.
- Check sanitized logs for new errors over a bounded observation window. Set
  request timeouts; do not loop indefinitely or call a still-starting app healthy.

## Failure and rollback

Stop at the first failed release gate; preserve logs and the lock. Before retrying,
establish whether the failed step partially changed DB, routing, or files.
If authorized release recovery is compatible, restore the pinned previous app
image/release and its relevant configuration, recreate the affected app processes,
and re-run health checks. Keep additive schema/data and media volumes intact.
Do not run `docker compose down -v`, prune live volumes, drop tables, or restore an
older DB as a routine code rollback. An incompatible schema or production data
restore needs a specific reviewed recovery plan; complete safe diagnostics first.

Report: target and revision/image; checks and skips; backup location and restore
validation; migration/flag changes; public smoke results; and final status
(`deployed`, `rolled back`, or `incomplete`). Never equate script exit zero with
a verified release. Report automation gaps instead of claiming missing safeguards
already exist in the product's scripts.
