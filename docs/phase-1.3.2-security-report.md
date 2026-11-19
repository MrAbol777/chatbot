# گزارش امنیت و قابلیت بررسی Phase 1.3.2

نتیجه: **READY FOR INDEPENDENT REVIEW — NOT READY FOR DEPLOYMENT**.

این گزارش دربارهٔ تغییرات محلی همین مرحله است. Production، VPS، دادهٔ واقعی کاربران، migration و backfill لمس نشده‌اند. هیچ commit، push، reset یا stash انجام نشده است. Precise Guard، Prompt Composer و Providerها فعال یا تغییر داده نشده‌اند.

برچسب‌ها: `VERIFIED FROM CODE` مشاهدهٔ مستقیم کد است؛ `TESTED OFFLINE` اجرای واقعی تست محلی با دادهٔ ساختگی است. تمام تضمین‌های موتور SQL و وضعیت مقصد به‌ترتیب `NOT VERIFIED ON REAL DATABASE` و `NOT VERIFIED IN PRODUCTION` هستند.

## A. مشکلات بازتولیدشده پیش از اصلاح

`TESTED OFFLINE`: پیش از تغییر پیاده‌سازی، ۱۴ تست رگرسیون تازه نوشته و اجرا شد؛ هر ۱۴ شکست خوردند. آن‌ها تصاحب UUID دارای primary/backup یتیم، UUID دارای فقط app_chat_turns پس از حذف حساب، fallback تک‌دارنده، replay استریم و غیر استریم برای وضعیت‌های مسدود، cacheِ followup پس از قرنطینه و audit با رجیستری مفقود را پوشش دادند.

۳۱ probe مستقلِ مرحلهٔ قبل نیز روی snapshot آغازین اجرا و پاس شدند؛ چند probe عمداً وقوع آسیب‌پذیری را assert می‌کردند، بنابراین «پاس» آن‌ها به معنی امن‌بودن نبود. تطابق بایت‌به‌بایت پنج فایل پیاده‌سازی مرتبط با snapshot آغاز این مرحله بررسی شد. دو counterexample مربوط به Manifest، stale plan و گزارش درج اشتباه در رفتار شبیه‌سازی‌شدهٔ FOUND_ROWS را نیز بازتولید کردند.

`VERIFIED FROM CODE`: ارتقانکردن ENUM با CREATE IF NOT EXISTS و ناقص‌بودن مسیرهای rollback از کد و routeها تأیید شد؛ اجرای SQL واقعی برای بازتولید این دو ادعا انجام نشد.

شواهد ساختگی و snapshot پیش از تغییر در پوشهٔ موقت خصوصی این نشست موجود است:
`C:/Users/Abolfazl/AppData/Local/Temp/danoa-phase132-270712dbd86549b997537bdc149deb4c/`؛ از جمله `regressions-before.log`، `before-probes.log`، `final-relevant-summary.jsonl`، `verified-offline-summary.jsonl` و `differential.log`.

## B. فایل‌های دقیق این مرحله

`VERIFIED FROM CODE`: فهرست زیر نسبت به hashهای ابتدای **این مرحله** محاسبه شده است؛ تغییرات قبلی worktree به این مرحله نسبت داده نمی‌شوند. فایل حذف‌شده‌ای وجود ندارد. در Frontend فقط App.tsx برای قرارداد ساخت گفتگو تغییر کرد و یک تست جدید افزوده شد؛ ۲۸۶ فایل موجود دیگر Frontend بدون تغییر ماندند.

**ویرایش فایل‌های موجود**

- [backend/package.json](/D:/PROGEs/chatBot/backend/package.json)
- [backend/schema.mysql.sql](/D:/PROGEs/chatBot/backend/schema.mysql.sql)
- [backend/scripts/audit-historical-ownership.js](/D:/PROGEs/chatBot/backend/scripts/audit-historical-ownership.js)
- [backend/scripts/ownership/README.md](/D:/PROGEs/chatBot/backend/scripts/ownership/README.md)
- [backend/scripts/ownership/apply-ownership-manifest.js](/D:/PROGEs/chatBot/backend/scripts/ownership/apply-ownership-manifest.js)
- [backend/src/modules/ai/ai.controller.js](/D:/PROGEs/chatBot/backend/src/modules/ai/ai.controller.js)
- [backend/src/modules/ai/ai.identity-isolation.test.js](/D:/PROGEs/chatBot/backend/src/modules/ai/ai.identity-isolation.test.js)
- [backend/src/modules/ai/ai.routes.js](/D:/PROGEs/chatBot/backend/src/modules/ai/ai.routes.js)
- [backend/src/modules/ai/followup-suggestions.service.js](/D:/PROGEs/chatBot/backend/src/modules/ai/followup-suggestions.service.js)
- [backend/src/modules/ai/followup-suggestions.service.test.js](/D:/PROGEs/chatBot/backend/src/modules/ai/followup-suggestions.service.test.js)
- [backend/src/modules/conversation-memory/conversation-memory-writer.service.js](/D:/PROGEs/chatBot/backend/src/modules/conversation-memory/conversation-memory-writer.service.js)
- [backend/src/modules/conversation-memory/conversation-memory.controller.js](/D:/PROGEs/chatBot/backend/src/modules/conversation-memory/conversation-memory.controller.js)
- [backend/src/modules/conversation-memory/conversation-memory.service.js](/D:/PROGEs/chatBot/backend/src/modules/conversation-memory/conversation-memory.service.js)
- [backend/src/modules/conversations/conversation-access.js](/D:/PROGEs/chatBot/backend/src/modules/conversations/conversation-access.js)
- [backend/src/modules/conversations/service.js](/D:/PROGEs/chatBot/backend/src/modules/conversations/service.js)
- [backend/src/modules/ownership/historical-ownership-audit.js](/D:/PROGEs/chatBot/backend/src/modules/ownership/historical-ownership-audit.js)
- [backend/src/modules/ownership/historical-ownership-audit.test.js](/D:/PROGEs/chatBot/backend/src/modules/ownership/historical-ownership-audit.test.js)
- [backend/src/modules/ownership/ownership-manifest.js](/D:/PROGEs/chatBot/backend/src/modules/ownership/ownership-manifest.js)
- [backend/src/modules/ownership/ownership-manifest.test.js](/D:/PROGEs/chatBot/backend/src/modules/ownership/ownership-manifest.test.js)
- [backend/src/modules/settings/defaults.js](/D:/PROGEs/chatBot/backend/src/modules/settings/defaults.js)
- [backend/src/modules/uploads/image-ownership.test.js](/D:/PROGEs/chatBot/backend/src/modules/uploads/image-ownership.test.js)
- [backend/src/repositories/ConversationOrphanReservation.test.js](/D:/PROGEs/chatBot/backend/src/repositories/ConversationOrphanReservation.test.js)
- [backend/src/repositories/ConversationOwnership.test.js](/D:/PROGEs/chatBot/backend/src/repositories/ConversationOwnership.test.js)
- [backend/src/repositories/ConversationOwnershipRepository.js](/D:/PROGEs/chatBot/backend/src/repositories/ConversationOwnershipRepository.js)
- [backend/src/repositories/ConversationRepository.js](/D:/PROGEs/chatBot/backend/src/repositories/ConversationRepository.js)
- [backend/src/repositories/DatabaseClient.js](/D:/PROGEs/chatBot/backend/src/repositories/DatabaseClient.js)
- [backend/src/repositories/UserRepository.js](/D:/PROGEs/chatBot/backend/src/repositories/UserRepository.js)
- [backend/src/repositories/index.js](/D:/PROGEs/chatBot/backend/src/repositories/index.js)
- [backend/src/testing/fake-db.js](/D:/PROGEs/chatBot/backend/src/testing/fake-db.js)
- [docs/image-sharing-api.md](/D:/PROGEs/chatBot/docs/image-sharing-api.md)
- [docs/ownership-rollback.md](/D:/PROGEs/chatBot/docs/ownership-rollback.md)
- [frontend/src/App.tsx](/D:/PROGEs/chatBot/frontend/src/App.tsx)

**فایل‌های افزوده**

- [backend/migrations/063_uploaded_images_pending_status.sql](/D:/PROGEs/chatBot/backend/migrations/063_uploaded_images_pending_status.sql)
- [backend/migrations/064_ownership_manifest_runs.sql](/D:/PROGEs/chatBot/backend/migrations/064_ownership_manifest_runs.sql)
- [backend/scripts/ownership/disposable-target.js](/D:/PROGEs/chatBot/backend/scripts/ownership/disposable-target.js)
- [backend/scripts/ownership/integration-test.js](/D:/PROGEs/chatBot/backend/scripts/ownership/integration-test.js)
- [backend/scripts/ownership/run-offline-tests.js](/D:/PROGEs/chatBot/backend/scripts/ownership/run-offline-tests.js)
- [backend/src/modules/conversation-memory/memory-file-provenance.js](/D:/PROGEs/chatBot/backend/src/modules/conversation-memory/memory-file-provenance.js)
- [backend/src/modules/ownership/conversation-artifact-inventory.js](/D:/PROGEs/chatBot/backend/src/modules/ownership/conversation-artifact-inventory.js)
- [backend/src/modules/ownership/conversation-artifact-inventory.test.js](/D:/PROGEs/chatBot/backend/src/modules/ownership/conversation-artifact-inventory.test.js)
- [backend/src/modules/ownership/conversation-evidence.js](/D:/PROGEs/chatBot/backend/src/modules/ownership/conversation-evidence.js)
- [backend/src/modules/ownership/disposable-target.test.js](/D:/PROGEs/chatBot/backend/src/modules/ownership/disposable-target.test.js)
- [backend/src/modules/ownership/manifest-approval.js](/D:/PROGEs/chatBot/backend/src/modules/ownership/manifest-approval.js)
- [backend/src/modules/ownership/manifest-test-fixture.js](/D:/PROGEs/chatBot/backend/src/modules/ownership/manifest-test-fixture.js)
- [backend/src/modules/ownership/ownership-manifest.schema.js](/D:/PROGEs/chatBot/backend/src/modules/ownership/ownership-manifest.schema.js)
- [backend/src/modules/ownership/ownership-schema.js](/D:/PROGEs/chatBot/backend/src/modules/ownership/ownership-schema.js)
- [backend/src/modules/ownership/ownership-schema.test.js](/D:/PROGEs/chatBot/backend/src/modules/ownership/ownership-schema.test.js)
- [backend/src/modules/ownership/phase132-security.test.js](/D:/PROGEs/chatBot/backend/src/modules/ownership/phase132-security.test.js)
- [backend/src/modules/ownership/turn-routes-authorization.test.js](/D:/PROGEs/chatBot/backend/src/modules/ownership/turn-routes-authorization.test.js)
- [backend/src/modules/ownership/vision-final-authorization.test.js](/D:/PROGEs/chatBot/backend/src/modules/ownership/vision-final-authorization.test.js)
- [backend/src/testing/offline-guard.cjs](/D:/PROGEs/chatBot/backend/src/testing/offline-guard.cjs)
- [docs/ownership-integration-testing.md](/D:/PROGEs/chatBot/docs/ownership-integration-testing.md)
- [docs/phase-1.3.2-security-report.md](/D:/PROGEs/chatBot/docs/phase-1.3.2-security-report.md)
- [frontend/src/App.conversation-creation.test.tsx](/D:/PROGEs/chatBot/frontend/src/App.conversation-creation.test.tsx)


## C. اصلاح جداسازی حافظهٔ تاریخی

`VERIFIED FROM CODE / TESTED OFFLINE`: نبودن اثر در یک مجموعهٔ محدود از جدول‌ها دیگر مبنای claim نیست. UUID ناشناخته در read، chat و sync همواره رد می‌شود. endpoint موجود `POST /api/conversations` UUID تصادفی سروری را با INSERT معمولی و `claim_source=server_created` ثبت می‌کند. ثبت مالک و حذف حساب روی ردیف کاربر قفل مشترک دارند؛ حساب حذف‌شده نمی‌تواند مالک تازه ثبت کند. کلید یکتا و INSERT معمولی owner موجود یا tombstone را جایگزین نمی‌کنند.

حافظهٔ اصلی و **هر backup به‌صورت مستقل** به sidecar شامل UUID، مالک و SHA-256 دقیق محتوا نیاز دارند. سرویس فقط بایت‌های دارای binding معتبر برای مالک فعال را برمی‌گرداند؛ پس از خواندن نیز دسترسی کاربر دوباره بررسی می‌شود. شکست primary مجوز خواندن backup صرفاً بر اساس نام UUID نیست. backup قدیمیِ بی‌سند نادیده گرفته و حفظ می‌شود؛ حتی چند backup بی‌سند، slotهای نگه‌داری backup معتبر را مصرف نمی‌کنند.

ساخت اولیه با ایجاد انحصاری فایل انجام می‌شود. primary یتیم، backup یتیم، binding تنها، metadata مفقود و hash ناسازگار به overwrite یا حذف حدسی منجر نمی‌شوند. writer قبل از درخواست مدل و هنگام save دوباره دسترسی را بررسی می‌کند. rebuild ادمین نیز پیام‌ها را به صاحب فعال همان گفتگو محدود می‌کند.

آزمون‌ها شامل فایل اصلی یتیم، backup یتیم، خطای EIO، backup بین دو کاربر، turn-only، metadata مفقود، حذف مالک، شواهد متعارض، claim هم‌زمان، برخورد allocation با tombstone و ساخت مشروع گفتگو هستند. isolation در stream و non-stream و با JWT/Cookie آزموده شد.

**اثر سازگاری:** فایل حافظهٔ تاریخیِ بدون sidecar، حتی با یک رجیستری قدیمی active، خودکار قابل‌خواندن نمی‌شود. Manifestِ مالک UUID هم به‌تنهایی سند مالکیت بایت‌ها نیست. مسیر ارتقای بایت‌های تاریخی به binding معتبر باید جداگانه طراحی و بررسی شود؛ این مرحله هیچ binding حدسی برای فایل قدیمی نمی‌سازد. storage و sidecarها باید خصوصی و فقط قابل‌نوشتن توسط سرویس مورد اعتماد باشند.

## D. مجوز replay، retry، followup و cache

`VERIFIED FROM CODE / TESTED OFFLINE`: مجوز turn ذخیره‌شده هم user_id و هم conversation_id، مالک فعال و وضعیت کنونی رجیستری را بررسی می‌کند. conversationId صریح درخواست نیز باید با turn منطبق باشد. این کنترل پیش از replay، retry، claim اجرای turn و reserve نوآ انجام می‌شود. ردیفی که بین getTurn و beginTurn توسط درخواست دیگری درج شده باشد نیز دوباره بررسی می‌شود.

followup پیش از cache، پیش از فرستادن محتوا به مدل و پیش از برگرداندن نتیجه دوباره کنترل می‌شود. feedback نیز به همان کنترل متصل است. متن reply مسدود به مدل یا پاسخ نمی‌رسد؛ turn تازه یا reserve در درخواست replay غیرمجاز ایجاد نمی‌شود. retry مشروع برای صاحب فعال حفظ شده است.

علاوه بر کنترلر و سرویس واقعی، router واقعی Express با middleware احراز هویت و JWT و Cookie، مسیرهای followups و feedback را قبل و پس از قرنطینه/tombstone آزمود. پاسخ مسدود 404 است و فراخوانی مدل یا write جدید انجام نمی‌شود.

## E. مالکیت قدیمی

`VERIFIED FROM CODE / TESTED OFFLINE`: تنظیم `ownership.legacy_single_row_claim` منسوخ و از مسیر authorization جدا شد؛ مقدار true نیز مالک ایجاد نمی‌کند. گزینهٔ مدیریتی آن قابل ویرایش نیست. صاحب فعال موجود خودکار انتقال یا حذف نمی‌شود؛ UUID ثبت‌نشده تا تأیید مستقل بسته می‌ماند.

رجیستری‌های تاریخی با sourceهای `first_use` یا `legacy_single_row` در audit به‌عنوان provenance مستقلِ تأییدشده معرفی نمی‌شوند. تشخیص مشروع‌بودن تمام assignmentهای **قبلیِ** active از کد به‌تنهایی ممکن نیست؛ ممیزی و تصمیم انسانی دربارهٔ آن‌ها gate مستقل است. این مرحله دادهٔ تاریخی واقعی را بررسی یا بازنویسی نکرده است.

## F. پوشش audit

`VERIFIED FROM CODE / TESTED OFFLINE`: inventory، app_conversations، app_chat_messages، app_chat_turns، app_chat_feedback، input_optimizations، image_generations، draft operations، conversation_documents، conversation_document_updates و conversation_owners را پوشش می‌دهد. فایل اصلی، backup، sidecar یتیم و فایل موقتِ باقی‌مانده نیز گزارش می‌شوند. app_chat_attempts به turn ارجاع می‌دهد و مدرک مستقل owner نیست؛ metadataهای JSON و telemetry نیز اثبات مستقل مالکیت تلقی نمی‌شوند.

update-only، message-only و turn-only، چند صاحب متعارض، رجیستری مفقود و دایرکتوری ناخوانا صریح‌اند. تصویرهای تاریخی روی دیسک، وضعیت‌های pending و مراجع URL در conversations/messages/turns بررسی می‌شوند؛ شناسهٔ عددی قدیمی در inventory دیده می‌شود ولی خودکار به UUID تبدیل نمی‌شود.

گزارش بین verified، candidate، conflicting، missing و blocked تمایز می‌گذارد. یک app_conversations row یا صرف status=active تصویر، مالک تأییدشده نامیده نمی‌شود. پوشش ناقص با `complete=false` مشخص می‌شود؛ این مقدار گواه صحت مالکیت نیست. همهٔ queryهای audit فقط SELECT هستند؛ خروجی عمومی masked است و خروجی دارای شناسه فقط با درخواست صریح تولید می‌شود.

## G. تراکنش و ثبت نتیجهٔ Manifest

`VERIFIED FROM CODE / TESTED OFFLINE`: داشتن hash کافی نیست. approval امضاشدهٔ Ed25519 باید hash خود Manifest، hash plan شواهد، تأییدکنندهٔ مستقل، ticket، پنجرهٔ نگه‌داری و انقضای محدود را پوشش دهد. کلید عمومی معتبر باید خارج از سرویس و با ACL مستقل نصب شود. امضا صحت شواهد انسانی را جایگزین نمی‌کند.

پیش از attempt، InnoDB بودن جدول‌های درگیر بررسی می‌شود. pending در جدول audit ماندگار ثبت می‌شود. plan داخل همان اتصال و تراکنش SERIALIZABLE، با locking read، دوباره ساخته می‌شود؛ تغییر شواهد یا فایل، تأیید قبلی را باطل می‌کند. INSERT معمولی duplicate را خطا می‌داند؛ affectedRows مبنای ادعای درج نیست. assignment و outcome دقیق آن با هم commit می‌شوند. شکست audit یا شکست میانی، assignment را rollback می‌کند. اجرای مجدد همان approval committed از نتیجهٔ ثبت‌شده replay می‌شود.

خطای COMMIT به‌عنوان rollback قطعی گزارش نمی‌شود؛ run ممکن است committed یا pending باشد و باید reconcile شود. اتصال با تراکنش نامعلوم یا rollback ناموفق به pool برنمی‌گردد و destroy می‌شود. export فایل log اختیاری است؛ نبودن یا شکست آن، outcome ماندگار DB را حذف نمی‌کند و CLI committed بودن را روشن گزارش می‌کند.

`NOT VERIFIED ON REAL DATABASE`: قفل‌های ردیف/gap، phantom، deadlock، fsync و قطع ارتباط واقعی هنوز آزموده نشده‌اند. InnoDB فایل را قفل نمی‌کند؛ توقف واقعی همهٔ writerهای فایل/SQL و DDL، پیش‌شرط عملیاتی اجباری است. mock آن را اثبات نمی‌کند.

## H. آمادگی ارتقای migration

`VERIFIED FROM CODE / TESTED OFFLINE`: migrationهای 060–062 بدون تغییر ماندند. 063 به ENUM چهارمقداری شناخته‌شده، pending را در انتها اضافه می‌کند؛ جدول یا داده‌ای حذف نمی‌کند. 064 audit اجرای Manifest را اضافه می‌کند. DDL جدول audit میان migration، schema.mysql.sql و startup تطبیق داده شد. startup، ENUM قدیمی یا ناشناخته را رد می‌کند و آن را خودکار ALTER نمی‌کند.

چیدمان ENUM تازه و ارتقایافته هر دو در preflight پذیرفته می‌شوند. schema ناشناخته نیازمند تصمیم صریح است. تکرار migration 063 به‌تنهایی گواه readiness نیست؛ postflight باید پاس شود. DDL ممکن است implicit commit و قفل داشته باشد.

`NOT VERIFIED ON REAL DATABASE`: حداقل هدف پیشنهادی این مرحله MariaDB 10.11 و MySQL 8.0.29+ است؛ رفتار عملی هر دو، ارتقای جزئی، collation، SQL mode و زمان ALTER هنوز بررسی واقعی نشده‌اند. Node 20 داخل Docker نیز در این نشست اجرا نشد.

## I. Vision و Noa

`VERIFIED FROM CODE / TESTED OFFLINE`: بررسی دسترسی تصویر بلافاصله پیش از خواندن/پردازش در سرویس Vision حفظ شد. تصویر فعلیِ غیرمجاز پیش از turn/reserve رد می‌شود. وقتی intent اولیه chat است و routing نهایی Vision می‌شود، یا grant پس از preflight لغو می‌شود، بررسی نهایی مانع ارسال تصویر به Provider می‌شود.

در سناریوی دیرهنگام، reserve سپس release مشاهده شد؛ capture انجام نشد. این چرخه هزینهٔ نهایی معرفی نشده است. router برای حذف این چرخه بازنویسی نشد. مسیرهای تصویر مشروع، shared، view-only و revoked در suite موجود و تست‌های تازه پوشش داده شدند.

`NOT VERIFIED ON REAL DATABASE`: موجودی، ledger و FK مالی واقعی بررسی نشد. طبق schema فعلی، Noa wallet/ledger حذف سخت حساب را محدود می‌کنند؛ runner SQL برای اثبات rollback همان عملیات آماده است. تغییر FK، حذف دادهٔ مالی یا تصمیم soft-delete در این مرحله انجام نشده است.

## J. نتایج واقعی آزمون

`TESTED OFFLINE`، Node محلی **v24.11.1**:

| مجموعه | فایل تست | pass | fail / skip |
|---|---:|---:|---:|
| Ownership / uploads / audit / Manifest | ۱۳ | ۱۸۵ | ۰ / ۰ |
| Auth | ۷ | ۴۳ | ۰ / ۰ |
| Chat / Vision / memory / prompting / routing | ۴۵ | ۳۸۲ | ۰ / ۰ |
| Image pipelines | ۵ | ۱۵ | ۰ / ۰ |
| Noa unit، بدون integration | ۱۲ | ۸۶ | ۰ / ۰ |
| **جمع Backend انتخاب‌شده** | **۸۲** | **۷۱۱** | **۰ / ۰** |
| Frontend: session، creation failure/retry، AuthForm | ۳ | ۱۲ | ۰ / ۰ |
| مقایسهٔ payload و رفتار با snapshot آغازین | — | ۴ | ۰ / ۰ |

مقایسهٔ رفتاری شامل non-stream، stream، stream همراه history و compose Vision با Provider ساختگی بود؛ payload، reply، delta و محتوای ذخیره‌شده مقایسه شدند. این آزمون جای DB/provider واقعی نیست.

build فرانت‌اند و بررسی TypeScript پاس شدند. syntax تمام ۴۳ فایل JS/CJS تغییرکرده/جدید بررسی شد و خطا نداشت. `git diff --check` خطای whitespace نداشت. sourceهای Prompt flags، AI service، leak guard و migrationهای 060–062 با ابتدای مرحله یکسان بودند.

preload آفلاین، dotenv و ایجاد اتصال mysql2 را می‌بندد و از guard شبکهٔ خارجی استفاده می‌کند؛ HTTP loopback فقط برای fixtureهای محلی مجاز است. هیچ تست paid، SQL integration، migration یا backfill اجرا نشد. تست browser واقعی RTL/mobile/theme و Docker اجرا نشد؛ فایل‌های ظاهری موجود تغییر نکردند.

## K. ریسک‌های تأییدنشدهٔ باقی‌مانده

- `NOT VERIFIED ON REAL DATABASE`: atomicity و locking واقعی Manifest/grant، duplicate/FK/collation، implicit commit DDL، durability و commit نامعلوم.
- `NOT VERIFIED ON REAL DATABASE`: اسکن و هزینهٔ قفل queryهای همهٔ sourceها؛ سقف ۵۰۰۰ ورودی Manifest تضمین زمان اجرای مناسب نیست و benchmark/EXPLAIN لازم است.
- `NOT VERIFIED IN PRODUCTION`: schema، نسخهٔ موتور، وضعیت تاریخی owners، grants، sidecarها و کاربران مقصد مشاهده نشده‌اند.
- `VERIFIED FROM CODE`: حافظهٔ قدیمیِ بدون binding بسته می‌ماند. پذیرش اثر سازگاری و روش تبدیل شواهد انسانی به binding معتبر هنوز تصمیم/بررسی جدا می‌خواهد.
- `VERIFIED FROM CODE`: اعتماد به تمام active assignmentهای تاریخی از روی user_id قابل اثبات نیست؛ audit واقعی و رسیدگی به موارد مشکوک انجام نشده است.
- `NOT VERIFIED IN PRODUCTION`: نصب امن کلید تأیید مستقل، توقف همهٔ writerها، snapshot هماهنگ و restore کامل DB/media هنوز اجرا نشده‌اند.
- `NOT VERIFIED IN PRODUCTION`: هیچ artifact دقیق و آزموده‌شده‌ای برای fallback امن تعیین نشده است؛ مستندات فقط نگه‌داری کامل را در نبود آن مجاز می‌دانند.

## L. آزمون‌های SQL موردنیاز

`VERIFIED FROM CODE`: runner اجرایی و guard هدف آماده‌اند و **اجرا نشده‌اند**. مقصد باید schema کاملاً خالی و تأییدشدهٔ `danoa_ownership_test_<run>` روی loopback با credential جدا باشد. URL دارای گزینهٔ query یا fragment رد می‌شود تا override مخفی host/database ممکن نباشد. هیچ DB توسط runner provision یا DROP نمی‌شود.

فرمان‌ها، prerequisites، ماتریس دو موتور، روش approval و آزمون‌های تکمیلی در [برنامهٔ SQL](/D:/PROGEs/chatBot/docs/ownership-integration-testing.md) آمده‌اند. پوشش runner شامل empty/existing ENUM، rerun، unique و claim، PATCH هم‌زمان و revoke، Manifest و fault میانی، restore فایل ایزوله و حذف حساب دارای wallet/ledger است. phantom واقعی، قطع اتصال COMMIT، restore کامل و fallback artifact gate تکمیلی باقی می‌مانند. اجرای آن‌ها نیازمند تأیید مقصد یکبارمصرف در مرحلهٔ بعد است.

## M. وضعیت Git و حفظ کار موجود

`VERIFIED FROM CODE`: branch همان `main`، HEAD همان `afc63ea` و سه commit جلوتر از origin/main باقی ماند. هیچ commit یا push انجام نشد. worktree از ابتدا dirty بود و همچنان dirty است. فهرست B فقط delta همین مرحله است؛ تمام فایل‌های dirty قبلی متعلق به این کار نیستند.

۲۸۶ فایل موجود Frontend با hash اولیه یکسان‌اند. هیچ فایل .codex و هیچ تنظیم Production یا secret ویرایش نشد؛ نام‌ها/وضعیت Gitِ .codex با ابتدای مرحله یکسان بود. فایل‌های واقعی داده، Noa و volumeها دست‌نخورده‌اند. هیچ حذف، reset، stash یا نصب dependency برای سبزشدن تست‌ها انجام نشد.

## N. آمادگی برای بررسی مستقل

اصلاحات قابل‌آزمون محلی و شواهد آن‌ها برای **بررسی مستقل** آماده‌اند. این نتیجه ادعای readiness استقرار نیست. قبل از تصمیم release باید آزمون‌های دو موتور SQL، روش بازیابی حافظهٔ تاریخی، ممیزی assignmentهای قبلی و fallback/maintenance تأیید شوند.

`NOT VERIFIED ON REAL DATABASE / NOT VERIFIED IN PRODUCTION` همچنان برقرار است. کار این مرحله با تحویل گزارش متوقف می‌شود؛ deployment یا اتصال به دیتابیس مرحلهٔ بعد خودکار انجام نمی‌شود.
