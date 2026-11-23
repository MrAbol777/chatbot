# گزارش دیپلوی شخصی‌سازی دانوا

- وضعیت: `deployed` — ۶ نوامبر ۲۰۲۶، ساعت ۰۱:۵۶:۲۸ تهران (۵ نوامبر ۲۲:۲۶:۲۸ UTC).
- روش: ساخت ایمیج از کپی خصوصی سورس VPS و اعمال فقط ۳۳ مسیر تأییدشده. بدون commit، push یا حذف فایل موجود.
- مبنای ایمیج: `03421a8187f88615d3ffd318fb098f61ec0e97c3` + manifest با SHA-256 `dee6b86b884c188b7390471028427e6bb13e4bede5e98545e288abe19a502f2f`.
- ایمیج فعال: `sha256:2c950f9d0741cf3481637f09edcad3d774978fc3f1c9421e134b2572774b4e8b`.
- ایمیج بازگشت: `danoa-personalization-previous:20261105t222051z`، شناسهٔ `sha256:6ad0682fad197ea306e4b0bf8d712ba900b85570478ca4bb534ed64243c967d1`.
- گزارش ماشینی روی VPS: `/root/danoa/personalization-release.YX1FwHsj/report.json`. Compose همین مرحله از فایل قبلی و override خصوصی `/root/danoa/personalization-release.YX1FwHsj/app-image.json` استفاده کرد.

## بکاپ و بازیابی

مسیر: `/root/danoa/production-backups/pre-personalization-20261105T222051Z`. همهٔ فایل‌های زیر با `gzip -t` و `sha256sum -c` بررسی شدند.

| فایل | SHA-256 |
|---|---|
| `source.tar.gz` | `f7dc1f18b6095f8ff89ce24a3506b4e8d6148470faeec0508888bcb057e6ff52` |
| `mysql.preparation.sql.gz` | `bbd34e525b83073a4fdf41c2f23bcb787caed9c09fb2100139ac38d16c26a8a8` |
| `mysql.sql.gz` | `c08bc962c37d2c6ddabe20df60ad859837085d5271237a236734bada32d4eaf8` |
| `media.tar.gz` | `b705921c6040d450351f6aecc011e8962e3e0c6929ac150e1e1d400aefb79081` |

در MariaDB جدا و بدون شبکه، ۸۱ جدول برگشتند؛ تعداد کاربران، گفتگوها، کیف‌پول‌ها، تراکنش‌ها و رزروها با نقطهٔ بکاپ مطابق بود. حسابرسی دفترکل نوآ پاس شد. ۲٬۹۴۹ فایل رسانه‌ای در مسیر جدا بازیابی شدند. فایل `059_personalization.sql` در DB آزمایشی دو بار اجرا شد؛ هر بار سه جدول و دو FK موجود بود و تعداد رکوردهای بررسی‌شده ثابت ماند. فقط همین فایل در پروداکشن اجرا و نتیجهٔ ۳ جدول و ۲ FK تأیید شد. فایل شمارهٔ ۰۵۹ قیمت‌گذاری نوآ اجرا نشد.

## تست و وضعیت اجرا

- بک‌اند: ۲۰ تست شخصی‌سازی (شامل CSRF)، ۳۴ احراز هویت، ۱۱۲ چت/استریم، ۳۵ مدیریت، ۱۹ امنیت ویدیو و ۱۹ تست منتخب مالی پاس شدند.
- فرانت‌اند: TypeScript و بیلد محلی و Docker پاس شدند؛ ۳۴۰ تست پاس و ۲ تست از پیش خراب بودند. هر دو تست `AnimationMakerPage.test.tsx` در نسخهٔ بدون این تغییرها نیز دقیقاً به‌خاطر پیدا نکردن دکمه با نام «شروع ساخت فیلم» شکست خوردند.
- همگامی دستورالعمل‌های deploy و تست ابزار sync پاس شد.
- Docker health سالم، صفر restart و صفر علامت خطای بحرانی شناخته‌شده در پنجرهٔ بررسی startup. health، readiness ویدیو و صفحات پروفایل/استودیوی ویدیو/استوری‌برد از دامنه ۲۰۰؛ API شخصی‌سازی بدون ورود ۴۰۱ و فایل JS شخصی‌سازی ۲۰۰. هش فایل‌های runtime در کانتینر با manifest تطبیق داده شد.
- MySQL و SearXNG ری‌استارت نشدند. `.env`، شناسهٔ mountها، تنظیمات ویدیو و provider جست‌وجو (`gemini_grounding`) ثابت ماندند. پردازش شبانهٔ شخصی‌سازی با پیش‌فرض خاموش باقی ماند.
- فضای آزاد: ۲۰٫۳ → ۱۷٫۲ GiB. هیچ بکاپ یا رسانه‌ای پاک نشد.
- ورود واقعی، SMS، جریان کامل شخصی‌سازی با حساب تست و ساخت تصویر/ویدیوی پولی اجرا نشدند. چک readiness جایگزین تست تولید واقعی نیست.

## ۳۳ مسیر منتقل‌شده

```text
.agents/skills/danoa-deploy/SKILL.md
.claude/skills/danoa-deploy/SKILL.md
AGENTS.md
CLAUDE.md
backend/migrations/059_personalization.sql
backend/package.json
backend/src/app.js
backend/src/modules/conversation-memory/conversation-context-builder.service.js
backend/src/modules/personalization/personalization.constants.js
backend/src/modules/personalization/personalization.nightly.js
backend/src/modules/personalization/personalization.repository.js
backend/src/modules/personalization/personalization.routes.js
backend/src/modules/personalization/personalization.sanitize.js
backend/src/modules/personalization/personalization.schema.js
backend/src/modules/personalization/personalization.service.js
backend/src/modules/personalization/personalization.test.js
backend/src/modules/settings/defaults.js
backend/src/server.js
docs/operations.md
frontend/src/App.tsx
frontend/src/ChatExperience.css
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
scripts/sync-agent-skills.cjs
scripts/sync-agent-skills.test.cjs
```
