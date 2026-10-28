const { chromium } = require('C:/Users/Abolfazl/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const output = path.resolve(__dirname, '../output/chat-header-removal');
const phase = process.argv[2] || 'after';
const baseUrl = 'http://127.0.0.1:5183';
const conversationId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const timestamp = new Date().toISOString();
const markdown = '## یک برنامهٔ ساده برای شروع\n\nهر روز یک قدم کوچک بردار و نتیجه را یادداشت کن. این متن فارسی برای بررسی خوانایی و فاصلهٔ پاراگراف‌هاست.\n\nاز `console.log` برای نمایش نتیجه استفاده کن.\n\n```javascript\nconst message = "Hello Danoa";\nconsole.log(message);\n```\n\n| روز | تمرین | نتیجه |\n| --- | --- | --- |\n| شنبه | مرور یادداشت‌ها | شروع آرام |\n| یکشنبه | تمرین کوتاه | پیشرفت روزانه |\n\n' + 'می‌توانی برنامه را با زمان و علاقهٔ خودت هماهنگ کنی. '.repeat(25);
const conversations = [{ id: conversationId, title: 'برنامهٔ یادگیری من', pinned: false, createdAt: timestamp, updatedAt: timestamp, messages: [
  { role: 'user', content: 'برای شروع یادگیری برنامه‌نویسی یک برنامهٔ ساده پیشنهاد بده.', timestamp },
  { role: 'assistant', content: markdown, timestamp, streamStatus: 'completed', followups: ['برنامهٔ هفتگی بساز', 'از کجا شروع کنم؟'] }
] }];

async function seed(context, mode) {
  await context.addInitScript(({ mode, conversations }) => {
    localStorage.setItem('danoa_color_mode', mode);
    localStorage.setItem('chat_conversations', JSON.stringify(conversations));
    window.SpeechRecognition = class {
      constructor() { window.__chatRecognition = this; }
      start() { this.onstart?.(); }
      stop() { this.onend?.(); }
      abort() { this.onend?.(); }
    };
    navigator.mediaDevices.getUserMedia = async () => ({ getTracks: () => [{ stop() {} }] });
  }, { mode, conversations });
  await context.route('**/api/**', async route => {
    const endpoint = new URL(route.request().url()).pathname;
    let body = { success: true, items: [] };
    if (endpoint === '/api/auth/session') body = { authenticated: true, provider: 'viana', authMethods: ['session'], userId: 'chat-preview', csrfToken: 'local-preview', profile: { id: 'chat-preview', name: 'Abolfazl Dostgol', age: 24 } };
    if (endpoint === '/api/auth/viana/config') body = { enabled: false };
    if (endpoint === '/api/noa/wallet') body = { exchangeRate: { tomanPerNoa: '1000' }, wallet: { availableBalanceNoa: '7866666654.606003', reservedBalanceNoa: '0' } };
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  await context.route(/https:\/\//, route => route.abort());
}


const { spawn } = require('node:child_process');
(async () => {
  await fs.mkdir(output, { recursive: true });
  const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5183', '--strictPort'], { cwd: path.resolve(__dirname, '../frontend'), windowsHide: true, stdio: 'ignore' });
  let browser;
  try {
    for (let i = 0; i < 40; i++) {
      try { if ((await fetch(baseUrl)).ok) break; } catch {}
      await new Promise(r => setTimeout(r, 250));
    }
    browser = await chromium.launch({ executablePath: 'C:/Users/Abolfazl/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe', headless: true });
    const results = [];
    for (const width of [1440, 900, 390, 320]) {
      const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce' });
      await seed(context, 'dark');
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      const states = [];
      for (const route of ['/chat', `/c/${conversationId}`]) {
        await page.goto(baseUrl + route, { waitUntil: 'networkidle' });
        await page.locator('.danoa-composer-capsule').waitFor();
        if (route !== '/chat') await page.locator('.chatgpt-message-row').first().waitFor();
        await page.evaluate(() => document.fonts.ready);
        const metrics = await page.evaluate(() => {
          const messages = document.querySelector('.messages-area').getBoundingClientRect();
          const card = document.querySelector('.chat-card');
          const input = document.querySelector('.danoa-composer-capsule').getBoundingClientRect();
          return { headerCount: document.querySelectorAll('.chat-card > header, .chatgpt-header, .top-bar').length,
            areas: getComputedStyle(card).gridTemplateAreas, rows: getComputedStyle(card).gridTemplateRows,
            top: messages.top, bottom: messages.bottom, composerBottom: input.bottom,
            overflow: document.documentElement.scrollWidth > innerWidth };
        });
        assert.equal(metrics.headerCount, 0);
        assert.ok(!metrics.areas.includes('header'));
        assert.equal(metrics.overflow, false);
        assert.ok(metrics.composerBottom <= 900);
        if (route !== '/chat') assert.equal(metrics.top, 0, 'message scroll area starts at the top');
        await page.screenshot({ path: path.join(output, `${width}-${route === '/chat' ? 'empty' : 'conversation'}.png`) });
        if (width < 1200) {
          const trigger = page.getByRole('button', { name: 'باز کردن پنل گفتگوها', exact: true });
          await trigger.click();
          await page.getByRole('dialog', { name: 'تاریخچه و ناوبری دانوآ' }).waitFor();
          await page.keyboard.press('Escape');
          await page.waitForFunction(() => document.activeElement?.classList.contains('chat-sidebar-launcher'));
        } else {
          assert.equal(await page.locator('.chat-sidebar-launcher').isVisible(), false);
          await page.getByRole('button', { name: 'بستن سایدبار', exact: true }).click();
          await page.getByRole('button', { name: 'باز کردن سایدبار', exact: true }).click();
        }
        states.push({ route, ...metrics });
      }
      assert.deepEqual(errors, []);
      results.push({ width, states });
      await context.close();
    }
    await fs.writeFile(path.join(output, 'metrics.json'), JSON.stringify(results, null, 2));
    console.log(JSON.stringify(results));
  } finally {
    if (browser) await browser.close();
    server.kill();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
