# دستیار رویانیک (Royanik Assistant)

دستیار هوشمند دانوآ برای دانش‌آموزان داخل رویانیک: توضیح خطا، ریویوی کد و کمک در دیباگ. دستیار پروژهٔ باز دانش‌آموز را با ابزارهای **فقط‌خواندنی** رویانیک (`royanik-assistant/1`) می‌خواند و جواب را زنده (SSE) برمی‌گرداند.

> وضعیت: پیاده‌سازی و آزمون با سرویس ساختگی کامل است. **به‌صورت پیش‌فرض خاموش است** و تا همهٔ مقادیر زیر تنظیم نشوند هیچ مسیری ثبت نمی‌شود. فعال‌سازی روی سرور واقعی تابع قوانین release دانوآ است (پشتیبان، تأیید دامنهٔ تغییر).

## ۱. معماری

```text
مرورگر دانش‌آموز (رویانیک)
  │ ۱) درخواست باز کردن دستیار
  ▼
سرور رویانیک ── POST /api/partner/royanik/sessions (Bearer: کلید شریک) ──► دانوآ
  │ ◄── token کوتاه‌مدت (۱۵ دقیقه) ──────────────────────────────────────────┘
  │ ۲) iframe  https://danoa.ir/embed/royanik#token=…&parent=https://royanick.com
  ▼
صفحهٔ چت دانوآ (داخل iframe)
  │ ۳) POST /api/royanik/assistant/chat (Bearer: token) ← SSE
  ▼
دانوآ ── حلقهٔ ایجنت ── مدل (IranRouter)
  │ ابزارها: project.read / lesson.read / simulation.result
  ▼
API رویانیک (Bearer: کلید رویانیک) ← صف فرمان ← مرورگر دانش‌آموز ← نتیجه
```

- دانش‌آموز **حساب دانوآ لازم ندارد**. رویانیک هویت او را تأیید می‌کند و دانوآ فقط یک نشست کوتاه‌مدت می‌سازد که به همان دانش‌آموز و همان تب بسته است.
- سقف روزانه را رویانیک می‌دهد (پیش‌فرض ۲۰ پیام برای هر دانش‌آموز، قابل‌تنظیم از پنل مدیریت).
- هیچ پیام یا کدی در پایگاه‌داده ذخیره نمی‌شود. تاریخچهٔ گفت‌وگو فقط در حافظهٔ صفحه می‌ماند.

## ۲. کارهایی که رویانیک باید بکند

1. در سرور خود یک **کلید شریک** (حداقل ۲۴ نویسهٔ تصادفی) از دانوآ بگیرد و فقط روی سرور نگه دارد.
2. هر وقت دانش‌آموز دستیار را باز کرد، از سرور خودش `POST /api/partner/royanik/sessions` را صدا بزند.
3. صفحهٔ دانوآ را با `iframe` و token در **fragment** (نه query) باز کند.
4. در `postMessage` به رویدادهای زیر گوش بدهد (بخش ۵).
5. کلید `royanik-assistant/1` برای دانوآ بسازد (scopeهای `projects.read`, `editor.read`, `circuit.read`, `terminal.read`) و آدرس HTTPS محیط آزمایش را بدهد.

## ۳. API

### ۳.۱. باز کردن نشست (سرور رویانیک → دانوآ)

```http
POST /api/partner/royanik/sessions
Authorization: Bearer <ROYANIK_PARTNER_API_KEY>
Content-Type: application/json

{ "userKey": "<شناسهٔ تأییدشدهٔ دانش‌آموز>", "editorId": "<UUID تب باز>", "ttlSeconds": 900 }
```

`ttlSeconds` اختیاری است (۶۰ تا ۳۶۰۰). دانوآ پیش از صدور token از API رویانیک می‌پرسد که این تب واقعاً باز است و مال همین دانش‌آموز است.

پاسخ `201`:

```json
{
  "token": "<opaque>",
  "expiresAt": "2026-12-19T12:15:00.000Z",
  "embedPath": "/embed/royanik",
  "limits": { "dailyLimit": 20, "remaining": 20 }
}
```

| HTTP | `error.code` | معنی |
| --- | --- | --- |
| 401 | `PARTNER_AUTH_REQUIRED` | کلید شریک نادرست یا غایب |
| 404 | `USER_NOT_FOUND` | رویانیک این دانش‌آموز را نمی‌شناسد |
| 409 | `EDITOR_UNAVAILABLE` | تب باز نیست یا مال این دانش‌آموز نیست |
| 422 | `INVALID_REQUEST` | بدنهٔ نامعتبر |
| 429 | `RATE_LIMITED` | بیش از ۱۲۰ درخواست در دقیقه |
| 502 / 503 | `HAMDARS_AUTH_REQUIRED`, `INSUFFICIENT_SCOPE`, `UNAVAILABLE` | مشکل در اتصال دانوآ به رویانیک |

### ۳.۲. گفت‌وگو (صفحهٔ embed → دانوآ)

```http
POST /api/royanik/assistant/chat
Authorization: Bearer <token>
Content-Type: application/json

{ "messages": [ { "role": "user", "content": "چرا خطا داد؟" } ] }
```

- فقط نقش‌های `user` و `assistant` پذیرفته می‌شود (نقش `system` و `tool` رد می‌شود). آخرین پیام باید `user` باشد.
- سقف‌ها: ۲۴ پیام، ۶۰۰۰ نویسه برای هر پیام، ۲۴۰۰۰ نویسه در کل.
- هم‌زمان فقط یک جواب برای هر دانش‌آموز؛ نرخ ۲۰ درخواست در دقیقه.

پاسخ `text/event-stream` با رویدادهای زیر:

| رویداد | داده |
| --- | --- |
| `status` | `{ "phase": "started" }` |
| `tool_start` | `{ "id", "tool": "project.read" \| "lesson.read" \| "simulation.result" }` |
| `tool_end` | `{ "id", "tool", "ok", "code" }` |
| `delta` | `{ "text": "…" }` (تکه‌های جواب) |
| `done` | `{ "usage", "toolCalls", "limits": { "dailyLimit", "remaining" } }` |
| `error` | `{ "code": "ASSISTANT_UNAVAILABLE", "message" }` (از سهمیه کم نمی‌شود) |

خطاهای پیش از شروع استریم، JSON هستند: `401 TOKEN_INVALID | TOKEN_EXPIRED`، `409 CHAT_IN_PROGRESS`، `422 INVALID_REQUEST`، `429 DAILY_LIMIT_REACHED | RATE_LIMITED`، `503 ASSISTANT_DISABLED`.

قطع شدن اتصال یا بستن صفحه، مدل را متوقف می‌کند. اگر هنوز متنی تولید نشده بود، پیام از سهمیه برمی‌گردد.

### ۳.۳. سهمیهٔ باقی‌مانده

`GET /api/royanik/assistant/session` با همان token، بدون مصرف سهمیه: `{ "expiresAt", "limits": { "dailyLimit", "remaining" } }`.

## ۴. جاسازی (embed)

```html
<iframe
  src="https://danoa.ir/embed/royanik#token=TOKEN&parent=https%3A%2F%2Froyanick.com&theme=light"
  title="دستیار رویانیک"
  allow="clipboard-write"
  style="border:0;width:100%;height:100%"></iframe>
```

| پارامتر fragment | معنی |
| --- | --- |
| `token` | token نشست؛ صفحه آن را می‌خواند و بلافاصله از نوار آدرس پاک می‌کند |
| `parent` | origin دقیق صفحهٔ میزبان (فقط `https://…` یا localhost برای توسعه). پیام‌ها فقط به همین origin می‌روند و فقط از همین origin پذیرفته می‌شوند |
| `theme` | `light` یا `dark` |

**CSP:** صفحه فقط وقتی قابل‌embed است که `ROYANIK_EMBED_ANCESTORS` تنظیم باشد. دانوآ برای همین یک مسیر `X-Frame-Options` را برمی‌دارد و `Content-Security-Policy: frame-ancestors 'self' <origins>` می‌گذارد. بقیهٔ صفحه‌ها همچنان قابل‌embed نیستند.

**COOP/COEP:** دانوآ برای همین مسیر `Cross-Origin-Resource-Policy: cross-origin` می‌گذارد. اگر رویانیک برای اجرای WebAssembly (`SharedArrayBuffer`) از `Cross-Origin-Embedder-Policy: require-corp` استفاده می‌کند، ممکن است سند iframe هم COEP لازم داشته باشد (یا رویانیک باید به `credentialless` برود). این مورد هنوز با تنظیم واقعی رویانیک آزمایش نشده و باید در آزمون مشترک بررسی شود.

### پروتکل postMessage

همهٔ پیام‌ها `{ source: "danoa-royanik-assistant", type, … }` هستند.

| جهت | `type` | کاربرد |
| --- | --- | --- |
| دانوآ → رویانیک | `ready` | نشست تأیید شد |
| دانوآ → رویانیک | `session-expired` | token تمام شد؛ رویانیک token تازه بسازد |
| دانوآ → رویانیک | `limit-reached` | سهمیهٔ امروز تمام شد |
| دانوآ → رویانیک | `close` | دکمهٔ بستن |
| رویانیک → دانوآ | `session` + `token` | token تازه |
| رویانیک → دانوآ | `theme` + `theme` | `light` یا `dark` |

## ۵. امنیت

- **کلیدها:** کلید رویانیک و کلید شریک فقط در `.env` سرور دانوآ و سرور رویانیک‌اند؛ در URL، لاگ، مرورگر یا prompt نمی‌روند. کلید شریک چندتایی است تا بدون قطع سرویس عوض شود.
- **token:** امضای HMAC-SHA256، حداکثر یک ساعت، حاوی فقط `userKey` و `editorId`. مدل هرگز شناسهٔ دانش‌آموز یا تب را انتخاب نمی‌کند؛ سرور آن را به ابزارها می‌بندد.
- **تزریق دستور:** هر چیز خوانده‌شده از پروژه (کد، کامنت، نام بلوک) دادهٔ دانش‌آموز است و با یادآوری صریح به مدل داده می‌شود. فاز اول فقط ابزار خواندنی دارد، پس حتی در بدترین حالت چیزی تغییر نمی‌کند.
- **ابزارهای رزروشده** (`python.apply`، `blocks.patch` …) هرگز فرستاده نمی‌شوند.
- **حریم خصوصی:** لاگ‌ها شناسهٔ هش‌شده، نتیجه و زمان دارند؛ متن پیام و کد دانش‌آموز را ندارند. صفحهٔ embed تحلیل‌گر (Clarity) را بارگذاری نمی‌کند.
- **هزینه:** سقف روزانه، یک جواب هم‌زمان، سقف دورهای ابزار (۴) و سقف کل فراخوانی ابزار (۸ در هر پرسش).

## ۶. تنظیمات

### متغیرهای محیطی (`deploy/env.production.example`)

| متغیر | کاربرد |
| --- | --- |
| `ROYANIK_ASSISTANT_ENABLED` | `true` برای روشن‌کردن ماژول |
| `ROYANIK_INTEGRATION_ENABLED`, `ROYANIK_BASE_URL`, `ROYANIK_API_KEY` | اتصال دانوآ به API رویانیک |
| `ROYANIK_PARTNER_API_KEYS` | کلید(های) شریک، جداشده با ویرگول، هرکدام حداقل ۲۴ نویسه |
| `ROYANIK_SESSION_SECRET` | حداقل ۳۲ نویسه |
| `ROYANIK_SESSION_TTL_SECONDS` | ۶۰ تا ۳۶۰۰، پیش‌فرض ۹۰۰ |
| `ROYANIK_EMBED_ANCESTORS` | originهای مجاز برای iframe، با ویرگول |
| `IRANROUTER_API_KEY` | کلید مدل (از قبل برای چت موجود است) |

### تنظیمات پنل مدیریت (دستهٔ AI)

`royanik.assistant.enabled` (کلید خاموش/روشن بدون deploy، پیش‌فرض خاموش)، `royanik.assistant.model`، `royanik.assistant.daily_limit`، `royanik.assistant.max_tool_rounds`.

### فهرست فعال‌سازی

1. `npm run test:royanik` و `npx vitest run src/royanik-embed` در محیط build سبز باشد.
2. مقادیر بالا در `.env` تنظیم شود، سپس `royanik.assistant.enabled` از پنل روشن شود.
3. با یک حساب و پروژهٔ آزمایشی و **سقف هزینهٔ مصوب**، یک آزمون زنده با مدل انجام شود (قابلیت tool-calling مدل هنوز روی سرویس واقعی آزمایش نشده است).
4. آزمون مشترک: کشف تب، `project.read`، رد نسخهٔ قدیمی، `simulation.result`، رد ابزارهای رزروشده.
5. بعد از تأیید، با نشست‌های محدود به چند دانش‌آموز شروع شود.

## ۷. اجرای محلی

```powershell
node backend/scripts/royanik-assistant-demo.js   # API ساختگی + مدل ساختگی روی پورت 3000
cd frontend; npm run dev                         # صفحه روی 5173
```

آدرس آماده (با token) در خروجی اسکریپت چاپ می‌شود. این دمو هیچ پایگاه‌داده، کلید یا شبکه‌ای لازم ندارد.

## ۸. محدودیت‌های شناخته‌شده

| مورد | توضیح |
| --- | --- |
| سهمیه در حافظه است | با راه‌اندازی مجدد صفر می‌شود و بین چند process مشترک نیست. برای چند process باید فروشگاه پایگاه‌داده‌ای جایگزین شود؛ رابط آماده است (`take/refund/peek`). |
| تأخیر ابزارها | مرورگر رویانیک صف را هر ۵ ثانیه می‌خواند، پس هر ابزار چند ثانیه طول می‌کشد. با push یا poll سریع‌تر هنگام باز بودن پنل بهتر می‌شود. |
| فقط خواندن | تغییر کد و بلوک بعد از توافق روی قرارداد فاز دوم اضافه می‌شود؛ پیشنهاد در [royanik-assistant-phase2.md](./royanik-assistant-phase2.md). |
| دانش برد | مشخصات پایه‌های WS3 و API مجاز MicroPython هنوز از رویانیک نرسیده؛ تا آن موقع مدل مجاز به حدس نیست (`assistant.prompt.js`). |
| تاریخچه | فقط در حافظهٔ صفحه است و با بازآوری صفحه پاک می‌شود. |
| محدودسازی دسترسی | کلید رویانیک در سطح سرویس scope دارد. تا رویانیک دسترسی هر نشست را به یک دانش‌آموز نبندد، امنیت این بخش به درست‌بودن `userKey` ارسالی از سمت رویانیک وابسته است. |

## ۹. آزمون و فایل‌ها

- بک‌اند: `backend/src/modules/royanik-integration/` (کلاینت قرارداد، ابزارها، سرور ساختگی) و `backend/src/modules/royanik-assistant/` (نشست، حلقهٔ ایجنت، مسیرها، هدرهای embed).
- فرانت‌اند: `frontend/src/royanik-embed/`.
- آزمون: `npm run test:royanik` (بک‌اند)، `npx vitest run src/royanik-embed src/entryRoute.test.ts` (فرانت‌اند).
