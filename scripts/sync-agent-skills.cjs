'use strict';

// Generated Claude mirrors must follow the canonical repository skills.
// Only explicitly managed files are copied; unrelated skills/files are preserved.
const fs = require('node:fs');
const path = require('node:path');

const MANAGED_SKILLS = ['danoa-deploy'];

function syncSkills(root, { check = false } = {}) {
  const results = [];
  for (const name of MANAGED_SKILLS) {
    const source = path.join(root, '.agents', 'skills', name, 'SKILL.md');
    const target = path.join(root, '.claude', 'skills', name, 'SKILL.md');
    const content = fs.readFileSync(source);
    const matches = fs.existsSync(target) && content.equals(fs.readFileSync(target));
    if (check) {
      results.push({ name, ok: matches });
    } else {
      if (!matches) {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, content);
      }
      results.push({ name, ok: true });
    }
  }
  return results;
}

if (require.main === module) {
  const args = process.argv.slice(2);
  if (args.some(arg => arg !== '--check')) {
    console.error('Usage: node scripts/sync-agent-skills.cjs [--check]');
    process.exitCode = 2;
  } else {
    try {
      const check = args.includes('--check');
      const results = syncSkills(path.resolve(__dirname, '..'), { check });
      for (const r of results) console.log(`${r.name}: ${r.ok ? (check ? 'in sync' : 'synced') : 'MISSING OR DIFFERENT'}`);
      if (results.some(r => !r.ok)) process.exitCode = 1;
    } catch (error) {
      console.error(`Skill sync failed: ${error.code || error.name}`);
      process.exitCode = 1;
    }
  }
}

module.exports = { syncSkills };

