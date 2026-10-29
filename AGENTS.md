# Danoa repository instructions

## Product and code map

Danoa is a Persian RTL AI product for children and teenagers, with chat,
image/video generation, OTP/Viana authentication, and Noa credits.

- `frontend/`: React 18, TypeScript, Vite, Vitest; themes `energy` and `calm`.
- `backend/`: CommonJS Node.js/Express, MySQL/MariaDB repositories, Node tests.
- `backend/src/modules/`: feature boundaries; `backend/migrations/`: schema changes.
- Production reference: Docker Compose app + MariaDB behind Nginx. A separate
  PM2 configuration also exists; inspect the target before choosing commands.

Read documentation according to the task: `docs/architecture.md` for service
boundaries, `docs/data-model.md` for data changes, `docs/configuration.md` for
configuration, and `docs/operations.md` for production work. Code and observed
runtime state take precedence over stale examples; report discrepancies.

## Working agreement for Claude and Codex

- The user's explicit instructions take precedence over this file and skills.
- Inspect the current diff before editing. Preserve unrelated changes, including
  another agent's unfinished work. Use separate worktrees when both agents need
  to change the same files; agree on ownership before overlapping edits.
- Keep changes within the request. Do not commit, push, deploy, or activate a
  provider merely because implementation is finished.
- Existing authorization persists. Do not ask for approval again for work already
  authorized. If essential target/access information is missing, complete local
  preparation first and ask only for that missing information.
- Keep secrets, private messages, OTPs, and tokens out of chat, logs, patches,
  screenshots, and commits. Check configuration presence without printing values.
- Never replace a host's runtime data or secrets with local copies during upload.

## Project invariants

- Add a migration instead of modifying one already applied. Inspect migration
  runners: some update routing, archive billing tables, or convert subscriptions.
- Preserve Noa fixed-point amounts, ledger history, and reserve/capture/release
  idempotency. Recover an existing provider task before considering a new submit.
- Keep user/admin authorization and media ownership checks at API boundaries.
- Preserve streaming behavior and Nginx buffering settings for chat.
- UI changes must preserve Persian RTL, keyboard access, mobile behavior, and
  both themes. Use the existing design system and relevant installed UI skills.
- DB tests must use a confirmed disposable database. Some load `backend/.env`
  and create schema or delete fixtures; `NODE_ENV=test` alone is insufficient.
- Provider/SMS/payment live tests require an authorized test account and bounded
  cost. Do not treat a skipped integration test as evidence it passed.

## Task-specific skills

Canonical skills live in `.agents/skills/`; four generated mirrors in
`.claude/skills/` expose the same workflows to Claude Code.

| Task | Skill |
| --- | --- |
| Prepare, execute, verify, or roll back a Danoa release | `danoa-deploy` |
| Back up, restore, or assess a database migration | `danoa-db-backup` |
| Select checks, validate a change, or prepare release evidence | `danoa-verify` |
| Diagnose or recover a production incident | `danoa-incident` |

Load only the relevant skills. Skill discovery is not authorization to mutate
production. Edit canonical skills, then run `node scripts/sync-agent-skills.cjs`;
check parity with `node scripts/sync-agent-skills.cjs --check`.

## Validation and handoff

- There is no central lint script. Frontend validation uses
  `npm run build --prefix frontend` and relevant Vitest tests.
- Backend scripts are in `backend/package.json`; `npm test` is not the complete
  test inventory. Use `danoa-verify` to select checks for affected features.
- Run checks proportional to the change; do not run application/DB/provider tests
  for instruction-only changes. Validate skills and mirror parity instead.
- Summarize changed behavior, actual checks and skips, remaining limitations,
  and the next operational action. Report production success only with evidence
  from the intended target and release.
