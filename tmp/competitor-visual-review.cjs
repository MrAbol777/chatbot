const { chromium } = require('C:/Users/Abolfazl/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const fs = require('node:fs/promises');
const path = require('node:path');

(async () => {
  const output = path.resolve(__dirname, '../output/competitor-review');
  await fs.mkdir(output, { recursive: true });
  const browser = await chromium.launch({ executablePath: 'C:/Users/Abolfazl/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe', headless: true });
  try {
    await Promise.all([
      ['chatgpt', 'https://chatgpt.com/'],
      ['claude', 'https://claude.ai/new'],
      ['gemini', 'https://gemini.google.com/app']
    ].map(async ([name, url]) => {
      const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, colorScheme: 'light' });
      const page = await context.newPage();
      try {
        const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 });
        await page.screenshot({ path: path.join(output, `${name}-public.png`), timeout: 10000 });
        console.log(JSON.stringify({ name, status: response?.status(), title: await page.title(), url: page.url() }));
      } catch (error) {
        console.log(JSON.stringify({ name, error: error.message.split('\n')[0] }));
      } finally { await context.close(); }
    }));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
