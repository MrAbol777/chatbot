const { chromium } = require('C:/Users/Abolfazl/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const fs = require('node:fs/promises');
const path = require('node:path');
(async () => {
  const output = path.resolve(__dirname, '../output/competitor-review');
  await fs.mkdir(output, { recursive: true });
  const browser = await chromium.launch({ executablePath: 'C:/Users/Abolfazl/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe', headless: true });
  const pages = [
    ['claude-demo', 'https://assets.claude.com/6531ab54c238eace4dae8f264c2b2be54ed48e71.jpg'],
    ['perplexity-demo', 'https://cdn.sanity.io/images/aqo64vfr/production/6afa59fc3061a363479b7c50aa8004d46fa899c2-1693x1088.png'],
    ['gemini-demo', 'https://storage.googleapis.com/gweb-uniblog-publish-prod/original_videos/smallNeuralExpressiveAvailPadding_a9QdufQ.mp4'],
    ['claude-unified', 'https://claude.com/blog/claude-cowork-and-chat-are-one-claude']
  ];
  try {
    for (const [name, url] of pages) {
      const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
      try {
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
        await page.waitForTimeout(5000);
        if (name === 'gemini-demo') await page.locator('video').evaluate(async el => { el.pause(); el.currentTime = 4; await new Promise(resolve => el.addEventListener('seeked', resolve, { once: true })); });
        const media = await page.locator('img,video').evaluateAll(els => els.map(el => ({ tag: el.tagName, alt: el.alt, src: el.currentSrc || el.src, poster: el.poster, width: el.width, height: el.height })));
        await fs.writeFile(path.join(output, `${name}-media.json`), JSON.stringify(media, null, 2));
        await page.screenshot({ path: path.join(output, `${name}-public.png`), fullPage: true });
        console.log(name, page.url(), 'media:', media.length);
      } catch (error) { console.log(name, error.message); }
      await page.close();
    }
  } finally { await browser.close(); }
})();
