'use strict';

// Runs the Persian question set against a SearXNG JSON endpoint and reports
// result counts, latency, blocked engines and how Persian the results are.
// No dependencies, no paid calls, and nothing from the Danoa app is touched.
//
//   node eval.cjs [--base http://127.0.0.1:8888] [--delay 3000] [--limit 20]

const fs = require('node:fs');
const path = require('node:path');

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};

const BASE = option('base', 'http://127.0.0.1:8888').replace(/\/$/, '');
const LANGUAGE = option('lang', 'fa-IR');
const SUFFIX = option('suffix', '');
const DELAY_MS = Number(option('delay', 3000));
const LIMIT = Number(option('limit', 20));
const TIMEOUT_MS = 20_000;
const PERSIAN = /[؀-ۿ]/;

const questions = JSON.parse(fs.readFileSync(path.join(__dirname, 'questions.fa.json'), 'utf8')).slice(0, LIMIT);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const percentile = (values, p) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
};
const hostOf = (url) => {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch (_error) { return ''; }
};

async function search(q) {
  const url = `${BASE}/search?${new URLSearchParams({ q: `${q}${SUFFIX}`, format: 'json', language: LANGUAGE, safesearch: '2' })}`;
  const started = Date.now();
  const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { Accept: 'application/json' } });
  const ms = Date.now() - started;
  if (!response.ok) return { ms, status: response.status, results: [], unresponsive: [] };
  const body = await response.json();
  return {
    ms,
    status: response.status,
    results: Array.isArray(body.results) ? body.results : [],
    unresponsive: Array.isArray(body.unresponsive_engines) ? body.unresponsive_engines : []
  };
}

async function main() {
  const rows = [];
  for (const item of questions) {
    let row;
    try {
      const out = await search(item.q);
      const top = out.results.slice(0, 5);
      const persian = top.filter((r) => PERSIAN.test(`${r.title || ''} ${r.content || ''}`)).length;
      row = {
        id: item.id,
        group: item.group,
        q: item.q,
        ms: out.ms,
        status: out.status,
        count: out.results.length,
        persianInTop5: persian,
        unresponsive: out.unresponsive.map((e) => (Array.isArray(e) ? e.join(':') : String(e))),
        top: top.map((r) => ({ title: String(r.title || '').slice(0, 100), url: r.url, host: hostOf(r.url), engines: r.engines || [] }))
      };
    } catch (error) {
      row = { id: item.id, group: item.group, q: item.q, error: String(error.message || error), count: 0, persianInTop5: 0, unresponsive: [], top: [] };
    }
    rows.push(row);
    console.log(`${String(row.id).padStart(2)} | ${row.error ? 'ERR ' + row.error : `${row.status} ${row.ms}ms results=${row.count} fa@5=${row.persianInTop5}`}${row.unresponsive.length ? ' | blocked: ' + row.unresponsive.join(',') : ''}`);
    await sleep(DELAY_MS);
  }

  const ok = rows.filter((r) => !r.error && r.status === 200);
  const useful = ok.filter((r) => r.count >= 3);
  const latencies = ok.map((r) => r.ms);
  const blocked = {};
  for (const row of rows) for (const engine of row.unresponsive) blocked[engine] = (blocked[engine] || 0) + 1;
  const summary = {
    base: BASE,
    asked: rows.length,
    http200: ok.length,
    withAtLeast3Results: useful.length,
    withPersianInTop5: ok.filter((r) => r.persianInTop5 > 0).length,
    latencyP50Ms: percentile(latencies, 50),
    latencyP95Ms: percentile(latencies, 95),
    blockedEngineCounts: blocked
  };
  console.log('\n' + JSON.stringify(summary, null, 2));

  const outDir = path.join(__dirname, 'out');
  fs.mkdirSync(outDir, { recursive: true });
  const file = path.join(outDir, `results-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(file, JSON.stringify({ summary, rows }, null, 2));
  console.log(`\nSaved: ${file}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
