'use strict';

// Royanik assistant integration — phase 1 contract (read-only tools).
// Source of truth: the Royanik team's "DANOA-INTEGRATION-PHASE1" document.
// The two contract strings are spelled differently on purpose ("royanick" for
// the HTTP envelope, "royanik" for tool bodies); copy them exactly.

const ENVELOPE_CONTRACT = 'royanick-hamdars/2';
const TOOL_CONTRACT = 'royanik-assistant/1';

const API_PREFIX = '/api/v2/integrations/users';

// Phase 1 only reads. The reserved names exist in the contract but Royanik
// answers TOOL_DISABLED for them, so this client refuses to send them at all.
const ENABLED_TOOLS = Object.freeze(['project.read', 'lesson.read', 'simulation.result']);
const RESERVED_TOOLS = Object.freeze([
  'python.apply',
  'blocks.patch',
  'backup.create',
  'backup.list',
  'backup.restore',
  'simulation.start',
  'simulation.control'
]);

const REQUIRED_SCOPES = Object.freeze({
  'project.read': ['projects.read', 'editor.read', 'circuit.read'],
  'lesson.read': ['projects.read'],
  'simulation.result': ['projects.read', 'circuit.read', 'terminal.read']
});

// Errors that mean "the project moved on since the target was read": fetch a
// fresh target and try again (read-only tools only).
const STALE_CODES = Object.freeze(['STALE_REVISION', 'STALE_EPOCH', 'TARGET_MISMATCH']);

const RETRYABLE_CODES = Object.freeze(['RATE_LIMITED', 'UNAVAILABLE', 'EDITOR_UNAVAILABLE', 'WORKSPACE_UNAVAILABLE', 'EXPIRED']);

// Limits stated by the contract.
const LIMITS = Object.freeze({
  maxResultBytes: 512 * 1024,
  commandTtlMs: 60_000,
  maxPendingPerEditor: 20
});

class RoyanikIntegrationError extends Error {
  constructor(code, message, details = {}) {
    super(message || code);
    this.name = 'RoyanikIntegrationError';
    this.code = code;
    this.httpStatus = details.httpStatus ?? null;
    this.retryable = RETRYABLE_CODES.includes(code);
    this.stale = STALE_CODES.includes(code);
  }
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const isUuid = (value) => typeof value === 'string' && UUID_PATTERN.test(value);
const isNonNegativeInt = (value) => Number.isSafeInteger(value) && value >= 0;

// Returns the cleaned args for an enabled tool, or throws INVALID_REQUEST.
// Unknown keys are rejected, matching the contract's additionalProperties:false.
function validateToolArgs(tool, args) {
  if (!ENABLED_TOOLS.includes(tool)) {
    const code = RESERVED_TOOLS.includes(tool) ? 'TOOL_DISABLED' : 'INVALID_REQUEST';
    throw new RoyanikIntegrationError(code, `tool "${tool}" is not available in phase 1`);
  }
  const input = args === undefined ? {} : args;
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new RoyanikIntegrationError('INVALID_REQUEST', 'args must be an object');
  }
  if (tool !== 'simulation.result') {
    if (Object.keys(input).length) throw new RoyanikIntegrationError('INVALID_REQUEST', `${tool} takes no arguments`);
    return {};
  }
  const allowed = new Set(['runId', 'afterSequence']);
  for (const key of Object.keys(input)) {
    if (!allowed.has(key)) throw new RoyanikIntegrationError('INVALID_REQUEST', `unknown argument "${key}"`);
  }
  const clean = {};
  if (input.runId !== undefined) {
    if (!isNonNegativeInt(input.runId)) throw new RoyanikIntegrationError('INVALID_REQUEST', 'runId must be a non-negative integer');
    clean.runId = input.runId;
  }
  if (input.afterSequence !== undefined) {
    if (!isNonNegativeInt(input.afterSequence)) throw new RoyanikIntegrationError('INVALID_REQUEST', 'afterSequence must be a non-negative integer');
    clean.afterSequence = input.afterSequence;
  }
  return clean;
}

// A target as returned by the tools-discovery endpoint.
function validateTarget(target) {
  const ok = target
    && typeof target === 'object'
    && isUuid(target.sessionId)
    && isUuid(target.projectId)
    && (target.boardId === null || (typeof target.boardId === 'string' && target.boardId.length >= 1 && target.boardId.length <= 100))
    && isUuid(target.workspaceEpoch)
    && Number.isSafeInteger(target.revision)
    && target.revision >= 1;
  if (!ok) throw new RoyanikIntegrationError('INVALID_RESPONSE', 'tools endpoint returned a malformed target');
  return target;
}

// The POST body. Target values are copied verbatim; only the key `revision`
// becomes `expectedRevision`.
function buildToolRequest({ requestId, target, tool, args }) {
  return {
    contract: TOOL_CONTRACT,
    requestId,
    sessionId: target.sessionId,
    projectId: target.projectId,
    boardId: target.boardId,
    workspaceEpoch: target.workspaceEpoch,
    expectedRevision: target.revision,
    tool,
    args: validateToolArgs(tool, args)
  };
}

module.exports = {
  ENVELOPE_CONTRACT,
  TOOL_CONTRACT,
  API_PREFIX,
  ENABLED_TOOLS,
  RESERVED_TOOLS,
  REQUIRED_SCOPES,
  STALE_CODES,
  RETRYABLE_CODES,
  LIMITS,
  RoyanikIntegrationError,
  isUuid,
  validateToolArgs,
  validateTarget,
  buildToolRequest
};
