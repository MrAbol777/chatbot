const { chromium } = require('C:/Users/Abolfazl/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const assert = require('node:assert/strict');
(async () => {
  const browser = await chromium.launch({ executablePath: 'C:/Users/Abolfazl/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe', headless: true });
  try {
    for (const width of [1100, 390]) for (const mode of ['dark', 'light']) {
      const page = await browser.newPage({ viewport: { width, height: width < 640 ? 844 : 780 }, reducedMotion: 'reduce' });
      await page.goto(pathToFileURL(path.join(__dirname, 'proposal.html')).href);
      await page.evaluate(mode => { document.documentElement.dataset.colorMode = mode; }, mode);
      await page.evaluate(() => document.fonts.ready);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.screenshot({ path: path.join(__dirname, `${width}-${mode}-recent.png`) });
      await page.locator('#query').fill('سایدبار');
      assert.equal(await page.locator('.result').count(), 2);
      assert.equal(await page.locator('mark').count(), 3);
      await page.screenshot({ path: path.join(__dirname, `${width}-${mode}-results.png`) });
      await page.locator('[data-filter="pinned"]').click();
      assert.equal(await page.locator('.result').count(), 1);
      await page.close();
    }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
