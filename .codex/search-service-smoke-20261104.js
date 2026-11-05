'use strict';
// One bounded real request through the CURRENT image's chat service. No user
// records, wallet operations, stored conversation, or authentication shortcuts.
// This deliberately does not claim to be an authenticated account E2E test.
const { createAiService } = require('/app/backend/src/modules/ai/ai.service');
const { loadRuntimeConfig } = require('/app/backend/src/bootstrap/config');
const { SettingsRepository } = require('/app/backend/src/repositories/SettingsRepository');
const mysql = require('/app/backend/node_modules/mysql2/promise');
const fs = require('fs');
const { randomUUID } = require('crypto');

(async () => {
  const cfg = loadRuntimeConfig();
  const pool = mysql.createPool(process.env.DATABASE_URL);
  const requestId = 'search-preflight-' + randomUUID();
  const started = new Date().toISOString();
  let calls = 0, chunks = 0, groundingTool = false, upstreamStatus = null;
  let rawMetadata = Promise.resolve({});
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const target = new URL(String(url));
    if (target.hostname !== 'api.metisai.ir' || ++calls > 1) throw Object.assign(new Error('SMOKE_CALL_LIMIT'), {code:'SMOKE_CALL_LIMIT'});
    const body = JSON.parse(init.body);
    groundingTool = Boolean(body.tools?.some(t => t.google_search));
    const res = await originalFetch(url, init);
    upstreamStatus = res.status;
    rawMetadata = res.clone().text().then(text => {
      let groundingEvents = 0, rawSourceCount = 0, rawQueryCount = 0;
      for (const line of text.split('\n')) {
        if (!line.startsWith('data:')) continue;
        let event; try { event = JSON.parse(line.slice(5)); } catch { continue; }
        for (const c of event.candidates || []) {
          const m = c.groundingMetadata;
          if (!m) continue;
          groundingEvents++;
          rawSourceCount += (m.groundingChunks || []).length;
          rawQueryCount += (m.webSearchQueries || []).length;
        }
      }
      return {groundingEvents,rawSourceCount,rawQueryCount};
    }).catch(()=>({metadataReadFailed:true}));
    return res;
  };
  try {
    const repo = new SettingsRepository({init:async()=>{},query:(...args)=>pool.query(...args)});
    const settings = await repo.getAll();
    if (settings['ai.web_search.enabled'] !== true) throw Object.assign(new Error('SEARCH_DISABLED'),{code:'SEARCH_DISABLED'});
    let runtime = {model:cfg.defaultModel,timeoutMs:cfg.defaultTimeoutMs};
    try { runtime = {...runtime,...JSON.parse(fs.readFileSync(cfg.adminConfigPath,'utf8'))}; } catch {}
    const svc = createAiService({
      apiKey:cfg.metisApiKey, baseUrl:cfg.metisBaseUrl,
      promptService:{getRuntimeConfig:async()=>runtime,getSystemPrompt:async()=> 'تو دستیار فارسی کودک‌پسند هستی. فقط یک جمله کوتاه، دقیق و دارای منبع بگو. فقط یک جستجوی متمرکز انجام بده.'},
      settingsRepository:repo,
      usersRepository:{ensureUserExists:async()=> 'isolated-production-search-smoke'},
      conversationsRepository:{ensureConversation:async()=>{},getConversationMessages:async()=>[],saveConversationMessages:async()=>{}},
      eventsRepository:{logEvent:async()=>{}},
      logger:{log(){},warn(){},error(){}}
    });
    const profile = await svc.getWebSearchProfile('low');
    if (!profile) throw Object.assign(new Error('SEARCH_PROFILE_UNAVAILABLE'),{code:'SEARCH_PROFILE_UNAVAILABLE'});
    // Lower per-invocation limits only; no production setting is rewritten.
    profile.maxOutputTokens = 256;
    profile.thinkingBudget = /gemini-2\.5-pro/i.test(profile.model) ? 128 : 0;
    profile.timeoutMs = 60000;
    const result = await svc.streamChatMessage({
      message:'طبق صفحه رسمی nodejs.org آخرین نسخه LTS فعلی Node.js چیست؟ وب را بررسی کن و فقط در یک جمله همراه لینک منبع پاسخ بده.',
      profile:{id:'isolated-production-search-smoke'},conversationId:requestId,turnId:requestId,requestId,
      webSearch:profile,onDelta:()=>{chunks++;}
    });
    const sources = result.webSearch?.sources?.length || 0;
    console.log(JSON.stringify({status:result.reply && chunks && sources && groundingTool?'passed':'failed',
      requestId,time:started,model:result.model,upstreamStatus,calls,chunks,groundingTool,sources,
      replyLength:result.reply?.length||0,tokenUsage:result.tokenUsage||null,
      metadata:await rawMetadata,authenticatedAccount:false,persisted:false}));
  } catch (e) {
    console.log(JSON.stringify({status:'failed',requestId,time:started,calls,chunks,groundingTool,upstreamStatus,
      code:e.code||'SMOKE_FAILED',httpStatus:e.details?.status||null,authenticatedAccount:false}));
  } finally { globalThis.fetch=originalFetch; await pool.end(); }
})().catch(()=>{console.log(JSON.stringify({status:'failed',code:'SMOKE_INIT_FAILED'}));process.exitCode=1;});
