const { chromium } = require('C:/Users/Abolfazl/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const assert = require('node:assert/strict');
const output = path.resolve(__dirname, '../output/chat-icons');
const base = 'http://127.0.0.1:5188';
const stamp = new Date().toISOString();
const conversationId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const answer = 'سلام! برای شروع، بگو روی چه ایده‌ای کار کنیم.\n\nمی‌توانیم قدم‌به‌قدم جلو برویم.';
const conversations = [{ id: conversationId, title: 'یک ایده برای شروع', pinned: false, createdAt: stamp, updatedAt: stamp, messages: [
  { id: 'icon-preview-user', turnId: 'icon-preview', role: 'user', content: 'سلام', timestamp: stamp },
  { id: 'icon-preview-assistant', turnId: 'icon-preview', role: 'assistant', content: answer, timestamp: stamp, streamStatus: 'completed' }
] }];

async function seed(context, mode) {
  await context.addInitScript(({ mode, conversations }) => {
    localStorage.setItem('danoa_color_mode', mode);
    localStorage.setItem('chat_conversations', JSON.stringify(conversations));
    Math.random = () => 0;
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => { window.__copied = text; } } });
  }, { mode, conversations });
  await context.route('**/api/**', async route => {
    const endpoint = new URL(route.request().url()).pathname;
    let body = { success: true, items: [] };
    if (endpoint === '/api/auth/session') body = { authenticated: true, provider: 'viana', authMethods: ['session'], userId: 'icon-preview', csrfToken: 'local-preview', profile: { id: 'icon-preview', name: 'Abolfazl Dostgol', age: 24 } };
    if (endpoint === '/api/auth/viana/config') body = { enabled: false };
    if (endpoint === '/api/noa/wallet') body = { exchangeRate: { tomanPerNoa: '1000' }, wallet: { availableBalanceNoa: '7800000000', reservedBalanceNoa: '0' } };
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  await context.route(/https:\/\//, route => route.abort());
}

async function iconGeometry(locator, expectedSize) {
  for (const data of await locator.evaluateAll(icons => icons.map(el => {
    const r = el.getBoundingClientRect();
    const bbox = el.getBBox();
    const style = getComputedStyle(el);
    return { width: r.width, height: r.height, stroke: style.strokeWidth, cap: style.strokeLinecap, x: bbox.x, y: bbox.y, right: bbox.x + bbox.width, bottom: bbox.y + bbox.height };
  }))) {
    assert.equal(data.width, expectedSize, JSON.stringify(data));
    assert.equal(data.height, expectedSize);
    assert.equal(data.stroke, '1.75px');
    assert.equal(data.cap, 'round');
    assert.ok(data.x >= 0 && data.y >= 0 && data.right <= 24 && data.bottom <= 24, `icon fits viewbox: ${JSON.stringify(data)}`);
  }
}

(async () => {
  await fs.mkdir(output, { recursive: true });
  const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5188', '--strictPort'], { cwd: path.resolve(__dirname, '../frontend'), windowsHide: true, stdio: 'ignore' });
  let browser;
  const results = [];
  try {
    for (let i = 0; i < 40; i++) {
      try { if ((await fetch(base)).ok) break; } catch {}
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    browser = await chromium.launch({ executablePath: 'C:/Users/Abolfazl/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe', headless: true });
    const sheet = await browser.newPage({ viewport: { width: 1100, height: 960 }, deviceScaleFactor: 2 });
    await sheet.goto(pathToFileURL(path.join(output, 'comparison.html')).href);
    await sheet.evaluate(() => document.fonts.ready);
    await sheet.screenshot({ path: path.join(output, 'comparison.png'), fullPage: true });
    await sheet.close();
    for (const width of [1440, 390, 320]) for (const mode of ['light', 'dark']) {
      const height = width < 768 ? 844 : 900;
      const context = await browser.newContext({ viewport: { width, height }, timezoneId: 'Asia/Tehran', reducedMotion: 'reduce', isMobile: width < 768, hasTouch: width < 768 });
      await seed(context, mode);
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(base + '/chat', { waitUntil: 'networkidle' });
      await page.evaluate(() => document.fonts.ready);
      await iconGeometry(page.locator('.chat-starter-tools__button > svg'), 18);
      await iconGeometry(page.locator('.chatgpt-plus-circle > svg, .chatgpt-action-mic-btn > svg'), 20);
      await page.screenshot({ path: path.join(output, `${width}-${mode}-welcome.png`) });
      const input = page.getByRole('textbox', { name: 'نوشتن پیام' });
      await input.fill('یک پیش‌نویس برای بررسی آیکون ارسال');
      const sendIcon = page.locator('.chatgpt-send-circle svg');
      await iconGeometry(sendIcon, 18);
      assert.equal(await sendIcon.evaluate(el => getComputedStyle(el).fill), 'none');
      await input.fill('');
      await input.blur();
      if (width < 1200) await page.getByRole('button', { name: 'باز کردن پنل گفتگوها', exact: true }).click();
      await iconGeometry(page.locator('.workspace-sidebar__action > svg, .workspace-sidebar__icon-button > svg'), 20);
      await page.locator('.workspace-sidebar').screenshot({ path: path.join(output, `${width}-${mode}-sidebar.png`) });
      await page.getByRole('button', { name: 'جستجوی گفتگوها', exact: true }).click();
      await page.locator('.conversation-search-modal').waitFor();
      await page.keyboard.press('Escape');
      if (width < 1200) {
        await page.keyboard.press('Escape');
        await page.getByRole('button', { name: 'باز کردن پنل گفتگوها', exact: true }).waitFor({ state: 'visible' });
      } else {
        await page.getByRole('button', { name: 'بستن سایدبار', exact: true }).click();
        await page.locator('.workspace-sidebar').screenshot({ path: path.join(output, `${width}-${mode}-rail.png`) });
        await page.getByRole('button', { name: 'باز کردن سایدبار', exact: true }).click();
      }
      await page.goto(`${base}/c/${conversationId}`, { waitUntil: 'networkidle' });
      await page.locator('.chatgpt-message-actions').waitFor();
      await iconGeometry(page.locator('.chatgpt-action-btn > svg'), 18);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      await page.screenshot({ path: path.join(output, `${width}-${mode}-conversation.png`) });
      await page.getByRole('button', { name: 'کپی متن', exact: true }).click();
      await page.getByRole('button', { name: 'کپی شد', exact: true }).waitFor();
      assert.equal(await page.evaluate(() => window.__copied), answer);
      const like = page.getByRole('button', { name: 'پسندیدن پاسخ', exact: true });
      await like.click();
      await page.waitForFunction(() => document.querySelector('button[aria-label="پسندیدن پاسخ"]')?.getAttribute('aria-pressed') === 'true');
      assert.equal(await like.getAttribute('aria-pressed'), 'true');
      if (width < 1200) await page.getByRole('button', { name: 'باز کردن پنل گفتگوها', exact: true }).click();
      await page.getByRole('button', { name: 'گزینه‌های گفتگو: یک ایده برای شروع', exact: true }).click();
      await page.getByRole('menu', { name: 'مدیریت گفتگو: یک ایده برای شروع', exact: true }).waitFor();
      assert.equal(await page.getByRole('menuitem').count(), 2);
      assert.equal(await page.getByRole('menuitemcheckbox', { name: 'سنجاق کردن گفتگو', exact: true }).count(), 1);
      await iconGeometry(page.locator('.conversation-context-menu__icon > svg'), 18);
      await page.keyboard.press('Escape');
      assert.deepEqual(errors, []);
      results.push({ width, mode, errors, sizes: { sidebar: 20, starter: 18, response: 18 }, stroke: 1.75 });
      console.log(width, mode, 'passed');
      await context.close();
    }
    await fs.writeFile(path.join(output, 'metrics.json'), JSON.stringify(results, null, 2));
  } finally { await browser?.close(); server.kill(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
