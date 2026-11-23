# گزارش مقایسه لوکال و VPS دانوا

زمان snapshot: ۱۴ آبان ۱۴۰۵، ۱۹:۳۱:۱۷ (تهران). فقط خواندنی؛ بدون deploy، restart، migration، تنظیم provider یا تغییر DB/فایل production.

## نتیجه مهم

لوکال روی `main` با commit `29bf72ad2ec0a61c6e27c223b406fdf37e9a9343` است. نسخه اجراشده production دارای revision `03421a8187f88615d3ffd318fb098f61ec0e97c3` و image `sha256:6ad0682fad197ea306e4b0bf8d712ba900b85570478ca4bb534ed64243c967d1` است.

`git merge-base` دقیقاً HEAD لوکال را برگرداند؛ `git rev-list --left-right --count HEAD...03421a8` برابر `0 18` بود. یعنی main جد مشترک و **۱۸ commit عقب‌تر** است، نه نسخه جدیدترِ کامل production. هر ۷۴ فایل متفاوت موجود در VPS نیز با محتوای commit تولیدی 03421a8 تطبیق داده شد.

کپی کامل main اشتباه است: SearXNG و کلاینت/برنامه‌ریز آن، مسیر جستجوی عمیق UI، metering و token settlement، واحد/قیمت‌گذاری نوآ و قسمت‌هایی از پنل ادمین به نسخه قدیمی برمی‌گردند. این‌ها تغییرات جدید کاری شما نیستند؛ آثار مبنای قدیمی‌اند.

## شمارش خام مقایسه

| مورد | تعداد |
|---|---:|
| فایل لوکال بررسی‌شده | 908 |
| یکسان با VPS | 687 |
| موجود در دو طرف اما متفاوت | 74 |
| موجود در لوکال و غایب در VPS | 147 |
| فقط موجود در VPS | 108 |
| حذف tracked در working tree لوکال | 0 |

از ۱۴۷ فایل غایب در VPS، **۱۲۶ فایل مربوط به tooling/instructions زیر .agents و .claude** هستند؛ بقیه شامل ۱۴ فایل runtime، یک migration، چهار تست قابلیت‌ها، یک تست ابزار sync و CLAUDE.md است. پس ۲۲۱ اختلاف خام به معنای ۲۲۱ فایل لازم برای deploy نیست. فایل‌های تولیدی، node_modules، media، backupها و env واقعی از manifest سورس حذف شده‌اند؛ env فقط با fingerprintهای موقت و بدون افشای مقدار مقایسه شد.

## Scope پیشنهادی امن، نیازمند تأیید

ابتدا در worktree جدا از مبنای نسخه سالم production، فقط تغییرات کاری جدید اعمال/ادغام شوند؛ main و تغییرات جاری کاربر بازنویسی نشوند. فعلاً هیچ ادغامی انجام نشده است.

### ۷ فایل موجود که باید patch جدیدشان روی نسخه production ادغام شود

```text
backend/package.json
backend/src/app.js
backend/src/modules/conversation-memory/conversation-context-builder.service.js
backend/src/modules/settings/defaults.js
backend/src/server.js
frontend/src/App.tsx
frontend/src/ChatExperience.css
```
این فایل‌ها را wholesale از main جایگزین نکنید. در package.json فقط script تست جدید اضافه شود و dependencies/test inventory موجود production حفظ شوند.

### ۱۴ فایل runtime جدید

```text
backend/src/modules/personalization/personalization.constants.js
backend/src/modules/personalization/personalization.nightly.js
backend/src/modules/personalization/personalization.repository.js
backend/src/modules/personalization/personalization.routes.js
backend/src/modules/personalization/personalization.sanitize.js
backend/src/modules/personalization/personalization.schema.js
backend/src/modules/personalization/personalization.service.js
frontend/src/components/chat/useChatScrollAnchor.ts
frontend/src/personalization/PersonalizationSettings.css
frontend/src/personalization/PersonalizationSettings.tsx
frontend/src/personalization/personalization.service.ts
frontend/src/personalization/previewSample.ts
frontend/src/profile/ProfileHub.css
frontend/src/profile/ProfileHub.tsx
```
قابلیت‌ها: تنظیم لحن/سطح پاسخ/علایق، حافظه صریح با opt-in و محدودیت سن، پروفایل تب‌بندی‌شده، و anchor/فضای انتهایی برای اسکرول چت. شخصی‌سازی در تنظیمات پیش‌فرض فعال است؛ memory و auto-update کاربر و job شبانه به‌صورت پیش‌فرض غیرفعال‌اند. job شبانه در صورت فعال‌سازی، بین ۰۳ تا ۰۶ تهران و برای کاربران مجاز opt-in، با سقف پیش‌فرض ۳۰۰ کاربر و مدل API اجرا می‌شود؛ فعال‌کردنش هزینه/حریم خصوصی مستقل دارد. در این بررسی فعال نشده است.

### یک migration جدید

```text
backend/migrations/059_personalization.sql
```
سه جدول جدید: app_user_personalization، app_user_memories، app_personalization_runs. در production فعلی هیچ‌یک وجود ندارد. فایل SQL فقط CREATE TABLE IF NOT EXISTS دارد و نوآ/کاربران موجود را reset یا تبدیل نمی‌کند؛ دو FK به app_users با ON DELETE CASCADE برای داده‌های جدید دارد. ستون app_users.user_id در VPS از نوع varchar(191) با utf8mb4_general_ci مشاهده شد. اجرای واقعی DDL/FK روی DB ایزوله هنوز تست نشده است.

Schema helper همان جدول‌ها را به‌صورت lazy هم ایجاد می‌کند؛ در deploy مصوب باید migration قبل از پذیرش ترافیک قابلیت، کنترل‌شده و پس از backup اجرا/verify شود؛ به DDL در اولین GET تکیه نکنید. اسکریپت عمومی deploy.sh نباید اجرا شود.

### چهار تست قابلیت‌ها

```text
backend/src/modules/personalization/personalization.test.js
frontend/src/components/chat/useChatScrollAnchor.test.ts
frontend/src/personalization/PersonalizationSettings.test.tsx
frontend/src/profile/ProfileHub.test.tsx
```
### هفت فایل دستورالعمل/ابزار، جدا از runtime اپ

```text
AGENTS.md
CLAUDE.md
.agents/skills/danoa-deploy/SKILL.md
.claude/skills/danoa-deploy/SKILL.md
docs/operations.md
scripts/sync-agent-skills.cjs
scripts/sync-agent-skills.test.cjs
```
این بخش تنها skill دیپلوی و ارجاع‌های مشترک لازم را منتقل می‌کند؛ انتقال ۱۲۶ فایل agent tooling/launch محلی برای اجرای اپ لازم نیست.

**جمع scope پیشنهادی: ۲۱ فایل runtime (۷ ادغامی + ۱۴ جدید)، یک migration، چهار تست و هفت فایل دستورالعمل/ابزار = ۳۳ مسیر.** فایل خروجی scope دارای hash snapshot است؛ نسخه نهایی فایل‌های ادغامی و تست نتیجه باید قبل از deploy دوباره تأیید شوند.

## مواردی که نباید از main جایگزین یا حذف شوند

- docker-compose.yml لوکال سرویس search را ندارد؛ نسخه production و override خصوصی پین‌شده باید حفظ شوند. Dockerfile یکسان است و تغییرش لازم نیست.
- backend/package.json و lockfile لوکال وابستگی‌های @mozilla/readability و jsdom را ندارند؛ production به آن‌ها نیاز دارد. lockfile production حفظ شود؛ برای ویژگی جدید dependency تازه‌ای نیاز نیست.
- ماژول‌های ai/search، web-search، usage-meter، token-usage، chat-token-estimate، conversation-history و بخش‌های token pricing/unit conversion نوآ در main نیستند. نبودشان در لوکال مجوز حذف در VPS نیست.
- فایل‌های قدیمی‌تر Noa billing/schema/repository/constants، chat persistence/controller/service، پنل قیمت‌گذاری و کنترل‌های جستجو از main نباید جایگزین نسخه جدید production شوند.
- تغییرات ظاهری/ساختار پنل و SupportCenter در مقایسه با main عمدتاً عقب‌بودن main هستند؛ نسخه‌های فعلی production حفظ شوند، مگر بازگردانی‌شان صریحاً درخواست شود.
- تمام ۱۰۸ فایل remote-only فعلاً حفظ شوند؛ این گروه شامل ماژول‌های فعال و فایل‌های legacy/backup نیز هست. حذف tracked جدید در working tree وجود ندارد.
- فایل‌های .env واقعی دو طرف یکسان نیستند. از جمله DATABASE_URL، VIANA_CLIENT_SECRET، VIANA_HTTP_TIMEOUT_MS و VIDEO_PROVIDER_DEADLINE_SECONDS تفاوت دارند؛ هیچ مقداری چاپ نشده و هیچ env محلی نباید کپی شود. بسیاری از کلیدهای production فقط در env همان محیط وجود دارند.
- ماژول‌های runtime ساخت ویدیو در backend/src/modules/video-generation و frontend/src/video-generation تفاوتی ندارند. دیتابیس، volumeها و موجودی کاربران sync/restore نمی‌شوند.

## وضعیت production

اپ و MariaDB سالم‌اند؛ restart اپ صفر است. /healthz و /api/health هر دو HTTP 200 هستند. اختلاف بین backend روی host و فایل‌های متناظر داخل image اجراشده: **صفر**؛ دو env.example به‌درستی داخل image نیستند. Git metadata روی VPS: وجود ندارد. SearXNG running است و host port ندارد؛ provider ذخیره‌شده همچنان gemini_grounding است. فضای آزاد: 20.29 GiB. این‌ها سلامت سرویس فعلی را نشان می‌دهند، نه تست قابلیت جدید یا provider خارجی.

## اعتبارسنجی واقعی این بررسی

| بررسی | نتیجه |
|---|---|
| frontend build / assets / TypeScript | موفق |
| frontend personalization/profile/scroll — سه فایل | ۱۴/۱۴ موفق |
| backend personalization | ۱۹/۱۹ موفق |
| backend auth | ۳۴/۳۴ موفق |
| backend stream در همین main | ۲۹/۲۹ موفق |
| unit tests مالی/allowance/recovery بدون DB — سه فایل | ۳۰/۳۰ موفق |
| syntax فایل‌های JS تغییر جاری و personalization | ۱۲ فایل موفق |
| diff whitespace / mirror parity | موفق؛ فقط هشدار LF/CRLF ویندوز |

تست stream فعلی main برخلاف production تست‌های web search را در inventory ندارد؛ سبزبودنش تأیید SearXNG یا نتیجه ادغام آینده نیست. DB integration، migration واقعی، full frontend suite، E2E حساب کاربری و APIهای پولی اجرا نشدند. این نتایج مربوط به snapshot فعلی main هستند؛ نسخه ادغام‌شده بعد از تأیید باید دوباره تست شود.

## ترتیب پیشنهادی پس از تأیید

1. ساخت worktree/manifest از نسخه سالم production و ادغام فقط scope جدید، بدون دست‌زدن به main کثیف.
2. تست کامل و مرتبط روی نسخه ادغام‌شده، کنترل dependencies، auth/stream/search، pricing و migration در DB ایزوله.
3. گرفتن lock و backup تازه source/config، DB و media، کنترل SHA-256/gzip و recovery gate؛ حفظ image قبلی برای rollback.
4. انتقال فقط manifest تأییدشده؛ اجرای فقط migration 059 کنترل‌شده؛ rebuild/recreate فقط app با project/mount/env و SearXNG فعلی حفظ‌شده.
5. health/readiness/log و smoke مجاز بدون generation/SMS/API پولی؛ توقف و rollback سازگار در gate ناموفق، بدون restore/reset دیتابیس واقعی.

وضعیت: **آمادهٔ گزارش و تأیید scope؛ آمادهٔ deploy مستقیم از main نیست.**

## فهرست کامل اختلاف‌های موجود

### فایل‌های موجود اما متفاوت (۷۴)

```text
AGENTS.md
backend/.env.example
backend/package-lock.json
backend/package.json
backend/src/app.js
backend/src/modules/admin/monitoring/service.js
backend/src/modules/admin/monitoring/service.test.js
backend/src/modules/ai/ai.controller.js
backend/src/modules/ai/ai.routes.js
backend/src/modules/ai/ai.service.js
backend/src/modules/ai/provider-stream.js
backend/src/modules/ai/provider-stream.test.js
backend/src/modules/conversation-memory/conversation-context-builder.service.js
backend/src/modules/conversation-memory/conversation-memory-writer.service.js
backend/src/modules/conversation-memory/conversation-memory.service.js
backend/src/modules/conversation-memory/conversation-memory.settings.js
backend/src/modules/noa/chat-execution-recovery.service.js
backend/src/modules/noa/noa-billing.service.js
backend/src/modules/noa/noa-ledger-integrity.service.js
backend/src/modules/noa/noa.admin.routes.js
backend/src/modules/noa/noa.constants.js
backend/src/modules/noa/noa.repository.js
backend/src/modules/noa/noa.schema.js
backend/src/modules/noa/tests/chat-execution-recovery.test.js
backend/src/modules/noa/tests/noa-core.test.js
backend/src/modules/noa/tests/noa-daily-free.integration.test.js
backend/src/modules/noa/tests/noa-daily-free.test.js
backend/src/modules/settings/defaults.js
backend/src/repositories/ChatMessageRepository.js
backend/src/repositories/ConversationRepository.js
backend/src/repositories/DatabaseClient.js
backend/src/server.js
docker-compose.yml
docs/configuration.md
docs/operations.md
frontend/src/AdminLogin.tsx
frontend/src/AdminPanel.test.tsx
frontend/src/AdminPanel.tsx
frontend/src/App.tsx
frontend/src/ChatExperience.css
frontend/src/ChatWorkspace.css
frontend/src/admin/admin.types.ts
frontend/src/admin/broadcast-messages/BroadcastMessages.css
frontend/src/admin/broadcast-messages/BroadcastMessagesTab.tsx
frontend/src/admin/config/ConfigTab.tsx
frontend/src/admin/dashboard/DashboardTab.css
frontend/src/admin/dashboard/DashboardTab.tsx
frontend/src/admin/moderation/ModerationTab.tsx
frontend/src/admin/noa/NoaFinanceAdmin.css
frontend/src/admin/noa/NoaFinanceAdmin.tsx
frontend/src/admin/settings/SiteSettingsTab.tsx
frontend/src/admin/support/SupportTab.tsx
frontend/src/admin/video-generations/VideoGenerationsAdmin.css
frontend/src/admin/video-generations/VideoGenerationsAdmin.tsx
frontend/src/components/InsufficientBalanceDialog.tsx
frontend/src/components/InsufficientBalanceNotice.tsx
frontend/src/components/chat/ChatInputBar.tsx
frontend/src/components/chat/ChatMessageItem.tsx
frontend/src/components/chat/ChatSuggestions.tsx
frontend/src/components/chat/ChatWelcome.tsx
frontend/src/noa/NoaFinanceAdmin.manual.test.tsx
frontend/src/noa/NoaWalletPanel.css
frontend/src/noa/NoaWalletPanel.test.tsx
frontend/src/noa/NoaWalletPanel.tsx
frontend/src/noa/noa.service.ts
frontend/src/noa/noa.types.ts
frontend/src/styles.css
frontend/src/support/SupportCenter.css
frontend/src/support/SupportCenter.test.tsx
frontend/src/support/SupportCenter.tsx
frontend/src/types.ts
frontend/src/types/chat.types.ts
frontend/src/utils/chatMessages.ts
scripts/sync-agent-skills.cjs
```
### فایل‌های لوکال غایب در VPS (۱۴۷)

```text
.agents/skills/banner-design/SKILL.md
.agents/skills/banner-design/references/banner-sizes-and-styles.md
.agents/skills/brand/SKILL.md
.agents/skills/brand/references/approval-checklist.md
.agents/skills/brand/references/asset-organization.md
.agents/skills/brand/references/brand-guideline-template.md
.agents/skills/brand/references/color-palette-management.md
.agents/skills/brand/references/consistency-checklist.md
.agents/skills/brand/references/logo-usage-rules.md
.agents/skills/brand/references/messaging-framework.md
.agents/skills/brand/references/typography-specifications.md
.agents/skills/brand/references/update.md
.agents/skills/brand/references/visual-identity.md
.agents/skills/brand/references/voice-framework.md
.agents/skills/brand/scripts/extract-colors.cjs
.agents/skills/brand/scripts/inject-brand-context.cjs
.agents/skills/brand/scripts/sync-brand-to-tokens.cjs
.agents/skills/brand/scripts/tests/test_sync_brand_to_tokens.py
.agents/skills/brand/scripts/validate-asset.cjs
.agents/skills/brand/templates/brand-guidelines-starter.md
.agents/skills/danoa-deploy/SKILL.md
.agents/skills/design-system/SKILL.md
.agents/skills/design-system/references/component-specs.md
.agents/skills/design-system/references/component-tokens.md
.agents/skills/design-system/references/primitive-tokens.md
.agents/skills/design-system/references/semantic-tokens.md
.agents/skills/design-system/references/states-and-variants.md
.agents/skills/design-system/references/tailwind-integration.md
.agents/skills/design-system/references/token-architecture.md
.agents/skills/design-system/scripts/embed-tokens.cjs
.agents/skills/design-system/scripts/fetch-background.py
.agents/skills/design-system/scripts/generate-slide.py
.agents/skills/design-system/scripts/generate-tokens.cjs
.agents/skills/design-system/scripts/html-token-validator.py
.agents/skills/design-system/scripts/search-slides.py
.agents/skills/design-system/scripts/slide-token-validator.py
.agents/skills/design-system/scripts/slide_search_core.py
.agents/skills/design-system/scripts/tests/test_validate_tokens.py
.agents/skills/design-system/scripts/validate-tokens.cjs
.agents/skills/design-system/templates/design-tokens-starter.json
.agents/skills/design/SKILL.md
.agents/skills/design/references/banner-sizes-and-styles.md
.agents/skills/design/references/cip-deliverable-guide.md
.agents/skills/design/references/cip-design.md
.agents/skills/design/references/cip-prompt-engineering.md
.agents/skills/design/references/cip-style-guide.md
.agents/skills/design/references/design-routing.md
.agents/skills/design/references/icon-design.md
.agents/skills/design/references/logo-color-psychology.md
.agents/skills/design/references/logo-design.md
.agents/skills/design/references/logo-prompt-engineering.md
.agents/skills/design/references/logo-style-guide.md
.agents/skills/design/references/slides-copywriting-formulas.md
.agents/skills/design/references/slides-create.md
.agents/skills/design/references/slides-html-template.md
.agents/skills/design/references/slides-layout-patterns.md
.agents/skills/design/references/slides-strategies.md
.agents/skills/design/references/slides.md
.agents/skills/design/references/social-photos-design.md
.agents/skills/design/scripts/cip/core.py
.agents/skills/design/scripts/cip/generate.py
.agents/skills/design/scripts/cip/render-html.py
.agents/skills/design/scripts/cip/search.py
.agents/skills/design/scripts/icon/generate.py
.agents/skills/design/scripts/logo/core.py
.agents/skills/design/scripts/logo/generate.py
.agents/skills/design/scripts/logo/search.py
.agents/skills/slides/SKILL.md
.agents/skills/slides/references/copywriting-formulas.md
.agents/skills/slides/references/create.md
.agents/skills/slides/references/html-template.md
.agents/skills/slides/references/layout-patterns.md
.agents/skills/slides/references/slide-strategies.md
.agents/skills/ui-styling/LICENSE.txt
.agents/skills/ui-styling/SKILL.md
.agents/skills/ui-styling/references/canvas-design-system.md
.agents/skills/ui-styling/references/shadcn-accessibility.md
.agents/skills/ui-styling/references/shadcn-components.md
.agents/skills/ui-styling/references/shadcn-theming.md
.agents/skills/ui-styling/references/tailwind-customization.md
.agents/skills/ui-styling/references/tailwind-responsive.md
.agents/skills/ui-styling/references/tailwind-utilities.md
.agents/skills/ui-styling/scripts/requirements.txt
.agents/skills/ui-styling/scripts/shadcn_add.py
.agents/skills/ui-styling/scripts/tailwind_config_gen.py
.agents/skills/ui-styling/scripts/tests/coverage-ui.json
.agents/skills/ui-styling/scripts/tests/requirements.txt
.agents/skills/ui-styling/scripts/tests/test_shadcn_add.py
.agents/skills/ui-styling/scripts/tests/test_tailwind_config_gen.py
.agents/skills/ui-ux-pro-max/SKILL.md
.agents/skills/ui-ux-pro-max/scripts/__pycache__/core.cpython-311.pyc
.agents/skills/ui-ux-pro-max/scripts/__pycache__/core.cpython-313.pyc
.agents/skills/ui-ux-pro-max/scripts/__pycache__/design_system.cpython-311.pyc
.agents/skills/ui-ux-pro-max/scripts/__pycache__/design_system.cpython-313.pyc
.agents/skills/ui-ux-pro-max/scripts/__pycache__/reasoning_contract.cpython-311.pyc
.agents/skills/ui-ux-pro-max/scripts/__pycache__/reasoning_contract.cpython-313.pyc
.agents/skills/ui-ux-pro-max/scripts/core.py
.agents/skills/ui-ux-pro-max/scripts/design_system.py
.agents/skills/ui-ux-pro-max/scripts/reasoning_contract.py
.agents/skills/ui-ux-pro-max/scripts/search.py
.agents/skills/ui-ux-pro-max/scripts/tests/fixtures/catalogs/google-api.json
.agents/skills/ui-ux-pro-max/scripts/tests/fixtures/catalogs/google-catalog.json
.agents/skills/ui-ux-pro-max/scripts/tests/fixtures/catalogs/google-existing.csv
.agents/skills/ui-ux-pro-max/scripts/tests/fixtures/catalogs/google-metadata.json
.agents/skills/ui-ux-pro-max/scripts/tests/fixtures/catalogs/google-overrides.json
.agents/skills/ui-ux-pro-max/scripts/tests/fixtures/catalogs/icons-curated.csv
.agents/skills/ui-ux-pro-max/scripts/tests/fixtures/catalogs/phosphor-core.json
.agents/skills/ui-ux-pro-max/scripts/tests/fixtures/catalogs/phosphor-package.json
.agents/skills/ui-ux-pro-max/scripts/tests/fixtures/catalogs/phosphor-react-exports.json
.agents/skills/ui-ux-pro-max/scripts/tests/fixtures/catalogs/phosphor-react-package.json
.agents/skills/ui-ux-pro-max/scripts/tests/fixtures/relevance-baseline.json
.agents/skills/ui-ux-pro-max/scripts/tests/fixtures/relevance-cases.json
.agents/skills/ui-ux-pro-max/scripts/tests/fixtures/relevance-thresholds.json
.agents/skills/ui-ux-pro-max/scripts/tests/test_catalog_refresh.py
.agents/skills/ui-ux-pro-max/scripts/tests/test_core.py
.agents/skills/ui-ux-pro-max/scripts/tests/test_core_data_quality.py
.agents/skills/ui-ux-pro-max/scripts/tests/test_data_contracts.py
.agents/skills/ui-ux-pro-max/scripts/tests/test_design_system_mode.py
.agents/skills/ui-ux-pro-max/scripts/tests/test_native_desktop_stack_freshness.py
.agents/skills/ui-ux-pro-max/scripts/tests/test_relevance_evaluator.py
.agents/skills/ui-ux-pro-max/scripts/tests/test_style_taxonomy.py
.agents/skills/ui-ux-pro-max/scripts/tests/test_text_layout_resilience.py
.agents/skills/ui-ux-pro-max/scripts/tests/test_web_stack_freshness.py
.agents/skills/ui-ux-pro-max/scripts/validate_data.py
.claude/launch.json
.claude/skills/danoa-deploy/SKILL.md
CLAUDE.md
backend/migrations/059_personalization.sql
backend/src/modules/personalization/personalization.constants.js
backend/src/modules/personalization/personalization.nightly.js
backend/src/modules/personalization/personalization.repository.js
backend/src/modules/personalization/personalization.routes.js
backend/src/modules/personalization/personalization.sanitize.js
backend/src/modules/personalization/personalization.schema.js
backend/src/modules/personalization/personalization.service.js
backend/src/modules/personalization/personalization.test.js
frontend/src/components/chat/useChatScrollAnchor.test.ts
frontend/src/components/chat/useChatScrollAnchor.ts
frontend/src/personalization/PersonalizationSettings.css
frontend/src/personalization/PersonalizationSettings.test.tsx
frontend/src/personalization/PersonalizationSettings.tsx
frontend/src/personalization/personalization.service.ts
frontend/src/personalization/previewSample.ts
frontend/src/profile/ProfileHub.css
frontend/src/profile/ProfileHub.test.tsx
frontend/src/profile/ProfileHub.tsx
scripts/sync-agent-skills.test.cjs
```
### فایل‌های فقط موجود در VPS (۱۰۸) — بدون پیشنهاد حذف

```text
backend/migrations/059_noa_cost_based_pricing.sql
backend/scripts/convert-noa-unit.js
backend/scripts/noa-reset-production-run.sh
backend/scripts/reconcile-historical-noa-reset.js
backend/src/modules/ai/ai.service.history.test.js
backend/src/modules/ai/ai.service.retrieval.test.js
backend/src/modules/ai/ai.service.web-search.test.js
backend/src/modules/ai/ai.token-billing.test.js
backend/src/modules/ai/ai.web-search.test.js
backend/src/modules/ai/chat-token-estimate.js
backend/src/modules/ai/chat-token-estimate.test.js
backend/src/modules/ai/conversation-history.js
backend/src/modules/ai/conversation-history.test.js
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
backend/src/modules/ai/token-usage.js
backend/src/modules/ai/token-usage.test.js
backend/src/modules/ai/usage-meter.js
backend/src/modules/ai/usage-meter.test.js
backend/src/modules/ai/web-search.js
backend/src/modules/ai/web-search.test.js
backend/src/modules/auth/routes.js
backend/src/modules/auth/service.js
backend/src/modules/conversation-memory/conversation-history-context.test.js
backend/src/modules/conversation-memory/conversation-memory-writer.batch.test.js
backend/src/modules/exchange-rate/arzdigital.source.js
backend/src/modules/exchange-rate/arzdigital.source.test.js
backend/src/modules/noa/noa-pricing.repository.js
backend/src/modules/noa/noa-pricing.schema.js
backend/src/modules/noa/noa-pricing.service.js
backend/src/modules/noa/noa-unit-conversion.js
backend/src/modules/noa/tests/noa-cost-pricing-admin.test.js
backend/src/modules/noa/tests/noa-historical-reset-reconciliation.test.js
backend/src/modules/noa/tests/noa-ledger-token-settlement.test.js
backend/src/modules/noa/tests/noa-token-billing.integration.test.js
backend/src/modules/noa/tests/noa-unit-conversion.integration.test.js
backend/src/modules/noa/tests/token-pricing.test.js
backend/src/modules/noa/tests/web-search-billing.test.js
backend/src/modules/noa/tests/web-search-finance-settlement.test.js
backend/src/modules/noa/token-pricing.js
backend/src/modules/video-generation/worker/video-job-processing.service.js.codex-backup-20260810
backend/src/modules/video-generation/worker/video-job-processing.service.js.codex-backup-20260810-timeout
backend/src/modules/video-generation/worker/video-worker.config.js.codex-backup-20260810-production-timeout
backend/src/modules/video-generation/worker/video-worker.config.js.codex-backup-20260810-timeout
backend/src/modules/video-generation/worker/video-worker.repository.js.codex-backup-20260810
backend/src/modules/video-generation/worker/video-worker.repository.js.codex-backup-20260810-timeout
backend/src/repositories/AnalyticsRepository.js.before-dashboard-chat-metrics-20260713
backend/src/repositories/GuestRepository.js
backend/src/routes/smsRoutes.js
backend/src/services/README.md
backend/src/services/SMS_README.md
backend/src/services/otp.service.js
backend/src/services/otp.service.ts
backend/src/services/sms.service.js
backend/src/services/sms.service.ts
backend/src/services/smsService.js
backend/src/services/testSMS.js
deploy/searxng/settings.yml
docs/ai-workflow.md
docs/chat-context.md
docs/noa-cost-pricing.md
frontend/src/ChatStudioSwitcher.css
frontend/src/ChatStudioSwitcher.tsx
frontend/src/admin/admin-shell.css
frontend/src/admin/noa/NoaCostPricingAdmin.tsx
frontend/src/admin/noa/NoaFinanceAdmin.css.codex-backup-20260810
frontend/src/admin/noa/NoaFinanceAdmin.css.codex-backup-20260810-visible-panel
frontend/src/admin/noa/NoaFinanceAdmin.css.codex-receipt-viewer-backup
frontend/src/admin/noa/NoaFinanceAdmin.tsx.codex-backup-20260810-visible-panel
frontend/src/admin/noa/NoaFinanceAdmin.tsx.codex-receipt-viewer-backup
frontend/src/admin/noa/noaViews.tsx
frontend/src/admin/settings/WebSearchSettingsCard.test.tsx
frontend/src/admin/settings/WebSearchSettingsCard.tsx
frontend/src/admin/ui/SectionBoundary.tsx
frontend/src/admin/ui/SubTabs.tsx
frontend/src/admin/ui/ViewOnly.tsx
frontend/src/admin/ui/adminRoute.ts
frontend/src/admin/ui/adminUi.test.tsx
frontend/src/admin/ui/useForcedDarkMode.ts
frontend/src/components/chat/ChatHeader.test.tsx
frontend/src/components/chat/ChatHeader.tsx
frontend/src/components/chat/WebSearch.css
frontend/src/components/chat/WebSearch.test.tsx
frontend/src/components/chat/WebSearchControl.tsx
frontend/src/components/chat/WebSearchSources.tsx
frontend/src/design-system/components/Dialog.tsx.codex-backup-20260810-visible-panel
frontend/src/image.png
frontend/src/noa/NoaCostPricingAdmin.test.tsx
frontend/src/services/useWebSearch.test.tsx
frontend/src/services/useWebSearch.ts
frontend/src/services/webSearch.ts
frontend/src/utils/chatMessages.websearch.test.ts
scripts/search-prototype/.gitignore
scripts/search-prototype/docker-compose.yml
scripts/search-prototype/eval.cjs
scripts/search-prototype/questions.fa.json
scripts/search-prototype/searxng/settings.yml
```
