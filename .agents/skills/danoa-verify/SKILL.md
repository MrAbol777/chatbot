---
name: danoa-verify
description: Select and run Danoa frontend/backend checks for a change or release, accounting for database-writing integration tests and paid provider calls. Use for validation, regression checks, and release evidence.
---

# Danoa change verification

All paths are relative to the repository root. Read the current diff, affected
`package.json` scripts, and relevant tests. Use `docs/development-and-testing.md`
for conventions, but verify commands against the current manifests.

## Select checks by impact

| Changed area | Starting checks from repository root |
| --- | --- |
| Frontend runtime/types/assets | `npm run build --prefix frontend` plus affected Vitest files |
| Frontend affected files | `npm test --prefix frontend -- src/path/to/actual.test.tsx` (substitute real files) |
| Auth/session/OTP/Viana | `npm run test:auth --prefix backend` |
| Chat/stream/memory/routing | `npm run test:stream --prefix backend` plus uncovered affected tests |
| Admin/monitoring | `npm run test:admin --prefix backend` |
| Support or SMS | `npm run test:support --prefix backend` or `npm run test:sms --prefix backend` |
| Noa/ledger/reservations | `npm run test:noa --prefix backend`, after test-DB isolation |
| Video runtime/storage/routing | `npm run test:video-generation --prefix backend`, after test-DB isolation |
| Video security/download/upload | `npm run test:video-generation-security --prefix backend` |
| Image-to-image/animation/story features | Discover affected `*.test.js` and frontend tests; no complete top-level suite covers them all |
| Docker/Nginx/deployment | Frontend build, relevant backend suites, Compose validation, image build and target-specific smoke checks when the environment permits |
| Only instructions/skills | Skill validation, mirror parity, links/commands review; no app/DB/provider tests needed |

Frontend `build` includes `prebuild` asset validation; do not repeat `check:assets`
unless investigating an asset failure. There is no central lint script. Root
`package.json` has no test script. Backend `npm test` covers selected suites,
not every test. Discover additional cases using `rg --files` in affected modules.
Before a full release, run the relevant complete frontend/backend suites and
feature-specific checks not included in the aggregate commands.

## Isolate side effects before execution

- Inspect test setup, dotenv usage, DB initialization/cleanup, and network mocks.
  Noa and other integration tests can load `backend/.env`, create schema, write
  rows, and delete fixtures. `NODE_ENV=test` does not isolate the database.
- Use an explicitly disposable DB/schema with separate credentials. Ensure env
  configuration cannot fall back to a production `.env`; do not print connection
  strings. If isolation is unavailable, run identified pure unit files and report
  integration tests as unrun. Do not call a skipped test a pass.
- Keep the video suite's `test-network-guard.js` preload. For direct video test
  execution, run from `backend/` with `node --require
  ./src/modules/video-generation/tests/test-network-guard.js --test` followed by
  the actual test file paths. This guard blocks external TCP too; it is not a
  universal strategy for integration tests needing a remote disposable DB.
- Live provider/SMS/payment tests and scripts named `test:*-live`, activation,
  migration, and load-test scripts are not normal validation. Run only when the
  user's request authorizes the target/account, side effects, and bounded cost.
- Use the existing lockfile and dependency toolchain. Do not change packages or
  lockfiles to make a check pass unless dependency work is within the request.

## Evaluate results

Capture exit status and actual test totals, failures, and skips. For a regression,
prefer a test that fails before the fix and passes after it when practical. If a
check fails, determine whether the change, a pre-existing issue, or unavailable
infrastructure caused it; do not weaken assertions or remove tests to get green.
After a fix, re-run affected checks. Broaden only for unresolved impact.

Browser smoke checks should cover the changed user journey, Persian RTL,
keyboard/focus, `energy`/`calm`, and relevant mobile/desktop sizes. Use an available
browser tool or Playwright; do not assume a globally installed skill/tool exists.
Inspect auth and wallet with an authorized test account and preserve idempotency
on retries. Do not generate paid media just to test page navigation.

For these four project skills, run the available skill-creator validator on
`.agents/skills/danoa-{deploy,db-backup,verify,incident}` (expand actual paths in
PowerShell), then `node scripts/sync-agent-skills.cjs --check`. If the external
validator is unavailable, report that and check frontmatter, references, and
mirror parity locally. Do not fetch or install tools without a task reason.

Report exact checks and results, skipped/unrun checks with reasons, observed
regressions, and remaining release gates. Separate local validation from checks
actually performed on a deployed target.
