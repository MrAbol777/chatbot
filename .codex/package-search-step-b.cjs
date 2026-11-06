const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const crypto = require('crypto');
const root = path.resolve(__dirname, '..');
const commit = cp.execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
if (commit !== '03421a8187f88615d3ffd318fb098f61ec0e97c3') throw Error('Unexpected commit');
const files = cp.execFileSync('git', ['diff-tree', '--no-commit-id', '--name-only', '-r', commit], { cwd: root, encoding: 'utf8' }).trim().split('\n');
const exact = ['backend/package.json','backend/package-lock.json','backend/src/modules/ai/ai.service.js','backend/src/modules/ai/ai.service.web-search.test.js','backend/src/modules/ai/ai.service.retrieval.test.js','backend/src/modules/settings/defaults.js','docker-compose.yml','docs/configuration.md','docs/operations.md'];
const prefixes = ['backend/src/modules/ai/search/','deploy/searxng/','frontend/src/admin/settings/','scripts/search-prototype/'];
const out = path.join(__dirname, 'search-step-b-03421a8');
const manifest = { commit, files: [] };
for (const file of files) {
  if ((!exact.includes(file) && !prefixes.some(p => file.startsWith(p))) || /SupportCenter|\.release-stage|\/out\//.test(file)) throw Error('Forbidden path');
  const data = cp.execFileSync('git', ['show', `${commit}:${file}`], { cwd: root });
  const destination = path.join(out, 'payload', file);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.writeFileSync(destination, data);
  manifest.files.push({ path: file, sha256: crypto.createHash('sha256').update(data).digest('hex') });
}
fs.copyFileSync(path.join(__dirname, 'search-step-b-release.py'), path.join(out, 'release.py'));
fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2));
console.log(JSON.stringify({ directory: out, commit, files: files.length }));
