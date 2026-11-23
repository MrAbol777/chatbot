const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const base = __dirname;
const comp = path.join(base, 'comparison-2026-11-05T16-01-04-972Z');
const scope = require(path.join(comp, 'proposed-scope.json'));
const snapshot = require(path.join(comp, 'comparison.json'));
const tree = path.join(base, 'personalization-release-20261106');
const files = ['mergeOntoProductionBaseline', 'newRuntimeFiles', 'migrations', 'tests', 'instructions']
  .flatMap(k => scope[k]).sort();
const git = (...args) => execFileSync('git', ['-C', tree, ...args], {encoding: 'utf8'});
const tracked = git('diff', 'HEAD', '--name-only', '-z').split('\0').filter(Boolean);
const added = git('ls-files', '--others', '--exclude-standard', '-z').split('\0').filter(Boolean);
const actual = [...new Set([...tracked, ...added])].sort();
if (files.length !== 33 || JSON.stringify(actual) !== JSON.stringify(files)) throw Error('Scope differs');
if (git('rev-parse', 'HEAD').trim() !== scope.productionRevision) throw Error('Incorrect baseline');
const out = fs.mkdtempSync(path.join(base, 'personalization-payload-'));
const sha = p => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const hashes = {};
for (const rel of files) {
  const src = path.join(tree, rel);
  const dest = path.join(out, 'payload', rel);
  if (!fs.lstatSync(src).isFile()) throw Error('Invalid source ' + rel);
  fs.mkdirSync(path.dirname(dest), {recursive: true});
  fs.copyFileSync(src, dest);
  hashes[rel] = sha(dest);
}
const manifest = path.join(out, 'manifest.json');
fs.writeFileSync(manifest, JSON.stringify({
  revision: scope.productionRevision,
  image: scope.productionImage,
  files: hashes,
  host: Object.fromEntries(Object.entries(snapshot.hostFiles).map(([p,v]) => [p,v.sha256])),
}, null, 2));
fs.copyFileSync(path.join(base, 'personalization-deploy-20261106.py'), path.join(out, 'release.py'));
console.log(JSON.stringify({out, files: files.length, manifestSha256: sha(manifest)}));
