'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { syncSkills } = require('./sync-agent-skills.cjs');

test('sync detects missing/drifted mirrors without mutating in check mode, preserves unrelated files, and is idempotent', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'danoa-skill-sync-'));
  t.after(() => {
    const resolved = fs.realpathSync(root);
    assert.equal(path.dirname(resolved).toLowerCase(), fs.realpathSync(os.tmpdir()).toLowerCase());
    assert.ok(path.basename(resolved).startsWith('danoa-skill-sync-'));
    fs.rmSync(resolved, { recursive: true });
  });
  const source = path.join(root, '.agents/skills/danoa-deploy/SKILL.md');
  const mirror = path.join(root, '.claude/skills/danoa-deploy/SKILL.md');
  fs.mkdirSync(path.dirname(source), { recursive: true });
  const content = Buffer.from('---\nname: danoa-deploy\ndescription: Test fixture\n---\nقواعد\n');
  fs.writeFileSync(source, content);
  assert.deepEqual(syncSkills(root, { check: true }), [{ name: 'danoa-deploy', ok: false }]);
  assert.equal(fs.existsSync(mirror), false);
  syncSkills(root);
  assert.deepEqual(fs.readFileSync(mirror), content);
  assert.equal(syncSkills(root, { check: true })[0].ok, true);
  const unrelated = path.join(path.dirname(mirror), 'owner-notes.md');
  fs.writeFileSync(unrelated, 'keep');
  fs.writeFileSync(mirror, 'drift');
  assert.equal(syncSkills(root, { check: true })[0].ok, false);
  assert.equal(fs.readFileSync(mirror, 'utf8'), 'drift');
  syncSkills(root);
  assert.equal(fs.readFileSync(unrelated, 'utf8'), 'keep');
  const first = fs.statSync(mirror).mtimeMs;
  syncSkills(root);
  assert.equal(fs.statSync(mirror).mtimeMs, first);
  assert.deepEqual(fs.readFileSync(source), content);
});

