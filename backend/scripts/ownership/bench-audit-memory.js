#!/usr/bin/env node
'use strict';

// SYNTHETIC memory benchmark of the historical ownership audit. No database, no network, no real data, no
// files: both the SQL side and the directory are generated on demand, so the benchmark's own footprint is
// constant and what it measures is the audit's.
//
//   node --expose-gc scripts/ownership/bench-audit-memory.js [--conversations N] [--partitions P] [--batch B]
//
// Prints one JSON line: peak LIVE heapUsed (a forced GC runs before every 10th sample) / rss sampled at every database page and every directory entry batch,
// the elapsed time, and the report's headline counters (to compare runs with different partition counts).
// The numbers describe THIS machine, Node version and generator only; they are not a production forecast.

const { runHistoricalOwnershipAudit } = require('../../src/modules/ownership/historical-ownership-audit');

const arg = (name, fallback) => {
  const at = process.argv.indexOf(name);
  return at >= 0 ? Number(process.argv[at + 1]) : fallback;
};
const G = arg('--conversations', 200000); // conversations (and image records, and files)
const P = arg('--partitions', 1);
const BATCH = arg('--batch', 500);

const hex = (n, width) => n.toString(16).padStart(width, '0');
const convId = (g) => `${hex(g, 8)}-0000-4000-8000-${hex(g, 12)}`;
const imgId = (g) => `${hex(g, 8)}-1111-4111-8111-${hex(g, 12)}`;
const holdersOf = (g) => (g % 10 === 0 ? 2 : 1);
const indexOf = (id) => parseInt(String(id).slice(0, 8), 16);
const ROWS = G + Math.ceil(G / 10);

// row r (0-based): blocks of 11 rows cover 10 groups; the 11th row is the second holder of the block's first group
const rowAt = (r) => {
  const block = Math.floor(r / 11);
  const k = r % 11;
  const g = k < 10 ? block * 10 + k : block * 10;
  return { id: r + 1, user_id: k < 10 ? `u${g}` : `x${g}`, conversation_id: convId(g), messages: JSON.stringify([{ role: 'user', images: [{ url: `/api/uploads/images/${imgId(g)}` }] }]) };
};

let peakHeap = 0;
let peakRss = 0;
let samples = 0;
const sample = () => {
  samples += 1;
  // Measure what is RETAINED, not garbage that has not been collected yet.
  if (global.gc && samples % 10 === 0) global.gc();
  const m = process.memoryUsage();
  if (m.heapUsed > peakHeap) peakHeap = m.heapUsed;
  if (m.rss > peakRss) peakRss = m.rss;
};

const db = {
  async query(sql, params = []) {
    sample();
    const s = String(sql).replace(/\s+/g, ' ');
    if (s.startsWith('SELECT COUNT(*) AS n')) return [[{ n: ROWS, max_id: ROWS, max_updated: null }]];
    if (s.includes('FROM app_conversations WHERE conversation_id > ? GROUP BY')) {
      const from = params[0] ? indexOf(params[0]) + 1 : 0;
      const out = [];
      for (let g = from; g < G && out.length < params[1]; g += 1) out.push({ conversation_id: convId(g), holders: holdersOf(g), only_user: `u${g}` });
      return [out];
    }
    if (s.startsWith('SELECT conversation_id, COUNT(DISTINCT user_id) AS holders FROM app_conversations WHERE conversation_id IN')) {
      return [params[0].map((id) => ({ conversation_id: id, holders: holdersOf(indexOf(id)) }))];
    }
    if (s.startsWith('SELECT id, user_id, conversation_id, messages FROM app_conversations WHERE id > ?')) {
      const out = [];
      for (let r = params[0]; r < ROWS && out.length < params[1]; r += 1) out.push(rowAt(r));
      return [out];
    }
    if (s.startsWith('SELECT DISTINCT conversation_id FROM app_conversations')) {
      const from = params[0] ? indexOf(params[0]) + 1 : 0;
      const out = [];
      for (let g = from; g < G && out.length < params[1]; g += 1) out.push({ conversation_id: convId(g) });
      return [out];
    }
    if (s.startsWith('SELECT conversation_id, user_id FROM app_conversations WHERE conversation_id IN')) {
      const out = [];
      for (const id of params[0]) { const g = indexOf(id); for (let k = 0; k < holdersOf(g); k += 1) out.push({ conversation_id: id, user_id: k ? `x${g}` : `u${g}` }); }
      return [out];
    }
    if (s.startsWith('SELECT status, COUNT(*) AS n FROM uploaded_images')) return [[{ status: 'active', n: G }]];
    if (s.startsWith('SELECT image_id, storage_key, status FROM uploaded_images')) {
      const from = params[0] ? indexOf(params[0]) + 1 : 0;
      const out = [];
      for (let g = from; g < G && out.length < params[1]; g += 1) out.push({ image_id: imgId(g), storage_key: `${imgId(g)}.png`, status: 'active' });
      return [out];
    }
    if (s.startsWith("SELECT COUNT(*) AS n FROM uploaded_images WHERE status = 'pending'")) return [[{ n: 0 }]];
    // everything else (registry, documents, other conversation sources, chat tables): empty
    return [[]];
  }
};

// The uploads "directory": G regular files, produced one entry at a time.
const fsApi = {
  realpath: async (p) => p,
  lstat: async () => ({ isSymbolicLink: () => false, isFile: () => true, size: 10 }),
  opendir: async () => ({
    async *[Symbol.asyncIterator]() {
      for (let g = 0; g < G; g += 1) { if (g % 2000 === 0) sample(); yield { name: `${imgId(g)}.png` }; }
    },
    close: async () => undefined
  }),
  readdir: async () => { throw new Error('the benchmark must stream the directory'); }
};

(async () => {
  if (global.gc) global.gc();
  const baseline = process.memoryUsage().heapUsed;
  const started = Date.now();
  const { report } = await runHistoricalOwnershipAudit({ db, uploadsDir: '/synthetic-uploads', fsApi, batchSize: BATCH, partitions: P });
  const MB = (n) => Math.round((n / 1048576) * 10) / 10;
  console.log(JSON.stringify({
    node: process.version, platform: process.platform, conversations: G, imageRecords: G, files: G, partitions: P, batch: BATCH,
    baselineHeapMB: MB(baseline), peakHeapMB: MB(peakHeap), peakHeapGrowthMB: MB(peakHeap - baseline), peakRssMB: MB(peakRss),
    samples, seconds: Math.round((Date.now() - started) / 100) / 10,
    headline: {
      globalIds: report.conversations.globalIds, unregisteredAmbiguous: report.conversations.unregisteredAmbiguous,
      filesOnDisk: report.images.filesOnDisk, oneCandidateOwner: report.images.oneCandidateOwner,
      storageKeyOk: report.uploadedImageRecords.storageKeyCheck.ok, artifactGlobalIds: report.artifactInventory.totalGlobalIds
    }
  }));
})();
