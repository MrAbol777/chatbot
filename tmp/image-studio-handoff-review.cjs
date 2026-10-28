const { chromium } = require('C:/Users/Abolfazl/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const fs = require('node:fs/promises');
const assert = require('node:assert/strict');
const path = require('node:path');

(async () => {
  const output = path.resolve(__dirname, '../output/image-studio-handoff');
  await fs.mkdir(output, { recursive: true });
  const browser = await chromium.launch({ executablePath: 'C:/Users/Abolfazl/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe', headless: true });
  const metrics = [];
  const id = '11111111-1111-4111-8111-111111111111';
  const draft = { version: 1, prompt: 'تصویر شماتیک مدار سنسور تشخیص خط برای ربات مسیریاب؛ طرح مفهومی با پس‌زمینه روشن و برچسب‌های خوانا.', mode: 'generate', referenceImageUrls: [], technical: true, sourceConversationId: id, sourceMessageId: 'user-preview' };
  try {
    for (const mode of ['light', 'dark']) for (const width of [1440, 390]) {
      const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce' });
      await context.addInitScript(({ mode }) => { localStorage.setItem('danoa_color_mode', mode); }, { mode });
      const calls = [], errors = [];
      const messages = [{ id: 'user-preview', role: 'user', type: 'text', content: 'عکسشو بساز', timestamp: '2026-10-28T12:00:00Z' }, { id: 'assistant-preview', role: 'assistant', type: 'text', content: 'درخواست تصویر را برای استودیو آماده کردم. آنجا می‌توانی متن را ویرایش کنی و «ساخت تصویر» را بزنی.', imageStudioRedirect: true, imageStudioHandoff: draft, timestamp: '2026-10-28T12:00:01Z' }];
      await context.route('**/api/**', async route => {
        const req = route.request(), url = new URL(req.url());
        calls.push({ path: url.pathname, method: req.method() });
        let body = { success: true, items: [] }, status = 200;
        if (url.pathname === '/api/auth/session') body = { authenticated: true, provider: 'viana', authMethods: ['session'], userId: 'preview', csrfToken: 'preview', profile: { id: 'preview', name: 'کاربر آزمایشی', age: 24 } };
        if (url.pathname === '/api/conversations/load') body = { success: true, userId: 'preview', items: [{ conversation_id: id, title: 'مدار سنسور خط', messages, created_at: '2026-10-28T12:00:00Z', updated_at: '2026-10-28T12:00:01Z' }] };
        if (url.pathname === '/api/chat') body = { intent: 'chat', conversationId: id, reply: 'درخواست تصویر را برای استودیو آماده کردم.', imageStudioRedirect: true, imageStudioHandoff: { ...draft, sourceMessageId: req.postDataJSON().clientMessageId } };
        if (url.pathname.includes('/config')) body = { ...body, pricingConfigs: [] };
        if (req.method() === 'POST' && /images\/generate|image-to-image|images\/edit/.test(url.pathname)) { status = 400; body = { error: 'PREVIEW_ONLY', message: 'درخواست آزمایشی ثبت شد؛ تصویری تولید نمی‌شود.' }; }
        await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
      });
      await context.route(/https:\/\//, route => route.abort());
      const page = await context.newPage();
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(`http://localhost:5173/c/${id}`, { waitUntil: 'networkidle' });
      const cta = page.getByRole('button', { name: 'باز کردن در استودیو تصویر', exact: true });
      await cta.waitFor();
      await page.screenshot({ path: path.join(output, `${mode}-${width}-chat.png`) });
      await cta.focus();
      await page.keyboard.press('Enter');
      await page.waitForURL('**/studio/image');
      const input = page.locator('#studio-prompt');
      await input.waitFor();
      assert.equal(await input.inputValue(), draft.prompt);
      assert.equal(await page.locator('.studio-chat-draft').count(), 1);
      const jobs = () => calls.filter(call => call.method === 'POST' && /images\/generate|image-to-image|images\/edit/.test(call.path));
      assert.equal(jobs().length, 0, 'navigation never creates an image');
      await input.fill(draft.prompt + '، رنگ‌بندی ساده');
      await page.reload({ waitUntil: 'networkidle' });
      assert.equal(await input.inputValue(), draft.prompt + '، رنگ‌بندی ساده');
      assert.equal(jobs().length, 0, 'refresh never creates an image');
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
      assert.equal(overflow, false, 'no horizontal page overflow');
      await page.screenshot({ path: path.join(output, `${mode}-${width}-studio.png`) });
      await page.getByRole('button', { name: 'ساخت تصویر', exact: true }).click();
      await page.getByText('درخواست آزمایشی ثبت شد؛ تصویری تولید نمی‌شود.').waitFor();
      assert.equal(jobs().length, 1, 'only explicit submit creates a request');
      await page.getByRole('button', { name: 'بازگشت به گفتگو', exact: true }).click();
      await page.waitForURL(`**/c/${id}`);
      await cta.waitFor();
      assert.deepEqual(errors, []);
      const chatInput = page.locator('textarea').first();
      await chatInput.fill('عکسشو بساز');
      await chatInput.press('Enter');
      await page.getByRole('button', { name: 'باز کردن در استودیو تصویر', exact: true }).nth(1).waitFor();
      assert.equal(jobs().length, 1, 'a fresh chat response cannot create an image request');
      await page.getByRole('button', { name: 'باز کردن در استودیو تصویر', exact: true }).nth(1).click();
      await page.waitForURL('**/studio/image');
      assert.equal(await input.inputValue(), draft.prompt);
      metrics.push({ mode, width, preservedPromptOnRefresh: true, automaticImageRequests: 0, explicitImageRequests: 1, returnedToConversation: true, horizontalOverflow: overflow, errors });
      await context.close();
    }
    await fs.writeFile(path.join(output, 'metrics.json'), JSON.stringify(metrics, null, 2));
    console.log(JSON.stringify(metrics));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
