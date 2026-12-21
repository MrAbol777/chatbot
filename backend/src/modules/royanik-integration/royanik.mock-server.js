'use strict';

const http = require('node:http');
const crypto = require('node:crypto');
const {
  ENVELOPE_CONTRACT,
  TOOL_CONTRACT,
  API_PREFIX,
  ENABLED_TOOLS,
  RESERVED_TOOLS,
  REQUIRED_SCOPES,
  isUuid
} = require('./royanik.contract');

// Local stand-in for the Royanik integrations API, written from the phase 1
// contract document. It binds to 127.0.0.1 only, holds everything in memory
// and uses made-up data. It exists so Danoa's adapter can be developed and
// tested without a real Royanik environment.

const SAMPLE_PROJECT = Object.freeze({
  metadata: {
    name: 'Synthetic light project',
    workspaceKind: 'program',
    activeBoardId: 'demo-ws3',
    boardKind: 'ws3',
    sourceMode: 'text',
    origin: 'blocks',
    boards: [{ id: 'demo-ws3', kind: 'ws3', name: 'WS3' }]
  },
  code: {
    source: 'from machine import Pin\nled = Pin(12, Pin.OUT)\nled.blink()\n',
    sourceMode: 'text',
    textDraft: 'from machine import Pin\nled = Pin(12, Pin.OUT)\nled.blink()\n',
    textDraftBackup: '',
    files: [],
    codeIssue: null
  },
  blocks: { blocks: { languageVersion: 0, blocks: [{ id: 'start', type: 'ray_start', x: 450, y: 100 }] } },
  circuit: { version: 1, modules: [] },
  complete: true,
  omittedFields: []
});

const SAMPLE_SIMULATION = Object.freeze({
  runId: 7,
  status: 'error',
  mode: 'MICROPYTHON',
  runtimeLoading: false,
  tMs: 40,
  pins: {},
  pwm: {},
  error: "AttributeError: 'Pin' object has no attribute 'blink'",
  pythonError: {
    message: "AttributeError: 'Pin' object has no attribute 'blink'",
    file: 'main.py',
    line: 3,
    traceback: "Traceback (most recent call last):\n  File \"main.py\", line 3\nAttributeError: 'Pin' object has no attribute 'blink'"
  },
  executionLine: 3,
  executionFile: 'main.py',
  executionBlockId: null,
  errorBlockId: null,
  serial: [],
  nextSequence: 0,
  truncated: false
});

const SAMPLE_LESSON = Object.freeze({
  lesson: {
    slug: 'first-light',
    title: 'اولین نور، اولین کشف',
    goal: 'چراغ را روشن کن و حداقل دو تغییر وضعیت آن را ببین.',
    currentStep: null,
    completed: false
  },
  origin: 'lesson',
  delayMs: 500,
  completed: []
});

function createRoyanikMockServer({
  apiKey = 'test-key-not-real',
  userKey = '99999999-9999-4999-8999-999999999999',
  scopes = ['projects.read', 'editor.read', 'circuit.read', 'terminal.read'],
  browserDelayMs = 5,
  editors = null
} = {}) {
  const ids = () => crypto.randomUUID();
  const state = {
    // Everything a test may want to tweak or inspect.
    editors: editors || [{
      editorId: ids(),
      projectId: ids(),
      projectTitle: 'Synthetic light project',
      boardId: 'demo-ws3',
      connected: false,
      sessionId: ids(),
      workspaceEpoch: ids(),
      revision: 3
    }],
    commands: new Map(),
    pendingStatusOverride: null, // e.g. 'stay-pending' | 'expire' | 'fail:STALE_REVISION'
    requests: [], // method + path + whether auth matched; never the key
    failNextPostWith: null // { status, code }
  };

  const editorById = (id) => state.editors.find((editor) => editor.editorId === id);
  const targetOf = (editor) => ({
    sessionId: editor.sessionId,
    projectId: editor.projectId,
    boardId: editor.boardId,
    workspaceEpoch: editor.workspaceEpoch,
    revision: editor.revision
  });
  const toolsFor = () => ENABLED_TOOLS.filter((tool) => REQUIRED_SCOPES[tool].every((scope) => scopes.includes(scope)));

  const send = (res, status, body) => {
    const text = JSON.stringify(body);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(text) });
    res.end(text);
  };
  const ok = (res, status, data) => send(res, status, { contract: ENVELOPE_CONTRACT, data });
  const fail = (res, status, code) => send(res, status, { contract: ENVELOPE_CONTRACT, error: { code } });

  const readBody = (req) => new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 1024 * 1024) { reject(new Error('body too large')); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });

  const resultFor = (tool, args, editor) => {
    if (tool === 'project.read') return SAMPLE_PROJECT;
    if (tool === 'lesson.read') return SAMPLE_LESSON;
    if (tool === 'simulation.result') {
      if (args.runId !== undefined && args.runId !== SAMPLE_SIMULATION.runId) return null; // RUN_MISMATCH
      return SAMPLE_SIMULATION;
    }
    return null;
  };

  // The "browser": settles a command after a short delay.
  const settle = (command, editor) => {
    setTimeout(() => {
      if (state.pendingStatusOverride === 'stay-pending') return;
      if (state.pendingStatusOverride === 'expire') { command.status = 'expired'; return; }
      if (typeof state.pendingStatusOverride === 'string' && state.pendingStatusOverride.startsWith('fail:')) {
        command.status = 'failed';
        command.result = { contract: TOOL_CONTRACT, requestId: command.requestId, error: state.pendingStatusOverride.slice(5) };
        command.completedAt = new Date().toISOString();
        return;
      }
      if (command.expectedRevision !== editor.revision) {
        command.status = 'failed';
        command.result = { contract: TOOL_CONTRACT, requestId: command.requestId, error: 'STALE_REVISION' };
      } else {
        const data = resultFor(command.tool, command.args, editor);
        if (data === null) {
          command.status = 'failed';
          command.result = { contract: TOOL_CONTRACT, requestId: command.requestId, error: 'RUN_MISMATCH' };
        } else {
          command.status = 'applied';
          command.result = { contract: TOOL_CONTRACT, requestId: command.requestId, target: targetOf(editor), data };
        }
      }
      command.completedAt = new Date().toISOString();
    }, browserDelayMs).unref();
  };

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      const authorized = req.headers.authorization === `Bearer ${apiKey}`;
      state.requests.push({ method: req.method, path: url.pathname, authorized });
      if (!authorized) return fail(res, 401, 'HAMDARS_AUTH_REQUIRED');

      const match = url.pathname.match(new RegExp(`^${API_PREFIX}/([^/]+)(/.*)?$`));
      if (!match) return fail(res, 404, 'ADMIN_NOT_FOUND');
      if (decodeURIComponent(match[1]) !== userKey) return fail(res, 404, 'USER_NOT_FOUND');
      const rest = match[2] || '';

      if (req.method === 'GET' && rest === '/status') {
        const status = state.editors.length === 0 ? 'offline' : state.editors.length === 1 ? 'online' : 'multiple_editors';
        return ok(res, 200, {
          status,
          editors: state.editors.map(({ editorId, projectId, projectTitle, boardId, connected }) => ({ editorId, projectId, projectTitle, boardId, connected })),
          capabilities: ['projects', 'blocks', 'circuit', 'terminal']
        });
      }

      const editorMatch = rest.match(/^\/editors\/([^/]+)(\/.*)?$/);
      if (!editorMatch) return fail(res, 404, 'ADMIN_NOT_FOUND');
      if (!isUuid(editorMatch[1])) return fail(res, 422, 'INVALID_REQUEST');
      const editor = editorById(editorMatch[1]);
      if (!editor) return fail(res, 409, 'EDITOR_UNAVAILABLE');
      const sub = editorMatch[2] || '';

      if (req.method === 'GET' && sub === '/tools') {
        return ok(res, 200, { contract: TOOL_CONTRACT, target: targetOf(editor), tools: toolsFor() });
      }

      if (req.method === 'POST' && sub === '/tools') {
        if (state.failNextPostWith) {
          const { status, code } = state.failNextPostWith;
          state.failNextPostWith = null;
          return fail(res, status, code);
        }
        let body;
        try { body = JSON.parse(await readBody(req)); } catch (_error) { return fail(res, 422, 'INVALID_REQUEST'); }
        const allowedKeys = ['contract', 'requestId', 'sessionId', 'projectId', 'boardId', 'workspaceEpoch', 'expectedRevision', 'tool', 'args'];
        const keys = body && typeof body === 'object' ? Object.keys(body) : [];
        if (keys.length !== allowedKeys.length || !allowedKeys.every((key) => keys.includes(key))) return fail(res, 422, 'INVALID_REQUEST');
        if (body.contract !== TOOL_CONTRACT || !isUuid(body.requestId) || !Number.isSafeInteger(body.expectedRevision) || body.expectedRevision < 1) {
          return fail(res, 422, 'INVALID_REQUEST');
        }
        if (RESERVED_TOOLS.includes(body.tool)) return fail(res, 403, 'TOOL_DISABLED');
        if (!ENABLED_TOOLS.includes(body.tool)) return fail(res, 422, 'INVALID_REQUEST');
        if (!toolsFor().includes(body.tool)) return fail(res, 403, 'INSUFFICIENT_SCOPE');
        if (body.workspaceEpoch !== editor.workspaceEpoch || body.sessionId !== editor.sessionId) return fail(res, 409, 'STALE_EPOCH');
        if (body.projectId !== editor.projectId || body.boardId !== editor.boardId) return fail(res, 409, 'TARGET_MISMATCH');
        if (body.expectedRevision !== editor.revision) return fail(res, 409, 'STALE_REVISION');

        const command = {
          commandId: ids(),
          editorId: editor.editorId,
          action: 'assistant.tool',
          status: 'pending',
          result: null,
          requestId: body.requestId,
          tool: body.tool,
          args: body.args || {},
          expectedRevision: body.expectedRevision,
          createdAt: new Date().toISOString(),
          completedAt: null
        };
        state.commands.set(command.commandId, command);
        settle(command, editor);
        return ok(res, 202, { commandId: command.commandId, editorId: editor.editorId, action: command.action, status: 'pending' });
      }

      const commandMatch = sub.match(/^\/commands\/([^/]+)$/);
      if (req.method === 'GET' && commandMatch) {
        const command = state.commands.get(commandMatch[1]);
        if (!command || command.editorId !== editor.editorId) return fail(res, 404, 'ADMIN_NOT_FOUND');
        return ok(res, 200, {
          commandId: command.commandId,
          editorId: command.editorId,
          action: command.action,
          status: command.status,
          result: command.result,
          createdAt: command.createdAt,
          completedAt: command.completedAt
        });
      }
      return fail(res, 404, 'ADMIN_NOT_FOUND');
    } catch (_error) {
      return fail(res, 503, 'UNAVAILABLE');
    }
  });

  return {
    state,
    apiKey,
    userKey,
    start: () => new Promise((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`));
    }),
    stop: () => new Promise((resolve) => server.close(() => resolve()))
  };
}

module.exports = { createRoyanikMockServer, SAMPLE_PROJECT, SAMPLE_SIMULATION, SAMPLE_LESSON };
