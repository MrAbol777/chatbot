const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const root = path.resolve(__dirname, '..');
const previous = JSON.parse(fs.readFileSync(path.join(__dirname, 'search-bundle-20261104/manifest.json')));
const out = path.join(__dirname, 'search-bundle-retry-20261104');
fs.mkdirSync(out, {recursive: true});
for (const item of previous.files) {
  const src = path.join(root, item.path), dest = path.join(out, 'payload', item.path);
  fs.mkdirSync(path.dirname(dest), {recursive: true});
  fs.copyFileSync(src, dest);
  item.sha256 = crypto.createHash('sha256').update(fs.readFileSync(src)).digest('hex');
}
fs.copyFileSync(path.join(__dirname, 'search-release-20261104.py'), path.join(out, 'release.py'));
fs.copyFileSync(path.join(__dirname, 'search-service-smoke-20261104.js'), path.join(out, 'service-smoke.js'));
fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(previous, null, 2) + '\n');
console.log(JSON.stringify({directory: out, files: previous.files.length, branch: previous.branch, baseCommit: previous.baseCommit}));
