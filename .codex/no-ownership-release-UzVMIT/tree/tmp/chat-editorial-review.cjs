const { chromium } = require('C:/Users/Abolfazl/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const output = path.resolve(__dirname, '../output/chat-editorial');
const base = 'http://127.0.0.1:5176';
const timestamp = new Date().toISOString();
const id = index => `aaaaaaaa-aaaa-4aaa-8aaa-${String(index).padStart(12, '0')}`;
const samples = [
  ['سلام و احوال‌پرسی', 'سلام', 'سلام دوست من! 😊 چقدر خوب شد که اومدی! من دانوآ هستم.\n\nچطور می‌تونم امروز کمکت کنم یا چی دوست داری با هم انجام بدیم؟'],
  ['Planning a trip', 'Help me plan a trip.', 'Let’s build a simple plan.\n\nWe can start with your destination, budget, and the time you have.'],
  ['برنامهٔ یادگیری', 'برای یادگیری برنامه‌نویسی کمکم کن.', '## یک برنامهٔ ساده برای شروع\n\nاز `console.log` برای نمایش نتیجه استفاده کن. با تمرین کوتاه روزانه شروع کن.\n\n```javascript\nconst message = "Hello Danoa";\nconsole.log(message);\n// ' + 'a_long_identifier_'.repeat(20) + '\n```\n\n| روز | تمرین | نتیجه |\n| --- | --- | --- |\n| شنبه | مرور یادداشت‌ها | شروع آرام |\n| یکشنبه | تمرین کوتاه | پیشرفت روزانه |\n\n' + 'می‌توانی برنامه را با زمان و علاقهٔ خودت هماهنگ کنی. '.repeat(15)]
];
const conversations = samples.map(([title, user, content], index) => ({ id: id(index + 1), title, pinned: false, createdAt: timestamp, updatedAt: timestamp, messages: [
  { role: 'user', content: user, timestamp },
  { role: 'assistant', content, timestamp, streamStatus: 'completed' }
] }));

async function setup(context, mode) {
  await context.addInitScript(({ mode, conversations }) => {
    localStorage.setItem('danoa_color_mode', mode);
    localStorage.setItem('chat_conversations', JSON.stringify(conversations));
    window.SpeechRecognition = class { start() { this.onstart?.(); } stop() { this.onend?.(); } abort() { this.onend?.(); } };
    navigator.mediaDevices.getUserMedia = async () => ({ getTracks: () => [{ stop() {} }] });
    const originalFetch = window.fetch;
    window.fetch = (input, options) => {
      const url = typeof input === 'string' ? input : input.url;
      if (new URL(url, location.href).pathname !== '/api/chat') return originalFetch(input, options);
      const payload = JSON.parse(options.body);
      const encoder = new TextEncoder();
      const stream = new ReadableStream({ start(controller) {
        window.__replyStream = controller;
        const common = { turnId: payload.turnId, attemptId: payload.attemptId, conversationId: payload.conversationId };
        controller.enqueue(encoder.encode(JSON.stringify({ ...common, type: 'meta', intent: 'chat' }) + '\n'));
        controller.enqueue(encoder.encode(JSON.stringify({ ...common, type: 'delta', delta: 'سلام! آماده‌ام کمکت کنم.' }) + '\n'));
        options.signal?.addEventListener('abort', () => controller.error(new DOMException('Stopped', 'AbortError')), { once: true });
      } });
      return Promise.resolve(new Response(stream, { status: 200, headers: { 'Content-Type': 'application/x-ndjson' } }));
    };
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

async function measure(page) {
  return page.evaluate(() => {
    const box = selector => {
      const el = document.querySelector(selector);
      if (!el) return null;
      const rect = el.getBoundingClientRect(), style = getComputedStyle(el);
      return { x: rect.x, right: rect.right, y: rect.y, bottom: rect.bottom, width: rect.width, height: rect.height, direction: style.direction, align: style.textAlign, background: style.backgroundColor, display: style.display };
    };
    return { overflow: document.documentElement.scrollWidth > innerWidth, composer: box('.danoa-input-shell'), capsule: box('.danoa-composer-capsule'), user: box('.chatgpt-user-bubble'), row: box('.chatgpt-message-row.assistant'), content: box('.chat-reply__content'), avatar: box('.chat-reply__identity .bot-avatar'), selected: box('.sidebar-thread.is-active') };
  });
}

(async () => {
  await fs.mkdir(output, { recursive: true });
  const browser = await chromium.launch({ executablePath: 'C:/Users/Abolfazl/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe', headless: true });
  const results = [];
  try {
    for (const width of [1920, 1440, 900, 390, 320]) for (const mode of ['light', 'dark']) {
      const height = width < 768 ? 844 : 1000;
      const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce', isMobile: width < 768, hasTouch: width < 768 });
      await setup(context, mode);
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      for (let sample = 1; sample <= 3; sample++) {
        await page.goto(`${base}/c/${id(sample)}`, { waitUntil: 'networkidle' });
        await page.locator('.chat-reply__content').waitFor();
        await page.evaluate(() => document.fonts.ready);
        await page.locator('.messages-area').evaluate(el => { el.scrollTop = 0; });
        const data = await measure(page);
        assert.equal(data.overflow, false, `${width} ${mode} ${sample}: no page overflow`);
        assert.ok(Math.abs(data.content.right - data.user.right) <= 1.5, `shared right edge: ${JSON.stringify(data)}`);
        assert.ok(Math.abs(data.row.x - data.composer.x) <= 1.5 && Math.abs(data.row.width - data.composer.width) <= 1.5, 'same conversation/composer column');
        assert.equal(data.content.direction, sample === 2 ? 'ltr' : 'rtl');
        assert.ok(await page.locator('.chat-reply__content').evaluate(el => getComputedStyle(el).fontFamily.includes('Danoa Chat')), 'Persian chat font applied');
        assert.ok(await page.evaluate(() => document.fonts.check('16px "Danoa Chat"')), 'bundled chat font loaded');
        assert.ok(data.avatar.width >= 30 && data.avatar.display !== 'none');
        if (sample === 3) {
          assert.equal(await page.locator('pre pre').count(), 0);
          assert.equal(await page.locator('.chatgpt-codeblock__pre').evaluate(el => getComputedStyle(el).direction), 'ltr');
          assert.ok(await page.locator('.chatgpt-codeblock__pre').evaluate(el => el.scrollWidth > el.clientWidth), 'long code scrolls inside its block');
        }
        if (sample === 1 && width < 768) {
          for (const rect of await page.locator('.chatgpt-action-btn').evaluateAll(buttons => buttons.map(el => ({ width: el.offsetWidth, height: el.offsetHeight })))) assert.ok(rect.width >= 44 && rect.height >= 44);
        }
        await page.screenshot({ path: path.join(output, `${width}-${mode}-${['', 'greeting', 'english', 'markdown'][sample]}.png`) });
        results.push({ width, mode, sample, ...data });
      }
      if (width === 390 || width === 1440) {
        await page.goto(`${base}/chat`, { waitUntil: 'networkidle' });
        const input = page.getByRole('textbox', { name: 'نوشتن پیام' });
        await input.fill('یک پیام برای بررسی شروع پاسخ');
        await input.evaluate(el => { window.__composerElement = el; });
        await page.getByRole('button', { name: 'ارسال پیام', exact: true }).click();
        await page.locator('.streaming-bubble .chat-reply__status').waitFor();
        assert.ok(await input.evaluate(el => el === window.__composerElement), 'textarea retained across first send');
        await page.getByRole('button', { name: 'توقف پاسخ', exact: true }).waitFor();
        await page.screenshot({ path: path.join(output, `${width}-${mode}-streaming.png`) });
        await page.getByRole('button', { name: 'توقف پاسخ', exact: true }).click();
        await page.getByText('پاسخ متوقف شد.', { exact: true }).waitFor();
        assert.equal(await page.locator('.chat-reply__status').count(), 0);
      }
      await page.goto(`${base}/chat`, { waitUntil: 'networkidle' });
      await page.locator('.chat-welcome').waitFor();
      const field = await page.getByRole('textbox', { name: 'نوشتن پیام' }).boundingBox();
      const attach = await page.getByRole('button', { name: 'باز کردن گزینه‌های پیوست', exact: true }).boundingBox();
      assert.ok(field.y + field.height <= attach.y + 1, 'writing area above control row');
      await page.screenshot({ path: path.join(output, `${width}-${mode}-welcome.png`) });
      if (width === 320) {
        await page.setViewportSize({ width, height: 400 });
        const data = await measure(page);
        const tools = await page.locator('.chat-starter-tools').boundingBox();
        assert.ok(data.capsule.bottom <= 400 && tools.y + tools.height <= 400, 'short screen fits');
      }
      assert.deepEqual(errors, []);
      console.log(`${width} ${mode}: passed`);
      await context.close();
    }
    await fs.writeFile(path.join(output, 'metrics.json'), JSON.stringify(results, null, 2));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });

