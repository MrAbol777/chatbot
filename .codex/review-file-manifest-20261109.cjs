const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..'),dir=path.join(__dirname,'comparison-2026-11-09T14-08-27-126Z');
const r=require(path.join(dir,'comparison.json'));
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const reasons={
 'backend/package.json':'اضافه‌شدن فرمان‌های تست پرامپت/مالکیت؛ dependencies ثابت',
 'backend/schema.mysql.sql':'تعریف مرجعٔ سه جدول مالکیت؛ import کامل schema مجاز نیست',
 'backend/src/app.js':'اتصال registry و کنترل دسترسی تصاویر؛ حذف CSRF موجود در VPS باید حفظ/اصلاح شود',
 'backend/src/server.js':'جابجایی ترتیب شروع nightly نسبت به refresh نرخ؛ قابلیت مالی تازه نیست',
 'backend/src/modules/conversation-memory/conversation-context-builder.service.js':'تفاوت در فاصله‌گذاری/ترکیب شخصی‌سازی در پرامپت',
 'backend/src/modules/personalization/personalization.test.js':'لوکال تست CSRF نسخهٔ production را ندارد؛ نباید محافظ/تست از دست برود',
 'backend/src/modules/ai/ai.controller.js':'هویت فقط از principal، کنترل مالکیت قبل از هزینه، snapshot تنظیمات و فلگ optimizer چت',
 'backend/src/modules/ai/ai.service.js':'هویت تأییدشده، snapshot تنظیمات، نسخه/متادیتای پرامپت و guard انتخابی legacy/precise',
 'backend/src/modules/conversation-memory/conversation-memory.service.js':'مالکیت حافظه فقط از conversation_owners؛ بدون fallback قدیمی',
 'backend/src/modules/conversation-memory/conversation-document-leak-guard.js':'افزودن guard ساختاری precise به‌صورت opt-in؛ پیش‌فرض legacy',
 'backend/src/modules/conversation-memory/conversation-document-leak-guard.fixtures.js':'fixture مصنوعی تست guard؛ اثر runtime ندارد',
 'backend/src/modules/conversations/service.js':'حذف شناسایی کاربر از profile ورودی؛ تعداد syncهای ردشده',
 'backend/src/repositories/ConversationRepository.js':'کنترل مالکیت نوشتن/ذخیره/sync گفتگو',
 'backend/src/repositories/ConversationOwnershipRepository.js':'registry مالکیت UUID؛ quarantine مشترک‌ها؛ legacy claim پیش‌فرض خاموش',
 'backend/src/repositories/ImageOwnershipRepository.js':'ثبت مالک تصویر، مجوزهای مشاهده/استفاده و لغو اشتراک',
 'backend/src/repositories/DatabaseClient.js':'ایجاد خودکار سه جدول و ایندکس مالکیت هنگام startup',
 'backend/src/repositories/UserRepository.js':'حفظ tombstone مالکیت و لغو grant هنگام حذف حساب؛ بدون reset مالی در deploy',
 'backend/src/repositories/index.js':'اتصال تنظیم مالکیت legacy به repository',
 'backend/src/modules/settings/defaults.js':'فلگ‌های legacy/composed، optimizer چت، guard و مالکیت legacy',
 'backend/src/modules/uploads/uploads.routes.js':'دسترسی فایل فقط برای مالک یا گیرندهٔ مجاز',
 'backend/src/modules/uploads/image-authorization.service.js':'تصمیم مشترک view/use_in_chat؛ deny تصویر بدون registry',
 'backend/src/modules/uploads/image-sharing.routes.js':'API اشتراک با حساب مشخص؛ افزودن/لیست/ویرایش/لغو grant',
 'backend/src/modules/uploads/uploaded-image-store.js':'ثبت مالکیت هنگام upload و خواندن فقط بعد از مجوز',
 'backend/src/modules/conversations/conversation-access.js':'کنترل متمرکز مالک گفتگو پیش از استفاده',
 'frontend/src/App.tsx':'اتصال اسکرول/اندازه متن، آپلود تک‌فایلی و فشرده‌سازی؛ حذف پیشنهادهای شروع',
 'frontend/src/components/chat/useChatScrollAnchor.ts':'بازگشت به جای مطالعه، رفتن به پایین، علامت پاسخ تازه و retry anchoring',
 'frontend/src/components/chat/ChatMessageItem.tsx':'هایلایت واژهٔ در حال خواندن و توقف خودکار/پیگیری اسکرول',
 'frontend/src/components/chat/speechHighlight.ts':'نگاشت متن DOM به Range برای هایلایت گفتار',
 'frontend/src/components/chat/ChatWelcome.tsx':'ساده‌سازی welcome و حذف پیشنهادهای سؤال اولیه',
 'frontend/src/components/chat/ChatInputBar.tsx':'پشتیبانی handler غیرهمزمان انتخاب تصویر',
 'frontend/src/components/chat/ChatScrollControls.css':'ظاهر jump، resume، علامت پاسخ و هایلایت گفتار',
 'frontend/src/services/chatImageUpload.ts':'هر فایل یک درخواست؛ مدیریت JSON/HTML، 401/413/429/5xx',
 'frontend/src/utils/prepareImageForUpload.ts':'کاهش ابعاد/کیفیت تصاویر بزرگ و تبدیل فرمت در صورت پشتیبانی مرورگر',
 'frontend/src/components/ProfileForm.tsx':'کنترل اندازهٔ متن در تنظیمات پروفایل',
 'frontend/src/theme/textSize.ts':'ذخیره و اعمال اندازهٔ متن مستقل از تم',
 'frontend/src/theme/textSize.css':'توکن‌های اندازهٔ متن کوچک/معمولی/بزرگ',
 'frontend/src/studio/StudioToolPreview.tsx':'پیش‌نمایش بصری ابزارهای استودیو',
 'frontend/src/studio/StudioPage.tsx':'متن/چینش هاب استودیو',
 'frontend/src/studio/StudioToolCard.tsx':'کارت ابزار با preview و عنوان/آیکن',
 'frontend/src/studio/studio.types.ts':'تعریف تایپ ابزارهای هاب استودیو',
 'frontend/src/components/Icon.tsx':'آیکن‌های لازم برای رابط جدید',
 'frontend/src/support/SupportCenter.tsx':'اصلاح focus، اسکرول تیکت موبایل و نشانه‌گذاری دسترس‌پذیری',
 'frontend/src/support/SupportCenter.css':'ظاهر واکنش‌گرای صفحهٔ پشتیبانی',
 'backend/migrations/060_app_conversations_conversation_id_index.sql':'ایندکس conversation_id؛ additive/idempotent',
 'backend/migrations/061_uploaded_images_and_grants.sql':'دو جدول uploaded_images و image_access_grants؛ بدون backfill',
 'backend/migrations/062_conversation_owners.sql':'جدول conversation_owners؛ بدون تعیین مالک گفتگوهای قدیمی',
 'backend/scripts/ownership/backfill-conversation-owners.sql':'اسکریپت اجرایی مجزا، نه migration؛ هر اجرا/مالک‌گذاری نیازمند تأیید مستقل',
 'backend/scripts/audit-historical-ownership.js':'ابزار audit تاریخی؛ در این بررسی روی پیام‌های واقعی اجرا نشد',
 'backend/scripts/ownership/README.md':'روال audit و تصمیم دستی برای backfill قدیمی',
 'backend/src/modules/ownership/historical-ownership-audit.js':'منطق audit تاریخی؛ فقط ابزار، نه مسیر عادی اپ',
 'backend/src/testing/fake-db.js':'دیتابیس مصنوعی برای تست؛ اتصال به production ندارد',
 'AGENTS.md':'قواعد شاخه‌ها و main؛ اثر runtime ندارد',
 'docs/operations.md':'دستورالعمل عملیاتی؛ اثر runtime ندارد'
};
function role(p){
 if(p.startsWith('.agents/')||p.startsWith('.claude/'))return 'ابزار/skill توسعه — خارج از runtime پیشنهادی';
 if(p==='AGENTS.md'||p.startsWith('docs/'))return 'مستندات';
 if(p.startsWith('backend/migrations/'))return 'migration کنترل‌شده';
 if(p.startsWith('backend/scripts/')||p==='backend/src/modules/ownership/historical-ownership-audit.js')return 'ابزار مالکیت — منتقل، اجرا نشود';
 if(p==='backend/schema.mysql.sql')return 'schema مرجع — import نشود';
 if(/\.test\.[jt]sx?$/.test(p)||p.includes('/testing/')||p.endsWith('.fixtures.js'))return 'تست/fixture';
 return 'کد/manifest برنامه';
}
function reason(p){
 if(reasons[p])return reasons[p];
 if(/\.test\.[jt]sx?$/.test(p))return 'تست تغییر مربوط به '+path.basename(p).replace('.test','');
 if(p.endsWith('.css'))return 'استایل مشترک، RTL، موبایل/دسکتاپ یا تم؛ همراه مصرف‌کننده منتقل شود';
 if(p.startsWith('backend/src/modules/image-understanding/'))return 'عبور userId تأییدشده و الزام مجوز تصویر پیش از vision';
 if(p.startsWith('backend/src/modules/prompting/'))return 'آماده‌سازی architecture legacy، نسخه/identity و فلگ‌ها؛ بدون فعال‌سازی composed';
 if(p.startsWith('.agents/')||p.startsWith('.claude/'))return 'فایل توسعه/دستورالعمل، لازم برای اجرای production نیست';
 return 'تغییر یا وابستگی لازم؛ مسیر دقیق و hash در manifest';
}
const rows=[...r.changed.map(x=>({...x,status:'ویرایش'})),...r.added.map(x=>({...x,status:'جدید'}))].sort((a,b)=>a.path.localeCompare(b.path));
const drift=rows.filter(f=>!fs.existsSync(path.join(root,f.path))||hash(fs.readFileSync(path.join(root,f.path)))!==f.sha256).map(f=>f.path);
console.log(JSON.stringify({localChangedDuringReview:drift}));
const data=rows.map(f=>({...f,role:role(f.path),review:reason(f.path)}));
fs.writeFileSync(path.join(dir,'reviewed-file-manifest.json'),JSON.stringify({comparedAt:r.comparedAt,revision:r.localCommit,productionImage:r.containers['chatbot-app'].image,localChangedDuringReview:drift,files:data,remoteOnlyPreserve:r.remoteOnly,lineEndingsOnly:r.lineEndingsOnly},null,2));
const table=['# بررسی فایل‌به‌فایل لوکال در برابر VPS','','وضعیت فعلی: فقط گزارش؛ هیچ deploy، migration، backup یا restart انجام نشده.','','| وضعیت | فایل | دسته | نتیجهٔ بررسی |','|---|---|---|---|',...data.map(f=>'| '+f.status+' | \\'+f.path+'\\ | '+f.role+' | '+f.review+' |')];
// Backticks kept separate from the table expression for safe generation.
for(let i=5;i<table.length;i++)table[i]=table[i].replace(/\\([^\\]+)\\/g,(_,p)=>'`'+p+'`');
table.push('','## مسیرهای فقط موجود روی VPS — حفظ شوند','',...r.remoteOnly.map(p=>'- `'+p+'`'),'','## فقط تفاوت پایان خط — نیازی به deploy ندارد','',...r.lineEndingsOnly.map(p=>'- `'+p+'`'));
fs.writeFileSync(path.join(dir,'FILES.md'),table.join('\n')+'\n');
console.log(JSON.stringify({fileCount:data.length,groups:data.reduce((o,x)=>(o[x.role]=(o[x.role]||0)+1,o),{})}));
