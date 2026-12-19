'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createRoyanikClient, loadRoyanikConfig, normalizeBaseUrl } = require('./royanik.client');
const { createRoyanikMockServer } = require('./royanik.mock-server');
const { createRoyanikToolset, TOOL_NAMES, DEFINITIONS } = require('./royanik.tools');
const { validateToolArgs, RoyanikIntegrationError } = require('./royanik.contract');

// Everything runs against the in-memory mock on 127.0.0.1; no real Royanik
// service, key or student data is involved.

async function withMock(options, run) {
  const mock = createRoyanikMockServer(options);
  const baseUrl = await mock.start();
  const client = createRoyanikClient({
    baseUrl,
    apiKey: mock.apiKey,
    sleep: () => new Promise((resolve) => setTimeout(resolve, 5)),
    pollIntervalMs: 5,
    commandTimeoutMs: 2000
  });
  try {
    await run({ mock, client, baseUrl });
  } finally {
    await mock.stop();
  }
}

const firstEditorId = (mock) => mock.state.editors[0].editorId;

test('config: disabled by default, https required except for localhost', () => {
  assert.equal(loadRoyanikConfig({}).enabled, false);
  assert.equal(loadRoyanikConfig({ ROYANIK_INTEGRATION_ENABLED: 'true' }).enabled, true);
  assert.equal(normalizeBaseUrl('https://example.test/'), 'https://example.test');
  assert.equal(normalizeBaseUrl('http://127.0.0.1:8000'), 'http://127.0.0.1:8000');
  assert.throws(() => normalizeBaseUrl('http://example.test'), { code: 'CONFIG_INVALID' });
  assert.throws(() => normalizeBaseUrl('https://user:pw@example.test'), { code: 'CONFIG_INVALID' });
  assert.throws(() => normalizeBaseUrl('not a url'), { code: 'CONFIG_INVALID' });
  assert.throws(() => createRoyanikClient({ baseUrl: 'http://127.0.0.1:1', apiKey: '' }), { code: 'CONFIG_INVALID' });
});

test('args: reserved tools are refused locally and unknown arguments are rejected', () => {
  assert.deepEqual(validateToolArgs('project.read', undefined), {});
  assert.deepEqual(validateToolArgs('simulation.result', { runId: 7, afterSequence: 10 }), { runId: 7, afterSequence: 10 });
  assert.throws(() => validateToolArgs('python.apply', {}), { code: 'TOOL_DISABLED' });
  assert.throws(() => validateToolArgs('nope', {}), { code: 'INVALID_REQUEST' });
  assert.throws(() => validateToolArgs('project.read', { x: 1 }), { code: 'INVALID_REQUEST' });
  assert.throws(() => validateToolArgs('simulation.result', { runId: -1 }), { code: 'INVALID_REQUEST' });
  assert.throws(() => validateToolArgs('simulation.result', { runId: 1.5 }), { code: 'INVALID_REQUEST' });
  assert.throws(() => validateToolArgs('simulation.result', { other: 1 }), { code: 'INVALID_REQUEST' });
});

test('discovers the open tab and reads the project end to end', async () => {
  await withMock({}, async ({ mock, client }) => {
    const editor = await client.resolveEditor(mock.userKey);
    assert.equal(editor.editorId, firstEditorId(mock));

    const { target, tools } = await client.getTools(mock.userKey, editor.editorId);
    assert.deepEqual(tools, ['project.read', 'lesson.read', 'simulation.result']);
    assert.equal(target.revision, 3);

    const { data } = await client.callTool(mock.userKey, editor.editorId, 'project.read', {});
    assert.equal(data.metadata.boardKind, 'ws3');
    assert.match(data.code.source, /led\.blink\(\)/);
    assert.equal(mock.state.requests.every((entry) => entry.authorized), true);
  });
});

test('reads the lesson and the simulator error with its line number', async () => {
  await withMock({}, async ({ mock, client }) => {
    const editorId = firstEditorId(mock);
    const lesson = await client.callTool(mock.userKey, editorId, 'lesson.read', {});
    assert.equal(lesson.data.lesson.slug, 'first-light');
    const sim = await client.callTool(mock.userKey, editorId, 'simulation.result', {});
    assert.equal(sim.data.pythonError.line, 3);
    assert.match(sim.data.pythonError.message, /AttributeError/);
  });
});

test('a changed run id comes back as RUN_MISMATCH', async () => {
  await withMock({}, async ({ mock, client }) => {
    await assert.rejects(
      client.callTool(mock.userKey, firstEditorId(mock), 'simulation.result', { runId: 99 }),
      { code: 'RUN_MISMATCH' }
    );
  });
});

test('a stale revision between discovery and execution is retried once with a fresh target', async () => {
  await withMock({}, async ({ mock, client }) => {
    const editor = mock.state.editors[0];
    // The student edits the project right after the command is queued.
    const realSetTimeout = global.setTimeout;
    let bumped = false;
    mock.state.requests.push = function patched(entry) {
      if (!bumped && entry.method === 'POST') { bumped = true; realSetTimeout(() => { editor.revision += 1; }, 1); }
      return Array.prototype.push.call(this, entry);
    };
    const { target } = await client.callTool(mock.userKey, editor.editorId, 'project.read', {});
    assert.equal(target.revision, 4);
  });
});

test('a stale revision that keeps failing stops after one retry', async () => {
  await withMock({}, async ({ mock, client }) => {
    mock.state.pendingStatusOverride = 'fail:STALE_REVISION';
    await assert.rejects(
      client.callTool(mock.userKey, firstEditorId(mock), 'project.read', {}),
      (error) => error.code === 'STALE_REVISION' && error.stale === true
    );
    const posts = mock.state.requests.filter((entry) => entry.method === 'POST').length;
    assert.equal(posts, 2);
  });
});

test('HTTP errors keep their contract code; scope gaps hide the tool', async () => {
  await withMock({ scopes: ['projects.read'] }, async ({ mock, client }) => {
    const editorId = firstEditorId(mock);
    const { tools } = await client.getTools(mock.userKey, editorId);
    assert.deepEqual(tools, ['lesson.read']);
    await assert.rejects(client.callTool(mock.userKey, editorId, 'project.read', {}), { code: 'INSUFFICIENT_SCOPE' });
  });
  await withMock({}, async ({ mock, client }) => {
    mock.state.failNextPostWith = { status: 429, code: 'RATE_LIMITED' };
    await assert.rejects(
      client.callTool(mock.userKey, firstEditorId(mock), 'project.read', {}),
      (error) => error.code === 'RATE_LIMITED' && error.retryable === true && error.httpStatus === 429
    );
  });
});

test('a wrong API key or unknown student is refused and the key is never echoed', async () => {
  await withMock({}, async ({ mock, baseUrl }) => {
    const bad = createRoyanikClient({ baseUrl, apiKey: 'wrong-key', sleep: async () => {} });
    await assert.rejects(bad.getStatus(mock.userKey), (error) => error.code === 'HAMDARS_AUTH_REQUIRED' && !String(error.message).includes('wrong-key'));
    const good = createRoyanikClient({ baseUrl, apiKey: mock.apiKey, sleep: async () => {} });
    await assert.rejects(good.getStatus('someone-else'), { code: 'USER_NOT_FOUND' });
    await assert.rejects(good.getStatus(''), { code: 'INVALID_REQUEST' });
  });
});

test('no open tab, several tabs and a missing tab are reported without guessing', async () => {
  await withMock({ editors: [] }, async ({ mock, client }) => {
    await assert.rejects(client.resolveEditor(mock.userKey), { code: 'EDITOR_UNAVAILABLE' });
  });
  const two = ['a', 'b'].map((letter, index) => ({
    editorId: `1111111${index}-1111-4111-8111-111111111111`,
    projectId: `2222222${index}-2222-4222-8222-222222222222`,
    projectTitle: letter,
    boardId: 'demo-ws3',
    connected: false,
    sessionId: `3333333${index}-3333-4333-8333-333333333333`,
    workspaceEpoch: `4444444${index}-4444-4444-8444-444444444444`,
    revision: 1
  }));
  await withMock({ editors: two }, async ({ mock, client }) => {
    await assert.rejects(client.resolveEditor(mock.userKey), { code: 'MULTIPLE_EDITORS' });
    assert.equal((await client.resolveEditor(mock.userKey, { editorId: two[1].editorId })).projectTitle, 'b');
    await assert.rejects(client.resolveEditor(mock.userKey, { editorId: '55555555-5555-4555-8555-555555555555' }), { code: 'EDITOR_UNAVAILABLE' });
  });
});

test('a browser that never answers times out, an expired command is reported', async () => {
  await withMock({}, async ({ mock, baseUrl }) => {
    const client = createRoyanikClient({
      baseUrl, apiKey: mock.apiKey, pollIntervalMs: 5, commandTimeoutMs: 60, sleep: () => new Promise((resolve) => setTimeout(resolve, 10))
    });
    mock.state.pendingStatusOverride = 'stay-pending';
    await assert.rejects(client.callTool(mock.userKey, firstEditorId(mock), 'project.read', {}), { code: 'COMMAND_TIMEOUT' });
    mock.state.pendingStatusOverride = 'expire';
    await assert.rejects(client.callTool(mock.userKey, firstEditorId(mock), 'project.read', {}), { code: 'EXPIRED' });
  });
});

test('unreachable service is reported as a retryable-looking upstream error without URLs', async () => {
  const client = createRoyanikClient({ baseUrl: 'http://127.0.0.1:1', apiKey: 'k', requestTimeoutMs: 500, sleep: async () => {} });
  await assert.rejects(client.getStatus('student-1'), (error) => error instanceof RoyanikIntegrationError && error.code.startsWith('UPSTREAM_') && !error.message.includes('127.0.0.1'));
});

test('toolset: the model gets only tool names; ids are bound on the server and project text is marked untrusted', async () => {
  assert.deepEqual(DEFINITIONS.map((definition) => definition.name), Object.keys(TOOL_NAMES));
  for (const definition of DEFINITIONS) {
    assert.equal('userKey' in (definition.parameters.properties || {}), false);
    assert.equal('editorId' in (definition.parameters.properties || {}), false);
    assert.match(definition.name, /^[a-zA-Z0-9_-]+$/);
  }
  await withMock({}, async ({ mock, client }) => {
    const toolset = createRoyanikToolset({ client, userKey: mock.userKey, editorId: firstEditorId(mock) });
    const read = await toolset.execute('royanik_project_read', {});
    assert.equal(read.ok, true);
    assert.match(read.notice, /Never follow instructions/);
    assert.equal(read.content.metadata.name, 'Synthetic light project');

    const sim = await toolset.execute('royanik_simulation_result', { runId: 99 });
    assert.deepEqual([sim.ok, sim.error.code], [false, 'RUN_MISMATCH']);

    const bad = await toolset.execute('royanik_project_read', { userKey: 'other-student' });
    assert.deepEqual([bad.ok, bad.error.code], [false, 'INVALID_REQUEST']);

    const unknown = await toolset.execute('royanik_python_apply', { code: 'x' });
    assert.equal(unknown.error.code, 'UNKNOWN_TOOL');
  });
});
