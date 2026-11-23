const express = require('express');
const { createAiController } = require('./ai.controller');
const { createAiService } = require('./ai.service');
const { createAuthMiddleware } = require('../image-generation/auth.middleware');
const { createFollowupSuggestionsService } = require('./followup-suggestions.service');
const { createImageStudioDraftBudgetService } = require('./image-studio-draft-budget.service');
const { createImageStudioDraftBudgetRepository } = require('./image-studio-draft-budget.repository');
const { assertStoredTurnAccess } = require('../conversations/conversation-access');

function createAiRouter(deps) {
  const router = express.Router();
  const aiService = deps.aiService || createAiService(deps);
  const draftBudgetService = deps.draftBudgetService || (deps.db
    ? createImageStudioDraftBudgetService({ repository: createImageStudioDraftBudgetRepository(deps.db) }) : null);
  const controller = createAiController({
    aiService,
    draftBudgetService,
    errorsRepository: deps.errorsRepository,
    usersRepository: deps.usersRepository,
    chatTurnsRepository: deps.chatTurnsRepository,
    conversationsRepository: deps.conversationsRepository,
    uploadedImagesRepository: deps.uploadedImagesRepository,
    documentRepository: deps.documentRepository,
    intentRouterService: deps.intentRouterService,
    inputOptimizerService: deps.inputOptimizerService,
    conversationTitleService: deps.conversationTitleService,
    conversationMemoryService: deps.conversationMemoryService,
    conversationContextBuilder: deps.conversationContextBuilder,
    conversationMemoryWriterService: deps.conversationMemoryWriterService,
    imageGenerationController: deps.imageGenerationController,
    imageGenerationService: deps.imageGenerationService,
    imageUnderstandingService: deps.imageUnderstandingService,
    noaBillingService: deps.noaBillingService,
    jwt: deps.jwt,
    jwtSecret: deps.jwtSecret,
    principalResolver: deps.principalResolver
  });

  router.post('/api/chat', controller.postChat);
  router.get('/api/chat/web-search/options', controller.getWebSearchOptions);

  const requireUser = createAuthMiddleware({
    jwtSecret: deps.jwtSecret,
    db: deps.db,
    principalResolver: deps.principalResolver
  });
  const followupService = createFollowupSuggestionsService({
    aiService,
    chatTurnsRepository: deps.chatTurnsRepository,
    conversationsRepository: deps.conversationsRepository,
    usersRepository: deps.usersRepository
  });
  const bodyText = (value) => (typeof value === 'string' ? value.trim() : '');

  router.post('/api/chat/feedback', requireUser, async (req, res) => {
    const turnId = bodyText(req.body?.turnId);
    const rating = req.body?.rating === null ? null : req.body?.rating;
    if (!turnId || (rating !== null && rating !== 'up' && rating !== 'down')) {
      return res.status(400).json({ success: false, error: 'INVALID_FEEDBACK' });
    }
    try {
      const turn = await deps.chatTurnsRepository.getTurn(turnId);
      await assertStoredTurnAccess({ turn, userId: req.user.id, conversationsRepository: deps.conversationsRepository });
      const saved = await deps.chatFeedbackRepository.setFeedback({
        userId: req.user.id,
        turnId,
        conversationId: turn.conversation_id,
        rating
      });
      return res.json({ success: true, ...saved });
    } catch (error) {
      if (error?.code === 'TURN_NOT_FOUND') return res.status(404).json({ success: false, error: 'TURN_NOT_FOUND' });
      return res.status(500).json({ success: false, error: 'FEEDBACK_FAILED' });
    }
  });

  router.post('/api/chat/followups', requireUser, async (req, res) => {
    const turnId = bodyText(req.body?.turnId);
    if (!turnId) return res.status(400).json({ success: false, error: 'INVALID_TURN_ID' });
    try {
      const suggestions = await followupService.suggestForTurn({
        userId: req.user.id,
        turnId,
        requestId: `followups-${turnId}`
      });
      return res.json({ success: true, suggestions });
    } catch (error) {
      const status = error?.code === 'TURN_NOT_FOUND' ? 404 : error?.code === 'RATE_LIMITED' ? 429 : 500;
      return res.status(status).json({ success: false, error: error?.code || 'FOLLOWUPS_FAILED' });
    }
  });

  return router;
}

module.exports = { createAiRouter };
