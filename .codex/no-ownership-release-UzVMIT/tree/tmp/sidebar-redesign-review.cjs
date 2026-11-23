const { chromium } = require('C:/Users/Abolfazl/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');

const phase = process.argv[2] || 'after';
const output = path.resolve(__dirname, '../output/sidebar-redesign');
const titles = [
  'برنامه‌ریزی هفتهٔ پیش رو', 'ایده‌های پروژهٔ دانوآ',
  'طراحی سایدبار و تجربهٔ گفتگو', 'بررسی API و نسخهٔ React 18',
  'یک داستان کوتاه برای آخر هفته', 'پیشنهاد کتاب برای شروع یادگیری',
  'Respond to greeting', 'برنامهٔ تمرین زبان انگلیسی',
  'چطور عادت مطالعه بسازم؟', 'ایده‌های ساخت تصویر',
  'عنوان طولانی برای بررسی برش متن فارسی همراه با TypeScript و API نسخهٔ جدید',
  'یادداشت‌های جلسهٔ تیم', 'مقایسهٔ ابزارهای برنامه‌نویسی',
  'کمک در حل تمرین ریاضی', 'متن معرفی محصول', 'برنامهٔ سفر',
  'پرسش‌های مصاحبه', 'ایده‌های یک ویدیوی آموزشی', 'خلاصهٔ مقاله',
  'بازبینی طرح صفحهٔ اصلی', 'تنظیمات محیط توسعه', 'برنامهٔ فردا'
];
const now = Date.now();
const conversations = titles.map((title, index) => {
  const timestamp = new Date(now - (index < 8 ? index * 60000 : (index - 6) * 86400000)).toISOString();
  return {
    id: `aaaaaaaa-aaaa-4aaa-8aaa-${String(index + 1).padStart(12, '0')}`,
    title, pinned: index < 2, createdAt: timestamp, updatedAt: timestamp,
    messages: [
      { id: `u-${index}`, role: 'user', content: 'برای شروع یک برنامهٔ ساده پیشنهاد بده.', timestamp },
      { id: `a-${index}`, role: 'assistant', content: 'از یک هدف کوچک شروع کن و هر روز نتیجه را یادداشت کن.', timestamp, streamStatus: 'completed' }
    ]
  };
});
const activeId = conversations[2].id;

async function seed(context, mode, items = conversations) {
  await context.addInitScript(({ mode, items }) => {
    localStorage.setItem('danoa_color_mode', mode);
    localStorage.setItem('chat_conversations', JSON.stringify(items));
  }, { mode, items });
  await context.route('**/api/**', async route => {
    const endpoint = new URL(route.request().url()).pathname;
    let body = { success: true, items: [] };
    if (endpoint === '/api/auth/session') body = { authenticated: true, provider: 'viana', authMethods: ['session'], userId: 'sidebar-preview', csrfToken: 'local-preview', profile: { id: 'sidebar-preview', name: 'Abolfazl Dostgol', age: 24 } };
    if (endpoint === '/api/auth/viana/config') body = { enabled: false };
    if (endpoint === '/api/noa/wallet') body = { exchangeRate: { tomanPerNoa: '1000' }, wallet: { userId: 'sidebar-preview', balanceNoa: '7866666654.606003', availableBalanceNoa: '7866666654.606003', reservedBalanceNoa: '0' } };
    if (endpoint.endsWith('/title')) body = { success: true, title: route.request().postDataJSON().title };
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  await context.route(/https:\/\//, route => route.abort());
}

async function measure(page) {
  return page.evaluate(() => {
    const root = document.querySelector('#chat-history-sidebar');
    const list = root.querySelector('.workspace-sidebar__history, .conversation-home-list');
    const footer = root.querySelector('.workspace-sidebar__footer, .conversation-sidebar-nav');
    const rows = [...root.querySelectorAll('.sidebar-thread, .conversation-card:not(.conversation-skeleton)')];
    const box = element => {
      if (!element) return null;
      const r = element.getBoundingClientRect();
      const s = getComputedStyle(element);
      return { x: r.x, y: r.y, width: r.width, height: r.height, background: s.backgroundColor, color: s.color, display: s.display, fontWeight: s.fontWeight };
    };
    const l = list.getBoundingClientRect();
    return {
      viewport: { width: innerWidth, height: innerHeight },
      overflow: document.documentElement.scrollWidth > innerWidth,
      sidebar: box(root), history: box(list), footer: box(footer), firstRow: box(rows[0]),
      visibleRows: rows.filter(row => { const r = row.getBoundingClientRect(); return r.top >= l.top && r.bottom <= l.bottom; }).length,
      rowCount: rows.length, historyScrollable: list.scrollHeight > list.clientHeight,
      selected: box(root.querySelector('.sidebar-thread.is-active, .conversation-card.active')),
    };
  });
}

async function openSidebar(page, width) {
  if (width < 1200) {
    await page.getByRole('button', { name: 'باز کردن پنل گفتگوها' }).click();
    await page.getByRole('button', { name: 'بستن سایدبار', exact: true }).waitFor();
    await page.locator('#chat-history-sidebar').evaluate(el => Promise.all(el.getAnimations().map(a => a.finished.catch(() => {}))));
  }
}

(async () => {
  await fs.mkdir(output, { recursive: true });
  const browser = await chromium.launch({ executablePath: 'C:/Users/Abolfazl/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe', headless: true });
  const results = [];
  try {
    const widths = process.argv[3] ? [Number(process.argv[3])] : phase === 'before' ? [1440, 390] : [1440, 1200, 1199, 900, 390, 320];
    for (const width of widths) for (const mode of ['light', 'dark']) {
      const height = width <= 390 ? (width === 320 ? 740 : 844) : 900;
      const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce', isMobile: width < 768, hasTouch: width < 768 });
      await seed(context, mode);
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(`http://127.0.0.1:5174/c/${activeId}`, { waitUntil: 'networkidle' });
      await page.locator('#chat-history-sidebar').waitFor({ state: 'attached' });
      await page.evaluate(() => document.fonts.ready);
      await openSidebar(page, width);
      const metrics = await measure(page);
      await page.screenshot({ path: path.join(output, `${phase}-${width}-${mode}.png`) });
      if (phase !== 'before' && width === 1440) {
        await page.locator('#chat-history-sidebar').screenshot({ path: path.join(output, `sidebar-${mode}.png`) });
      }
      if (phase !== 'before') {
        assert.equal(metrics.overflow, false, `${width} ${mode}: horizontal overflow`);
        assert.equal(metrics.rowCount, conversations.length);
        assert.ok(metrics.firstRow.height <= (width < 1200 ? 48 : 42), 'compact row height');
        assert.ok(metrics.footer.height < 180, 'compact footer');
        assert.ok(metrics.historyScrollable, 'independent scrollable history');
        await verifyInteractions(page, width, mode);
      }
      results.push({ width, mode, ...metrics, errors });
      console.log(JSON.stringify({ phase, width, mode, visibleRows: metrics.visibleRows, rowHeight: metrics.firstRow?.height, footerHeight: metrics.footer?.height, errors }));
      assert.equal(errors.length, 0, 'no JavaScript errors');
      await context.close();
    }
    if (phase !== 'before' && !process.argv[3]) await verifyAdditionalScenarios(browser);
    await fs.writeFile(path.join(output, `${phase}-metrics.json`), JSON.stringify(results, null, 2));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });

async function verifyInteractions(page, width, mode) {
  const sidebar = page.locator('#chat-history-sidebar');
  const history = sidebar.locator('.workspace-sidebar__history');
  const selected = sidebar.locator('.sidebar-thread.is-active');
  const originalTitle = await selected.locator('.sidebar-thread__title').innerText();
  const more = selected.locator('.sidebar-thread__more');
  const search = sidebar.getByRole('button', { name: 'جستجوی گفتگوها', exact: true });
  const wallet = sidebar.getByRole('button', { name: /کیف پول نوآ/ });
  assert.match(await wallet.innerText(), /۷٫۸ میلیارد/);
  assert.match(await wallet.getAttribute('title'), /۷٬۸۶۶٬۶۶۶٬۶۵۴٫۶۰۶۰۰۳/);
  assert.equal(await selected.locator('.sidebar-thread__title').evaluate(el => getComputedStyle(el).fontWeight), '400');

  const selectedColor = await selected.evaluate(el => getComputedStyle(el).backgroundColor);
  const otherRow = sidebar.locator('.sidebar-thread').first();
  await otherRow.hover();
  assert.notEqual(await otherRow.evaluate(el => getComputedStyle(el).backgroundColor), selectedColor, 'hover and active are distinct');
  const footerY = await sidebar.locator('.workspace-sidebar__footer').evaluate(el => el.getBoundingClientRect().y);
  await history.evaluate(el => { el.scrollTop = el.scrollHeight; });
  assert.equal(await sidebar.locator('.workspace-sidebar__footer').evaluate(el => el.getBoundingClientRect().y), footerY, 'footer stays fixed while history scrolls');
  await history.evaluate(el => { el.scrollTop = 0; });

  await more.click();
  const menu = page.locator('#conversation-context-menu');
  await menu.waitFor();
  assert.equal(await sidebar.locator('#conversation-context-menu').count(), 1, 'menu belongs to the drawer dialog');
  const menuOnTop = await menu.evaluate(el => {
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + 24));
  });
  if (!menuOnTop) console.log(await menu.evaluate(el => {
    const root = document.getElementById('chat-history-sidebar');
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(root);
    return { menu: { x: r.x, y: r.y, width: r.width, height: r.height }, hit: document.elementFromPoint(r.x + r.width / 2, r.y + 24)?.outerHTML.slice(0, 120), transform: s.transform, willChange: s.willChange, filter: s.filter, backdropFilter: s.backdropFilter, contain: s.contain, perspective: s.perspective };
  }));
  assert.equal(menuOnTop, true, 'menu is above the drawer');
  await page.keyboard.press('Escape');
  await menu.waitFor({ state: 'hidden' });
  assert.equal(await sidebar.evaluate(el => el.classList.contains('open')), true, 'Escape only dismisses the menu');

  let saves = 0;
  const onRequest = request => { if (new URL(request.url()).pathname.endsWith('/title')) saves++; };
  page.on('request', onRequest);
  await more.click();
  await page.getByRole('menuitem', { name: 'تغییر نام گفتگو' }).click();
  await page.getByRole('textbox', { name: 'عنوان گفتگو' }).fill('این تغییر لغو می‌شود');
  await page.keyboard.press('Escape');
  assert.equal(await selected.locator('.sidebar-thread__title').innerText(), originalTitle);
  assert.equal(saves, 0, 'Escape does not save the title');
  assert.equal(await sidebar.evaluate(el => el.classList.contains('open')), true);
  await more.click();
  await page.getByRole('menuitem', { name: 'تغییر نام گفتگو' }).click();
  await page.getByRole('textbox', { name: 'عنوان گفتگو' }).fill('بازطراحی سایدبار دانوآ');
  await Promise.all([
    page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/title')),
    page.keyboard.press('Enter')
  ]);
  await selected.locator('.sidebar-thread__title').filter({ hasText: 'بازطراحی سایدبار دانوآ' }).waitFor();
  assert.equal(saves, 1, 'Enter commits exactly once');
  await page.waitForFunction(id => document.getElementById(`sidebar-thread-${id}`)?.querySelector('.sidebar-thread__more') === document.activeElement, activeId);
  assert.equal(await more.evaluate(el => el === document.activeElement), true, 'Enter restores row focus');
  page.off('request', onRequest);

  await more.click();
  await page.getByRole('menuitemcheckbox', { name: 'سنجاق کردن گفتگو' }).click();
  assert.equal(await sidebar.locator('.workspace-sidebar__section').first().locator('.sidebar-thread.is-active').count(), 1, 'pin moves the conversation into its group');
  await selected.locator('.sidebar-thread__more').click();
  await page.getByRole('menuitemcheckbox', { name: 'برداشتن سنجاق' }).click();
  assert.equal(await sidebar.locator('.workspace-sidebar__section').first().locator('.sidebar-thread.is-active').count(), 0);

  if (width === 390 && mode === 'dark') {
    const oldRow = page.locator(`#sidebar-thread-${conversations[9].id}`);
    await oldRow.scrollIntoViewIfNeeded();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await oldRow.locator('.sidebar-thread__more').click();
    await page.getByRole('menuitem', { name: 'تغییر نام گفتگو' }).click();
    await page.getByRole('textbox', { name: 'عنوان گفتگو' }).fill('نام تازه برای گفتگوی پیشین');
    await Promise.all([
      page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/title')),
      page.keyboard.press('Enter')
    ]);
    await oldRow.locator('.sidebar-thread__title').filter({ hasText: 'نام تازه برای گفتگوی پیشین' }).waitFor();
    await page.waitForFunction(id => document.getElementById(`sidebar-thread-${id}`)?.querySelector('.sidebar-thread__more') === document.activeElement, conversations[9].id);
    assert.equal(await oldRow.locator('.sidebar-thread__more').evaluate(el => el === document.activeElement), true, 'rename preserves focus after moving between date groups');
  }

  await search.click();
  await page.getByRole('dialog', { name: 'جست‌وجوی گفتگوها' }).waitFor();
  assert.equal(await sidebar.evaluate(el => el.inert), true, 'search owns the modal layer');
  await page.locator('#conversation-search-modal input').fill('React');
  assert.equal(await page.locator('.conversation-search-modal__result').count(), 1);
  const searchClose = page.getByRole('button', { name: 'بستن جست‌وجوی گفتگوها' });
  await searchClose.focus();
  await page.keyboard.press('Shift+Tab');
  assert.equal(await page.locator('#conversation-search-modal').evaluate(el => el.contains(document.activeElement)), true, 'search contains reverse Tab');
  await page.keyboard.press('Tab');
  assert.equal(await searchClose.evaluate(el => el === document.activeElement), true, 'search Tab wraps to close');
  await page.keyboard.press('Escape');
  assert.equal(await sidebar.evaluate(el => el.classList.contains('open')), true, 'search Escape preserves the drawer');
  await search.click();
  await page.locator('#conversation-search-modal input').fill('React');
  await page.locator('.conversation-search-modal__result').click();
  if (width < 1200) {
    assert.equal(await sidebar.evaluate(el => el.inert), true);
    assert.equal(await page.getByRole('button', { name: 'باز کردن پنل گفتگوها' }).evaluate(el => el === document.activeElement), true, 'search navigation restores header focus');
    await openSidebar(page, width);
    const profile = sidebar.getByRole('button', { name: 'تنظیمات حساب کاربری' });
    await profile.focus();
    await page.keyboard.press('Tab');
    assert.equal(await sidebar.evaluate(el => el.contains(document.activeElement)), true, 'Tab stays in the drawer');
    await search.focus();
    await page.keyboard.press('Shift+Tab');
    assert.equal(await profile.evaluate(el => el === document.activeElement), true, 'reverse Tab wraps to profile');
    await page.keyboard.press('Escape');
    assert.equal(await sidebar.evaluate(el => el.inert), true);
    await openSidebar(page, width);
  } else {
    await sidebar.getByRole('button', { name: 'بستن سایدبار', exact: true }).click();
    assert.equal(Math.round((await sidebar.boundingBox()).width), 64, 'collapsed rail width');
    assert.equal(await history.isVisible(), false);
    for (const button of await sidebar.locator('.workspace-sidebar__action').all()) {
      assert.equal(await button.isVisible(), true);
      const visibleIcon = button.locator('svg, .workspace-sidebar__avatar').first();
      assert.equal(await visibleIcon.isVisible(), true, 'rail icons remain visible');
    }
    await page.screenshot({ path: path.join(output, `after-${width}-${mode}-rail.png`) });
    await sidebar.getByRole('button', { name: 'باز کردن سایدبار', exact: true }).click();
  }
}

async function verifyAdditionalScenarios(browser) {
  for (const viewport of [{ width: 390, height: 400 }, { width: 844, height: 390 }]) {
    const context = await browser.newContext({ viewport, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
    await seed(context, 'dark');
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:5174/c/${activeId}`, { waitUntil: 'networkidle' });
    await openSidebar(page, viewport.width);
    const m = await measure(page);
    assert.equal(m.overflow, false);
    assert.ok(m.history.height > 150, 'short screens preserve a usable history area');
    assert.ok(m.footer.height < 60, 'short screens use compact footer controls');
    assert.ok(m.footer.y + m.footer.height <= viewport.height + 1);
    await page.screenshot({ path: path.join(output, `after-${viewport.width}x${viewport.height}-dark.png`) });
    if (viewport.width === 390) {
      await swipe(page, true);
      assert.equal(await page.locator('#chat-history-sidebar').evaluate(el => el.inert), true, 'swipe closes the modal drawer');
      await swipe(page, false);
      assert.equal(await page.locator('#chat-history-sidebar').evaluate(el => el.inert), false, 'swipe reopens the drawer');
    }
    console.log(JSON.stringify({ scenario: 'short-screen', viewport, historyHeight: m.history.height, footerHeight: m.footer.height }));
    await context.close();
  }

  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
  await seed(context, 'light', []);
  let releaseHydration;
  const hydrationGate = new Promise(resolve => { releaseHydration = resolve; });
  await context.route('**/api/conversations/load', async route => {
    await hydrationGate;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, items: [] }) });
  });
  const page = await context.newPage();
  await page.goto('http://127.0.0.1:5174/chat', { waitUntil: 'domcontentloaded' });
  await openSidebar(page, 390);
  await page.locator('.workspace-sidebar__skeleton').first().waitFor();
  assert.equal(await page.getByText('هنوز گفتگویی نداری', { exact: true }).count(), 0, 'no empty state while loading');
  releaseHydration();
  await page.getByText('هنوز گفتگویی نداری', { exact: true }).waitFor();
  assert.equal(await page.locator('.workspace-sidebar__skeleton').count(), 0);
  assert.equal((await measure(page)).overflow, false);
  await page.screenshot({ path: path.join(output, 'after-empty-mobile.png') });
  await context.close();
  console.log(JSON.stringify({ scenario: 'loading-and-empty', passed: true }));
}

async function swipe(page, closing) {
  await page.evaluate(closing => {
    const target = document.querySelector(closing ? '#chat-history-sidebar' : '.messages-area');
    const startX = closing ? 130 : 250;
    const touch = clientX => new Touch({ identifier: 1, target, clientX, clientY: 200 });
    target.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, touches: [touch(startX)] }));
    target.dispatchEvent(new TouchEvent('touchend', { bubbles: true, touches: [], changedTouches: [touch(startX + (closing ? 100 : -100))] }));
  }, closing);
  await page.waitForFunction(closing => document.getElementById('chat-history-sidebar').inert === closing, closing);
}
