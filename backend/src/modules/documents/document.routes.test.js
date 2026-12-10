'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { createDocumentRouter } = require('./document.routes');

const conversationId = '6d3a0ce9-d626-496e-9f3a-462f7b5f4dd3';

async function withServer({ access = 'owner', repository }, work) {
  const app = express();
  app.use('/api/uploads', createDocumentRouter({
    requireAuthenticated: (req, _res, next) => { req.user = { id: 'u1' }; next(); },
    repository,
    conversationsRepository: { authorizeConversation: async () => access }
  }));
  const server = await new Promise((resolve) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  try { await work(`http://127.0.0.1:${server.address().port}`); }
  finally { await new Promise((resolve) => server.close(resolve)); }
}

test('uploads UTF-8 document into the authenticated conversation', async () => {
  const writes = [];
  await withServer({ repository: { async create(input) {
    writes.push(input);
    return { documentId: 'f75adb8a-797c-483f-9106-a0b61b479211', name: input.extracted.name, pageCount: 1 };
  } } }, async (origin) => {
    const body = new FormData();
    body.append('conversationId', conversationId);
    body.append('file', new Blob(['این متن برای آزمون بارگذاری فایل فارسی نوشته شده است.'], { type: 'text/plain' }), 'lesson.txt');
    const response = await fetch(`${origin}/api/uploads/documents`, { method: 'POST', body });
    assert.equal(response.status, 201);
    assert.equal((await response.json()).document.name, 'lesson.txt');
  });
  assert.equal(writes[0].ownerUserId, 'u1');
  assert.equal(writes[0].conversationId, conversationId);
  assert.match(writes[0].extracted.pages[0].text, /فارسی/);
});

test('preserves a Persian filename sent through multipart upload', async () => {
  await withServer({ repository: { async create({ extracted }) {
    return { documentId: 'f75adb8a-797c-483f-9106-a0b61b479211', name: extracted.name, pageCount: 1 };
  } } }, async (origin) => {
    const body = new FormData();
    body.append('conversationId', conversationId);
    body.append('file', new Blob(['متن فایل'], { type: 'text/plain' }), 'قرارداد-نرم‌افزار.txt');
    const response = await fetch(`${origin}/api/uploads/documents`, { method: 'POST', body });
    assert.equal(response.status, 201);
    assert.equal((await response.json()).document.name, 'قرارداد-نرم‌افزار.txt');
  });
});

test('foreign conversation is rejected before document parsing or storage', async () => {
  let writes = 0;
  await withServer({ access: 'foreign', repository: { create: async () => { writes += 1; } } }, async (origin) => {
    const body = new FormData();
    body.append('conversationId', conversationId);
    body.append('file', new Blob(['این متن برای آزمون بارگذاری فایل فارسی نوشته شده است.']), 'lesson.txt');
    const response = await fetch(`${origin}/api/uploads/documents`, { method: 'POST', body });
    assert.equal(response.status, 404);
  });
  assert.equal(writes, 0);
});

test('deleting conversation documents is scoped to its owner and conversation', async () => {
  const deletes = [];
  await withServer({ repository: { deleteForOwner: async (scope) => deletes.push(scope) } }, async (origin) => {
    const response = await fetch(`${origin}/api/uploads/documents?conversationId=${conversationId}`, { method: 'DELETE' });
    assert.equal(response.status, 204);
  });
  assert.deepEqual(deletes, [{ ownerUserId: 'u1', conversationId }]);
});

test('deleting all documents is scoped to the authenticated owner', async () => {
  const deletes = [];
  await withServer({ repository: { deleteForOwner: async (scope) => deletes.push(scope) } }, async (origin) => {
    const response = await fetch(`${origin}/api/uploads/documents`, { method: 'DELETE' });
    assert.equal(response.status, 204);
  });
  assert.deepEqual(deletes, [{ ownerUserId: 'u1', conversationId: null }]);
});
