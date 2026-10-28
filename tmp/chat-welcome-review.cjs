const { chromium } = require('C:/Users/Abolfazl/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const output = path.resolve(__dirname, '../output/chat-welcome');
const base = 'http://127.0.0.1:5186';

async function seed(context, mode, name) {
  await context.addInitScript(mode => {
    localStorage.setItem('danoa_color_mode', mode);
    Math.random = () => 0;
  }, mode);
  await context.route('**/api/**', async route => {
    const endpoint = new URL(route.request().url()).pathname;
    let body = { success: true, items: [] };
    if (endpoint === '/api/auth/session') body = { authenticated: true, provider: 'viana', authMethods: ['session'], userId: 'welcome-preview', csrfToken: 'local-preview', profile: { id: 'welcome-preview', name, age: 24 } };
    if (endpoint === '/api/auth/viana/config') body = { enabled: false };
    if (endpoint === '/api/noa/wallet') body = { exchangeRate: { tomanPerNoa: '1000' }, wallet: { availableBalanceNoa: '100', reservedBalanceNoa: '0' } };
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  await context.route(/https:\/\//, route => route.abort());
}

async function newChat(page, width) {
  if (width < 1200) await page.getByRole('button', { name: 'باز کردن پنل گفتگوها', exact: true }).click();
  await page.getByRole('button', { name: 'گفتگوی جدید', exact: true }).click();
}

(async () => {
  await fs.mkdir(output, { recursive: true });
  const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5186', '--strictPort'], { cwd: path.resolve(__dirname, '../frontend'), windowsHide: true, stdio: 'ignore' });
  let browser;
  const results = [];
  try {
    for (let i = 0; i < 40; i++) {
      try { if ((await fetch(base)).ok) break; } catch {}
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    browser = await chromium.launch({ executablePath: 'C:/Users/Abolfazl/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe', headless: true });
    for (const width of [1440, 900, 390, 320]) for (const mode of ['light', 'dark']) {
      const height = width < 768 ? 844 : 900;
      const context = await browser.newContext({ viewport: { width, height }, timezoneId: 'Asia/Tehran', reducedMotion: 'reduce', isMobile: width < 768, hasTouch: width < 768 });
      await seed(context, mode, 'Abolfazl Dostgol');
      const page = await context.newPage();
      await page.clock.setFixedTime(new Date('2026-10-28T18:00:00+03:30'));
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(base + '/chat', { waitUntil: 'networkidle' });
      const title = page.locator('.chat-welcome__title');
      await title.waitFor();
      await page.evaluate(() => document.fonts.ready);
      assert.equal((await title.textContent()).trim(), 'عصرت بخیر، Abolfazl');
      const geometry = await page.evaluate(() => {
        const box = selector => { const r = document.querySelector(selector).getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom }; };
        return { title: box('.chat-welcome__title'), mark: box('.chat-welcome__mark'), text: box('.chat-welcome__text'), composer: box('.danoa-composer-capsule'), overflow: document.documentElement.scrollWidth > innerWidth };
      });
      assert.equal(geometry.overflow, false);
      assert.ok(geometry.mark.x >= geometry.text.right - 1, 'mark beside the RTL heading');
      assert.ok(geometry.title.bottom < geometry.composer.y, 'heading above writing area');
      assert.equal(await page.locator('.chat-welcome__greeting').count(), 0);
      await page.screenshot({ path: path.join(output, `${width}-${mode}.png`) });
      const input = page.getByRole('textbox', { name: 'نوشتن پیام' });
      await input.fill('یک پیش‌نویس کوتاه');
      assert.equal((await title.textContent()).trim(), 'عصرت بخیر، Abolfazl', 'typing does not pick a new phrase');
      await input.fill('');
      await input.blur();
      await newChat(page, width);
      await page.waitForFunction(() => document.querySelector('.chat-welcome__text')?.textContent === 'امروز چی توی ذهنته، Abolfazl؟');
      await page.screenshot({ path: path.join(output, `${width}-${mode}-variation.png`) });
      await newChat(page, width);
      await page.waitForFunction(() => document.querySelector('.chat-welcome__text')?.textContent === 'عصرت بخیر، Abolfazl');
      if (width === 320) {
        await page.setViewportSize({ width, height: 400 });
        assert.ok(await page.locator('.chat-starter-tools').evaluate(el => el.getBoundingClientRect().bottom <= innerHeight), 'short screen fits');
        await page.screenshot({ path: path.join(output, `${width}-${mode}-short.png`) });
      }
      assert.deepEqual(errors, []);
      results.push({ width, mode, ...geometry, errors });
      console.log(width, mode, 'passed');
      await context.close();
    }
    // The same instant must greet people using their own device timezone.
    for (const [timezoneId, expected] of [['America/New_York', 'صبحت بخیر'], ['Asia/Tokyo', 'شبت بخیر']]) {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId });
      await seed(context, 'light', 'ابوالفضل دوست‌گل');
      const page = await context.newPage();
      await page.clock.setFixedTime(new Date('2026-10-28T18:00:00+03:30'));
      await page.goto(base + '/chat', { waitUntil: 'networkidle' });
      assert.equal(await page.locator('.chat-welcome__text').textContent(), `${expected}، ابوالفضل`);
      await context.close();
    }
    const context = await browser.newContext({ viewport: { width: 320, height: 740 }, timezoneId: 'Asia/Tehran' });
    await seed(context, 'light', 'AReallyLongUnbrokenNameForCheckingTheWelcomeLayout');
    const page = await context.newPage();
    await page.goto(base + '/chat', { waitUntil: 'networkidle' });
    await page.evaluate(() => document.fonts.ready);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'long name wraps without page overflow');
    await page.screenshot({ path: path.join(output, '320-long-name.png') });
    await context.close();
    await fs.writeFile(path.join(output, 'metrics.json'), JSON.stringify(results, null, 2));
  } finally {
    await browser?.close();
    server.kill();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
