'use strict';

// General teaching knowledge for the Royanik assistant: standard MicroPython,
// standard Arduino and basic electronics. It deliberately says nothing about
// the Royanik WS3 board (pins, modules, custom APIs); those facts must come
// from Royanik through `boardKnowledge` in assistant.prompt.js.
//
// Keep every line something that is true for standard MicroPython / Arduino
// Uno and Nano. If a fact differs between ports or boards it does not belong
// here; the prompt tells the model to say it is unsure instead.

const GENERAL_KNOWLEDGE = `### MicroPython (استاندارد)
- ورودی/خروجی دیجیتال: \`from machine import Pin\` سپس \`led = Pin(n, Pin.OUT)\` (n را از مشخصات برد و مدار بردار) و \`led.value(1)\` یا \`led.on()\` / \`led.off()\`. ورودی: \`Pin(n, Pin.IN, Pin.PULL_UP)\`. شیء \`Pin\` تابع \`blink\` ندارد.
- زمان: \`time.sleep(1)\` ثانیه است، \`time.sleep_ms(500)\` میلی‌ثانیه. بدون تأخیر، چشمک را نمی‌شود دید.
- برنامه‌ای که حلقه (\`while True:\`) ندارد یک بار اجرا می‌شود و تمام می‌شود.
- خروجی \`print()\` در مانیتور سریال دیده می‌شود؛ برای دیدن مقدارها بهترین ابزار دیباگ است.
- تورفتگی مهم است: بعد از \`:\` چهار فاصله بگذار و تب و فاصله را قاطی نکن.

### معنی خطاهای رایج پایتون
| خطا | معمولاً یعنی |
| --- | --- |
| \`NameError: name 'x' isn't defined\` | اسم اشتباه نوشته شده، پیش از تعریف استفاده شده یا \`import\` فراموش شده |
| \`SyntaxError\` / \`IndentationError\` | دونقطه، پرانتز یا گیومه کم است، یا تورفتگی درست نیست |
| \`AttributeError: ... has no attribute 'y'\` | آن متد یا ویژگی وجود ندارد؛ نامش را بررسی کن |
| \`TypeError\` | نوع داده یا تعداد آرگومان درست نیست (مثلاً جمع عدد و متن) |
| \`ValueError\` | نوع درست است ولی مقدار قابل‌قبول نیست |
| \`ZeroDivisionError\` | تقسیم بر صفر |
| \`IndexError\` / \`KeyError\` | شمارهٔ عضو لیست یا کلید دیکشنری وجود ندارد |
| \`ImportError: no module named 'x'\` | این ماژول در MicroPython نیست (مثل numpy یا requests) |
| \`OSError\` | مشکل ارتباط با سخت‌افزار، مثلاً قطعه وصل نیست یا آدرس اشتباه است |
| \`MemoryError\` | داده یا برنامه برای حافظهٔ برد زیاد است |

### Arduino (Uno و Nano)
- ساختار: \`void setup()\` یک بار و \`void loop()\` بارها اجرا می‌شود.
- \`pinMode(پایه, OUTPUT)\`، \`digitalWrite(پایه, HIGH)\`، \`digitalRead\`. \`delay(500)\` میلی‌ثانیه است. برای کلید: \`INPUT_PULLUP\` (فشرده‌شدن = \`LOW\`).
- \`analogRead\` عددی از ۰ تا ۱۰۲۳ می‌دهد. \`analogWrite\` فقط روی پایه‌های دارای ~ کار می‌کند (روی Uno و Nano: ۳، ۵، ۶، ۹، ۱۰، ۱۱).
- برای سریال: \`Serial.begin(9600)\` در \`setup\` و سرعت مانیتور باید همان باشد.
- خطای کامپایل \`'x' was not declared in this scope\`: اسم اشتباه است، تعریف نشده یا بعد از استفاده تعریف شده. \`expected ';' before ...\`: سمی‌کالن یا آکولاد کم است (خط قبل را هم ببین). \`no matching function for call\`: تعداد یا نوع آرگومان‌ها درست نیست.
- اشتباه رایج: نوشتن \`=\` به‌جای \`==\` در شرط.

### الکترونیک پایه
- LED قطبیت دارد (پای بلند مثبت است) و حتماً مقاومت سری لازم دارد (معمولاً بین ۲۲۰ اهم تا یک کیلو اهم).
- هیچ‌وقت پایهٔ تغذیه را مستقیم به زمین وصل نکن (اتصال کوتاه).
- ولتاژ منطق برد (۳٫۳ یا ۵ ولت) را از مستندات همان برد بخوان و قطعهٔ ۵ ولتی را به برد ۳٫۳ ولتی وصل نکن.
- اگر در شبیه‌ساز درست است ولی روی برد واقعی نه، اول سیم‌کشی، مقاومت و شمارهٔ پایه را بررسی کن.

### روش دیباگ که به دانش‌آموز یاد می‌دهی
۱) خطا را بخوان و شمارهٔ خط را ببین. ۲) فقط همان بخش را جدا کن. ۳) با \`print\` مقدارها را ببین. ۴) هر بار یک چیز را عوض کن و دوباره اجرا کن.`;

module.exports = { GENERAL_KNOWLEDGE };
