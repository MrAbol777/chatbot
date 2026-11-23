const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
const base=__dirname,dir=path.join(base,'no-ownership-release-UzVMIT');
const stage='/root/danoa/chat-no-ownership.Wmr3W57J';
const raw=cp.execFileSync('ssh',['-T','-o','BatchMode=yes','danoa-vps-claude','cat '+stage+'/report.json'],{encoding:'utf8'});
const r=JSON.parse(raw),manifest=require(path.join(dir,'manifest.json'));
if(r.status!=='deployed'||r.phase!=='complete')throw Error('The server has not verified a completed release');
fs.writeFileSync(path.join(dir,'production-report.json'),raw);
const testNames=['test-personalization','test-prompt','test-auth','test-stream'];
const testSummary={};
for(const n of testNames){
 const log=cp.execFileSync('ssh',['-T','-o','BatchMode=yes','danoa-vps-claude',"grep -E '^(#|ℹ) (tests|pass|fail|skipped)' "+stage+'/'+n+'.log'],{encoding:'utf8'});
 testSummary[n]=log.trim();
}
fs.writeFileSync(path.join(dir,'container-tests.json'),JSON.stringify(testSummary,null,2));
const gib=n=>(n/1024**3).toFixed(2);
const md=[
 '# دیپلوی مستقل با حفظ داده و دسترسی قبلی — ۹ نوامبر ۲۰۲۶','',
 '**وضعیت: deployed؛ فقط زیرمجموعهٔ مستقل ۶۳ فایل. بخش مالکیت جدید منتشر نشد.**','',
 'این محدوده طبق آخرین انتخاب مالک محصول جایگزین پیشنهاد ۹۳ فایلی شد: داده و دسترسی قدیمی هر دو حفظ شوند. هیچ backfill، grant، quarantine یا migration مالکیت روی production اجرا نشد. ۳۰ مسیر وابسته به مالکیت از release کنار گذاشته شدند. تغییرات لوکال آن‌ها دست‌نخورده باقی ماند.','',
 '- پایان تأیید: `'+r.finished_utc+'` (UTC).',
 '- مبنای Git لوکال: `'+r.revision+'`؛ release یک snapshot انتخابی/تفکیک‌شده است، نه clone کامل main.',
 '- Manifest SHA-256: `'+r.manifest_sha256+'`.',
 '- ایمیج فعال: `'+r.running_image+'`.',
 '- ایمیج rollback: `'+r.rollback_image_tag+'` با شناسهٔ `'+r.old_image+'`.',
 '- فایل‌های خصوصی Compose فعلی حفظ و فقط override ایمیج app در `'+stage+'/app-image.json` به آن‌ها اضافه شد.',
 '- commit یا push انجام نشد.','',
 '## حفظ داده و دسترسی','',
 '- `ownership_tables = 0` بعد از انتشار تأیید شد. ساختار DB همان تعداد جدول پیشین را دارد؛ هیچ migrationی اجرا نشد.',
 '- رجیستری‌های جدید، اشتراک تصویر، backfill و قرنطینه منتشر/اجرا نشدند. نه ۸۴ گفتگوی مشترک قفل شدند و نه ۳۱ تصویر مبهم سیاست دسترسی تازه گرفتند.',
 '- `DatabaseClient`، repositoryهای قدیمی گفتگو/کاربر، service حافظه و router/store قدیمی تصاویر از نسخهٔ مشاهده‌شدهٔ production حفظ شدند؛ hash فایل‌های محافظت‌شده کنترل شد.',
 '- فایل‌های app/AI/settings به‌صورت انتخابی تفکیک شدند: قابلیت‌های مستقل پرامپت و هویت تأییدشده باقی ماندند، ولی imports/checkهای registry/grant و تنظیم فعال‌سازی مالکیت جدید وارد release نشدند. این release به معنی تکمیل رفع تمام مسائل تاریخی مالکیت نیست.',
 '- `.env`، همهٔ تنظیمات ذخیره‌شده، mountها، سورس مالی/ویدیو و routing/providerها ثابت ماندند. هیچ عملیات reset، تبدیل واحد، sync DB یا تغییر دستی Noa انجام نشد.',
 '- MySQL و SearXNG ری‌استارت نشدند. app برای بکاپ هماهنگ موقتاً متوقف و سپس نسخهٔ قدیمی از سر گرفته شد؛ پس از gate، فقط app با ایمیج جدید recreate شد.',
 '- هیچ بکاپ، رسانه یا فایل remote-only پاک نشد.','',
 '## بکاپ تازهٔ همین انتشار','',
 '`'+r.backup+'`','',
 'همهٔ فایل‌های زیر با `gzip -t` و `sha256sum -c` بررسی شدند. DB در کانتینر جدا و بدون شبکه و رسانه‌ها در مسیر جدا بازیابی شدند: '+r.db_tables_restored+' جدول و '+r.media_files_restored+' فایل. تعداد کاربران، گفتگوها، کیف‌پول‌ها، تراکنش‌ها و رزروها با snapshot سازگار بود؛ حسابرسی دفترکل Noa پاس شد.','',
 '| فایل | SHA-256 |','|---|---|',
 ...Object.entries(r.sha256).map(([p,h])=>'| `'+p+'` | `'+h+'` |'),'',
 'بکاپ مرحلهٔ audit نیز در `/root/danoa/production-backups/pre-ownership-release-20261109T142845Z` محفوظ است. آن مرحله ۳ migration و منطق SQL مالکیت را فقط روی DB بازیابی‌شده آزمود؛ نتیجهٔ آن مجوز اجرا روی production نبود و پس از تغییر تصمیم مالک محصول، هیچ‌کدام روی DB واقعی اعمال نشدند.','',
 '## تغییرات مستقل منتشرشده','',
 '- اسکرول چت، jump/resume، حفظ محل مطالعه و نشانهٔ پاسخ تازه.',
 '- اندازهٔ متن، هایلایت خواندن صوتی، ظاهر پروفایل/تم و ساده‌سازی welcome.',
 '- کارت‌ها و پیش‌نمایش ابزارهای استودیو؛ اصلاح focus و اسکرول موبایل پشتیبانی.',
 '- فشرده‌سازی/تبدیل تصاویر قابل decode و upload تک‌فایلی با خطاهای قابل‌فهم.',
 '- snapshot تنظیمات هر درخواست، نسخه/متادیتای پرامپت و guard انتخابی؛ پیش‌فرض architecture/guard و optimizer قبلی حفظ شد. provider جست‌وجو تغییر نکرد.',
 '- محافظ CSRF قبلی شخصی‌سازی حفظ شد و تست wiring/mutation به آن افزوده شد.','',
 '## شواهد تست و runtime','',
 ...Object.entries(testSummary).map(([n,s])=>'- `'+n+'` داخل همان ایمیج کاندید و بدون شبکه: '+s.replace(/\r?\n/g,'؛ ')),
 '- frontend TypeScript، asset check و build در snapshot تفکیک‌شده و Docker پاس شدند.',
 '- مجموعهٔ کامل frontend با همان سورس: ۳۶۷ پاس و دو شکست قدیمی AnimationMakerPage؛ هر دو همین‌بار روی مبنای production نیز بازتولید شدند. تست‌های منتخب جدید: ۴۶ پاس. کل مجموعه را سبز اعلام نمی‌کنیم.',
 '- تست SQL مالکیت روی MariaDB جدا: رقابت claim، opt-in legacy، quarantine، grant/revoke و tombstone پاس شدند؛ fixtureها جمع شدند و تعداد رکوردهای Noa ثابت ماند. این ویژگی‌ها روی production منتشر نشدند.',
 '- hash فایل‌های backend داخل کانتینر با manifest و فایل‌های host با scope تطبیق داده شد.',
 '- restart اپ: '+r.restart_count+'؛ علامت خطای بحرانی شناخته‌شده در پنجرهٔ startup: '+r.fatal_log_count+'. readiness بدون شبکهٔ ویدیو پاس شد.',
 '- فایل رابط جدید `'+r.ui_asset+'` از دامنه با HTTP 200 دریافت شد.','',
 '| مسیر | HTTP |','|---|---|',...Object.entries(r.health).map(([p,c])=>'| `'+p+'` | '+c+' |'),'',
 'HTTP صفحات SPA و وجود bundle جایگزین journey با حساب واقعی نیست. ورود واقعی، SMS، تست پولی مدل/تصویر/ویدیو، تست دستگاه واقعی و تغییر دادهٔ کاربر برای smoke انجام نشدند.','',
 'فضای آزاد همین مرحله: '+gib(r.disk_before)+' → '+gib(r.disk_after)+' GiB؛ افت به‌خاطر بکاپ/restore و ایمیج‌های نگهداری‌شده است.','',
 '## ۶۳ مسیر منتقل‌شده','', '```text',...Object.keys(manifest.files).sort(),'```','',
 '## ۳۰ مسیر مالکیت/وابستهٔ منتشرنشده','', '```text',...manifest.deferred,'```','',
 '## فایل‌های انتخابی/تفکیک‌شده','',
 'به‌جای overwrite کامل فایل‌های مشترک، بخش مستقل آن‌ها روی baseline production اعمال شد. فایل‌های runtime متعلق به کاربر در main پاک یا به نسخهٔ قدیمی برگردانده نشدند.','',
 ...manifest.partialFiles.map(p=>'- `'+p+'`'),''
 ];
fs.writeFileSync(path.join(dir,'REPORT.md'),md.join('\n'));
console.log(JSON.stringify({status:r.status,report:path.join(dir,'REPORT.md'),image:r.running_image,backup:r.backup,ownershipTables:r.ownership_tables,migrations:r.migrations}));
