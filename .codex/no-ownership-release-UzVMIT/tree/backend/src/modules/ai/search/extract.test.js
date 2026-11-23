'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { extractMainText, truncateText } = require('./extract');

const article = (extra = '') => `<!doctype html><html lang="fa"><head><title>آسمان آبی چرا؟</title>${extra}</head><body>
<nav>خانه | اخبار | تماس</nav>
<article><h1>چرا آسمان آبی است؟</h1>
${Array.from({ length: 6 }, (_, i) => `<p>پاراگراف شماره ${i + 1}: نور خورشید هنگام عبور از جو زمین پراکنده می‌شود و نور آبی بیشتر از نور قرمز پخش می‌شود، به همین دلیل آسمان در روز آبی دیده می‌شود.</p>`).join('\n')}
</article><footer>کپی‌رایت</footer></body></html>`;

test('the article text is extracted without menus, footers or markup', () => {
  const { title, text } = extractMainText(article(), 'https://example.ir/sky', { maxChars: 5000 });
  assert.match(title, /آسمان/);
  assert.match(text, /نور خورشید/);
  assert.doesNotMatch(text, /خانه \| اخبار/);
  assert.doesNotMatch(text, /کپی‌رایت/);
  assert.doesNotMatch(text, /<|>/);
});

test('scripts in a page are never run and never read', () => {
  const html = article('<script>document.body.innerHTML = ""; globalThis.__ran = true;</script>')
    .replace('<article>', '<article><script>window.evil = "DROP"</script>');
  const { text } = extractMainText(html, 'https://example.ir/sky');
  assert.match(text, /نور خورشید/);
  assert.doesNotMatch(text, /DROP/);
  assert.equal(globalThis.__ran, undefined);
});

test('a page wrapped in a form (common on older Persian sites) is still read', () => {
  const html = `<html><body><form id="aspnetForm"><div>${Array.from({ length: 5 }, () => '<p>قیمت دلار آزاد امروز در بازار تهران بر اساس آخرین معاملات ثبت‌شده اعلام شد.</p>').join('')}</div></form></body></html>`;
  assert.match(extractMainText(html, 'https://example.ir/p').text, /قیمت دلار آزاد/);
});

test('text is cut at the limit, on a boundary, and invisible controls are removed', () => {
  const long = `${'جمله‌ای کوتاه است. '.repeat(100)}`;
  const cut = truncateText(long, 200);
  assert.ok(cut.length <= 201);
  assert.ok(cut.endsWith('.') || cut.endsWith('…'));
  const { text } = extractMainText(`<html><body><p>${'سلام‮ دنیا '.repeat(40)}</p></body></html>`, 'https://example.ir/x');
  assert.doesNotMatch(text, /‮/);
});

test('empty input gives empty text', () => {
  assert.deepEqual(extractMainText('   ', 'https://example.ir/'), { title: '', text: '' });
});
