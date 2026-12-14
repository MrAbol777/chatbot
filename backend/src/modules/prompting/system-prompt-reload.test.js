'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createPromptService } = require('../ai/prompt.service');

const build = () => {
  const file = { text: 'نسخه یک', mtimeMs: 1, reads: 0, broken: false };
  const service = createPromptService({
    systemPromptPath: 'system-prompt.txt',
    fallbackSystemPrompt: 'پیش‌فرض',
    fileStore: {
      async stat() { if (file.broken) throw new Error('ENOENT'); return { mtimeMs: file.mtimeMs }; },
      async readFile() { file.reads += 1; if (file.broken) throw new Error('ENOENT'); return file.text; }
    }
  });
  return { file, service };
};

test('the prompt is read once and again only after the file changes', async () => {
  const { file, service } = build();
  assert.equal(await service.getSystemPrompt(), 'نسخه یک');
  assert.equal(await service.getSystemPrompt(), 'نسخه یک');
  assert.equal(file.reads, 1);
  Object.assign(file, { text: 'نسخه دو', mtimeMs: 2 });
  assert.equal(await service.getSystemPrompt(), 'نسخه دو');
  assert.equal(file.reads, 2);
});

test('a missing file keeps the last good prompt, or the fallback when there was none', async () => {
  const { file, service } = build();
  await service.getSystemPrompt();
  file.broken = true;
  assert.equal(await service.getSystemPrompt(), 'نسخه یک');
  const other = build();
  other.file.broken = true;
  assert.equal(await other.service.getSystemPrompt(), 'پیش‌فرض');
});
