const { chromium } = require('C:/Users/Abolfazl/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const base = 'http://127.0.0.1:5190';
const output = path.resolve(__dirname, '../output/sidebar-brand-hover');

async function state(page, logo, icon) {
  await page.waitForFunction(([logo, icon]) => {
    const get = selector => getComputedStyle(document.querySelector(selector)).opacity;
    return get('.workspace-sidebar__reopen-logo') === String(logo) && get('.workspace-sidebar__reopen-icon') === String(icon);
  }, [logo, icon]);
}

(async () => {
  await fs.mkdir(output, { recursive: true });
  const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5190', '--strictPort'], { cwd: path.resolve(__dirname, '../frontend'), windowsHide: true, stdio: 'ignore' });
  let browser;
  const results = [];
  try {
    for (let i = 0; i < 40; i++) {
      try { if ((await fetch(base)).ok) break; } catch {}
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    browser = await chromium.launch({ executablePath: 'C:/Users/Abolfazl/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe', headless: true });
    const cases = ['light', 'dark'].flatMap(mode => ['no-preference', 'reduce'].map(motion => ({ mode, motion, touch: false })));
    cases.push({ mode: 'dark', motion: 'reduce', touch: true });
    for (const { mode, motion, touch } of cases) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: motion, hasTouch: touch, deviceScaleFactor: 2 });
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
      await page.mouse.move(100, 100);
      await state(page, 1, 0);
      await page.locator('.chat-card').evaluate(async element => {
        await Promise.all(element.getAnimations({ subtree: true })
          .filter(animation => animation.effect.getTiming().iterations !== Infinity)
          .map(animation => animation.finished.catch(() => {})));
      });
      assert.ok(await reopen.locator('img').evaluate(el => el.complete && el.naturalWidth > 0));
      const original = await reopen.boundingBox();
      const transition = await reopen.locator('.workspace-sidebar__reopen-logo').evaluate(el => ({ property: getComputedStyle(el).transitionProperty, duration: getComputedStyle(el).transitionDuration }));
      assert.equal(transition.property, motion === 'reduce' ? 'none' : 'opacity, transform');
      if (motion !== 'reduce') assert.equal(transition.duration, '0.16s, 0.16s');
      if (!touch) {
        if (motion === 'no-preference') await reopen.screenshot({ path: path.join(output, `${mode}-default.png`) });
        await reopen.hover();
        await state(page, 0, 1);
        await page.waitForTimeout(220);
        await state(page, 0, 1);
        assert.deepEqual(await reopen.boundingBox(), original, 'hover does not move or resize the button');
        if (motion === 'no-preference') await reopen.screenshot({ path: path.join(output, `${mode}-hover.png`) });
        await page.mouse.move(100, 100);
        await state(page, 1, 0);
        await reopen.hover();
        await state(page, 0, 1);
        await reopen.click();
      } else {
        await page.touchscreen.tap(original.x + original.width / 2, original.y + original.height / 2);
      }
      await page.getByRole('button', { name: 'بستن سایدبار', exact: true }).waitFor();
      if (!touch) {
        await page.getByRole('button', { name: 'بستن سایدبار', exact: true }).click();
        await page.mouse.move(100, 100);
        await page.keyboard.press('Tab');
        await reopen.focus();
        await state(page, 0, 1);
        await page.keyboard.press('Enter');
        await page.getByRole('button', { name: 'بستن سایدبار', exact: true }).waitFor();
      }
      assert.deepEqual(errors, []);
      results.push({ mode, motion, touch, transition, errors });
      console.log(mode, motion, touch ? 'touch' : 'mouse + keyboard', 'passed');
      await context.close();
    }
    await fs.writeFile(path.join(output, 'metrics.json'), JSON.stringify(results, null, 2));
  } finally { await browser?.close(); server.kill(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
