const { chromium } = require('C:/Users/Abolfazl/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const base = 'http://127.0.0.1:5189';
const output = path.resolve(__dirname, '../output/sidebar-reopen');
(async () => {
  await fs.mkdir(output, { recursive: true });
  const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5189', '--strictPort'], { cwd: path.resolve(__dirname, '../frontend'), windowsHide: true, stdio: 'ignore' });
  let browser;
  try {
    for (let i = 0; i < 40; i++) {
      try { if ((await fetch(base)).ok) break; } catch {}
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    browser = await chromium.launch({ executablePath: 'C:/Users/Abolfazl/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe', headless: true });
    for (const mode of ['light', 'dark']) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', deviceScaleFactor: 2 });
      await context.addInitScript(mode => localStorage.setItem('danoa_color_mode', mode), mode);
      await context.route('**/api/**', async route => {
        let body = { success: true, items: [] };
        if (new URL(route.request().url()).pathname === '/api/auth/session') body = { authenticated: true, provider: 'viana', authMethods: ['session'], userId: 'preview', csrfToken: 'preview', profile: { id: 'preview', name: 'Abolfazl', age: 24 } };
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
      });
      await context.route(/https:\/\//, route => route.abort());
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(base + '/chat', { waitUntil: 'networkidle' });
      await page.getByRole('button', { name: 'بستن سایدبار', exact: true }).click();
      const reopen = page.getByRole('button', { name: 'باز کردن سایدبار', exact: true });
      await reopen.waitFor();
      await page.mouse.move(100, 100);
      assert.equal(await reopen.getAttribute('aria-expanded'), 'false');
      assert.equal(await reopen.locator('img').count(), 0);
      assert.equal(await reopen.locator('svg').evaluate(el => getComputedStyle(el).opacity), '1');
      assert.equal(await reopen.locator('svg').evaluate(el => el.getBoundingClientRect().width), 22);
      assert.equal(await reopen.locator('svg path[fill-opacity]').count(), 1);
      await page.screenshot({ path: path.join(output, `${mode}-page.png`) });
      const rail = page.locator('.workspace-sidebar');
      await rail.screenshot({ path: path.join(output, `${mode}-rail.png`) });
      await reopen.screenshot({ path: path.join(output, `${mode}-button.png`) });
      await reopen.click();
      await page.getByRole('button', { name: 'بستن سایدبار', exact: true }).waitFor();
      await page.getByRole('button', { name: 'بستن سایدبار', exact: true }).click();
      await reopen.focus();
      await page.keyboard.press('Enter');
      await page.getByRole('button', { name: 'بستن سایدبار', exact: true }).waitFor();
      assert.deepEqual(errors, []);
      console.log(mode, 'visible without hover; click and Enter passed');
      await context.close();
    }
  } finally { await browser?.close(); server.kill(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
