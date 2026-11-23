const { chromium } = require('C:/Users/Abolfazl/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');

const output = path.resolve(__dirname, '../output/chat-starter-placement');
const baseUrl = 'http://127.0.0.1:5175';
const conversationId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const timestamp = new Date().toISOString();
const conversations = [{ id: conversationId, title: 'گفتگوی آزمایشی', pinned: false, createdAt: timestamp, updatedAt: timestamp, messages: [
  { role: 'user', content: 'سلام', timestamp },
  { role: 'assistant', content: 'سلام، چطور می‌توانم کمکت کنم؟', timestamp, streamStatus: 'completed' }
] }];

(async () => {
  await fs.mkdir(output, { recursive: true });
  const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5175', '--strictPort'], { cwd: path.resolve(__dirname, '../frontend'), windowsHide: true, stdio: 'ignore' });
  let browser;
  try {
    for (let attempt = 0; attempt < 40; attempt++) {
      try { if ((await fetch(baseUrl)).ok) break; } catch {}
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    browser = await chromium.launch({ executablePath: 'C:/Users/Abolfazl/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe', headless: true });
    const results = [];
    for (const viewport of [{ width: 1440, height: 1000 }, { width: 390, height: 844 }, { width: 320, height: 740 }]) {
      for (const mode of ['light', 'dark']) {
        const context = await browser.newContext({ viewport, reducedMotion: 'reduce' });
        await context.addInitScript(({ mode, conversations }) => {
          localStorage.setItem('danoa_color_mode', mode);
          localStorage.setItem('chat_conversations', JSON.stringify(conversations));
        }, { mode, conversations });
        let sentMessages = 0;
        await context.route('**/api/**', async route => {
          const endpoint = new URL(route.request().url()).pathname;
          if (endpoint === '/api/chat') sentMessages++;
          let body = { success: true, items: [] };
          if (endpoint === '/api/auth/session') body = { authenticated: true, provider: 'viana', authMethods: ['session'], userId: 'ui-preview', csrfToken: 'local-preview', profile: { id: 'ui-preview', name: 'سارا', age: 24 } };
          if (endpoint === '/api/auth/viana/config') body = { enabled: false };
          if (endpoint === '/api/noa/wallet') body = { wallet: { userId: 'ui-preview', balanceNoa: '1250', availableBalanceNoa: '1250', reservedBalanceNoa: '0' } };
          await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
        });
        await context.route(/https:\/\//, route => route.abort());
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.goto(`${baseUrl}/chat`, { waitUntil: 'networkidle' });
        const row = page.getByRole('region', { name: 'پیشنهادهای گفتگو' });
        await row.waitFor({ state: 'visible' });
        await page.evaluate(() => document.fonts.ready);
        assert.equal(await row.getByRole('button').count(), 4);
        assert.equal(await row.getByRole('button').last().innerText(), 'ایده‌های بیشتر');
        assert.equal(await page.locator('header').getByRole('button', { name: 'نمایش پیشنهادهای آماده برای شروع گفتگو' }).count(), 0);
        assert.equal(await page.locator('.chatgpt-shortcut-pill').count(), 4);
        const rowBox = await row.boundingBox();
        const capsuleBox = await page.locator('.chatgpt-composer-capsule').boundingBox();
        assert.ok(rowBox.y >= capsuleBox.y + capsuleBox.height - 1, 'suggestions must stay below the composer');
        assert.ok(rowBox.y + rowBox.height <= viewport.height, 'suggestions must remain within the viewport');
        await page.screenshot({ path: path.join(output, `${viewport.width}-${mode}-empty.png`) });
        const trigger = row.getByRole('button', { name: 'ایده‌های بیشتر', exact: true });
        await trigger.click();
        await page.getByRole('dialog').waitFor();
        assert.equal(await trigger.getAttribute('aria-expanded'), 'true');
        await page.screenshot({ path: path.join(output, `${viewport.width}-${mode}-ideas.png`) });
        const idea = page.locator('.starter-idea-card').first();
        const prompt = await idea.locator('small').textContent();
        await idea.click();
        await page.getByRole('dialog').waitFor({ state: 'hidden' });
        const input = page.getByRole('textbox', { name: 'نوشتن پیام' });
        assert.equal(await input.inputValue(), prompt);
        assert.equal(await input.evaluate(el => el === document.activeElement), true);
        assert.equal(sentMessages, 0, 'choosing an idea must not send automatically');
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
        await page.goto(`${baseUrl}/c/${conversationId}`, { waitUntil: 'networkidle' });
        await page.locator('.chatgpt-message-row').first().waitFor();
        assert.equal(await page.getByRole('button', { name: 'ایده‌های بیشتر', exact: true }).count(), 0);
        if (viewport.width >= 1200) assert.equal(await page.getByRole('button', { name: 'باز کردن استودیوی دانوآ' }).count(), 1);
        assert.equal(errors.length, 0);
        results.push({ width: viewport.width, mode, suggestions: 4, belowComposer: true, opensDialog: true, fillsDraft: true, autoSent: sentMessages, errors });
        await context.close();
      }
    }
    await fs.writeFile(path.join(output, 'checks.json'), JSON.stringify(results, null, 2));
    console.log(JSON.stringify(results));
  } finally {
    if (browser) await browser.close();
    server.kill();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
