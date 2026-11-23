# گزارش دقیق لوکال در برابر VPS دانوا — ۹ نوامبر ۲۰۲۶

## نتیجه

**فقط بررسی انجام شد. هیچ deploy، migration، backup، تغییر تنظیمات، restart یا commit/push انجام نشده است. کپی مستقیم کل تغییرات لوکال به production در وضعیت فعلی توصیه نمی‌شود.**

دو مانع قطعی پیش از انتشار کامل وجود دارد:

1. `backend/src/app.js` لوکال، import و mount محافظ CSRF موجود در production را برای `/api/personalization` ندارد. نسخهٔ لوکال `personalization.test.js` نیز تست متناظر را ندارد. جایگزینی مستقیم این دو فایل، محافظ و تست قبلی را پس می‌گیرد. در release باید محافظ و تست حفظ شوند؛ در این مرحله هیچ اصلاحی روی محصول انجام نشده است.
2. رجیستری‌های مالکیت در production هنوز وجود ندارند و پیش‌فرض `ownership.legacy_single_row_claim` در کد جدید `false` است. بنابراین صرفاً ساخت جدول‌های خالی و اجرای اپ جدید، ادامهٔ گفتگوهای UUID قبلی و مشاهده/استفاده از تصاویر attachment قدیمی را مجاز نمی‌کند. باید قبل از انتشار کامل، برنامهٔ تأییدشده‌ای برای احراز/backfill مالکیت وجود داشته باشد. فعال‌کردن خودسرانهٔ flag یا انتخاب مالک از روی قدیمی‌ترین ردیف مجاز نیست.

مشاهدهٔ فقط آماری از VPS، بدون خواندن یا چاپ متن پیام‌ها:

- سه جدول `uploaded_images`، `image_access_grants` و `conversation_owners`: وجود ندارند.
- ایندکس `idx_app_conversations_conversation_id`: وجود ندارد.
- `app_conversations`: ۹۴۱ ردیف در زمان بررسی.
- UUIDهای معتبر با یک دارنده: ۴۲۹ شناسه، ۴۲۹ ردیف. با پیش‌فرض فعلی ادامهٔ این گفتگوهای قدیمی نیز رد خواهد شد؛ این به معنی حذف تاریخچه از DB نیست.
- UUIDهای معتبر با چند دارنده: ۸۴ شناسه، ۱۶۸ ردیف. در منطق جدید هنگام claim قرنطینه می‌شوند. این شمارش به‌تنهایی اثبات دسترسی غیرمجاز یا افشای محتوا نیست.
- فایل‌های تصویر در mount آپلود چت: ۵۵ فایل. چون registry وجود ندارد، این attachmentهای قدیمی بعد از انتشار بدون backfill پاسخ ۴۰۴ می‌گیرند؛ فایل‌ها حذف نمی‌شوند. این آمار دربارهٔ خروجی generated-images یا image-to-image نیست.
- audit تاریخیِ خوانندهٔ متن پیام‌ها و backfill روی production اجرا نشدند.

## نسخه‌های مقایسه‌شده و سلامت فعلی

- شاخهٔ لوکال: `main`، commit برابر `afc63ead67db5b83e678795a975500dcc21f7df1`؛ سه commit جلوتر از مرجع محلی `origin/main`، به‌اضافهٔ تغییرات ثبت‌نشده. fetch، merge یا checkout انجام نشد.
- VPS فاقد Git metadata در مسیر سورس است؛ مقایسه با hash واقعی فایل‌ها انجام شد، نه حدس از روی commit.
- ایمیج فعال: `sha256:2c950f9d0741cf3481637f09edcad3d774978fc3f1c9421e134b2572774b4e8b`.
- برچسب مبنا: `03421a8187f88615d3ffd318fb098f61ec0e97c3`؛ ایمیج شامل overlay تأییدشدهٔ قبلی است و برابر با checkout صرف این commit نیست.
- manifest نسخهٔ فعال: `dee6b86b884c188b7390471028427e6bb13e4bede5e98545e288abe19a502f2f`.
- شروع کانتینر اپ: `2026-11-05T22:26:03.977103917Z`؛ `healthy` و صفر restart.
- `/healthz` و `/api/health` از دامنه: ۲۰۰.
- سورس قابل‌مقایسهٔ بک‌اند روی host با فایل‌های داخل کانتینر drift ندارد. نبودن دو `.env.example` در runtime، ناشی از exclusion ساخت و خطای deploy نیست.
- بازبینی آخر production: `2026-11-09T14:18:57Z`، ساعت ۱۷:۴۸:۵۷ تهران. hash سورس VPS و image طی بررسی تغییر نکردند.
- فضای آزاد: حدود ۱۶٫۴ GiB؛ پاک‌سازی دیسک در این مرحله لازم یا انجام‌شده نیست.

## تعداد دقیق اختلاف‌ها

از ۱٬۰۳۵ فایل لوکالِ داخل محدودهٔ سورس و ابزارها:

| وضعیت | تعداد | تصمیم پیشنهادی |
|---|---:|---|
| یکسان از نظر محتوا با VPS | ۸۱۲ | انتقال لازم نیست |
| فایل ویرایش‌شده نسبت به VPS | ۵۰ | طبق دسته‌بندی پایین بررسی و انتخاب شده‌اند |
| فایل موجود فقط در لوکال | ۱۷۳ | شامل کد جدید، تست، migration و ابزار توسعه |
| فایل موجود فقط در VPS | ۳۰ | حفظ شوند؛ حذف خودکار انجام نشود |
| تفاوت صرفاً LF/CRLF | ۳۶ | داخل همان ۸۱۲ مورد یکسان‌اند؛ deploy لازم ندارند |

در طول بررسی، تغییر فرمان تست مالکیت در `backend/package.json` و اضافه‌شدن `historical-ownership-audit.test.js` و `docs/image-sharing-api.md` نیز دیده و به snapshot نهایی افزوده شدند. فرمان معادل تست مالکیت و مستند API بررسی شدند. manifest نهایی هنگام تولید، تغییر بررسی‌نشده‌ای نسبت به فایل‌ها نداشت.

### scope پیشنهادی برنامه: ۹۳ فایل

این لیست پیشنهاد برای تأیید است، نه مجوز انتشار قبل از رفع دو مانع بالا.

| دسته | تعداد | نحوهٔ برخورد در release |
|---|---:|---|
| کد بک‌اند/فرانت‌اند و `backend/package.json` | ۵۳ | build/recreate فقط اپ؛ CSRF فعلی production حفظ شود |
| migration جدید | ۳ | اجرای دقیق و کنترل‌شده پس از بکاپ/restore drill |
| تست‌ها و fixture/helperهای تست | ۲۹ | برای همسانی سورس و اثبات رفتار؛ نه اجرای DB test روی production |
| `backend/schema.mysql.sql` | ۱ | فقط نسخهٔ مرجع؛ import کامل روی DB واقعی ممنوع |
| ابزار/منطق/راهنمای audit و backfill مالکیت | ۴ | انتقال سورس با اجرای خودکار تفاوت دارد؛ backfill اجرا نشود |
| `AGENTS.md`، `docs/operations.md`، `docs/image-sharing-api.md` | ۳ | مستندات و قواعد، بدون اثر runtime |

۱۳۰ فایل دیگر زیر `.agents/` و `.claude/` ابزار/skill توسعه‌اند؛ برای اجرای قابلیت‌های برنامه نیازی به انتقالشان نیست. همگامی skillهای موجود نیز بررسی شد. در صورت درخواست همسانی ابزارهای توسعه، آن‌ها scope جدا دارند.

فهرست **تمام ۲۲۳ اختلاف، دسته و توضیح هر فایل** در [FILES.md](./FILES.md) و hashها در [reviewed-file-manifest.json](./reviewed-file-manifest.json) است. فهرست ۳۰ فایل remote-only و ۳۶ تفاوت پایان‌خط هم در همان فایل آمده است. حذف ثبت‌نشده‌ای در Git لوکال وجود نداشت؛ وجود فایل remote-only به‌تنهایی اجازهٔ پاک‌کردن آن نیست.

## قابلیت‌ها و اثر تغییرها

### چت، خواندن پاسخ و ظاهر

- بازطراحی/تکمیل scroll چت: حفظ محل مطالعه به‌تفکیک گفتگو، jump به انتها، برگشت به محل مطالعه، علامت پاسخ جدید و anchoring هنگام retry.
- اندازهٔ متن کوچک/معمولی/بزرگ و ذخیرهٔ انتخاب در مرورگر؛ مستقل از تم.
- هایلایت واژهٔ در حال پخش با SpeechSynthesis و توقف پیگیری اسکرول پس از حرکت دستی کاربر.
- اصلاح استایل‌های مشترک، شِل/صفحه، تم، پروفایل و آیکن‌ها.
- ساده‌سازی welcome و حذف ردیف سؤال‌های پیشنهادی اولیه.
- هاب استودیو با `StudioToolPreview.tsx` و طراحی کارت‌های ابزار. این تغییرها provider یا worker ساخت تصویر/ویدیو را عوض نمی‌کنند.
- اصلاح focus، اسکرول موبایل و دسترس‌پذیری پنل پشتیبانی. فایل‌های `SupportCenter.*` این بار جزو تفاوت‌های برنامه گزارش شده‌اند و نباید با کل worktree یا scope قدیمی اشتباه شوند.

### آپلود و امنیت مالکیت

- آپلود attachment به‌صورت یک فایل در هر درخواست؛ مدیریت پاسخ HTML پروکسی به‌جای JSON و نمایش خطای قابل‌فهم.
- فشرده‌سازی/تبدیل عکس‌های بزرگ در مرورگر؛ HEIC فقط زمانی تبدیل می‌شود که خود مرورگر قادر به decode باشد؛ پشتیبانی همگانی HEIC اثبات نشده است.
- هویت چت و ذخیرهٔ گفتگو از principal تأییدشده می‌آید، نه `profile` ارسالی کلاینت یا شمارهٔ دلخواه.
- کنترل مالکیت UUID گفتگو قبل از استفاده از حافظه، ذخیره و sync؛ خطای دسترسی قبل از رزرو Noa در مسیرهای پوشش‌داده‌شده.
- مالک تصویر attachment و grantهای `canView`/`canUseInChat` در DB ثبت و پیش از فایل‌خوانی/ارسال به مدل بررسی می‌شوند.
- APIهای جدید اشتراک تصویر فقط برای مالک، زیر `/api/uploads/...`؛ مسیر alias `/api/upload/...` نیز از همان router استفاده می‌کند. مسیرهای OTP/Viana تغییر نام یا prefix ندارند.
- هنگام حذف حساب، رجیستری‌های ثبت‌شده tombstone/owner_deleted و grant دریافتی revoked می‌شوند؛ این رفتارِ آیندهٔ حذف حساب است، نه عملیات پاک‌سازی هنگام deploy.

### پرامپت و guard

- snapshot تنظیمات در سطح درخواست، نسخهٔ hash‌شدهٔ بخش ثابت پرامپت و لاگ متادیتا/usage بدون متن خصوصی.
- architecture همچنان `legacy` است؛ `composed` فعلاً فقط preparation/observation بوده و خودکار فعال نمی‌شود.
- guard ساختاری `precise` پشت تنظیم جدا اضافه شده، ولی پیش‌فرض `legacy` می‌ماند. کد precise محدودیت‌های fragment، متن ترجمه‌شده و احتمال عبور چند برچسب اول قبل از تکمیل شواهد را مستند کرده؛ نباید «جلوگیری کامل از هر نشت» معرفی شود.
- فلگ optimizer چت پیش‌فرض `on` است؛ تنظیم جدید به optimizer استودیوی تصویر/ویدیو سرایت نمی‌کند.

## migrationهای لازم و ملاحظات داده

1. `060_app_conversations_conversation_id_index.sql`: ایندکس lookup با INFORMATION_SCHEMA/PREPARE، additive و قابل تکرار.
2. `061_uploaded_images_and_grants.sql`: دو جدول attachment و grants، بدون مالک‌گذاری تاریخی.
3. `062_conversation_owners.sql`: رجیستری مالک گفتگو، بدون backfill تاریخی.

`DatabaseClient.init()` معادل همین جدول‌ها و ایندکس را هنگام startup ایجاد می‌کند؛ اجرا نکردن دستی migration، مجوز دورزدن بررسی DB در زمان restart نیست.

`backend/scripts/ownership/backfill-conversation-owners.sql` یک migration عادی نیست. گام quarantine هم دادهٔ registry را تغییر می‌دهد و اجرای آن نیازمند scope تأییدشده است. برای تصاویر هیچ backfill آماده‌ای که مالک را قابل‌اعتماد تعیین کند موجود نیست. audit روی کپی بکاپ، تصمیم مالک محصول و آزمون SQL روی DB جدا قبل از انتشار کامل لازم‌اند.

## چیزهایی که نباید sync/تغییر کنند

- `.env` واقعی، Secretها و API Keyها. مقایسه فقط به‌صورت fingerprint خصوصی انجام شد، نه چاپ مقدار. تفاوت‌های root env شامل اتصال DB، secret ویانا و دو timeout/deadline است؛ این‌ها نباید با لوکال جایگزین شوند.
- کاربران، موجودی fixed-point نوآ، ledger، reservation، receipt، دادهٔ چت و volumeها؛ هیچ reset/sync مالی پیشنهاد نمی‌شود.
- `backend/src/modules/noa/`، `backend/src/modules/video-generation/`، کد providerها، worker و routing، `Dockerfile`، `docker-compose.yml` و lockfileهای dependency با VPS از نظر محتوا یکسان‌اند.
- dependencies تغییر نکرده‌اند؛ تفاوت `backend/package.json` مربوط به فرمان‌های تست است.
- provider فعلی جست‌وجو در DB برابر `gemini_grounding` است؛ هیچ تغییری در آن داده نشد یا برای این release پیشنهاد نشد.
- Nginx، TLS، فایل‌های خصوصی override Compose و mountهای فعلی باید حفظ شوند. app با سه فایل Compose مشاهده‌شده در `extra-observations.json` کار می‌کند؛ دستور سادهٔ `docker compose up` بدون آن‌ها روش معادل production نیست.
- اجرای کلی `deploy/deploy.sh` پیشنهاد نمی‌شود، چون migrationهای مالی/ویدیو و فعال‌سازی BananaAI خارج از این scope را هم اجرا می‌کند.

## شواهد validation همین بررسی

| بررسی | نتیجه |
|---|---|
| `npm run test:prompt` | ۲۰۲ پاس، صفر fail/skip |
| `npm run test:stream` | ۱۱۲ پاس، صفر fail/skip |
| `npm run test:auth` | ۳۴ پاس، صفر fail/skip |
| تست‌های ownership/upload/audit با fake DB | ۴۹ پاس، صفر fail/skip |
| syntax check فایل‌های JS بک‌اندِ متفاوت در snapshot اولیه | ۴۷ فایل، بدون خطا؛ تست audit اضافه‌شده نیز در مجموعهٔ ownership اجرا شد |
| frontend TypeScript + asset check + build | پاس |
| مجموعهٔ کامل frontend | ۳۶۷ پاس، ۲ fail، صفر pending در ۶۱ فایل |
| تست‌های منتخب جدید frontend در ۸ فایل | ۴۶ پاس |
| `git diff --check` | بدون خطای whitespace؛ فقط هشدار LF/CRLF ویندوز |
| `node scripts/sync-agent-skills.cjs --check` | in sync |

دو شکست frontend هر دو در `frontend/src/animation-maker/AnimationMakerPage.test.tsx` هستند:

- `accepts a short idea and advances to one question at a time`
- `allows user to select and enter custom duration in seconds`

خطای هر دو: دکمه با نام «شروع ساخت فیلم» پیدا نمی‌شود. هر دو روی worktree تمیز مبنای production (`03421a8`) نیز همین‌بار دوباره شکست خوردند؛ سورس و تست آن صفحه با مبنای production تفاوت ندارد. مدرک در `frontend-production-baseline.json` است. این شکست‌ها جدید نیستند، اما مجموعهٔ کامل frontend را سبز اعلام نمی‌کنیم.

DB integration/اجرای SQL واقعی، restore drill جدید، آزمون مرورگر واقعی موبایل، login حساب واقعی، SMS، provider زنده و generation پولی انجام نشدند. backend `npm test` کامل نیز به‌دلیل DB-writing بودن بخش‌هایی از آن بدون DB disposable اجرا نشد. تست‌های مالکیت از fake DB استفاده می‌کنند و جای آزمون MariaDB را نمی‌گیرند.

## روند پیشنهادی بعد از تصمیم و تأیید

1. محافظ و تست CSRF موجود production در candidate حفظ/با لوکال ادغام شود؛ نه rollback ناخواستهٔ آن.
2. قبل از فعال‌شدن ownership، audit روی کپی داده و تصمیم صریح برای گفتگوها/تصاویر قدیمی؛ هیچ انتخاب حدسی مالک انجام نشود. اگر نمی‌خواهید این بخش فعلاً عرضه شود، scope محدود فرانت‌اند/چت باید جدا و سازگار تهیه شود.
3. بعد از تأیید scope نهایی: قفل واحد release، بکاپ تازهٔ سورس/config و DB/رسانه با SHA-256 و gzip، بازیابی آزمایشی و آزمون سه migration در DB جدا.
4. ساخت candidate فقط از manifest تأییدشده، کنترل hash فایل‌های محافظت‌شده، اجرای دقیق migrationهای لازم و recreate فقط app با overrideهای فعلی.
5. health/readiness و تست دسترسی user A/B، چت/استریم/تاریخچه، شخصی‌سازی و attachment قدیمی/جدید با حساب تست مجاز؛ بدون هزینهٔ provider یا SMS بدون مجوز جدا. rollback کد با حفظ دادهٔ جدید و schema افزایشی.

**وضعیت: گزارش آماده؛ production فعلی سالم؛ انتشار مستقیم کل snapshot تا حل موانع بالا آماده نیست. منتظر تأیید/تعیین scope بعدی هستم.**
