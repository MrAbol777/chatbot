const { chromium } = require('C:/Users/Abolfazl/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const base = 'http://127.0.0.1:5176';
const key = 'danoa_color_mode';
const output = path.resolve(__dirname, '../output/theme-preference');

async function makeContext(browser, scenario, viewport = { width: 1440, height: 900 }) {
  const context = await browser.newContext({ viewport, colorScheme: scenario.system, reducedMotion: 'reduce' });
  await context.addInitScript(({ stored, unavailable, blocked }) => {
    if (!localStorage.getItem('theme-review-seeded')) {
      if (stored) localStorage.setItem('danoa_color_mode', stored);
      localStorage.setItem('theme-review-seeded', 'yes');
    }
    if (unavailable) window.matchMedia = undefined;
    if (blocked) Storage.prototype.getItem = () => { throw new Error('Storage blocked'); };
    window.__themeHistory = [];
    new MutationObserver(records => {
      for (const record of records) if (record.target === document.documentElement) {
        window.__themeHistory.push(record.oldValue, document.documentElement.dataset.colorMode);
      }
    }).observe(document, { subtree: true, attributes: true, attributeOldValue: true, attributeFilter: ['data-color-mode'] });
  }, scenario);
  await context.route('**/api/**', async route => {
    const pathname = new URL(route.request().url()).pathname;
    let body = { success: true, items: [] };
    if (pathname === '/api/auth/session') body = { authenticated: true, provider: 'viana', authMethods: ['session'], userId: 'theme-review', csrfToken: 'test', profile: { id: 'theme-review', name: 'کاربر آزمایشی', age: 24 } };
    if (pathname === '/api/auth/viana/config') body = { enabled: false };
    if (pathname === '/api/noa/wallet') body = { exchangeRate: { tomanPerNoa: '1000' }, wallet: { availableBalanceNoa: '100', reservedBalanceNoa: '0' } };
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  await context.route(/https:\/\//, route => route.abort());
  return context;
}

const waitMode = (page, mode) => page.waitForFunction(expected => document.documentElement.dataset.colorMode === expected && document.documentElement.style.colorScheme === expected, mode);

(async () => {
  await fs.mkdir(output, { recursive: true });
  const browser = await chromium.launch({ executablePath: 'C:/Users/Abolfazl/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe', headless: true });
  const results = [];
  try {
    const scenarios = [
      { name: 'new-light', system: 'light', expected: 'light' },
      { name: 'new-dark', system: 'dark', expected: 'dark' },
      { name: 'manual-light', system: 'dark', stored: 'light', expected: 'light' },
      { name: 'manual-dark', system: 'light', stored: 'dark', expected: 'dark' },
      { name: 'saved-system', system: 'dark', stored: 'system', expected: 'dark' },
      { name: 'invalid-storage', system: 'dark', stored: 'invalid', expected: 'dark' },
      { name: 'no-device-preference', system: 'dark', unavailable: true, expected: 'light' },
      { name: 'blocked-storage', system: 'dark', blocked: true, expected: 'dark' }
    ];
    for (const scenario of scenarios) {
      const context = await makeContext(browser, scenario);
      const boot = await context.newPage();
      await boot.route('**/src/main.tsx', route => route.abort());
      await boot.goto(`${base}/chat`, { waitUntil: 'domcontentloaded' });
      await waitMode(boot, scenario.expected);
      assert.equal(await boot.locator('.chat-workspace').count(), 0, 'check runs before React');
      await boot.close();
      if (!scenario.unavailable && !scenario.blocked) {
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.goto(`${base}/chat`, { waitUntil: 'networkidle' });
        await page.locator('.chat-workspace').waitFor();
        await waitMode(page, scenario.expected);
        const history = await page.evaluate(() => window.__themeHistory.filter(Boolean));
        assert.ok(history.every(mode => mode === scenario.expected), `${scenario.name}: no incorrect theme during startup: ${history}`);
        assert.deepEqual(errors, []);
      }
      results.push({ scenario: scenario.name, boot: 'passed', expected: scenario.expected });
      console.log(`${scenario.name}: passed`);
      await context.close();
    }

    for (const width of [1440, 320]) {
      const context = await makeContext(browser, { system: 'light' }, { width, height: width === 320 ? 740 : 1000 });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(`${base}/profile`, { waitUntil: 'networkidle' });
      const group = page.getByRole('group', { name: 'ظاهر برنامه' });
      await group.waitFor();
      assert.ok(await group.getByRole('radio', { name: 'مطابق دستگاه' }).isChecked());
      await group.getByText('تیره', { exact: true }).click();
      await waitMode(page, 'dark');
      await page.emulateMedia({ colorScheme: 'light' });
      await waitMode(page, 'dark');
      await page.reload({ waitUntil: 'networkidle' });
      await waitMode(page, 'dark');
      assert.ok(await group.getByRole('radio', { name: 'تیره', exact: true }).isChecked());
      await group.getByText('مطابق دستگاه', { exact: true }).click();
      await waitMode(page, 'light');
      await page.emulateMedia({ colorScheme: 'dark' });
      await waitMode(page, 'dark');
      assert.ok(await group.getByRole('radio', { name: 'مطابق دستگاه' }).isChecked());
      await group.scrollIntoViewIfNeeded();
      await group.screenshot({ path: path.join(output, `settings-${width}-dark.png`) });
      for (const rect of await group.locator('label').evaluateAll(labels => labels.map(el => { const r = el.getBoundingClientRect(); return { x: r.x, width: r.width, height: r.height }; }))) {
        assert.ok(rect.height >= 44 && rect.x >= 0 && rect.x + rect.width <= width, JSON.stringify(rect));
      }
      await page.emulateMedia({ colorScheme: 'light' });
      await waitMode(page, 'light');
      await page.reload({ waitUntil: 'networkidle' });
      await waitMode(page, 'light');
      assert.ok(await group.getByRole('radio', { name: 'مطابق دستگاه' }).isChecked());
      await group.scrollIntoViewIfNeeded();
      await group.screenshot({ path: path.join(output, `settings-${width}-light.png`) });

      const second = await context.newPage();
      await second.goto(`${base}/profile`, { waitUntil: 'networkidle' });
      await second.getByRole('group', { name: 'ظاهر برنامه' }).getByText('تیره', { exact: true }).click();
      await waitMode(page, 'dark');
      await page.waitForFunction(() => document.querySelector('input[type=radio][value=dark]')?.checked);
      await second.evaluate(key => localStorage.removeItem(key), key);
      await waitMode(page, 'light');
      await page.waitForFunction(() => document.querySelector('input[type=radio][value=system]')?.checked);
      await page.emulateMedia({ colorScheme: 'dark' });
      await waitMode(page, 'dark');
      assert.deepEqual(errors, []);
      results.push({ viewport: width, manualPersistence: 'passed', liveSystemChange: 'passed', crossTabSync: 'passed', touchTargets: 'passed' });
      console.log(`settings ${width}: passed`);
      await context.close();
    }
    await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(results, null, 2));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
