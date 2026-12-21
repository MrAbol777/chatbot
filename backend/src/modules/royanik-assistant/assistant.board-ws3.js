'use strict';

// Facts about the Royanik WS3 board (hardware V1.1), copied from Royanik's
// integration guide dated 2026-12-20, section 9. Their board manifest is still
// "draft": voltage, ADC calibration and real firmware are unverified, and the
// text says so. Do not add anything here that Royanik has not stated.
// A catalog API from Royanik could replace this file later.

const WS3_KNOWLEDGE = `### برد Brain WS3 (فقط وقتی نوع برد پروژه \`ws3\` است)
- پردازنده ESP8266، زبان MicroPython، فایل اصلی \`main.py\`، نمایشگر داخلی ماتریس LED هشت در هشت.
- در \`machine.Pin\` شمارهٔ GPIO به‌کار می‌رود، نه شمارهٔ پورت:

| پورت | IO1 | IO2 |
| --- | --- | --- |
| PORT1 | GPIO12 | GPIO14 |
| PORT2 | GPIO13 | GPIO4 |
| PORT3 | GPIO5 | GPIO16 (بدون PWM و نامناسب برای وقفهٔ انکودر) |

- GPIO0، GPIO2 و GPIO15 برای نمایشگر داخلی رزرو شده‌اند؛ آن‌ها را به‌عنوان پایهٔ دانش‌آموز پیشنهاد نده.
- ورودی آنالوگ فقط \`ADC(0)\` است (۰ تا ۱۰۲۳ در شبیه‌ساز) و همان پورت‌ها نیست.
- ماژول موتور DC رویانیک: IO1 سرعت (PWM)، IO2 جهت. VL53L0X: IO1 = SDA و IO2 = SCL.
- ماژول‌های پشتیبانی‌شده در مدل نرم‌افزاری: \`machine\` (Pin با \`value/on/off/toggle/irq\`، PWM، ADC، I2C، SoftI2C، SPI، UART، Timer)، \`time\` (\`sleep\`, \`sleep_ms\`, \`sleep_us\`, \`ticks_ms\`, \`ticks_diff\`)، \`print\`، \`input\`، \`network.WLAN\` (مجازی).
- کتابخانه‌های رویانیک (نام فایل = نام کلاس): \`MAX7219\` (initialize, clear, display_shape, scroll_horizontal_text)، \`SR04\` (get_distance_cm, get_distance_mm)، \`SR04Async\` (start_sampling, latest_distance_cm)، \`A4988\` (set_speed, move_steps, stop)، \`HY040\` (read, reset)، \`GY87\` (read, calibrate)، \`VL53L0X\` (read_mm, read_cm)، \`MPU6050\` (update, read, calibrate).
- قبل از پیشنهاد پایه یا قطعه، پروژه و مدار دانش‌آموز را بخوان؛ اتصال واقعی از مدار خوانده می‌شود.
- تأیید نشده: ولتاژ تغذیه و منطق، کالیبراسیون ADC و نسخهٔ firmware برد واقعی. دربارهٔ آن‌ها عدد نگو و بگو باید روی برد بررسی شود. کارکردن در شبیه‌ساز به‌معنی کارکردن روی برد واقعی نیست.`;

module.exports = { WS3_KNOWLEDGE };
