const { chromium } = require('C:/Users/Abolfazl/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const output = path.resolve(__dirname, '../output/chat-editorial/interactions');
const phase = process.argv[2] || 'after';
const baseUrl = 'http://127.0.0.1:5176';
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

async function metrics(page) {
  return page.evaluate(() => {
    const box = selector => {
      const el = document.querySelector(selector);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return { x: r.x, y: r.y, width: r.width, height: r.height, background: s.backgroundColor, color: s.color, radius: s.borderRadius, display: s.display };
    };
    return { viewport: { width: innerWidth, height: innerHeight }, overflow: document.documentElement.scrollWidth > innerWidth,
      composer: box('.danoa-input-shell'), capsule: box('.danoa-composer-capsule'), messages: box('.messages-area'),
      welcome: box('.chat-welcome, .chatgpt-empty-hero'), tools: box('.chat-starter-tools'), sidebar: box('#chat-history-sidebar'),
      code: box('.chatgpt-codeblock'), table: box('.chatgpt-assistant-body table') };
  });
}

(async () => {
  await fs.mkdir(output, { recursive: true });
  const browser = await chromium.launch({ executablePath: 'C:/Users/Abolfazl/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe', headless: true });
  const results = [];
  try {
    const widths = process.argv[3] ? [Number(process.argv[3])] : phase === 'before' ? [1440, 390] : [1440, 1200, 900, 390, 320];
    for (const width of widths) for (const mode of ['light', 'dark']) {
      const viewport = { width, height: width === 320 ? 740 : width === 390 ? 844 : 900 };
      const context = await browser.newContext({ viewport, reducedMotion: 'reduce', isMobile: width < 768, hasTouch: width < 768 });
      await seed(context, mode);
      const page = await context.newPage();
      const errors = [];
      let sentMessages = 0;
      page.on('pageerror', e => errors.push(e.message));
      page.on('request', r => { if (new URL(r.url()).pathname === '/api/chat') sentMessages++; });
      await page.goto(`${baseUrl}/chat`, { waitUntil: 'networkidle' });
      await page.locator('.danoa-composer-capsule').waitFor();
      await page.evaluate(() => document.fonts.ready);
      const empty = await metrics(page);
      await page.screenshot({ path: path.join(output, `${phase}-${width}-${mode}-empty.png`) });
      if (phase !== 'before') {
        assert.equal(empty.overflow, false);
        assert.ok(empty.composer.width <= 768.5);
        assert.ok(empty.capsule.y >= 56 && empty.capsule.y + empty.capsule.height <= viewport.height);
        assert.ok(empty.capsule.height >= 100, 'two-row composer');
        assert.ok(empty.tools.y >= empty.capsule.y + empty.capsule.height);
        assert.ok(empty.tools.y + empty.tools.height <= viewport.height);
        assert.equal(await page.locator('.chatgpt-shortcut-pill').count(), 0);
        await verifyInteractions(page, width, mode);
        assert.equal(sentMessages, 0, 'draft interactions never send automatically');
      }
      await page.goto(`${baseUrl}/c/${conversationId}`, { waitUntil: 'networkidle' });
      await page.locator('.chatgpt-message-row').first().waitFor();
      const conversation = await metrics(page);
      await page.screenshot({ path: path.join(output, `${phase}-${width}-${mode}-conversation.png`) });
      if (phase !== 'before' && width === 1440) {
        await page.locator('.messages-area').evaluate(el => { el.scrollTop = 0; });
        await page.screenshot({ path: path.join(output, `${phase}-${width}-${mode}-markdown.png`) });
      }
      if (phase !== 'before') {
        assert.equal(conversation.overflow, false);
        assert.equal(conversation.composer.width, empty.composer.width, 'same column in empty and active chat');
        assert.equal(conversation.capsule.background, empty.capsule.background);
        assert.equal(await page.locator('.chat-starter-tools').count(), 0);
        assert.equal(await page.locator('.chatgpt-codeblock').count(), 1);
        assert.equal(await page.locator('pre pre').count(), 0);
        assert.equal(await page.locator('p > code.chatgpt-inline-code').count(), 1);
        assert.equal(await page.locator('.chatgpt-assistant-body p').first().evaluate(el => getComputedStyle(el).fontWeight), '400');
        assert.equal(await page.locator('.chatgpt-codeblock__pre').evaluate(el => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)');
        assert.equal(await page.getByRole('region', { name: 'جدول پاسخ' }).count(), 1);
      }
      assert.equal(errors.length, 0, `no JavaScript errors: ${errors.join(', ')}`);
      results.push({ width, mode, empty, conversation, errors });
      console.log(JSON.stringify({ phase, width, mode, composerWidth: empty.composer.width, radius: empty.capsule.radius, errors }));
      await context.close();
    }
    await fs.writeFile(path.join(output, `${phase}${process.argv[3] ? `-${process.argv[3]}` : ''}-metrics.json`), JSON.stringify(results, null, 2));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });

async function verifyInteractions(page, width, mode) {
  const input = page.getByRole('textbox', { name: 'نوشتن پیام' });
  const capsule = page.locator('.danoa-composer-capsule');
  const assertInsideViewport = async locator => {
    const rect = await locator.boundingBox();
    const viewport = page.viewportSize();
    assert.ok(rect && rect.x >= -1 && rect.y >= -1 && rect.x + rect.width <= viewport.width + 1 && rect.y + rect.height <= viewport.height + 1, JSON.stringify({ rect, viewport }));
  };
  assert.equal(await page.getByRole('button', { name: 'ورودی صوتی', exact: true }).count(), 1);
  assert.equal(await page.locator('.chatgpt-coral-voice-btn').count(), 0);
  assert.equal(await input.evaluate(el => getComputedStyle(el).fontWeight), '400');
  for (const selector of ['.chatgpt-plus-circle', '.chatgpt-action-mic-btn', '.chat-starter-tools__button']) {
    for (const rect of await page.locator(selector).evaluateAll(els => els.map(el => ({ w: el.offsetWidth, h: el.offsetHeight })))) {
      assert.ok(rect.w >= 44 && rect.h >= 44, `${selector} touch target`);
    }
  }
  // Exercise each distinct interaction once per desktop/mobile theme pair.
  if (!((width === 1440 && mode === 'light') || (width === 390 && mode === 'dark') || width === 320)) return;
  await page.getByRole('button', { name: 'ایده‌های شروع', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.waitFor();
  await assertInsideViewport(dialog);
  const palette = await dialog.evaluate(el => ({ actual: getComputedStyle(el).backgroundColor, token: getComputedStyle(el).getPropertyValue('--chat-surface').trim() }));
  assert.ok(mode === 'dark' ? palette.actual === 'rgb(44, 43, 42)' : palette.actual === 'rgb(255, 255, 255)', JSON.stringify(palette));
  for (let i = 0; i < 35; i++) await page.keyboard.press('Tab');
  assert.ok(await dialog.evaluate(el => el.contains(document.activeElement)), 'dialog traps keyboard focus');
  const search = page.getByRole('searchbox', { name: 'جست‌وجوی ایده‌ها' });
  await search.fill('نام‌های به‌یادماندنی');
  assert.equal(await page.locator('.starter-idea-card').count(), 1);
  await page.screenshot({ path: path.join(output, `after-${width}-${mode}-ideas.png`) });
  await page.locator('.starter-idea-card').click();
  await dialog.waitFor({ state: 'hidden' });
  assert.ok((await input.inputValue()).includes('نام‌های کوتاه'));
  await input.fill('');
  await input.blur();
  await page.getByRole('button', { name: 'ورودی صوتی', exact: true }).click();
  await page.getByRole('button', { name: 'تأیید ورودی صوتی' }).waitFor();
  await page.evaluate(() => {
    const result = [{ transcript: 'سلام، این یک پیام صوتی آزمایشی است.' }];
    result.isFinal = true;
    window.__chatRecognition.onresult({ resultIndex: 0, results: [result] });
  });
  await assertInsideViewport(capsule);
  await page.screenshot({ path: path.join(output, `after-${width}-${mode}-recording.png`) });
  await page.getByRole('button', { name: 'تأیید ورودی صوتی' }).click();
  assert.ok((await input.inputValue()).includes('پیام صوتی آزمایشی'));
  await input.fill('');
  await input.blur();
  await page.getByRole('button', { name: 'ورودی صوتی', exact: true }).click();
  await page.getByRole('button', { name: 'لغو ضبط صدا' }).click();
  assert.equal(await input.inputValue(), '');
  await input.fill(Array(12).fill('متن فارسی و English برای بررسی کادر چندخطی').join('\n'));
  const longName = 'تصویر-آزمایشی-با-نام-بلند-'.repeat(8) + '.png';
  await page.locator('.chat-composer input[type=file]').setInputFiles({ name: longName, mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64') });
  await page.locator('.image-thumb-wrap').waitFor();
  await input.blur();
  await assertInsideViewport(capsule);
  const copy = await page.locator('.image-thumb-copy strong').evaluate(el => ({ title: el.title, whiteSpace: getComputedStyle(el).whiteSpace, overflow: getComputedStyle(el).overflow }));
  assert.equal(copy.title, longName);
  assert.equal(copy.whiteSpace, 'nowrap');
  assert.equal(copy.overflow, 'hidden');
  const attachmentBackground = await page.locator('.image-thumb-wrap').evaluate(el => getComputedStyle(el).backgroundColor);
  assert.equal(attachmentBackground, mode === 'dark' ? 'rgb(27, 26, 25)' : 'rgb(241, 240, 237)');
  await page.screenshot({ path: path.join(output, `after-${width}-${mode}-attachment.png`) });
  await page.getByRole('button', { name: 'باز کردن گزینه‌های پیوست' }).click();
  await assertInsideViewport(page.getByRole('menu', { name: 'گزینه‌های پیوست' }));
  await page.keyboard.press('Escape');
  assert.equal(await page.getByRole('menu', { name: 'گزینه‌های پیوست' }).count(), 0);
  if (width <= 390) {
    // VisualViewport shrinking mirrors keyboard opening without changing layout viewport.
    await input.focus();
    await page.evaluate(() => {
      Object.defineProperty(window.visualViewport, 'height', { configurable: true, value: 400 });
      window.visualViewport.dispatchEvent(new Event('resize'));
    });
    await page.waitForTimeout(120);
    const rect = await capsule.boundingBox();
    assert.ok(rect.y + rect.height <= 400.5, 'composer above virtual keyboard');
    assert.ok(await page.locator('.workspace-sidebar').evaluate(el => el.getBoundingClientRect().height <= 400.5), 'sidebar follows visible viewport');
    await page.evaluate(() => { delete window.visualViewport.height; window.visualViewport.dispatchEvent(new Event('resize')); });
    const originalViewport = page.viewportSize();
    await page.setViewportSize({ width, height: 400 });
    await input.blur();
    await assertInsideViewport(capsule);
    await page.screenshot({ path: path.join(output, `after-${width}-${mode}-short-draft.png`) });
    await page.setViewportSize(originalViewport);
  }
  await page.getByRole('button', { name: 'حذف تصویر', exact: true }).click();
  assert.equal(await page.locator('.image-thumb-wrap').count(), 0);
  await input.fill('');
  await input.blur();
  if (width === 1440 && mode === 'light') {
    const tools = [['ساخت تصویر', '/studio/image'], ['ساخت ویدیو', '/studio/video'], ['نوشتن داستان و سناریو', '/studio/story'], ['شخصیت‌سازی', '/studio/characters']];
    for (const [name, pathname] of tools) {
      await page.getByRole('button', { name, exact: true }).click();
      await page.waitForURL(`**${pathname}`);
      await page.goto(`${baseUrl}/chat`, { waitUntil: 'networkidle' });
    }
  }
}

