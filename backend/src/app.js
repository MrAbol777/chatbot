const express = require('express');
const cors = require('cors');
const compression = require('compression');
const axios = require('axios');
const OpenAI = require('openai');
const jwt = require('jsonwebtoken');
const path = require('path');
const fs = require('fs-extra');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const multer = require('multer');
const { v4: uuidv4 } = require('uuid');

const { now, log } = require('./bootstrap/logging');
const { initDns } = require('./bootstrap/dns');
initDns({ logger: { log }, env: process.env });
const { createAdminRouter } = require('./adminRoutes');
const { createHealthRouter } = require('./modules/health/health.routes');
const { createSmsRouter } = require('./modules/sms/sms.routes');
const { createSmsService } = require('./modules/sms/sms.service');
const { createAiRouter } = require('./modules/ai/ai.routes');
const { createAiService } = require('./modules/ai/ai.service');
const { createChatFailover } = require('./modules/ai-providers/chat-failover');
const { createIranRouterProvider } = require('./modules/ai-providers/iranrouter.provider');
const { createRoyanikAssistantModule } = require('./modules/royanik-assistant/assistant.module');
const { createRoyanikEmbedHeaders } = require('./modules/royanik-assistant/assistant.embed-headers');
const { loadAssistantConfig } = require('./modules/royanik-assistant/assistant.config');
const { createMeteredHttpClient } = require('./modules/ai/usage-meter');
const { createStoryMakerRouter } = require('./modules/story-maker/story-maker.routes');
const { StoryWorkspaceRepository } = require('./modules/story-maker/story-workspace.repository');
const { createCharacterMakerRouter } = require('./modules/character-maker/character-maker.routes');
const { CharacterWorkspaceRepository } = require('./modules/character-maker/character-workspace.repository');
const { createStoryboardMakerRouter } = require('./modules/storyboard-maker/storyboard-maker.routes');
const { StoryboardWorkspaceRepository } = require('./modules/storyboard-maker/storyboard-workspace.repository');
const { createAnimationMakerRouter } = require('./modules/animation-maker/animation-maker.routes');
const { AnimationProjectRepository } = require('./modules/animation-maker/animation-project.repository');
const { createDirectSceneVideoRouter } = require('./modules/direct-scene-video/direct-scene-video.routes');
const { createImageGenerationRouter } = require('./modules/image-generation/image-generation.routes');
const { createImageToImageRouter } = require('./modules/image-to-image/image-to-image.routes');
const { createAuthMiddleware } = require('./modules/image-generation/auth.middleware');
const { isDevelopmentOrigin } = require('./bootstrap/dev-origins');
const { createImageUnderstandingRouter } = require('./modules/image-understanding/image-understanding.routes');
const { createIntentRouterService } = require('./modules/intent-router/intent-router.service');
const { createInputOptimizerService } = require('./modules/input-optimizer/input-optimizer.service');
const { createConversationTitleService } = require('./modules/conversation-title/conversation-title.service');
const { createConversationMemoryService } = require('./modules/conversation-memory/conversation-memory.service');
const { createConversationMemoryWriterService } = require('./modules/conversation-memory/conversation-memory-writer.service');
const { createConversationContextBuilder } = require('./modules/conversation-memory/conversation-context-builder.service');
const { PersonalizationRepository } = require('./modules/personalization/personalization.repository');
const { createPersonalizationService } = require('./modules/personalization/personalization.service');
const { createPersonalizationNightlyService } = require('./modules/personalization/personalization.nightly');
const { createPersonalizationRouter, createPersonalizationBodyParser } = require('./modules/personalization/personalization.routes');
const { createPromptService } = require('./modules/ai/prompt.service');
const { createAuthModule } = require('./modules/auth/auth.module');
const { createLocalDevelopmentRouter } = require('./modules/auth/local-development.routes');
const { createSessionRepository } = require('./modules/auth/session.repository');
const { createPrincipalResolver, createCookieCsrfProtection } = require('./modules/auth/principal');
const { createVianaRepository } = require('./modules/auth/viana.repository');
const { createVianaService } = require('./modules/auth/viana.service');
const { createVianaRouter } = require('./modules/auth/viana.routes');
const { createSessionRouter } = require('./modules/auth/session.routes');
const { createConversationsModule } = require('./modules/conversations');
const { createVideoGenerationRouter } = require('./modules/video-generation/video-generation.routes');
const { createVideoGenerationAdminRouter } = require('./modules/video-generation/video-generation.admin.routes');
const {
  createNoaAdminRouter,
  createNoaBillingService,
  createNoaReceiptService,
  createNoaReceiptStorage,
  createNoaRepository,
  createNoaUserRouter
} = require('./modules/noa');
const { createNoaPricingRepository } = require('./modules/noa/noa-pricing.repository');
const { createNoaPricingService } = require('./modules/noa/noa-pricing.service');
const { createUserBroadcastMessagesRouter } = require('./modules/broadcast-messages/broadcast-messages.routes');
const { createSupportUserRouter, createSupportAdminRouter, createSupportBodyParser } = require('./modules/support/support.routes');
const { createRequireAdminRole, createAdminActionLimiter } = require('./modules/admin/common/auth');
const { SupportAdminRepository } = require('./modules/support/support.admin.repository');
const { createUploadsReadRouter } = require('./modules/uploads/uploads.routes');
const { ImageOwnershipRepository } = require('./repositories/ImageOwnershipRepository');
const { createImageAuthorizationService } = require('./modules/uploads/image-authorization.service');
const { createUploadedImageStore } = require('./modules/uploads/uploaded-image-store');
const { createImageSharingRouter } = require('./modules/uploads/image-sharing.routes');
const { DocumentRepository } = require('./modules/documents/document.repository');
const { createDocumentRouter } = require('./modules/documents/document.routes');
const { createRequestMetricsMiddleware, normalizeRoute } = require('./modules/monitoring/request-metrics.middleware');
const { createRequestContextMiddleware } = require('./modules/monitoring/request-context');

function createApp({ repositories, runtimeConfig }) {
  const app = express();
  const {
    metisBaseUrl,
    defaultModel,
    metisApiKey,
    geminiApiKey,
    geminiImageModel,
    geminiBaseUrl,
    ai,
    adminConfigPath,
    systemPromptPath,
    defaultTimeoutMs,
    adminApiKey,
    adminJwtSecret,
    authJwtSecret,
    adminCookieName,
    viana,
    textToVideoSystemPromptPath,
    imageToImageSystemPromptPath,
    frontendDistPath
  } = runtimeConfig;

  const uploadsDir = path.resolve(__dirname, '../uploads');
  const generatedImagesDir = path.join(uploadsDir, 'images-generated');
  const defaultAllowedImageMimeTypes = ['image/jpeg', 'image/png', 'image/webp'];
  const allowedImageExtensions = new Set(['.jpg', '.jpeg', '.png', '.webp']);
  const imageMimeTypeByExtension = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.webp': 'image/webp'
  };
  const imageIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$|^[1-9]\d*$|^0$/i;

  fs.ensureDirSync(uploadsDir);
  fs.ensureDirSync(generatedImagesDir);

  const getAllowedExtension = (filename = '') => {
    const ext = path.extname(filename || '').toLowerCase();
    return allowedImageExtensions.has(ext) ? ext : null;
  };

  const getAppSettings = async () => {
    try {
      return await repositories.settings.getAll();
    } catch (error) {
      console.error('[settings] failed to read settings, using defaults', error instanceof Error ? error.message : String(error));
      return {};
    }
  };

  // This route intentionally exposes only client-safe limits.  Never return
  // the complete settings store because it may include provider credentials.
  const publicSettingKeys = [
    'upload.image.max_size_mb',
    'upload.image.max_files',
    'upload.image.allowed_types',
    'auth.validation.age_min',
    'auth.validation.age_max'
  ];
  const getPublicSettings = async () => {
    const settings = await getAppSettings();
    return Object.fromEntries(
      publicSettingKeys
        .filter((key) => Object.prototype.hasOwnProperty.call(settings, key))
        .map((key) => [key, settings[key]])
    );
  };

  const getUploadSettings = async () => {
    const settings = await getAppSettings();
    const maxSizeMb = Number.isFinite(Number(settings['upload.image.max_size_mb']))
      ? Number(settings['upload.image.max_size_mb'])
      : 5;
    const maxFiles = Number.isFinite(Number(settings['upload.image.max_files']))
      ? Number(settings['upload.image.max_files'])
      : 5;
    const allowedTypes = Array.isArray(settings['upload.image.allowed_types']) && settings['upload.image.allowed_types'].length > 0
      ? settings['upload.image.allowed_types']
      : defaultAllowedImageMimeTypes;

    return {
      maxSizeMb,
      maxFiles,
      maxSizeBytes: maxSizeMb * 1024 * 1024,
      allowedTypes
    };
  };

  // Uploaded images have an OWNER: every upload is registered to its authenticated uploader, an
  // image is read only after the user is authorized for it (owner, or a recipient with an active
  // grant), and the same decision gates every path that would send it to an AI provider.
  // The uuid in the file name is not a credential.
  const imageOwnershipRepository = new ImageOwnershipRepository(repositories.db);
  const imageAuthorizationService = createImageAuthorizationService({ imageRepository: imageOwnershipRepository });
  const uploadedImageStore = createUploadedImageStore({
    uploadsDir,
    imageRepository: imageOwnershipRepository,
    authorization: imageAuthorizationService,
    fsApi: fs,
    getUploadSettings,
    allowedExtensions: [...allowedImageExtensions],
    logger: console
  });
  const uploadedImagesRepository = uploadedImageStore;

  const uploadStorage = multer.diskStorage({
    destination: (_req, _file, cb) => {
      cb(null, uploadsDir);
    },
    filename: (_req, file, cb) => {
      const ext = getAllowedExtension(file.originalname);
      if (!ext) {
        cb(new Error('INVALID_FILE_TYPE'));
        return;
      }
      const imageId = uuidv4();
      cb(null, `${imageId}${ext}`);
    }
  });

  const createUploadImagesMiddleware = ({ maxSizeBytes, maxFiles, allowedTypes }) =>
    multer({
      storage: uploadStorage,
      limits: {
        fileSize: maxSizeBytes,
        files: maxFiles
      },
      fileFilter: (_req, file, cb) => {
        const ext = getAllowedExtension(file.originalname);
        if (!new Set(allowedTypes).has(file.mimetype) || !ext) {
          cb(new Error('INVALID_FILE_TYPE'));
          return;
        }
        cb(null, true);
      }
    });

  const sessionRepository = createSessionRepository({
    db: repositories.db,
    csrfSecret: authJwtSecret,
    idleTimeoutSeconds: viana.sessionIdleTimeoutSeconds,
    absoluteTimeoutSeconds: viana.sessionAbsoluteTimeoutSeconds
  });
  const principalResolver = createPrincipalResolver({
    jwt,
    jwtSecret: authJwtSecret,
    usersRepository: repositories.users,
    sessionRepository,
    sessionCookieName: viana.sessionCookieName
  });
  const vianaRepository = createVianaRepository({ db: repositories.db });
  const vianaService = viana.enabled ? createVianaService({ config: viana }) : null;
  const noaRepository = createNoaRepository(repositories.db);
  // Cost-based pricing (live USD rate, model costs, markup) feeds token-based
  // chat billing and automatic unit prices.
  const noaPricingService = createNoaPricingService({
    pricingRepository: createNoaPricingRepository(repositories.db),
    noaRepository,
    logger: console
  });
  const noaBillingService = createNoaBillingService({ repository: noaRepository, tokenPricing: noaPricingService });
  noaPricingService.attachBillingService(noaBillingService);
  const noaReceiptService = createNoaReceiptService({
    repository: noaRepository,
    billingService: noaBillingService
  });
  const noaReceiptStorage = createNoaReceiptStorage({
    rootDirectory: process.env.NOA_RECEIPT_STORAGE_DIR || path.join(uploadsDir, 'noa-receipts')
  });
  const noaUserRouter = createNoaUserRouter({
    billingService: noaBillingService,
    receiptService: noaReceiptService,
    receiptStorage: noaReceiptStorage,
    authMiddleware: createAuthMiddleware({
      jwtSecret: authJwtSecret,
      db: repositories.db,
      principalResolver
    })
  });
  const requireAuthenticatedUpload = createAuthMiddleware({
    jwtSecret: authJwtSecret,
    db: repositories.db,
    principalResolver
  });

  try {
    fs.ensureDirSync(ai.image.storageDir);
  } catch (error) {
    console.warn('[image-generation] storage directory is not writable at boot', {
      storageDir: ai.image.storageDir,
      message: error instanceof Error ? error.message : String(error)
    });
  }
  try {
    fs.ensureDirSync(ai.conversationMemory.storageDir);
  } catch (error) {
    console.warn('[conversation-memory] storage directory is not writable at boot', {
      storageDir: ai.conversationMemory.storageDir,
      message: error instanceof Error ? error.message : String(error)
    });
  }

  const promptService = createPromptService({
    fileStore: fs,
    configPath: adminConfigPath || path.join(__dirname, '../config.json'),
    systemPromptPath: systemPromptPath || path.join(__dirname, '../system-prompt.txt'),
    defaultModel,
    defaultTimeoutMs,
    fallbackSystemPrompt: 'تو دانوآ هستی؛ یک دستیار هوش مصنوعی فارسی، مهربان، امن و کودک‌پسند. پاسخ را فارسی، روشن و مفید بده.'
  });

  const invalidateSystemPromptCache = () => {
    promptService.invalidateSystemPromptCache();
  };

  const appSmsService = createSmsService({
    ippanelClient: axios,
    ippanelApiKey: process.env.IPPANEL_API_KEY || process.env.SMS_API_KEY,
    ippanelSender: process.env.IPPANEL_SENDER || process.env.SMS_LINENUMBER,
    ippanelPatternCode: process.env.IPPANEL_PATTERN_CODE || process.env.SMS_TEMPLATE_ID,
    otpDevMock: process.env.SMS_DEBUG_MODE === 'true',
    logger: console
  });

  const authModule = createAuthModule({
    // auth.routes owns the legacy public /api/... paths. Keep its dependencies
    // aligned with the pre-refactor composition so a root-mounted router has
    // the same runtime behaviour as production.
    userRepository: repositories.users,
    dbPool: repositories.db,
    db: repositories.db,
    settingsRepository: repositories.settings,
    jwtSecret: authJwtSecret,
    jwt,
    smsService: appSmsService,
    supervisedOtpRepository: repositories.supervisedOtp,
    eventsRepository: repositories.events,
    errorsRepository: repositories.errors,
    logger: console
  });

  const openaiClient = new OpenAI({
    baseURL: metisBaseUrl,
    apiKey: metisApiKey
  });
  // Second chat provider, off until an admin setting turns it on.
  const chatFailover = createChatFailover({
    provider: createIranRouterProvider(ai.iranRouter),
    logger: { log }
  });

  // Express Middlewares
  app.set('trust proxy', 1);
  app.use(helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false
  }));
  // Lets the Royanik assistant page (and only it) be framed by Royanik; no-op unless configured.
  app.use(createRoyanikEmbedHeaders(loadAssistantConfig(process.env), { warn: console.warn }));
  app.use(cookieParser());
  app.use(compression({
    filter: (req, res) => {
      if (req.path === '/api/chat') return false;
      return compression.filter(req, res);
    }
  }));

  const configuredCorsOrigins = String(process.env.CORS_ORIGIN || '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  const isProduction = process.env.NODE_ENV === 'production';
  const defaultAllowedOrigins = isProduction
    ? ['https://danoa.ir', 'https://www.danoa.ir']
    : [
        'http://localhost:5173',
        'http://127.0.0.1:5173',
        'http://localhost:3000',
        'http://127.0.0.1:3000'
      ];
  const allowedOrigins = Array.from(new Set([
    ...defaultAllowedOrigins,
    ...configuredCorsOrigins
  ]));

  app.use(cors({
    origin: (origin, callback) => {
      if (!origin) return callback(null, true);
      if (allowedOrigins.includes(origin)) return callback(null, true);
      // Development only: localhost and private LAN addresses (phone testing via the Vite network URL).
      if (!isProduction && isDevelopmentOrigin(origin)) {
        return callback(null, true);
      }
      return callback(new Error('CORS blocked for this origin'), false);
    },
    credentials: true
  }));

  app.use('/api/support', createSupportBodyParser()); // 64kb cap for support routes; must precede the global parser
  app.use('/api/personalization', createPersonalizationBodyParser()); // 16kb cap; must precede the global parser
  // Royanik student assistant: off unless fully configured (see backend/docs/royanik-assistant.md).
  // Mounted before the global parser because it applies its own 64kb body cap.
  const royanikAssistant = createRoyanikAssistantModule({
    settingsRepository: repositories.settings,
    iranRouter: ai.iranRouter,
    logger: { log, warn: console.warn, error: console.error }
  });
  if (royanikAssistant.router) app.use(royanikAssistant.router);

  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true, limit: '10mb' }));

  app.use((req, res, next) => {
    const requestId = req.headers['x-request-id'] || uuidv4();
    res.locals.requestId = requestId;
    res.setHeader('X-Request-Id', requestId);
    next();
  });

  app.use(createRequestContextMiddleware());
  app.use(createRequestMetricsMiddleware({
    repository: repositories.monitoring,
    logger: console
  }));

  app.get('/api/settings/public', async (_req, res) => {
    return res.json({ settings: await getPublicSettings() });
  });

  // Upload Router
  const uploadRouter = express.Router();
  const documentRepository = new DocumentRepository(repositories.db);
  uploadRouter.use(createDocumentRouter({
    requireAuthenticated: requireAuthenticatedUpload,
    repository: documentRepository,
    conversationsRepository: repositories.conversations
  }));
  uploadRouter.use(createUploadsReadRouter({
    requireAuthenticated: requireAuthenticatedUpload,
    getImageForUser: uploadedImageStore.getImageForUser
  }));
  // Sharing with specific accounts: owner-only, see docs/image-sharing-api.md.
  uploadRouter.use(createImageSharingRouter({
    requireAuthenticated: requireAuthenticatedUpload,
    imageRepository: imageOwnershipRepository,
    usersRepository: repositories.users
  }));
  uploadRouter.post('/images', requireAuthenticatedUpload, async (req, res) => {
    const uploadSettings = await getUploadSettings();
    const uploadMiddleware = createUploadImagesMiddleware(uploadSettings).array('images', uploadSettings.maxFiles);

    uploadMiddleware(req, res, async (err) => {
      if (err) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          return res.status(400).json({ error: `حجم هر تصویر نباید بیشتر از ${uploadSettings.maxSizeMb} مگابایت باشد.` });
        }
        if (err.code === 'LIMIT_FILE_COUNT') {
          return res.status(400).json({ error: `حداکثر ${uploadSettings.maxFiles} تصویر می‌توانید ارسال کنید.` });
        }
        if (err.message === 'INVALID_FILE_TYPE') {
          return res.status(400).json({ error: 'فرمت تصویر مجاز نیست. فقط JPG، PNG و WEBP پشتیبانی می‌شود.' });
        }
        return res.status(400).json({ error: 'خطا در بارگذاری تصویر.' });
      }

      const files = Array.isArray(req.files) ? req.files : [];
      if (files.length === 0) {
        return res.status(400).json({ error: 'هیچ تصویری ارسال نشده است.' });
      }

      // The authenticated uploader becomes the owner of every file, or the whole upload is
      // undone (files removed, no record): see uploaded-image-store.js.
      try {
        const images = await uploadedImageStore.registerUploads({ userId: req.user?.id, files });
        return res.json({ images });
      } catch (_registrationError) {
        return res.status(500).json({ error: 'ذخیره‌سازی تصویر انجام نشد. دوباره تلاش کنید.' });
      }
    });
  });
  app.use('/api/upload', uploadRouter);
  // Keep the plural route used by the current frontend and generated message URLs.
  app.use('/api/uploads', uploadRouter);

  // Auth & Session routes
  // These routers already define their complete public /api/... paths.
  // Mounting them under /api/auth would create /api/auth/api/... paths.
  app.use(authModule.router);
  app.use(createLocalDevelopmentRouter({
    enabled: process.env.NODE_ENV !== 'production' && (process.env.ENABLE_LOCAL_DEV_LOGIN === 'true' || process.env.NODE_ENV === 'development'),
    usersRepository: repositories.users,
    noaBillingService,
    jwtSecret: authJwtSecret,
    jwt,
    logger: console
  }));

  if (viana.enabled && vianaService) {
    app.use(createVianaRouter({
      config: viana,
      vianaService,
      vianaRepository,
      sessionRepository,
      jwtSecret: authJwtSecret,
      logger: console
    }));
  }

  app.use(createSessionRouter({
    config: viana,
    sessionRepository,
    principalResolver,
    jwtSecret: authJwtSecret,
    logger: console
  }));
  app.use(createUserBroadcastMessagesRouter({
    principalResolver,
    repository: repositories.broadcastMessages
  }));
  app.use(createSupportUserRouter({
    principalResolver,
    repository: repositories.support
  }));
  app.use('/api/noa', noaUserRouter);

  // Model calls made while a chat turn is metered (token-based Noa billing)
  // are recorded by this client; outside a turn it behaves exactly like axios.
  const meteredAxios = createMeteredHttpClient(axios);

  // Input optimizer & conversation title
  const inputOptimizerService = createInputOptimizerService({
    httpClient: meteredAxios,
    settingsRepository: repositories.settings,
    optimizationRepository: repositories.inputOptimizations,
    optimizerConfig: ai.inputOptimizer,
    chatConfig: ai.chat,
    logger: console
  });
  const conversationTitleService = createConversationTitleService({
    httpClient: meteredAxios,
    settingsRepository: repositories.settings,
    conversationsRepository: repositories.conversations,
    titleConfig: ai.conversationTitle,
    chatConfig: ai.chat,
    logger: console
  });

  // Image generation
  const imageGenerationModule = createImageGenerationRouter({
    httpClient: axios,
    geminiApiKey,
    geminiImageModel,
    geminiBaseUrl,
    imageConfig: ai.image,
    chatConfig: ai.chat,
    db: repositories.db,
    noaBillingService,
    principalResolver,
    settingsRepository: repositories.settings,
    conversationsRepository: repositories.conversations,
    eventsRepository: repositories.events,
    authJwtSecret,
    inputOptimizerService,
    conversationTitleService
  });
  app.use('/api/images', imageGenerationModule.publicRouter);
  app.use('/api/images', imageGenerationModule.router);

  // Image-to-image is intentionally a separate bounded context. It owns its
  // inputs, jobs, files, pricing action, and provider worker.
  const imageToImageModule = createImageToImageRouter({
    httpClient: axios,
    db: repositories.db,
    noaBillingService,
    principalResolver,
    config: ai.imageToImage,
    systemPromptPath: imageToImageSystemPromptPath
  });
  app.use('/api/image-to-image', imageToImageModule.router);

  // Video generation
  const videoGenerationModule = createVideoGenerationRouter({
    httpClient: axios,
    db: repositories.db,
    noaBillingService,
    textToVideoSystemPromptPath,
    authJwtSecret,
    principalResolver,
    adminJwtSecret,
    adminCookieName
  });
  app.use('/api/video-generations', videoGenerationModule.router);
  app.use('/api/video-generation', videoGenerationModule.router);
  app.use('/api/video-provider-input', videoGenerationModule.publicInputRouter);

  // Image understanding / vision
  const imageUnderstandingModule = createImageUnderstandingRouter({
    httpClient: meteredAxios,
    settingsRepository: repositories.settings,
    visionConfig: ai.vision,
    chatConfig: ai.chat,
    uploadedImagesRepository,
    imageGenerationController: imageGenerationModule.controller,
    noaBillingService,
    principalResolver,
    db: repositories.db,
    logger: { log }
  });
  app.use('/api/vision', imageUnderstandingModule.router);

  // Intent router & Conversation memory
  const intentRouterService = createIntentRouterService({
    httpClient: meteredAxios,
    settingsRepository: repositories.settings,
    routerConfig: ai.intentRouter,
    chatConfig: ai.chat,
    logger: console
  });
  const conversationMemoryService = createConversationMemoryService({
    db: repositories.db,
    fileStore: fs,
    storageRoot: ai.conversationMemory.storageDir,
    logger: console
  });
  const personalizationRepository = new PersonalizationRepository(repositories.db);
  const personalizationService = createPersonalizationService({
    repository: personalizationRepository,
    settingsRepository: repositories.settings,
    logger: console
  });
  app.use('/api/personalization', createCookieCsrfProtection({ principalResolver, sessionRepository, allowedOrigins }));
  app.use(createPersonalizationRouter({ principalResolver, service: personalizationService }));
  const personalizationNightlyService = createPersonalizationNightlyService({
    db: repositories.db,
    httpClient: axios,
    settingsRepository: repositories.settings,
    personalizationService,
    repository: personalizationRepository,
    chatConfig: ai.chat,
    logger: console
  });
  const conversationContextBuilder = createConversationContextBuilder({
    conversationMemoryService,
    personalizationService
  });
  const conversationMemoryWriterService = createConversationMemoryWriterService({
    httpClient: meteredAxios,
    settingsRepository: repositories.settings,
    memoryConfig: ai.conversationMemory,
    chatConfig: ai.chat,
    conversationMemoryService,
    imageToImageModule,
    logger: console
  });

  // AI Chat & streaming
  app.use(createAiRouter({
    apiKey: metisApiKey,
    baseUrl: metisBaseUrl,
    openaiClient,
    httpClient: meteredAxios,
    promptService,
    usersRepository: repositories.users,
    conversationsRepository: repositories.conversations,
    chatMessagesRepository: repositories.chatMessages,
    chatTurnsRepository: repositories.chatTurns,
    chatFeedbackRepository: repositories.chatFeedback,
    db: repositories.db,
    noaBillingService,
    jwt,
    jwtSecret: authJwtSecret,
    principalResolver,
    eventsRepository: repositories.events,
    errorsRepository: repositories.errors,
    uploadedImagesRepository,
    documentRepository,
    settingsRepository: repositories.settings,
    // Names the provider in the prompt logs (config.chat.provider).
    chatProvider: ai.chat.provider,
    chatFailover,
    intentRouterService,
    inputOptimizerService,
    conversationTitleService,
    conversationMemoryService,
    conversationContextBuilder,
    conversationMemoryWriterService,
    imageGenerationController: imageGenerationModule.controller,
    imageGenerationService: imageGenerationModule.imageGenerationService,
    imageUnderstandingService: imageUnderstandingModule.imageUnderstandingService,
    logger: { log }
  }));

  // Story maker owns its own request and prompt contract, while using the
  // same runtime model/provider configuration as ordinary chat.
  const storyMakerAiService = createAiService({
    chatFailover,
    apiKey: metisApiKey,
    baseUrl: metisBaseUrl,
    openaiClient,
    httpClient: axios,
    promptService,
    settingsRepository: repositories.settings,
    logger: { log }
  });
  app.use(createStoryMakerRouter({
    aiService: storyMakerAiService,
    promptService,
    principalResolver,
    storyWorkspaceRepository: new StoryWorkspaceRepository(repositories.db),
    logger: { log }
  }));

  const storyboardMakerAiService = createAiService({
    chatFailover,
    apiKey: metisApiKey,
    baseUrl: metisBaseUrl,
    openaiClient,
    httpClient: axios,
    promptService,
    settingsRepository: repositories.settings,
    logger: { log }
  });
  app.use(createStoryboardMakerRouter({
    aiService: storyboardMakerAiService,
    promptService,
    principalResolver,
    storyboardWorkspaceRepository: new StoryboardWorkspaceRepository(repositories.db),
    logger: { log }
  }));
  app.use(createDirectSceneVideoRouter({
    aiService: storyboardMakerAiService,
    promptService,
    principalResolver,
    storyboardWorkspaceRepository: new StoryboardWorkspaceRepository(repositories.db),
    videoService: videoGenerationModule.service,
    videoStorage: videoGenerationModule.storage,
    ffmpegPath: process.env.FFMPEG_PATH || 'ffmpeg',
    logger: { log }
  }));

  // Character maker is a separate creative context. It owns analysis and its
  // library, while deliberately reusing the existing image API as a consumer.
  const characterMakerAiService = createAiService({
    chatFailover,
    apiKey: metisApiKey,
    baseUrl: metisBaseUrl,
    openaiClient,
    httpClient: axios,
    promptService,
    settingsRepository: repositories.settings,
    logger: { log }
  });
  app.use(createCharacterMakerRouter({
    aiService: characterMakerAiService,
    promptService,
    principalResolver,
    characterWorkspaceRepository: new CharacterWorkspaceRepository(repositories.db),
    logger: { log }
  }));

  // Animation Maker coordinates the existing Story, Character, Storyboard and
  // Video contexts. It owns only its project/review records and therefore must
  // be mounted before the generic `/api` 404 handler below.
  app.use(createAnimationMakerRouter({
    principalResolver,
    animationProjectRepository: new AnimationProjectRepository(repositories.db),
    storyWorkspaceRepository: new StoryWorkspaceRepository(repositories.db),
    characterWorkspaceRepository: new CharacterWorkspaceRepository(repositories.db),
    storyboardWorkspaceRepository: new StoryboardWorkspaceRepository(repositories.db),
    videoStorage: videoGenerationModule.storage
  }));

  // Conversations router
  const { router: conversationRouter } = createConversationsModule({
    usersRepository: {
      ensureUserExists: (...args) => repositories.users.ensureUserExists(...args)
    },
    conversationsRepository: {
      getUserConversations: (...args) => repositories.conversations.getUserConversations(...args),
      replaceUserConversations: (...args) => repositories.conversations.replaceUserConversations(...args),
      ensureConversation: (...args) => repositories.conversations.ensureConversation(...args),
      createNewConversation: (...args) => repositories.conversations.createNewConversation(...args),
      setManualTitle: (...args) => repositories.conversations.setManualTitle(...args),
      conversationExists: (...args) => repositories.conversations.conversationExists(...args)
    },
    conversationMemoryService,
    errorsRepository: {
      logError: (...args) => repositories.errors.logError(...args)
    },
    now,
    resolveOwner: async (req) => {
      const resolution = await principalResolver.resolve(req);
      if (resolution.error) return { error: resolution.error };
      if (resolution.principal) {
        return { userId: resolution.principal.userId, type: 'authenticated' };
      }
      return null;
    }
  });
  app.use('/api/conversations', conversationRouter);

  // SMS routes
  app.use(createSmsRouter({
    smsService: appSmsService,
    logger: console
  }));

  // Admin routes
  const adminModule = createAdminRouter({
    jwtSecret: adminJwtSecret,
    cookieName: adminCookieName,
    onSystemPromptUpdated: invalidateSystemPromptCache,
    adminApiKey,
    repositories,
    runtimeConfig: { ai },
    imageRuntimeSettingsResolver: imageGenerationModule.imageRuntimeSettingsResolver,
    imageGenerationService: imageGenerationModule.imageGenerationService,
    imagePromptRefinerService: imageGenerationModule.imagePromptRefinerService,
    imageUnderstandingService: imageUnderstandingModule.imageUnderstandingService,
    intentRouterService,
    inputOptimizerService,
    conversationMemoryService,
    conversationMemoryWriterService,
    aiRouteResolver: videoGenerationModule.routeResolver,
    noaBillingService
  });
  app.use('/api/admin/noa', createNoaAdminRouter({
    billingService: noaBillingService,
    pricingService: noaPricingService,
    receiptService: noaReceiptService,
    receiptStorage: noaReceiptStorage,
    usersRepository: repositories.users,
    requireAdminAuth: adminModule.requireAdminAuth,
    appendAudit: adminModule.appendAudit,
    logger: console
  }));
  app.use('/api/admin/video-generations', createVideoGenerationAdminRouter({
    db: repositories.db,
    requireAdminAuth: adminModule.requireAdminAuth,
    inputMediaStorage: videoGenerationModule.inputMedia.storage,
    logger: console
  }));
  app.use('/api/admin', createSupportAdminRouter({
    requireAdminAuth: adminModule.requireAdminAuth,
    requireAdminRole: createRequireAdminRole(['admin', 'support']),
    repository: repositories.support,
    adminRepository: repositories.support ? new SupportAdminRepository(repositories.support.db) : undefined,
    exportRoleGuard: createRequireAdminRole(['admin']),
    sensitiveLimiter: createAdminActionLimiter({ windowMs: 60 * 1000, max: 30 }),
    appendAudit: adminModule.appendAudit
  }));
  app.use('/api/admin', adminModule.router);

  // Health route
  let videoWorkerRuntimeGetter = () => null;
  app.use(createHealthRouter({
    httpClient: axios,
    metisBaseUrl,
    metisApiKey,
    defaultModel,
    db: repositories.db,
    env: process.env,
    videoWorkerState: () => {
      const state = videoWorkerRuntimeGetter()?.getState?.();
      return { enabled: Boolean(state?.enabled), mode: state?.mode || 'disabled', state: state?.state || 'disabled' };
    }
  }));

  // API clients must never receive the SPA shell for an unknown API endpoint.
  // This also makes failed requests observable and parseable by the frontend.
  app.use('/api', (req, res) => {
    res.status(404).json({
      error: 'مسیر API پیدا نشد.',
      code: 'API_NOT_FOUND',
      path: req.originalUrl,
      requestId: res.locals.requestId || 'unknown'
    });
  });

  // Static Assets & SPA Fallback
  app.use('/brand', express.static(path.join(frontendDistPath, 'brand'), {
    maxAge: '1y',
    immutable: true
  }));
  app.use(express.static(frontendDistPath));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(frontendDistPath, 'index.html'));
  });

  // Global Error Handler
  app.use((err, req, res, _next) => {
    const requestId = res.locals.requestId || 'unknown';
    const isProd = process.env.NODE_ENV === 'production';

    console.error(`[ERROR][${requestId}]`, {
      message: err.message,
      stack: err.stack,
      path: req.path,
      method: req.method,
      status: err.status || err.statusCode || null,
      code: err.code || null
    });

    const status = err.status || err.statusCode || 500;

    // Persist only genuine server faults; 4xx here are client mistakes
    // (bad JSON, CORS, oversized body) and would drown real signal.
    if (status >= 500 && repositories.errors?.logError) {
      void repositories.errors.logError(
        'unhandled_exception',
        normalizeRoute(req),
        status,
        err instanceof Error ? err.stack || err.message : String(err)
      ).catch(() => undefined);
    }

    res.status(status).json({
      error: isProd ? 'خطای داخلی سرور' : err.message,
      requestId
    });
  });

  return {
    app,
    noaBillingService,
    noaPricingService,
    conversationMemoryService,
    personalizationNightlyService,
    personalizationService,
    videoGenerationModule,
    setVideoWorkerRuntimeGetter: (getter) => {
      videoWorkerRuntimeGetter = getter;
    }
  };
}

module.exports = { createApp };
