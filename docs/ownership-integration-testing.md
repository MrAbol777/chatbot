# آزمون یکپارچگی مالکیت — آماده‌سازی Phase 1.3.2

**اجرا نشده است. NOT VERIFIED ON REAL DATABASE / NOT VERIFIED IN PRODUCTION.**
فرمان‌های این سند مجوز اجرا، ساخت DB، migration، restore یا deploy نیستند. اجرای بعدی نیازمند تأیید صریح مقصد یکبارمصرف است.

## پیش‌نیاز و مرز جداسازی

- دو محیط جدا: MariaDB **10.11+** و MySQL **8.0.29+**، InnoDB، utf8mb4 و strict SQL mode. این‌ها حداقل هدف پشتیبانیِ پیشنهادی این تغییر هستند؛ پذیرش نهایی پس از اجرای هر دو ماتریس است. MySQL 5.7 و MariaDB قدیمی در این مرحله پوشش داده نشده‌اند.
- Node 20 مطابق Dockerfile و lockfile فعلی؛ در صورت استفاده از Node دیگر، نتیجه به‌صورت جدا ثبت شود.
- DB کاملاً تازه و خالی با نام `danoa_ownership_test_<run>`، کاربر و رمز مستقل؛ فقط روی loopback. operator مجاز از قبل آن را بسازد. runner نه DB می‌سازد و نه DROP می‌کند. برای تکرار، یک schema خالی جدید لازم است.
- هیچ dump واقعی، user واقعی، volume Production، `.env` پروژه، worker، SMS، پرداخت، Provider یا ingress عمومی در محیط تست نباشد. credential فقط از محیط حفاظت‌شدهٔ همین آزمایش تزریق شود؛ در آرگومان shell یا log چاپ نشود.
- runner فقط `OWNERSHIP_TEST_DATABASE_URL` را می‌خواند؛ `DATABASE_URL` مجوز یا fallback نیست. قبل از import درایور، نام DB، loopback، عبارت تأیید دقیق و `--execute` کنترل می‌شوند؛ پس از اتصال، خالی‌بودن schema کنترل می‌شود.
- برنامهٔ عمومی یا `deploy.sh` اجرا نشود؛ آن اسکریپت migration مالی و فعال‌سازی Provider خارج از این دامنه دارد.

## فرمان‌های دقیق پس از تأیید مقصد

از ریشهٔ repository در PowerShell؛ URL تست را از secret manager به متغیر مربوط تزریق کنید، نه به متن دستور:

```powershell
# $env:OWNERSHIP_TEST_DATABASE_URL باید از محیط مستقلِ تأییدشده حاضر باشد.
$env:OWNERSHIP_DISPOSABLE_DB_CONFIRM = 'danoa_ownership_test_<run>'
node backend/scripts/ownership/integration-test.js --execute
```

همین فرمان روی هر موتور و روی Node 20 اجرا و خروجی aggregate همراه نسخهٔ دقیق موتور، driver، Node، SQL mode و collation ثبت شود. runner حالت `empty` و شبیه‌سازی schema قدیمی را در همان DB ساختگی اجرا می‌کند و دادهٔ SQL را برای بازبینی باقی می‌گذارد؛ پاک‌کردن محیط، عملیات جدا و صرفاً برای همان DB تأییدشده است.

## آنچه runner آماده‌شده اجرا خواهد کرد

1. `DatabaseClient.init()` روی DB خالی، تکرار init، ایجاد schema تنبل draft و اجرای دوبارهٔ `060` تا `064` روی اتصال واحد؛ هیچ runner مهاجرت مالی اجرا نمی‌شود.
2. ساخت ENUM چهارمقداری با تمام وضعیت‌های قدیمی، اثبات اینکه اجرای `061` آن را ارتقا نمی‌دهد، ردشدن preflight، اجرای `063` و تکرارش، مقایسهٔ دقیق شناسه/وضعیت پیش و پس. `pending` به انتهای ENUM قدیمی افزوده می‌شود؛ ordinal دادهٔ قبلی جابه‌جا نمی‌شود. نوع ناشناخته خودکار تبدیل نمی‌شود و postflight باید خطا بدهد.
3. ثبت UUID از مسیر سروری، رد claim هم‌زمان ناشناخته، رد foreign، برخورد unique در دو اتصال واقعی، برخورد allocation با tombstone.
4. PATCH هم‌زمان دو permission با قفل واقعی، PATCH در برابر revoke، حفظ recipient دیگر، unique grant و عدم استفاده از `affectedRows` برای ادعای درج Manifest.
5. نوشتن حافظهٔ ساختگی دارای provenance، backup، restore فقط فایل‌ها در پوشهٔ موقت جدا، تزریق خطای primary، رد خواندن مالک دیگر. این یک restore drill کامل DB/media و آزمون قطع برق نیست.
6. Manifest با کلید موقت صرفاً تستی و approval امضاشده، plan داخل تراکنش SERIALIZABLE، audit نتیجه، تکرار idempotent، fault واقعی پیش از commit و بررسی rollback مالکیت.
7. wallet و ledger ساختگی Noa؛ حذف سخت حساب باید به دلیل `RESTRICT` رد شود، مالکیت و wallet باقی بمانند. این نتیجه قرار نیست با حذف FK یا ledger «حل» شود.

## gateهای تکمیلی که هنوز باید در محیط مجاز اجرا شوند

| سناریو | معیار پذیرش |
|---|---|
| نسخه/engine همهٔ جدول‌های درگیر | همگی InnoDB؛ هیچ تنظیمی در production برای پاس‌کردن تست تغییر نکند |
| schema قدیمی واقعی و migration جزئی | شکل ستون‌ها و indexها از نسخهٔ مبدأ مصنوعی بازسازی شود؛ توقف پس از هر DDL و rerun مستقل؛ بدون از دست‌رفتن داده |
| phantom و writer هم‌زمان Manifest | دو اتصال و barrier واقعی: تغییر app_conversations، turn-only، metadata و حذف حساب؛ locking read باید منتظر بماند یا deadlock/plan-change باعث rollback کامل شود |
| فایل هم‌زمان Manifest | همهٔ نویسنده‌ها عملاً متوقف باشند؛ تغییر بایت، فایل تازه یا حذف فایل plan را نامعتبر کند. InnoDB فایل را قفل نمی‌کند |
| commit با قطع اتصال قبل/بعد از ack | نتیجهٔ durable دقیقاً committed همراه outcome یا pending و نیازمند reconciliation باشد؛ retry کور اجرا نشود |
| audit failure و duplicate | fault روی INSERT/UPDATE جدول audit، owner insert و image insert؛ هیچ assignment بدون outcome commit نشود؛ tombstone یا foreign owner هرگز overwrite نشود |
| driver FOUND_ROWS روشن/خاموش | tests با هر دو اجرا شوند؛ plain INSERT نتیجهٔ duplicate را خطا بداند. پاسخ PATCHها نیز بررسی شود |
| backup/restore کامل | DB و تمام media/sidecarها با snapshot هماهنگ در DB/storage جدا restore شوند؛ مالک، UUID، hash و Noa/ledger تطابق داشته باشند؛ artifact قدیمی بدون sidecar بسته بماند |
| جدول/ستون مفقود و collation | audit نتیجهٔ ناقص صریح دهد؛ خطاهای permission/network را «جدول نیست» تلقی نکند؛ UUID با حروف بزرگ همان کلید باشد |
| rollback | artifact دقیق و digest مشخص لازم است؛ کل مسیرها و aliasها، JWT/Cookie، replay، followups، memory و Vision آزموده شوند؛ در نبود آن maintenance کامل |
| کارایی | `EXPLAIN` روی queries هر source و deletion، lock دامنه و زمان ALTER ثبت شود؛ منابع فاقد index روی conversation_id ممکن است اسکن وسیع داشته باشند |

دو race در mock، تضمین gap lock موتور واقعی نیستند. آزمون کامل DML/DDL، قطع اتصال، نسخهٔ دقیق موتور و اثر collation شرط پذیرش مستقل باقی می‌ماند.

## اجرای آفلاین مجاز و قابل تکرار

این فرمان‌ها به DB وصل نمی‌شوند؛ preload از بارگذاری `.env`، ایجاد اتصال SQL و شبکهٔ خارجی جلوگیری می‌کند:

```powershell
node backend/scripts/ownership/run-offline-tests.js
npm run test:ownership --prefix backend
npm run build --prefix frontend
```

تست‌های Noa integration عمداً در runner آفلاین انتخاب نمی‌شوند. pass تست واحد جای pass SQL نوشته نشود.

## Manifest عملیاتی پس از تصمیم و تأیید جداگانه

Manifest نسخهٔ ۱ شامل `entries` با شناسهٔ دقیق UUID، `ownerUserId`، شواهد مستقل، `approvedBy` و زمان ISO است. قالب قبلی حفظ شده است؛ image به `fileName` دقیق `<UUID>.<ext>` هم نیاز دارد. wildcard، شناسهٔ محلی، انتقال مالک، tombstone و چند مالک متعارض مجاز نیست. تصویر عددی تاریخی در audit دیده می‌شود ولی runtime/Manifest UUID-only می‌ماند؛ remap آن تصمیم بازیابی جدا می‌خواهد.

1. audit روی کپی با حساب SELECT-only، مسیرهای واقعی uploads و memory، گزارش ناقص صریح.
2. انسان شواهد مستقل را برای تک‌تک recordها بررسی کند. یک user_id قدیمی، یک ردیف app_conversations یا hash فایل اثبات مالکیت نیست.
3. در پنجرهٔ نگه‌داری تأییدشده همهٔ نویسنده‌های SQL و فایل متوقف شوند. با حساب صرفاً خواندنی plan و دو hash گرفته شود:

```powershell
node backend/scripts/ownership/apply-ownership-manifest.js <private-manifest.json> --uploads-dir <isolated-uploads> --memory-dir <isolated-memory>
```

4. تأییدکنندهٔ مستقل، خارج از سرویس، payload زیر را با کلید خصوصی Ed25519 تحت کنترل خود امضا کند. بایت امضا `JSON.stringify(payload)` با ترتیب کلیدهای فایل است. فایل approval حاوی `{ "payload": {...}, "signature": "<base64>" }` است. کلید عمومی مورد اعتماد در فایل حفاظت‌شده با ACL مستقل نصب شود؛ کلید خصوصی در repo یا سرویس قرار نگیرد. امضا هویت دارندهٔ کلید را ثابت می‌کند؛ صحت شواهد همچنان مسئولیت انسان است.

```json
{
  "manifestSha256": "<hash فایل دقیق>",
  "planSha256": "<hash plan همان snapshot>",
  "approvedBy": "<reviewer مستقل>",
  "approvedAt": "<ISO UTC>",
  "expiresAt": "<ISO UTC؛ حداکثر ۲۴ ساعت پس از تأیید>",
  "changeTicket": "<ارجاع شواهد و مجوز>",
  "maintenanceWindow": "<پنجرهٔ تأییدشده>"
}
```

5. فقط برای DB/رکوردهای جداگانه تأییدشده، با backup و restore drill معتبر:

```powershell
# DATABASE_URL و OWNERSHIP_APPROVAL_PUBLIC_KEY_FILE فقط از محیط حفاظت‌شدهٔ مقصد مجاز.
node backend/scripts/ownership/apply-ownership-manifest.js <private-manifest.json> --uploads-dir <approved-uploads> --memory-dir <approved-memory> --apply --approval-token <manifest-sha256> --approval-file <private-approval.json> --writers-quiesced
```

Plan داخل تراکنش و روی همان اتصال با locking read تکرار می‌شود؛ تغییر snapshot تأیید را باطل می‌کند. INSERT معمولی اجازهٔ overwrite نمی‌دهد. pending پیش از attempt ماندگار می‌شود؛ outcome و assignment با هم commit می‌شوند. بعد از خطای COMMIT از روی exception نتیجهٔ مالی/مالکیت حدس زده نمی‌شود؛ run ممکن است committed یا pending باشد. runهای pending/failed به بررسی و تأیید جدید نیاز دارند. گزارش `--log` اختیاری است، audit دیتابیس اجباری است.

قفل SQL جای توقف writer فایل را نمی‌گیرد. صحت این تضمین‌ها روی موتور واقعی و سازوکار نصب کلید عمومی هنوز gate باز است. فایل حافظهٔ تاریخی بدون binding در این روند باز نمی‌شود.

منابع طراحی DDL: [MySQL ALTER TABLE](https://dev.mysql.com/doc/refman/8.0/en/alter-table.html) و [MariaDB ALTER TABLE](https://mariadb.com/docs/server/reference/sql-statements/data-definition/alter/alter-table). تفاوت engine و lock باید اندازه‌گیری شود؛ الگوریتم خاص یا ALTER بدون توقف در این تغییر وعده داده نشده است.

---

# افزوده‌ی Phase 1.3.3 — ماتریس گیت پایگاه‌داده، حافظه‌ی ممیزی و جداسازی حساب

**هیچ‌کدام از این بخش اجرا نشده است. NOT VERIFIED ON REAL DATABASE / NOT VERIFIED IN PRODUCTION.** نسخه‌ی موتور Production از کد یا مستندات قابل اثبات نیست و حدس زده نمی‌شود؛ هر ردیف زیر تا ثبت نسخه‌ی تأییدشده‌ی Production «ناشناخته» است.

## ماتریس پیکربندی آزمون (فقط پایگاه‌داده‌ی یکبارمصرف تأییدشده، فقط دادهٔ ساختگی)

| محور | مقدار |
|---|---|
| MariaDB | 10.11.x (حداقل پیشنهادی؛ همان خط LTS که runner می‌پذیرد) |
| MySQL | 8.0.29 یا بالاتر (`DROP`/`ALTER` و `ON DUPLICATE KEY` با `VALUES()` در 8.0.20+ هشدار deprecated می‌دهد؛ رفتار باید اندازه‌گیری شود) |
| Node | 20.x (مطابق Dockerfile/lockfile) |
| engine/charset | InnoDB، utf8mb4، `sql_mode` شامل STRICT |
| درایور | mysql2 با پرچم `FOUND_ROWS` روشن، سپس خاموش (هر دو اجرا و جدا ثبت شوند) |
| سیستم‌عامل میزبان | Linux برای مسیر فایل/symlink؛ اجرای Windows هیچ ادعایی دربارهٔ Linux نمی‌سازد |
| داده | فقط UUIDهای ساختگی؛ هیچ dump/volume/`.env` واقعی |

هر موتور یک schema خالی جدا (`danoa_ownership_test_<run>`) و یک اجرای کامل دارد. هیچ DB ساخته یا به آن وصل نمی‌شود مگر مالک مقصد را صراحتاً تأیید کند.

## گیت‌ها و معیار پذیرش

| گیت | سناریو | معیار |
|---|---|---|
| G1 | Migration `060`–`064` روی schema خالی، تکرار، و روی schema قدیمی (ENUM چهارمقداری) | بدون خطا؛ idempotent؛ داده و ordinal وضعیت‌ها حفظ شود (runner موجود، مورد ۱–۲) |
| G2 | claim همزمان مالکیت دو اتصال واقعی | فقط یک ردیف؛ دیگری `ER_DUP_ENTRY`/رد؛ tombstone قابل تصاحب نباشد (runner موجود، مورد ۳) |
| G3 | **دو دریافت‌کننده‌ی grant (جدید در runner)** | B فقط view، C فقط chat، D هیچ؛ join برای هر کاربر دقیقاً یک ردیف می‌دهد و `grantee_user_id` همان کاربر است؛ revoke B به C دست نمی‌زند؛ `updateGrant` برای D = `not_found` |
| G4 | PATCH/PATCH و PATCH/DELETE همزمان با قفل واقعی InnoDB | هر مجوز حذف‌شده حذف بماند؛ دقیقاً یکی `would_remove_all`؛ نتیجه با `FOUND_ROWS` روشن و خاموش یکسان باشد (runner موجود، مورد ۴) |
| G5 | **نشانگر بازیابی حافظه (جدید)** `RECOVERY_MARKER_SQL` | مالک دیگر: ۰ ردیف؛ مالک فعال: ۱؛ quarantine/tombstone: ۰؛ نحو `EXISTS` و collation حروف بزرگ/کوچک UUID روی هر دو موتور |
| G6 | یکپارچگی فراداده‌ی حافظه | `conversation_documents` و `conversation_owners` هم‌خوان؛ بدون sidecar فایل بسته بماند؛ restore فایل‌ها در پوشه‌ی جدا |
| G7 | Manifest: تراکنش، امضا، خطای قبل/بعد از commit، idempotency | مطابق runner موجود (مورد ۶) |
| G8 | حذف حساب با داده‌ی مالی Noa | RESTRICT حذف را رد کند و Tombstone/grant برگردد؛ هیچ FK یا ledger برای «موفق‌شدن» تغییر نکند (runner موجود، مورد ۷) |
| G9 | Backup و Restore کامل DB + media + sidecar با snapshot هماهنگ | مالک/UUID/hash/Noa تطابق؛ artifact بدون sidecar بسته (دستی؛ جدا از runner) |
| G10 | بازیابی خطا | قطع اتصال قبل/بعد از ack؛ تلاش مجدد کور ممنوع (جدول گیت‌های تکمیلی بالا) |
| G11 | **مسیر فایل روی Linux (جدید)** `inspectStoredImage` | فایل عادی ok؛ symlink به بیرون ریشه رد؛ پوشه رد؛ ناموجود `missing_file` |
| G12 | کارایی | `EXPLAIN` برای: UNION سه‌جدولی `findPriorUse`، `INSERT ... SELECT DISTINCT ... REGEXP` حذف حساب، holder lookups ممیزی، `LEFT JOIN` grant؛ ثبت زمان |

اجرای دقیق (پس از تأیید مقصد): همان فرمان بخش «فرمان‌های دقیق» بالا؛ runner گیت‌های G3، G5 و G11 را هم اجرا می‌کند. هیچ‌یک از این‌ها «پاس» نشان داده نمی‌شود تا واقعاً روی موتور اجرا شود.

## حافظه‌ی ممیزی تاریخی: طراحی، اندازه‌گیری، محدودیت

- **قبلاً (VERIFIED FROM CODE):** `Map`/`Set` برای تمام مکالمات، ارجاع‌های تصویر، فایل‌های روی دیسک و رکوردها در حافظه جمع می‌شد؛ `readdir` کل پوشه را یک آرایه می‌کرد؛ بررسی `names.includes()` مرتبه‌ی دوم بود.
- **اکنون (TESTED OFFLINE):** صفحه‌بندی با کلید پایدار؛ شمارنده‌ی نگهدارنده‌ها و رجیستری برای هر صفحه؛ پوشه‌ها با `opendir` تکه‌تکه؛ تطبیق بین‌منبعی فقط برای یک **سطل hash** در هر گذر (`--partitions P`)؛ `--partition K` یک سطل را مستقل اجرا می‌کند.
- **اندازه‌گیری واقعی (داده‌ی ساختگی، Node 24.11.1، Windows؛ `scripts/ownership/bench-audit-memory.js`، heap زنده با GC اجباری):**

| N (مکالمه=رکورد تصویر=فایل) | P | رشد حداکثر heap | RSS حداکثر | زمان |
|---|---|---|---|---|
| 100k | 1 | 104.4 MB | 239 MB | 2.0 s |
| 100k | 4 | 68.9 MB | 178 MB | 4.2 s |
| 100k | 16 | 37.7 MB | 151 MB | 12 s |
| 100k | 64 | 35.2 MB | 135 MB | 45.6 s |
| 300k | 1 | 305.6 MB | 467 MB | 8.9 s |
| 300k | 48 | 37.8 MB | 153 MB | 113 s |

  رشد حافظه با N/P متناسب است (۳۰۵ MB در ۳۰۰k/P=1 در برابر ۳۷ MB در ۳۰۰k/P=48؛ همان مقدار ۱۰۰k/P=16) با کف حدود ۳۵ MB (کد، JIT و صفحات). هزینه: P گذر خواندن. این اعداد فقط برای همین ماشین/مولد هستند و پیش‌بینی Production نیستند؛ زمان‌ها روی DB واقعی (شبکه، JSON parse) بیشتر خواهد بود.
- **سازگاری (snapshot):** DB و فایل‌ها از یک snapshot خوانده نمی‌شوند. گزارش `consistency.snapshot = 'none'` و `writesDetectedDuringScan` (مقایسه‌ی شمار/آخرین زمان به‌روزرسانی قبل و بعد) می‌دهد؛ این پروب نشان می‌دهد چیزی تغییر کرده، ثابت نمی‌کند چیزی تغییر نکرده. نتیجه‌ی دقیق فقط برای کپی بازیابی‌شده‌ی DB + کپی هم‌زمان پوشه‌ها، یا سیستم زنده با توقف کامل نویسنده‌ها معتبر است. اجرای تک‌سطلی هرگز `complete: true` نمی‌دهد.
- **مرز بدون ادعای اضافه:** حافظه‌ی ثابت مستقل از N نیاز به مرتب‌سازی خارجی (فایل موقت روی دیسک یا جدول موقت) دارد و تغییر معماری بزرگ‌تری است. طرح پیشنهادی: ۱) هر منبع را به رکوردهای `(id, source, user)` تبدیل و در فایل‌های موقت به‌تفکیک سطل بنویس؛ ۲) هر سطل را مرتب و ادغام کن؛ ۳) خروجی فقط شمارنده. این پیاده‌سازی نشده و ادعا نمی‌شود؛ تا آن زمان حافظه ≈ N/P با P گذر است.
- در خروجی/لاگ هیچ نام فایل، شناسه، کاربر یا متن پیام نمی‌آید؛ شناسه‌ی واقعی فقط با `--emit-candidates` (JSON Lines، ایجاد انحصاری، حالت 0600) نوشته می‌شود.

## جداسازی حساب در مرورگر (Frontend)

- کلیدهای وابسته به حساب با شناسه‌ی **تأییدشده‌ی سرور** (`userId` پاسخ `/api/auth/session` یا ورود کامل) افراز می‌شوند: `chat_conversations:u:<id>`، `chat_active_conversation_id:u:<id>`، پیش‌نویس `danoa:chat-draft:u:<id>:<conv|new>` (sessionStorage). شماره تلفن، نام یا شناسه‌ی پروفایل قابل‌ویرایش مرز اعتماد نیست.
- کلیدهای قدیمی بدون افراز (`chat_conversations`، `danoa:chat-draft:*`) **مالک معتبر ندارند**: نه نمایش داده می‌شوند، نه همگام‌سازی، نه حذف (برای بازیابی صریح باقی می‌مانند).
- تغییر حساب: حافظه‌ی صفحه (فهرست، مکالمه‌ی فعال، پیش‌نویس، پیوست‌ها) پاک و از cache همان حساب ساخته می‌شود؛ پاسخ دیررسیده‌ی حساب قبلی و پاسخی که `userId` دیگری دارد دور ریخته می‌شود؛ همگام‌سازی خودکار هنگام ارسال دوباره حساب فعال و حساب ذخیره‌شده‌ی مرورگر (`chat_profile`) را می‌سنجد، پس تغییر حساب در تب دیگر مانع ارسال می‌شود، و رویداد `storage` تب قدیمی را بارگذاری مجدد می‌کند.
- **تغییر رفتار عمدی:** گفتگوهای ذخیره‌شده در cache قدیمی بدون مالک پس از به‌روزرسانی دیگر خودکار نمایش داده نمی‌شوند؛ از سرور بازیابی می‌شوند. پیش‌نویس‌های sessionStorage قدیمی (بدون حساب) دیگر بازیابی نمی‌شوند (sessionStorage با بستن تب پاک می‌شود).
- **محدودیت آزمون:** سناریوی ورود OTP/Viana درون‌صفحه‌ای بدون بارگذاری مجدد و تحویل واقعی رویداد `storage` بین تب‌ها در jsdom آزموده نشده؛ آن‌ها با بازبینی کد و محافظ زمان-ارسال پوشش داده شده‌اند و باید در مرورگر واقعی دستی/E2E دیده شوند.

---

# افزوده‌ی Phase 1.3.4

**هیچ‌کدام اجرا نشده است (NOT VERIFIED ON REAL SQL / NOT VERIFIED IN PRODUCTION).**

## اجرای دوگانه‌ی CLIENT_FOUND_ROWS
runner را روی هر موتور دو بار اجرا کنید: یک بار پیش‌فرض (`FOUND_ROWS` روشن) و یک بار با `--found-rows=off` (پرچم `-FOUND_ROWS` برای mysql2). با پرچم خاموش، `UPDATE`ی که ردیف را match می‌کند ولی چیزی را تغییر نمی‌دهد `affectedRows = 0` می‌دهد؛ کدی که فقط با شمارنده تصمیم بگیرد در این حالت اشتباه است. نشانگر بازیابی حافظه اکنون در صفر ردیف دوباره می‌خواند (با همان شرط رجیستری) و فقط تکرار معتبر را می‌پذیرد.

```powershell
$env:OWNERSHIP_DISPOSABLE_DB_CONFIRM = 'danoa_ownership_test_<run>'
node backend/scripts/ownership/integration-test.js --execute
node backend/scripts/ownership/integration-test.js --execute --found-rows=off   # schema خالی جدید و جداگانه
```

## گیت‌های افزوده‌شده به runner
صفر ردیف برای گیرنده‌ی بدون grant؛ نشانگر بازیابی تکراری با مقادیر یکسان؛ **سد قطعی** (یک اتصال قفل `FOR UPDATE` را نگه می‌دارد، PATCH باید منتظر بماند و سپس با ردیف commit‌شده ارزیابی شود)؛ چندگیرنده‌ی grant (G3 قبلی). گزارش پایانی runner صراحتاً می‌گوید چه چیزی پوشش داده نشده: قطع اتصال پیش/پس از ack در COMMIT، **restore کامل پایگاه‌داده** (فقط کپی فایل‌های حافظه انجام می‌شود، نه drill کامل DB/media)، قطع برق، DDL نیمه‌کاره، و نسخه‌ی موتور Production.

## قرارداد sync با «نیت حساب» (سازگاری و استقرار)
- `POST /api/conversations/sync` اکنون **الزاماً** `expectedAccountId` (رشته‌ی ≤۱۹۱ نویسه) می‌خواهد. نبود/نامعتبر ⇒ `400 ACCOUNT_INTENT_REQUIRED`؛ عدم تطابق با principal احرازشده ⇒ `409 ACCOUNT_MISMATCH`، پیش از هر خواندن یا نوشتن. مقدار فقط ادعاست، احراز هویت نیست و هرگز principal را عوض نمی‌کند.
- `load` و `create`: اگر فرستاده شود بررسی می‌شود؛ نبودش قرارداد قبلی را نگه می‌دارد (فقط برای principal می‌خوانند/می‌سازند و محتوای ارسالی کلاینت را نمی‌نویسند).
- **پیامد استقرار:** کلاینتِ قدیمی (باندل کش‌شده‌ی بدون این فیلد) روی sync خطای 400 می‌گیرد تا صفحه بارگذاری شود. فرانت‌اند و بک‌اند باید با هم منتشر شوند؛ پنجره‌ی ناسازگاری فقط تا بارگذاری مجدد تب‌های باز است و هیچ داده‌ای در آن پنجره نوشته نمی‌شود (رد امن، نه پذیرش بی‌قید).
