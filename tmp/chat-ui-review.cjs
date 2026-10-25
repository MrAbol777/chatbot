const { chromium } = require('C:/Users/Abolfazl/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');

const output = path.resolve(__dirname, '../output/chat-ui-review');
const phase = process.argv[2] || 'after';
const conversationId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const timestamp = new Date().toISOString();
const markdown = '## یک برنامهٔ ساده برای شروع\n\nبرای یادگیری بهتر، هر روز یک قدم کوچک بردار. این متن فارسی برای بررسی خوانایی و فاصلهٔ پاراگراف‌هاست.\n\n۱. هدف امروز را مشخص کن.\n۲. نتیجه را یادداشت کن.\n\nاز `console.log` برای نمایش نتیجه استفاده کن.\n\n```javascript\nconst message = "Hello Danoa";\nconsole.log(message);\n```\n\n| روز | تمرین | نتیجه |\n| --- | --- | --- |\n| شنبه | مرور یادداشت‌ها | شروع آرام |\n| یکشنبه | تمرین کوتاه | پیشرفت روزانه |\n\n> لازم نیست همه‌چیز را در یک روز انجام بدهی.\n\n' + 'می‌توانی برنامه را با زمان و علاقهٔ خودت هماهنگ کنی. '.repeat(12);
const conversations = [{ id: conversationId, title: 'برنامهٔ یادگیری من', pinned: false, createdAt: timestamp, updatedAt: timestamp, messages: [
  { role: 'user', content: 'برای شروع یادگیری برنامه‌نویسی یک برنامهٔ ساده پیشنهاد بده.', timestamp },
  { role: 'assistant', content: markdown, timestamp, streamStatus: 'completed', followups: ['برنامهٔ هفتگی بساز', 'از کجا شروع کنم؟'] }
] }, { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', title: 'ایده‌های یک داستان کوتاه', pinned: false, createdAt: '2026-01-01T12:00:00Z', updatedAt: '2026-01-01T12:00:00Z', messages: [] }];

async function seed(context, mode) {
  await context.addInitScript(({ mode, conversations }) => {
    localStorage.setItem('danoa_color_mode', mode);
    localStorage.setItem('chat_conversations', JSON.stringify(conversations));
    window.SpeechRecognition = class {
      start() { this.onstart?.(); }
      stop() { this.onend?.(); }
      abort() { this.onend?.(); }
    };
    if (navigator.mediaDevices) {
      navigator.mediaDevices.getUserMedia = async () => ({ getTracks: () => [{ stop() {} }] });
    }
  }, { mode, conversations });
  await context.route('**/api/**', async route => {
    const endpoint = new URL(route.request().url()).pathname;
    let body = { success: true, items: [] };
    if (endpoint === '/api/auth/session') body = { authenticated: true, provider: 'viana', authMethods: ['session'], userId: 'ui-preview', csrfToken: 'local-preview', profile: { id: 'ui-preview', name: 'سارا', age: 24 } };
    if (endpoint === '/api/auth/viana/config') body = { enabled: false };
    if (endpoint === '/api/noa/wallet') body = { wallet: { userId: 'ui-preview', balanceNoa: '1250', availableBalanceNoa: '1250', reservedBalanceNoa: '0' } };
    if (endpoint === '/api/conversations/load') body = { success: true, userId: 'ui-preview', items: [] };
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  await context.route(/https:\/\/(?!127\.0\.0\.1)/, route => route.abort());
}

async function metrics(page) {
  return page.evaluate(() => {
    const measure = selector => {
      const element = document.querySelector(selector);
      if (!element) return null;
      const box = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return { x: box.x, y: box.y, width: box.width, height: box.height, maxWidth: style.maxWidth, background: style.backgroundColor, color: style.color, display: style.display, overflowX: style.overflowX, fontWeight: style.fontWeight };
    };
    return { viewport: { width: innerWidth, height: innerHeight }, overflow: document.documentElement.scrollWidth > innerWidth, composer: measure('.danoa-input-shell'), capsule: measure('.chatgpt-composer-capsule'), messages: measure('.messages-area'), firstMessage: measure('.chatgpt-message-row'), title: measure('.chatgpt-hero-title'), header: measure('.chatgpt-header'), body: measure('.chatgpt-assistant-body p'), inlineCodeBlocks: document.querySelectorAll('.chatgpt-codeblock').length, nestedPre: document.querySelectorAll('pre pre').length };
  });
}

(async () => {
  await fs.mkdir(output, { recursive: true });
  const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5174', '--strictPort'], { cwd: path.resolve(__dirname, '../frontend'), windowsHide: true, stdio: 'ignore' });
  for (let attempt = 0; attempt < 40; attempt++) {
    try { if ((await fetch('http://127.0.0.1:5174')).ok) break; } catch {}
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  const browser = await chromium.launch({ executablePath: 'C:/Users/Abolfazl/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe', headless: true });
  const results = [];
  try {
    for (const viewport of [{ width: 1440, height: 1000 }, { width: 900, height: 900 }, { width: 390, height: 844 }, { width: 320, height: 740 }]) {
      for (const mode of ['light', 'dark']) {
        const context = await browser.newContext({ viewport, reducedMotion: 'reduce' });
        await seed(context, mode);
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.goto('http://127.0.0.1:5174/chat', { waitUntil: 'networkidle' });
        await page.locator('.chatgpt-composer-capsule').waitFor();
        await page.evaluate(() => document.fonts.ready);
        const empty = await metrics(page);
        await page.screenshot({ path: path.join(output, `${phase}-${viewport.width}-${mode}-empty.png`) });
        if (phase !== 'before') {
          assert.equal(await page.getByRole('button', { name: 'ورودی صوتی', exact: true }).count(), 1);
          assert.equal(await page.locator('.chatgpt-coral-voice-btn').count(), 0);
          await page.getByRole('button', { name: 'نوشتن داستان', exact: true }).click();
          assert.match(await page.getByRole('textbox', { name: 'نوشتن پیام' }).inputValue(), /داستان/);
          await page.getByRole('textbox', { name: 'نوشتن پیام' }).fill('');
          await page.getByRole('button', { name: 'ایده‌های بیشتر', exact: true }).click();
          await page.getByRole('dialog').waitFor();
          await page.locator('.starter-idea-card').first().click();
          assert.ok((await page.getByRole('textbox', { name: 'نوشتن پیام' }).inputValue()).length > 10);
          await page.getByRole('textbox', { name: 'نوشتن پیام' }).fill('');
          await page.getByRole('button', { name: 'باز کردن گزینه‌های پیوست' }).click();
          const popup = await page.getByRole('menu', { name: 'گزینه‌های پیوست' }).boundingBox();
          assert.ok(popup.x >= 0 && popup.x + popup.width <= viewport.width, 'attachment menu must fit the viewport');
          await page.getByRole('button', { name: 'بستن گزینه‌های پیوست' }).click();
          await page.getByRole('button', { name: 'ورودی صوتی', exact: true }).click();
          await page.getByRole('button', { name: 'لغو ضبط صدا' }).waitFor();
          if (viewport.width === 320) await page.screenshot({ path: path.join(output, `${phase}-${viewport.width}-${mode}-recording.png`) });
          await page.getByRole('button', { name: 'لغو ضبط صدا' }).click();
          if (viewport.width === 390) {
            await page.getByRole('button', { name: 'باز کردن پنل گفتگوها' }).click();
            await page.getByRole('button', { name: 'بستن سایدبار', exact: true }).waitFor();
            await page.locator('#chat-history-sidebar').evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished.catch(() => {}))));
            await page.screenshot({ path: path.join(output, `${phase}-${viewport.width}-${mode}-sidebar.png`) });
            await page.getByRole('button', { name: 'بستن سایدبار', exact: true }).click();
          }
        }
        await page.goto(`http://127.0.0.1:5174/c/${conversationId}`, { waitUntil: 'networkidle' });
        await page.locator('.chatgpt-message-row').first().waitFor();
        await page.evaluate(() => document.fonts.ready);
        await page.locator('.messages-area').evaluate(el => { el.scrollTop = 0; });
        const active = await metrics(page);
        await page.screenshot({ path: path.join(output, `${phase}-${viewport.width}-${mode}-conversation.png`) });
        if (phase !== 'before') {
          assert.equal(empty.overflow || active.overflow, false, 'page must not overflow horizontally');
          assert.ok(empty.composer.width <= 768, 'composer must follow the content width');
          assert.ok(Math.abs(empty.composer.width - active.composer.width) < 1, `empty and active widths must match: ${empty.composer.width} / ${active.composer.width}`);
          assert.equal(empty.capsule.background, active.capsule.background, 'composer colors must match between states');
          assert.equal(active.inlineCodeBlocks, 1, 'inline code must stay inline');
          assert.equal(active.nestedPre, 0, 'code blocks must not nest');
          assert.equal(errors.length, 0);
          await page.getByRole('textbox', { name: 'نوشتن پیام' }).fill('یک متن چندخطی برای بررسی کادر نوشتن\n'.repeat(8));
          const inputBox = await page.getByRole('textbox', { name: 'نوشتن پیام' }).boundingBox();
          assert.ok(inputBox.height <= 160 && inputBox.y + inputBox.height <= viewport.height, 'multiline composer must remain in the viewport');
          if (viewport.width === 390) await page.screenshot({ path: path.join(output, `${phase}-${viewport.width}-${mode}-multiline.png`) });
        }
        results.push({ width: viewport.width, mode, empty, active, errors });
        await context.close();
      }
    }
    await fs.writeFile(path.join(output, `${phase}-metrics.json`), JSON.stringify(results, null, 2));
    console.log(JSON.stringify(results.map(({ width, mode, empty, active, errors }) => ({ width, mode, emptyWidth: empty.composer.width, activeWidth: active.composer.width, sameColor: empty.capsule.background === active.capsule.background, overflow: empty.overflow || active.overflow, codeBlocks: active.inlineCodeBlocks, nestedPre: active.nestedPre, errors }))));
  } finally { await browser.close(); server.kill(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
