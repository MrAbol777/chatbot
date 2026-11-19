#!/usr/bin/env node
'use strict';
const fs = require('node:fs'), path = require('node:path'), { spawnSync } = require('node:child_process');
const backend = path.resolve(__dirname, '../..');
const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]);
const tests = walk(path.join(backend, 'src')).filter(f => f.endsWith('.test.js'));
const groups = {
  ownership: tests.filter(f => /ConversationOwnership.test|ConversationOrphanReservation.test|uploads[\\/].*test|ownership[\\/].*test/.test(f)),
  auth: tests.filter(f => /modules[\\/]auth[\\/]/.test(f)),
  chat_vision_memory: tests.filter(f => /modules[\\/](ai|conversation-memory|image-understanding|prompting|input-optimizer|conversation-title|intent-router)[\\/]/.test(f)).concat(tests.filter(f => /repositories[\\/](ChatTurnRepository|ConversationRepository).*test/.test(f))),
  image_pipelines: tests.filter(f => /modules[\\/](image-to-image|image-generation)[\\/]/.test(f)),
  noa_units: tests.filter(f => /modules[\\/]noa[\\/]tests[\\/]/.test(f) && !f.includes('.integration.'))
};
const summary = [], selected = process.argv[2]?.split(',');
for (const [name, files] of Object.entries(groups)) {
  if (selected && !selected.includes(name)) continue;
  const result = spawnSync(process.execPath, ['--require', path.join(backend, 'src/testing/offline-guard.cjs'), '--test', '--test-reporter=tap', '--test-concurrency=1', ...files], { cwd: backend, encoding: 'utf8', timeout: 180000, maxBuffer: 32 * 1024 * 1024 });
  const lines = (result.stdout || '').split(/\r?\n/);
  const item = { group: name, files: files.length, exitCode: result.status, totals: lines.filter(l => /^# (tests|pass|fail|cancelled|skipped|duration_ms) /.test(l)), failures: lines.filter(l => /^not ok/.test(l)) };
  summary.push(item);
  if (result.status !== 0) { process.exitCode = 1; process.stderr.write(result.stderr || ''); }
  console.log(JSON.stringify(item));
}
if (!summary.length) { console.error('Unknown offline test group'); process.exitCode = 2; }
