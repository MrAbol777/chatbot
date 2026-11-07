# Danoa SearXNG — Step B deployment evidence

Status: **deployed**, independently rechecked on the production host.
Target: `195.177.255.96`, `/root/danoa/chatbot-main`, Compose project `chatbot-main`.
App started: 2026-11-05 17:18:42 Tehran (13:48:42 UTC).

## Release

- Local commit: `03421a8187f88615d3ffd318fb098f61ec0e97c3`.
- Commit message: `feat(chat): self-hosted web search via SearXNG with admin-selectable Gemini fallback`.
- No push. Only the 31 authorized changed/new files were committed and transferred.
- Candidate tag: `danoa-search-candidate:20261105T134232Z`.
- Running app image: `sha256:6ad0682fad197ea306e4b0bf8d712ba900b85570478ca4bb534ed64243c967d1`.
- Running app OCI revision label equals the local commit.
- This is a scoped release: the candidate used the existing production source plus the committed 31-file manifest, not the entire local working tree.
- Previous image retained: `sha256:4eef6e071f0b13df061de9c103f05f8f0c1aa81e1620e34e2020380a7858d020`.
- Previous-image tag: `danoa-search-previous:20261105T134232Z`.
- SearXNG: `searxng/searxng@sha256:892ed5710603e38f9dc201e6a0b2f3f14dbdb8108edcadac30e55b165c979fb7`.

## Backup and recovery verification

Fresh recovery directory:

`/root/danoa/production-backups/pre-searxng-step-b-20261105T134232Z`

| File | SHA-256 |
| --- | --- |
| source.tar.gz | 5581e525c2c00cbeccf099adaddfb52a076f2faca48028ac332c2f39336134a3 |
| mysql.preparation.sql.gz | 048293970139271441bd9600a2e5311363392182308abc92c89e24f414ee840e |
| mysql.sql.gz | 91628633e31ef57a3656a30eb84fdd8cbebe9af9cff431b09008a3144e052957 |
| media.tar.gz | 54310934c57650e5572fc086c3b6803e5aa6ee756381afbbfae4279e85c356bf |

- SHA256SUMS verification: all four files OK.
- gzip integrity checks: passed.
- Initial source/transactional DB backup preceded production changes.
- Final DB/media snapshot was coordinated while app writers were stopped; production MySQL stayed running. The unchanged old app was resumed before isolated restore verification.
- Isolated restore: 81 tables, 2945 media files, Noa ledger audit healthy.
- Isolated restore used a separate bind directory and `--network none`; no production DB restore occurred.
- Restore artifacts and stopped diagnostic containers were retained. No backups, volumes, or images were pruned/deleted.

## Provider and private service

- Before the first attempt: no persisted `ai.web_search.provider` row; the old app's effective search path was Gemini grounding.
- Persisted before app deployment: `ai.web_search.provider = gemini_grounding`.
- After deployment: provider `gemini_grounding`, effective enabled `true`. The enabled row was not edited.
- SearXNG was not activated for user traffic. The owner will switch provider in the admin panel.
- Three Persian probes before app deployment: HTTP 200, valid JSON, 20 results each; 955/401/361 ms; no unresponsive engines.
- Three probes from the new running app: HTTP 200, valid JSON, 20 results each; 3471/726/597 ms; no unresponsive engines.
- Search has no host port bindings, uses the existing private Compose network, and is constrained to 1 CPU/512 MiB.
- To preserve the real production `.env` byte-for-byte, the pinned image and reused existing SearXNG secret are supplied through a root-private operational override:
  `/root/danoa/search-step-b.eJg2r25n/compose.production.json`.
- This override must be retained and included with the production Compose file when operating/recreating this pinned search service; the committed base Compose file still has a configurable image default.
- No secret values are included in this report.

## Validation

| Check | Result |
| --- | --- |
| Backend stream/search | 112 passed, 0 failed |
| Backend auth | 34 passed, 0 failed |
| Backend admin | 35 passed, 0 failed |
| Backend video security | 19 passed, 0 failed |
| Frontend search settings card | 3 passed, 0 failed |
| Full frontend suite | 327 passed, 2 failed |
| Frontend build | passed locally and during production candidate image build |
| Candidate image offline search/retrieval tests | 54 passed, 0 failed, 0 skipped |
| New dependencies inside candidate/running image | readability 0.6.0; jsdom 26.1.0 |
| PRIVATE_PERSON in running query-planner.js | 2 matching lines |
| UNSAFE_RESULT in running searxng-client.js | 2 matching lines |
| Pure safety rules inside running app | account question -> account_access; teacher-name question -> private_person; dollar question -> no local refusal |
| Admin settings card | present in deployed AdminPanel bundle; not an authenticated browser test |
| Public probes | /, /healthz, /api/health, /api/health/video-generation, /studio/video, /studio/storyboard: all HTTP 200 |
| Video readiness | ready=true; no generation submitted |
| New app errors during bounded post-start observation | 0 |
| Final app state | healthy, restart count 0 |
| Final MariaDB state | healthy, same start time as before release |

Both frontend failures are in `frontend/src/animation-maker/AnimationMakerPage.test.tsx`:

1. `accepts a short idea and advances to one question at a time`.
2. `allows user to select and enter custom duration in seconds`.

Both expect the button `شروع ساخت فیلم`. Both were reproduced on the clean pre-change commit `91f6ea9b292ee7a60efd0392d20f90d389db468e` in its separate baseline worktree. No assertions or product code were changed to suppress them.

## Preservation and limitations

- No migrations ran. No user data/Noa balance was manually modified or reset.
- Production `.env`, app mount mapping, SupportCenter source, and video module source were verified unchanged.
- MariaDB was not restarted. No dedicated worker/provider was activated.
- One pre-existing `provider_status_unknown` video job dating to August was recorded, not reset/resubmitted/recovered by this deployment.
- No paid API/SMS/image/video/chat smoke calls were made.
- An authenticated admin/browser/user-account search smoke was not performed; only bundle presence, public health, internal search HTTP, offline tests and pure safety functions were verified.
- The new safety rules apply to the new retrieval path; keeping Gemini selected does not activate that retrieval path for users.
- Two preparation attempts rolled back before replacing the app. The local deployment-only packager incorrectly excluded source `storage` directories and then hit a Python collection-type error. The packager was corrected and regression-tested offline; the committed product release was not changed. All earlier backups/evidence were retained.
- Source backup excludes separately archived runtime media and node_modules/log output; all six app media mounts are in the media archive. Backup files remain private on the same host; no new off-host backup/encryption service was provisioned.
- Disk free: 25,569,611,776 bytes before the successful attempt; 21,826,846,720 bytes after it (about 21 GiB free according to df).
- Resource snapshot after release: app 52.94 MiB, SearXNG 57.84 MiB. This is a point-in-time sample, not a capacity claim.
- Release lock confirmed released after completion.

## Exact transferred files

```text
backend/package-lock.json
backend/package.json
backend/src/modules/ai/ai.service.js
backend/src/modules/ai/ai.service.retrieval.test.js
backend/src/modules/ai/ai.service.web-search.test.js
backend/src/modules/ai/search/context-block.js
backend/src/modules/ai/search/extract.js
backend/src/modules/ai/search/extract.test.js
backend/src/modules/ai/search/orchestrator.js
backend/src/modules/ai/search/orchestrator.test.js
backend/src/modules/ai/search/query-planner.js
backend/src/modules/ai/search/query-planner.test.js
backend/src/modules/ai/search/search-settings.js
backend/src/modules/ai/search/search-settings.test.js
backend/src/modules/ai/search/searxng-client.js
backend/src/modules/ai/search/searxng-client.test.js
backend/src/modules/ai/search/ssrf-guard.js
backend/src/modules/ai/search/ssrf-guard.test.js
backend/src/modules/settings/defaults.js
deploy/searxng/settings.yml
docker-compose.yml
docs/configuration.md
docs/operations.md
frontend/src/admin/settings/SiteSettingsTab.tsx
frontend/src/admin/settings/WebSearchSettingsCard.test.tsx
frontend/src/admin/settings/WebSearchSettingsCard.tsx
scripts/search-prototype/.gitignore
scripts/search-prototype/docker-compose.yml
scripts/search-prototype/eval.cjs
scripts/search-prototype/questions.fa.json
scripts/search-prototype/searxng/settings.yml
```

Prototype scripts were transferred as committed but were not executed in Step B. No out directory, SupportCenter changes, .release-stage files, or local secrets/data were uploaded.

Private on-server operational evidence:
`/root/danoa/search-step-b.eJg2r25n/report.json`

Remaining action: the owner selects the intended SearXNG provider in admin settings and performs the real user-flow checks. No automatic provider switch is scheduled.
