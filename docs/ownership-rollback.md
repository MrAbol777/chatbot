# مالکیت و بازگشت امن — Phase 1.3.2

وضعیت: آماده‌سازی محلی؛ هیچ deployment، migration، backfill یا اتصال دیتابیس واقعی انجام نشده است.
**هیچ artifact دقیق، پین‌شده و آزموده‌شده‌ای به‌عنوان fallback امن در این مرحله شناسایی نشده است.**
پاس‌شدن mockها یا صرف برچسب «ownership-aware» مجوز rollback نیست.

## قرارداد مالکیت

- `POST /api/conversations` با principal معتبر، UUID تصادفی سروری را ثبت می‌کند (`server_created`).
- chat، sync، retry و read هرگز UUID ثبت‌نشده را claim نمی‌کنند. نبودن اثر در DB یا دیسک اثبات تازگی نیست.
- UUID فعال متعلق به همان principal قابل استفاده است؛ بدون رجیستری، foreign، quarantined و tombstone همگی بسته‌اند.
- شناسه‌های غیر UUID مانند `default` همچنان با `user_id` محدودند و فایل حافظه ندارند.
- `ownership.legacy_single_row_claim` منسوخ است؛ مقدار true ذخیره‌شده نیز بی‌اثر است. فعال‌سازی آن راه بازیابی نیست.
- صاحب فعال موجود برای تاریخچه حفظ می‌شود. ولی `first_use` و `legacy_single_row` تاریخی، سند مستقل مالکیت فایل نیستند.
- حافظهٔ اصلی و هر backup به sidecar مستقل `<filename>.owner.json` با شناسهٔ مالک، UUID و SHA-256 همان بایت‌ها نیاز دارند. این فایل‌ها فقط در storage خصوصیِ قابل‌نوشتن توسط سرویس نگهداری شوند؛ امضای کاربر یا دادهٔ قابل‌ارسال از API نیستند.
- فایل قدیمی بدون binding، metadata مفقود، hash ناسازگار و backup بی‌سند دست‌نخورده و غیرقابل‌خواندن می‌ماند. ساخت فایل تازه روی فایل قدیمی مجاز نیست.
- ثبت مالک با Manifest، فایل حافظهٔ قدیمی را خودکار تأیید نمی‌کند. تأیید بایت‌های تاریخی و ساخت binding نیازمند طراحی و بررسی جداگانهٔ بازیابی است؛ در این مرحله ابزار ارتقای حدسی ایجاد نشده است.
- Frontend از همان endpoint ساخت قبلی استفاده می‌کند؛ شکست ساخت سروری پیش‌نویس و پیوست‌ها را حفظ می‌کند. fallback به UUID ساخت مرورگر حذف شده است. UUID تاریخی بدون رجیستری با sync به مالکیت تبدیل نمی‌شود.

## endpointهای واقعی که fallback باید حفاظت کند

| سطح | مسیرهای فعلی |
|---|---|
| تصویر آپلودی و alias | `GET /api/upload/images/:id`، `GET /api/uploads/images/:id` |
| اشتراک | `/api/uploads/images/:id/grants` و `/api/uploads/images/:id/grants/:granteeUserId`؛ `GET /api/uploads/grants` |
| چت و پاسخ ذخیره‌شده | `POST /api/chat`، `POST /api/chat/followups`، `POST /api/chat/feedback` |
| گفتگو | `POST /api/conversations`، `/load`، `/sync` و `PATCH /api/conversations/:conversationId/title` |
| Vision | `POST /api/vision/analyze` |
| حافظهٔ ادمین | `/api/admin/conversations/:conversationId/memory` و `/reset`، `/rebuild`، `/download` |
| نویسنده‌ها | حذف حساب ادمین، workerها، memory writer، migration، ابزارهای SQL و هر sync قدیمی |

این جدول فهرست بررسی کد است، نه allowlist آمادهٔ Nginx. routeها، aliasها، فایل‌های static و روش دسترسی مستقیم به Backend باید در artifact مقصد دوباره بررسی شوند.

## وقتی fallback آزموده‌شده نداریم: نگه‌داری کامل

این دستورالعمل طراحی است؛ اجرای آن به تأیید جداگانهٔ عملیات نیاز دارد.

1. قفل release واحد را بگیرید. مشخصات نسخهٔ فعلی، image digest، سرویس‌های فعال و کارهای در حال اجرا را ثبت کنید.
2. در virtual host واقعی، **تمام درخواست‌ها** را در سطح server با پاسخ ثابت 503 و `Retry-After` ببندید. بستن چند prefix کافی نیست؛ locationهای اختصاصی و aliasهای static نباید راه عبور داشته باشند. مسیر مستقیم پورت Backend هم از بیرون بسته باشد.
3. همهٔ نویسنده‌ها را هماهنگ متوقف کنید: API، worker، memory writer و ابزارهای دستی. کارهای Provider در حال اجرا drain یا ثبت شوند؛ کار یا پرداخت دوباره ارسال نشود. DB برای dump روشن بماند.
4. backup هماهنگ DB و تمام storageها، شامل uploads، generated images، image-to-image، video inputs/results و conversation-memory **همراه sidecarها** تهیه شود. خروجی، اندازه، hash و صحت archive بررسی و restore روی محیط ایزولهٔ مجاز آزمایش شود.
5. کد قدیمی فاقد enforcement را حتی پشت صفحهٔ نگه‌داری به DB جاری متصل نکنید؛ writer قدیمی می‌تواند grant، deletion و registry را ناسازگار کند.
6. فقط artifact اصلاح‌شده با digest/manifest دقیق و شواهد آزمون مالکیت، JWT/Cookie، alias تصویر، replay، followup، vision، تاریخچه و حافظه اجازهٔ بازگشایی می‌گیرد. تا آن زمان 503 باقی می‌ماند.
7. رجیستری‌ها، grants، tombstoneها، audit اجرای Manifest، فایل‌ها، کاربران و Noa/ledger حفظ شوند. هیچ جدول امنیتی DROP و هیچ ENUM downgrade نمی‌شود. Snapshot قدیمی روی دادهٔ تازه restore نمی‌شود؛ چنین recovery به نقطهٔ بازیابی و پذیرش اتلاف دادهٔ صریح و مجوز مستقل نیاز دارد.

## schema و محدودیت‌ها

Migrationهای `060`–`062` تغییر داده نشده‌اند. `063` فقط ENUM چهارمقداری شناخته‌شده را با افزودن `pending` به انتهای آن ارتقا می‌دهد؛ `064` جدول audit ماندگار Manifest را می‌سازد. Startup برای ENUM قدیمی یا ناشناخته fail می‌شود و آن را خودکار ALTER نمی‌کند. چیدمان ENUM تازه و ارتقایافته ممکن است ترتیب متفاوتی داشته باشد؛ کد به ordinal تکیه نمی‌کند.

DDL در MySQL/MariaDB تراکنش معمول DML نیست؛ شکست میانی و lock زمان ALTER باید جداگانه بررسی شود. حداقل هدف آزمون این مرحله MariaDB 10.11 و MySQL 8.0.29+ است؛ پشتیبانی عملی روی هیچ موتور واقعی در این مرحله تأیید نشده است. جزئیات و فرمان‌های مجاز بعدی در [برنامهٔ SQL](ownership-integration-testing.md) آمده است.

حذف سخت حساب دارای Noa wallet طبق FK فعلی `RESTRICT` باید شکست بخورد و tombstoneهای همان تراکنش rollback شوند. این مرحله FK مالی، ledger یا موجودی را تغییر نمی‌دهد. تصمیم soft-delete/retention مستقل لازم است.
