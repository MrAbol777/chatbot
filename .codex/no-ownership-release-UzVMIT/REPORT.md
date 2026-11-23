# دیپلوی مستقل با حفظ داده و دسترسی قبلی — ۹ نوامبر ۲۰۲۶

**وضعیت: deployed؛ فقط زیرمجموعهٔ مستقل ۶۳ فایل. بخش مالکیت جدید منتشر نشد.**

این محدوده طبق آخرین انتخاب مالک محصول جایگزین پیشنهاد ۹۳ فایلی شد: داده و دسترسی قدیمی هر دو حفظ شوند. هیچ backfill، grant، quarantine یا migration مالکیت روی production اجرا نشد. ۳۰ مسیر وابسته به مالکیت از release کنار گذاشته شدند. تغییرات لوکال آن‌ها دست‌نخورده باقی ماند.

- پایان تأیید: `2026-11-09T14:52:28.081081+00:00` (UTC).
- مبنای Git لوکال: `afc63ead67db5b83e678795a975500dcc21f7df1`؛ release یک snapshot انتخابی/تفکیک‌شده است، نه clone کامل main.
- Manifest SHA-256: `ca97b1637469264524cfd4a11434da021a1eaf7cb440a020431a530a9e3fe94a`.
- ایمیج فعال: `sha256:03792985f2dfda9eb8e21c076aec8294e3dbbd151eefdccf79f5a7ea5cc0e9c2`.
- ایمیج rollback: `danoa-chat-previous:20261109t144715z` با شناسهٔ `sha256:2c950f9d0741cf3481637f09edcad3d774978fc3f1c9421e134b2572774b4e8b`.
- فایل‌های خصوصی Compose فعلی حفظ و فقط override ایمیج app در `/root/danoa/chat-no-ownership.Wmr3W57J/app-image.json` به آن‌ها اضافه شد.
- commit یا push انجام نشد.

## حفظ داده و دسترسی

- `ownership_tables = 0` بعد از انتشار تأیید شد. ساختار DB همان تعداد جدول پیشین را دارد؛ هیچ migrationی اجرا نشد.
- رجیستری‌های جدید، اشتراک تصویر، backfill و قرنطینه منتشر/اجرا نشدند. نه ۸۴ گفتگوی مشترک قفل شدند و نه ۳۱ تصویر مبهم سیاست دسترسی تازه گرفتند.
- `DatabaseClient`، repositoryهای قدیمی گفتگو/کاربر، service حافظه و router/store قدیمی تصاویر از نسخهٔ مشاهده‌شدهٔ production حفظ شدند؛ hash فایل‌های محافظت‌شده کنترل شد.
- فایل‌های app/AI/settings به‌صورت انتخابی تفکیک شدند: قابلیت‌های مستقل پرامپت و هویت تأییدشده باقی ماندند، ولی imports/checkهای registry/grant و تنظیم فعال‌سازی مالکیت جدید وارد release نشدند. این release به معنی تکمیل رفع تمام مسائل تاریخی مالکیت نیست.
- `.env`، همهٔ تنظیمات ذخیره‌شده، mountها، سورس مالی/ویدیو و routing/providerها ثابت ماندند. هیچ عملیات reset، تبدیل واحد، sync DB یا تغییر دستی Noa انجام نشد.
- MySQL و SearXNG ری‌استارت نشدند. app برای بکاپ هماهنگ موقتاً متوقف و سپس نسخهٔ قدیمی از سر گرفته شد؛ پس از gate، فقط app با ایمیج جدید recreate شد.
- هیچ بکاپ، رسانه یا فایل remote-only پاک نشد.

## بکاپ تازهٔ همین انتشار

`/root/danoa/production-backups/pre-chat-no-ownership-20261109T144715Z`

همهٔ فایل‌های زیر با `gzip -t` و `sha256sum -c` بررسی شدند. DB در کانتینر جدا و بدون شبکه و رسانه‌ها در مسیر جدا بازیابی شدند: 84 جدول و 2956 فایل. تعداد کاربران، گفتگوها، کیف‌پول‌ها، تراکنش‌ها و رزروها با snapshot سازگار بود؛ حسابرسی دفترکل Noa پاس شد.

| فایل | SHA-256 |
|---|---|
| `source.tar.gz` | `a61a48f069d346fa5c4c3e010697eafc1d4425dd2fda1d378c98e7956d427fa4` |
| `mysql.preparation.sql.gz` | `ecf3d47912a5756a5ea56fdccdccc8e7dd1b95b2a1ac9b56f8f8b3c95fe0b0a6` |
| `mysql.sql.gz` | `a17d689eb2ab10b14e7db5137ac62d02635eba2a4678c0075b68e6c40ebec175` |
| `media.tar.gz` | `e6cb1be0a2c2cd26a5e1828eb8ac24ac22df4817eabcab59eb9e5bcc30b0c309` |

بکاپ مرحلهٔ audit نیز در `/root/danoa/production-backups/pre-ownership-release-20261109T142845Z` محفوظ است. آن مرحله ۳ migration و منطق SQL مالکیت را فقط روی DB بازیابی‌شده آزمود؛ نتیجهٔ آن مجوز اجرا روی production نبود و پس از تغییر تصمیم مالک محصول، هیچ‌کدام روی DB واقعی اعمال نشدند.

## تغییرات مستقل منتشرشده

- اسکرول چت، jump/resume، حفظ محل مطالعه و نشانهٔ پاسخ تازه.
- اندازهٔ متن، هایلایت خواندن صوتی، ظاهر پروفایل/تم و ساده‌سازی welcome.
- کارت‌ها و پیش‌نمایش ابزارهای استودیو؛ اصلاح focus و اسکرول موبایل پشتیبانی.
- فشرده‌سازی/تبدیل تصاویر قابل decode و upload تک‌فایلی با خطاهای قابل‌فهم.
- snapshot تنظیمات هر درخواست، نسخه/متادیتای پرامپت و guard انتخابی؛ پیش‌فرض architecture/guard و optimizer قبلی حفظ شد. provider جست‌وجو تغییر نکرد.
- محافظ CSRF قبلی شخصی‌سازی حفظ شد و تست wiring/mutation به آن افزوده شد.

## شواهد تست و runtime

- `test-personalization` داخل همان ایمیج کاندید و بدون شبکه: # tests 21؛ # pass 21؛ # fail 0؛ # skipped 0
- `test-prompt` داخل همان ایمیج کاندید و بدون شبکه: # tests 181؛ # pass 181؛ # fail 0؛ # skipped 0
- `test-auth` داخل همان ایمیج کاندید و بدون شبکه: # tests 34؛ # pass 34؛ # fail 0؛ # skipped 0
- `test-stream` داخل همان ایمیج کاندید و بدون شبکه: # tests 112؛ # pass 112؛ # fail 0؛ # skipped 0
- frontend TypeScript، asset check و build در snapshot تفکیک‌شده و Docker پاس شدند.
- مجموعهٔ کامل frontend با همان سورس: ۳۶۷ پاس و دو شکست قدیمی AnimationMakerPage؛ هر دو همین‌بار روی مبنای production نیز بازتولید شدند. تست‌های منتخب جدید: ۴۶ پاس. کل مجموعه را سبز اعلام نمی‌کنیم.
- تست SQL مالکیت روی MariaDB جدا: رقابت claim، opt-in legacy، quarantine، grant/revoke و tombstone پاس شدند؛ fixtureها جمع شدند و تعداد رکوردهای Noa ثابت ماند. این ویژگی‌ها روی production منتشر نشدند.
- hash فایل‌های backend داخل کانتینر با manifest و فایل‌های host با scope تطبیق داده شد.
- restart اپ: 0؛ علامت خطای بحرانی شناخته‌شده در پنجرهٔ startup: 0. readiness بدون شبکهٔ ویدیو پاس شد.
- فایل رابط جدید `App-CLnl2v79.js` از دامنه با HTTP 200 دریافت شد.

| مسیر | HTTP |
|---|---|
| `/healthz` | 200 |
| `/api/health` | 200 |
| `/profile` | 200 |
| `/studio` | 200 |
| `/studio/video` | 200 |
| `/studio/storyboard` | 200 |
| `/api/health/video-generation` | 200 |
| `/api/personalization` | 401 |
| `/api/uploads/images/11111111-1111-4111-8111-111111111111` | 401 |

HTTP صفحات SPA و وجود bundle جایگزین journey با حساب واقعی نیست. ورود واقعی، SMS، تست پولی مدل/تصویر/ویدیو، تست دستگاه واقعی و تغییر دادهٔ کاربر برای smoke انجام نشدند.

فضای آزاد همین مرحله: 13.31 → 10.21 GiB؛ افت به‌خاطر بکاپ/restore و ایمیج‌های نگهداری‌شده است.

## ۶۳ مسیر منتقل‌شده

```text
AGENTS.md
backend/package.json
backend/src/app.js
backend/src/modules/ai/ai.controller.js
backend/src/modules/ai/ai.controller.optimizer-gate.test.js
backend/src/modules/ai/ai.persistence-fence.test.js
backend/src/modules/ai/ai.service.history.test.js
backend/src/modules/ai/ai.service.js
backend/src/modules/ai/ai.service.prompt-baseline.test.js
backend/src/modules/ai/ai.service.prompt-logging.test.js
backend/src/modules/ai/ai.service.retrieval.test.js
backend/src/modules/ai/ai.service.web-search.test.js
backend/src/modules/ai/ai.settings-snapshot.test.js
backend/src/modules/ai/ai.vision-pipeline.test.js
backend/src/modules/conversation-memory/conversation-context-builder.service.js
backend/src/modules/conversation-memory/conversation-document-leak-guard.fixtures.js
backend/src/modules/conversation-memory/conversation-document-leak-guard.js
backend/src/modules/conversation-memory/conversation-document-leak-guard.test.js
backend/src/modules/personalization/personalization.test.js
backend/src/modules/prompting/prompt-flags.js
backend/src/modules/prompting/prompt-flags.test.js
backend/src/modules/prompting/prompt-version.js
backend/src/modules/prompting/prompt-version.test.js
backend/src/modules/prompting/provider-identity.js
backend/src/modules/prompting/provider-identity.test.js
backend/src/modules/settings/defaults.js
backend/src/server.js
docs/operations.md
frontend/src/App.tsx
frontend/src/ChatExperience.css
frontend/src/ChatShell.css
frontend/src/ChatWorkspace.css
frontend/src/PageExperience.css
frontend/src/ProfessionalExperience.css
frontend/src/components/Icon.tsx
frontend/src/components/ProfileForm.tsx
frontend/src/components/chat/ChatInputBar.tsx
frontend/src/components/chat/ChatMessageItem.tsx
frontend/src/components/chat/ChatScrollControls.css
frontend/src/components/chat/ChatWelcome.test.tsx
frontend/src/components/chat/ChatWelcome.tsx
frontend/src/components/chat/speechHighlight.test.ts
frontend/src/components/chat/speechHighlight.ts
frontend/src/components/chat/useChatScrollAnchor.behavior.test.tsx
frontend/src/components/chat/useChatScrollAnchor.test.ts
frontend/src/components/chat/useChatScrollAnchor.ts
frontend/src/services/chatImageUpload.test.ts
frontend/src/services/chatImageUpload.ts
frontend/src/studio/StudioPage.css
frontend/src/studio/StudioPage.tsx
frontend/src/studio/StudioToolCard.tsx
frontend/src/studio/StudioToolPreview.tsx
frontend/src/studio/studio.types.ts
frontend/src/styles.css
frontend/src/support/SupportCenter.css
frontend/src/support/SupportCenter.test.tsx
frontend/src/support/SupportCenter.tsx
frontend/src/theme/colorMode.css
frontend/src/theme/textSize.css
frontend/src/theme/textSize.test.ts
frontend/src/theme/textSize.ts
frontend/src/utils/prepareImageForUpload.test.ts
frontend/src/utils/prepareImageForUpload.ts
```

## ۳۰ مسیر مالکیت/وابستهٔ منتشرنشده

```text
backend/migrations/060_app_conversations_conversation_id_index.sql
backend/migrations/061_uploaded_images_and_grants.sql
backend/migrations/062_conversation_owners.sql
backend/schema.mysql.sql
backend/scripts/audit-historical-ownership.js
backend/scripts/ownership/README.md
backend/scripts/ownership/backfill-conversation-owners.sql
backend/src/modules/ai/ai.identity-isolation.test.js
backend/src/modules/conversation-memory/conversation-memory.service.js
backend/src/modules/conversations/conversation-access.js
backend/src/modules/conversations/service.js
backend/src/modules/image-understanding/image-understanding.controller.js
backend/src/modules/image-understanding/image-understanding.service.js
backend/src/modules/ownership/historical-ownership-audit.js
backend/src/modules/ownership/historical-ownership-audit.test.js
backend/src/modules/uploads/image-authorization.service.js
backend/src/modules/uploads/image-ownership.test.js
backend/src/modules/uploads/image-sharing.routes.js
backend/src/modules/uploads/uploaded-image-store.js
backend/src/modules/uploads/uploads.routes.js
backend/src/modules/uploads/uploads.routes.test.js
backend/src/repositories/ConversationOwnership.test.js
backend/src/repositories/ConversationOwnershipRepository.js
backend/src/repositories/ConversationRepository.js
backend/src/repositories/DatabaseClient.js
backend/src/repositories/ImageOwnershipRepository.js
backend/src/repositories/UserRepository.js
backend/src/repositories/index.js
backend/src/testing/fake-db.js
docs/image-sharing-api.md
```

## فایل‌های انتخابی/تفکیک‌شده

به‌جای overwrite کامل فایل‌های مشترک، بخش مستقل آن‌ها روی baseline production اعمال شد. فایل‌های runtime متعلق به کاربر در main پاک یا به نسخهٔ قدیمی برگردانده نشدند.

- `backend/src/app.js`
- `backend/src/modules/ai/ai.service.js`
- `backend/src/modules/ai/ai.controller.js`
- `backend/src/modules/settings/defaults.js`
- `backend/package.json`
