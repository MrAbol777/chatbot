'use strict';

// Local demo of the Royanik assistant. Nothing here is real:
//   - a stand-in Royanik API (synthetic project with a deliberate error),
//   - a scripted "model" that reads the simulator result and explains it,
//   - the real assistant router, session tokens, daily cap and SSE stream.
// It needs no database, no provider key and sends nothing over the network.
//
//   node scripts/royanik-assistant-demo.js
//
// then open the printed URL. Pair it with the frontend dev server
// (cd frontend && npm run dev), which proxies /api to port 3000.

const express = require('express');
const { createRoyanikClient } = require('../src/modules/royanik-integration/royanik.client');
const { createRoyanikToolset } = require('../src/modules/royanik-integration/royanik.tools');
const { createRoyanikMockServer } = require('../src/modules/royanik-integration/royanik.mock-server');
const { readTunables, loadAssistantConfig } = require('../src/modules/royanik-assistant/assistant.config');
const { createSessionTokens } = require('../src/modules/royanik-assistant/assistant.session');
const { createPartnerAuth } = require('../src/modules/royanik-assistant/assistant.partner-auth');
const { createMemoryUsageStore } = require('../src/modules/royanik-assistant/assistant.usage');
const { runAssistant } = require('../src/modules/royanik-assistant/assistant.agent');
const { buildSystemPrompt } = require('../src/modules/royanik-assistant/assistant.prompt');
const { createRoyanikAssistantRouter } = require('../src/modules/royanik-assistant/assistant.routes');

const PORT = Number(process.env.PORT || 3000);
const PARTNER_KEY = 'demo-partner-key-not-a-secret-0001';
const SECRET = 'demo-session-secret-not-a-secret-000000';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  const royanik = createRoyanikMockServer({ browserDelayMs: 400 });
  const royanikUrl = await royanik.start();
  const client = createRoyanikClient({ baseUrl: royanikUrl, apiKey: royanik.apiKey, pollIntervalMs: 150 });

  const demoModel = async ({ messages, tools, onText }) => {
    const sawTool = messages.some((message) => message.role === 'tool');
    if (!sawTool && tools.length) {
      return { text: '', toolCalls: [{ id: 'demo-1', name: 'royanik_simulation_result', arguments: '{}' }], usage: null };
    }
    const tool = [...messages].reverse().find((message) => message.role === 'tool');
    const line = tool ? JSON.parse(tool.content)?.content?.pythonError?.line : null;
    const answer = [
      `ببینم چی شده… خطا در **خط ${line ?? '؟'}** است 👀\n\n`,
      'شبیه‌ساز می‌گوید `Pin` تابعی به اسم `blink` ندارد؛ یعنی این متد اصلاً وجود ندارد.\n\n',
      'برای چشمک‌زدن، خودت باید مقدار پایه را عوض کنی:\n\n',
      '```python\nfrom machine import Pin\nimport time\n\nled = Pin(12, Pin.OUT)\nwhile True:\n    led.value(1)\n    time.sleep(0.5)\n    led.value(0)\n    time.sleep(0.5)\n```\n\n',
      'اول فقط خط `led.blink()` را پاک کن و حلقهٔ بالا را جایش بگذار. بعد اجرا کن و بگو چه دیدی. 🙂'
    ];
    for (const part of answer) {
      for (let i = 0; i < part.length; i += 6) { await onText(part.slice(i, i + 6)); await sleep(25); }
    }
    return { text: answer.join(''), toolCalls: [], usage: { prompt_tokens: 100, completion_tokens: 80, total_tokens: 180 } };
  };

  const config = loadAssistantConfig({
    ROYANIK_ASSISTANT_ENABLED: 'true', ROYANIK_PARTNER_API_KEYS: PARTNER_KEY, ROYANIK_SESSION_SECRET: SECRET
  });
  const sessions = createSessionTokens({ secret: SECRET });
  const settings = { 'royanik.assistant.enabled': true, 'royanik.assistant.daily_limit': 5 };
  const router = createRoyanikAssistantRouter({
    partnerAuth: createPartnerAuth({ keys: config.partnerKeys }),
    sessions,
    usage: createMemoryUsageStore(),
    royanikClient: client,
    createToolset: ({ userKey, editorId }) => createRoyanikToolset({ client, userKey, editorId }),
    runAgent: (options) => runAssistant({ ...options, callModel: demoModel }),
    getTunables: async () => readTunables(settings),
    buildPrompt: () => buildSystemPrompt(),
    config,
    logger: { log: () => {}, error: console.error }
  });

  const app = express();
  app.use(router);
  // A convenience for the demo only: hands out a session without a partner key.
  app.get('/demo/session', async (_req, res) => {
    const { token } = sessions.issue({ userKey: royanik.userKey, editorId: royanik.state.editors[0].editorId, ttlSeconds: 3600 });
    res.json({ token, url: `/embed/royanik#token=${token}&parent=${encodeURIComponent('http://localhost:5173')}` });
  });
  app.listen(PORT, '127.0.0.1', async () => {
    const { token } = sessions.issue({ userKey: royanik.userKey, editorId: royanik.state.editors[0].editorId, ttlSeconds: 3600 });
    console.log(`Royanik assistant demo API on http://127.0.0.1:${PORT}`);
    console.log(`Open: http://localhost:5173/embed/royanik#token=${token}&parent=${encodeURIComponent('http://localhost:5173')}`);
  });
}

main().catch((error) => { console.error(error); process.exit(1); });
