# Danoa repository rules

Danoa is a Persian RTL chat/image/video product with OTP/Viana login and Noa
credits. `frontend/` is React/TypeScript/Vite; `backend/` is Node/Express with
MySQL/MariaDB. Current code and observed runtime take precedence over examples.

## Shared working agreement

- Inspect `git status` and the diff first. Preserve unrelated/uncommitted work.
- A request to compare or report is read-only. Present the proposed release
  scope and wait for deployment approval. Do not ask again for the same already
  approved scope; additions require a new scope report/approval.
- Do not commit or push unless explicitly requested. An available root SSH key
  is access, not permission to perform unrelated production operations.
- Keep secrets, tokens, OTPs and private user content out of output, Git and
  artifacts. Never replace production data or `.env` with local copies.
- Preserve users, Noa fixed-point balances, ledger/reservation history and
  idempotency. No reset, truncation, financial conversion or DB synchronization
  is an ordinary deployment step.
- Do not change video/image providers, routing, worker mode, API keys, timeouts
  or feature activation unless explicitly included in the approved scope.
- Preserve public API/auth routes, authorization/media ownership checks, chat
  streaming, RTL, mobile behavior and existing themes.
- DB tests require a confirmed disposable DB; `NODE_ENV=test` is not isolation.
  Live provider/SMS/payment tests need an approved test account and cost limit.

## Branches

- `main` is the single source of truth. Do not create a branch for ordinary
  work: small and medium changes, fixes, docs and UI tweaks go directly on
  `main` (commit only when requested).
- Create a branch only for a large, risky or long-running change, as a safe
  place to work and test. Name it for the task (`feat/...`, `merge/...`).
- When that work is finished and verified (build and relevant tests pass),
  merge it back into `main`, push `main`, and delete the branch and any
  temporary worktree. Never leave long-lived branches that drift behind `main`.
- Before starting work, check `git branch -vv`; if a stale branch holds
  unmerged work, bring it into `main` first instead of branching again.

## Production work

Before release comparison, deployment, production settings/SSH changes, backup,
migration or rollback, read `.agents/skills/danoa-deploy/SKILL.md` completely.
It defines backup-first, locking, release scope, verification and rollback rules.
Reading a skill never authorizes a production change.

The canonical skill is under `.agents/skills/`; its Claude Code mirror is under
`.claude/skills/`. Edit the canonical version, then run:

```text
node scripts/sync-agent-skills.cjs
node scripts/sync-agent-skills.cjs --check
```

For instruction-only changes, validate instructions/mirror parity and tooling;
do not run application tests, paid APIs, migrations or production commands.

