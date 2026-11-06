---
name: danoa-incident
description: Diagnose and recover Danoa outages, failed releases, stuck media jobs, provider errors, or Noa reservation inconsistencies using bounded diagnostics and existing recovery paths.
---

# Danoa incident response

All paths are relative to the repository root. Read `docs/operations.md` and the
affected module. Use `docs/security-and-privacy.md` for log/data handling. Match
actions to existing authorization: an investigation starts with read-only checks;
an authorized recovery may include the necessary bounded operational changes.
Preserve evidence before changing state.

## Triage

1. Establish the actual environment, affected users/feature, onset, recent release
   or config change, and whether another agent is deploying. Record timestamps
   with timezone and use request/job IDs rather than private content.
2. Collect bounded, sanitized logs and process/container status, restart count,
   disk space, DB connectivity, storage access, and local/public probe results.
   Full `docker inspect`, Compose config, PM2 env, raw provider errors, and dumps
   may contain secrets; select non-sensitive fields instead of posting raw output.
3. `/healthz` establishes liveness only. `/api/health/upstream` establishes
   configuration presence, not successful upstream communication. Correlate app,
   Nginx, DB, and worker evidence before attributing a failure.
4. Hold the shared host release lock before restart, routing/flag changes, data
   recovery, or rollback. Continue read-only diagnosis if the lock is busy; do not
   race a deployment or remove its lock.

## Choose the recovery path

| Symptom | Investigate and recover |
| --- | --- |
| Public site fails, local app works | DNS/TLS/Nginx upstream, redirects, static assets; validate `nginx -t` before reload |
| App crashes or DB fails | First relevant error, environment presence, migration compatibility, connections and disk; use `danoa-deploy` for release rollback |
| Chat stalls | NDJSON stream, client cancellation, timeout and Nginx buffering; preserve existing turn/attempt IDs |
| Provider errors | DNS/timeout/status, selected model/route, config presence, rate limits; change routing only within the authorized recovery scope |
| Video/image job stuck | Stored provider task/attempt ID, status, lease owner/expiry, heartbeat, storage stage, quota, Noa reservation and worker mode |
| Wallet/reservation mismatch | Ledger, reservation, receipt, idempotency key and associated operation; use existing audit/reconciliation paths |
| Disk/media errors | Actual mount, permissions, available bytes and storage lease; preserve media referenced by DB |

For provider jobs, distinguish `queued`, `submitting`, `submitted`, `processing`,
`provider_status_unknown`, and `storing`. Inspect the current implementation and
existing recovery scripts, including `recover:metis-video-result` and
`recover:bananaai-video-result`, before use. A timeout does not prove a provider
rejected a task. Recover/poll the existing task; do not submit a duplicate, reset
state blindly, delete an active lease, or capture/release Noa twice. Do not replace
the original idempotency key during a retry.

Use the smallest authorized recovery, then verify before attempting another. Set
request timeouts and a bounded retry/observation window. If the same step fails
again without new evidence, stop repeating it and report the unresolved cause.
Restarting an app is not evidence that the original task or ledger is repaired.

## Containment and verification

- If emergency video shutdown is authorized, `VIDEO_GENERATION_ENABLED=0` is
  the documented switch. Recreate the Docker app to load changed env; a restart
  alone does not apply new Docker environment. Inspect current worker handling
  and in-flight jobs before assuming the switch cancels or drains anything.
- Keep DB and media volumes. Do not truncate a queue, delete logs, run volume
  pruning, overwrite a ledger, or restore a database as a generic repair.
  A production restore uses `danoa-db-backup` and its reviewed recovery point.
- Recheck the original failure through the public path and relevant authenticated
  read, process health, DB/storage, job progression and reservation/receipt state.
  A paid live check needs an authorized bounded budget. Confirm another worker
  was not accidentally enabled and observe for recurrence over a defined window.

Report impact, evidence, most likely cause with confidence, actions performed,
verification, unresolved jobs/financial effects, and the next concrete step.
Recommend a regression test or runbook correction only when supported by the
incident; do not turn every incident into unrelated refactoring.
