const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { renderToStaticMarkup } = require('../frontend/node_modules/react-dom/server');
const React = require('../frontend/node_modules/react');
const output = path.resolve(__dirname, '../output/chat-icons');
const entries = [
  ['پنل گفتگوها', 'sidebar', 'sidebar-panel', 20, 20],
  ['جستجو', 'search', 'search', 20, 20],
  ['گفتگوی جدید', 'new-chat', 'new-chat', 20, 20],
  ['ابزارها', 'grid', 'grid', 20, 20],
  ['کیف پول', 'credit-card', 'wallet', 20, 20],
  ['پشتیبانی', 'question', 'headset', 20, 20],
  ['تنظیمات', 'settings', 'settings', 17, 20],
  ['تصویر', 'studio-image', 'studio-image', 16, 18],
  ['ویدیو', 'studio-video', 'studio-video', 16, 18],
  ['داستان', 'story', 'story', 16, 18],
  ['شخصیت', 'family', 'user', 16, 18],
  ['ایده‌ها', 'lightbulb', 'lightbulb', 16, 18],
  ['پیوست', 'plus', 'plus', 20, 20],
  ['ورودی صوتی', 'mic', 'mic', 20, 20],
  ['کپی پاسخ', 'copy', 'copy', 15, 18],
  ['پسندیدن', 'thumbs-up', 'thumbs-up', 15, 18],
  ['نپسندیدن', 'thumbs-down', 'thumbs-down', 15, 18],
  ['خواندن پاسخ', 'volume', 'volume', 15, 18],
  ['تولید مجدد', 'retry', 'retry', 15, 18]
];
(async () => {
  await fs.mkdir(output, { recursive: true });
  const { createServer } = await import(pathToFileURL(path.resolve(__dirname, '../frontend/node_modules/vite/dist/node/index.js')).href);
  const server = await createServer({ root: path.resolve(__dirname, '../frontend'), server: { middlewareMode: true }, appType: 'custom' });
  let icons;
  try {
    const { default: Icon } = await server.ssrLoadModule('/src/components/Icon.tsx');
    const before = process.argv[2] === 'before';
    icons = entries.map(([label, oldName, newName, oldSize, newSize]) => ({ label, svg: renderToStaticMarkup(React.createElement(Icon, { name: before ? oldName : newName, size: before ? oldSize : newSize, 'aria-hidden': true })) }));
    await fs.writeFile(path.join(output, `${before ? 'before' : 'after'}-icons.json`), JSON.stringify(icons, null, 2));
    if (before) return;
    const previous = JSON.parse(await fs.readFile(path.join(output, 'before-icons.json'), 'utf8'));
    const rows = icons.map((icon, i) => `<div class="row"><span>${icon.label}</span><div class="old">${previous[i].svg}</div><div class="new">${icon.svg}</div></div>`).join('');
    const panels = ['light', 'dark'].map(mode => `<section class="${mode}"><h2>${mode === 'light' ? 'روشن' : 'تیره'}</h2><div class="row labels"><span>کاربرد</span><span>قبلی</span><span>جدید</span></div>${rows}</section>`).join('');
    const html = `<!doctype html><html lang="fa" dir="rtl"><meta charset="utf-8"><title>آیکون‌های دانوآ</title><style>@font-face{font-family:Vazir;src:url('${pathToFileURL(path.resolve(__dirname, '../frontend/src/assets/fonts/Vazirmatn[wght].woff2')).href}')}*{box-sizing:border-box}body{margin:0;background:#eae8e4;font-family:Vazir,Tahoma;padding:28px;color:#292724}h1{font-size:24px;font-weight:500;margin:0 0 8px}p{font-size:14px;margin:0 0 22px;color:#666}main{display:grid;grid-template-columns:1fr 1fr;gap:20px}section{padding:20px 24px;border-radius:18px}h2{font-size:18px;font-weight:500;margin:0 0 12px}.light{background:#faf9f7;color:#505050}.dark{background:#222120;color:#c3c3c3}.row{display:grid;grid-template-columns:minmax(0,1fr) 80px 80px;align-items:center;height:38px;border-top:1px solid #8882;font-size:14px}.row>div{display:grid;place-items:center}.row>span:not(:first-child){text-align:center}.old{color:inherit}.labels{font-size:12px;color:#999}.new{color:inherit}svg{display:block}</style><h1>آیکون‌های دانوآ · خطی نرم</h1><p>نمادهای ساده‌تر، اندازه‌های هماهنگ و معنی روشن‌تر؛ مقایسه در اندازهٔ واقعی رابط.</p><main>${panels}</main></html>`;
    await fs.writeFile(path.join(output, 'comparison.html'), html);
  } finally { await server.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });

