'use strict';

const { createRoyanikClient, loadRoyanikConfig } = require('../royanik-integration/royanik.client');
const { createRoyanikToolset } = require('../royanik-integration/royanik.tools');
const { loadAssistantConfig, readTunables, configProblem } = require('./assistant.config');
const { createSessionTokens } = require('./assistant.session');
const { createPartnerAuth } = require('./assistant.partner-auth');
const { createMemoryUsageStore } = require('./assistant.usage');
const { createToolCallingModel } = require('./assistant.model');
const { runAssistant } = require('./assistant.agent');
const { buildSystemPrompt } = require('./assistant.prompt');
const { WS3_KNOWLEDGE } = require('./assistant.board-ws3');
const { createRoyanikAssistantRouter } = require('./assistant.routes');

// Assembles the Royanik assistant. Returns { router: null } unless it is fully
// configured, so a missing variable can never half-enable the feature.
function createRoyanikAssistantModule({
  env = process.env,
  settingsRepository,
  iranRouter,
  boardKnowledge = WS3_KNOWLEDGE,
  logger = console,
  fetchImpl = null
} = {}) {
  const config = loadAssistantConfig(env);
  const problem = configProblem(config);
  if (problem) {
    if (problem !== 'disabled') logger.warn?.('ROYANIK_ASSISTANT', 'not_started', { problem });
    return { router: null, problem };
  }

  const royanikConfig = loadRoyanikConfig(env);
  if (!royanikConfig.enabled || !royanikConfig.baseUrl || !royanikConfig.apiKey) {
    logger.warn?.('ROYANIK_ASSISTANT', 'not_started', { problem: 'Royanik API access (ROYANIK_INTEGRATION_ENABLED, ROYANIK_BASE_URL, ROYANIK_API_KEY) is not configured' });
    return { router: null, problem: 'royanik_api_not_configured' };
  }
  if (!iranRouter?.apiKey) {
    logger.warn?.('ROYANIK_ASSISTANT', 'not_started', { problem: 'IRANROUTER_API_KEY is empty' });
    return { router: null, problem: 'model_key_missing' };
  }

  const royanikClient = createRoyanikClient({ baseUrl: royanikConfig.baseUrl, apiKey: royanikConfig.apiKey, fetchImpl: fetchImpl || undefined });
  const model = createToolCallingModel({ apiKey: iranRouter.apiKey, baseUrl: iranRouter.baseUrl, fetchImpl });
  const sessions = createSessionTokens({ secret: config.sessionSecret });
  const usage = createMemoryUsageStore();
  const partnerAuth = createPartnerAuth({ keys: config.partnerKeys });

  const router = createRoyanikAssistantRouter({
    partnerAuth,
    sessions,
    usage,
    royanikClient,
    createToolset: ({ userKey, editorId }) => createRoyanikToolset({ client: royanikClient, userKey, editorId }),
    runAgent: (options) => runAssistant({ ...options, callModel: (args) => model.call(args) }),
    getTunables: async () => readTunables(await settingsRepository.getAll()),
    buildPrompt: () => buildSystemPrompt({ boardKnowledge }),
    config,
    logger
  });

  return { router, problem: null, config };
}

module.exports = { createRoyanikAssistantModule };
