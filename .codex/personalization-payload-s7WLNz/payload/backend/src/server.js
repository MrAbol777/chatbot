const path = require('path');
const dotenv = require('dotenv');
const axios = require('axios');

dotenv.config({
  path: path.join(__dirname, '../.env')
});
// A host-run backend cannot resolve Docker's `mysql` service name.  Keep
// machine-specific overrides out of the tracked environment file so the same
// DATABASE_URL continues to work unchanged inside the Compose network.
dotenv.config({
  path: path.join(__dirname, '../.env.local'),
  override: true
});

const { initDns } = require('./bootstrap/dns');
initDns({ logger: console, env: process.env });

const { loadRuntimeConfig } = require('./bootstrap/config');
const { log } = require('./bootstrap/logging');
const { createRepositories } = require('./repositories');
const { createApp } = require('./app');
const { initBaleMonitor } = require('./modules/bale_monitor');
const { createConfiguredVideoWorkerRuntime } = require('./modules/video-generation/worker/video-worker.bootstrap');
const { createConfiguredImageToImageRuntime } = require('./modules/image-to-image/worker/image-to-image.bootstrap');
const { createImageToImageStorage } = require('./modules/image-to-image/image-to-image.storage');
const { createDirectSceneVideoMontage } = require('./modules/direct-scene-video/direct-scene-video.montage');
const { createAnimationVideoPipeline } = require('./modules/animation-maker/animation-video-pipeline');
const { createAnimationVideoRuntime } = require('./modules/animation-maker/animation-video.runtime');
const { reconcileExpiredNoaOperations } = require('./modules/noa');
const { ensureImageStudioDraftBudgetSchema } = require('./modules/ai/image-studio-draft-budget.schema');
const { createImageStudioDraftBudgetRepository } = require('./modules/ai/image-studio-draft-budget.repository');
const { ensureChatExecutionRecoverySchema } = require('./modules/noa/chat-execution-recovery.schema');
const { reconcileStaleChatOperations } = require('./modules/noa/chat-execution-recovery.service');
const { auditNoaLedger } = require('./modules/noa/noa-ledger-integrity.service');

const runtimeConfig = loadRuntimeConfig(process.env);
const repositories = createRepositories();
const { app, noaBillingService, noaPricingService, conversationMemoryService, personalizationNightlyService, videoGenerationModule, setVideoWorkerRuntimeGetter } = createApp({
  repositories,
  runtimeConfig
});

let videoWorkerRuntime = null;
let imageToImageWorkerRuntime = null;
let animationVideoRuntime = null;
let serverSignalHandlersInstalled = false;
setVideoWorkerRuntimeGetter(() => videoWorkerRuntime);

async function startServer({ installSignalHandlers = true } = {}) {
  let server;
  let noaExpiryTimer = null;
  let usdRateTimer = null;
  let stopPersonalizationNightly = null;
  let shutdownPromise = null;

  const shutdown = async () => {
    if (shutdownPromise) return shutdownPromise;
    shutdownPromise = (async () => {
      console.log('[BOOT] Starting graceful shutdown...');
      await imageToImageWorkerRuntime?.stop?.();
      await animationVideoRuntime?.stop?.();
      await videoWorkerRuntime?.stop?.();
      if (noaExpiryTimer) clearInterval(noaExpiryTimer);
      if (usdRateTimer) clearInterval(usdRateTimer);
      stopPersonalizationNightly?.();
      if (server) await new Promise((resolve) => server.close(resolve));
      await repositories.db.close();
      console.log('[BOOT] Graceful shutdown completed.');
    })();
    return shutdownPromise;
  };

  try {
    await repositories.db.init();
    await ensureChatExecutionRecoverySchema(repositories.db);
    await ensureImageStudioDraftBudgetSchema(repositories.db);
    await conversationMemoryService.ensureMetadataTables();
    await conversationMemoryService.ensureStorageRoot();
    console.log('[BOOT] Database initialized');

    if (String(process.env.BALE_MONITOR_ENABLED || '0') === '1') {
      initBaleMonitor(app);
    } else {
      console.log('[BALE] monitor disabled');
    }

    videoWorkerRuntime = createConfiguredVideoWorkerRuntime({
      db: repositories.db,
      httpClient: axios,
      noaBillingService,
      env: process.env,
      role: 'embedded',
      logger: console
    });
    await videoWorkerRuntime.start();

    imageToImageWorkerRuntime = createConfiguredImageToImageRuntime({
      db: repositories.db,
      httpClient: axios,
      noaBillingService,
      config: runtimeConfig.ai.imageToImage,
      role: 'embedded',
      logger: console
    });
    await imageToImageWorkerRuntime.start();

    animationVideoRuntime = createAnimationVideoRuntime({
      pipeline: createAnimationVideoPipeline({
        db: repositories.db,
        videoService: videoGenerationModule.service,
        inputMedia: videoGenerationModule.inputMedia,
        imageStorage: createImageToImageStorage({ rootDirectory: runtimeConfig.ai.imageToImage.storageDir, maxBytes: runtimeConfig.ai.imageToImage.maxInputBytes }),
        montage: createDirectSceneVideoMontage({ videoService: videoGenerationModule.service, videoStorage: videoGenerationModule.storage, ffmpegPath: process.env.FFMPEG_PATH || 'ffmpeg', logger: console }),
        logger: console
      }),
      intervalMs: Number(process.env.ANIMATION_VIDEO_WORKER_INTERVAL_MS || 5_000), logger: console
    });
    await animationVideoRuntime.start();

    let financialSweepRunning = false;
    let lastLedgerAuditAt = 0;
    const sweepExpiredNoaReservations = async () => {
      if (financialSweepRunning) return { skipped: true };
      financialSweepRunning = true;
      try {
        // Settle abandoned chat turns first: a turn with a durable reply is captured
        // here, before the expiry sweep would release it and give the reply away free.
        const chatRecovery = await reconcileStaleChatOperations(repositories.db, { noaBillingService, limit: 100 });
        const released = await noaBillingService.releaseExpiredReservations({ limit: 250 });
        const reconciled = await reconcileExpiredNoaOperations(repositories.db);
        const imageDraftsRecovered = await createImageStudioDraftBudgetRepository(repositories.db).recoverExpired(100);
        if (chatRecovery.errors || chatRecovery.needsReview) {
          console.error('[NOA] Chat recovery requires attention:', {
            errors: chatRecovery.errors, needsReview: chatRecovery.needsReview,
            turnIds: chatRecovery.details.filter((item) => item.error || item.status === 'needs_review').map((item) => item.turnId)
          });
        }
        if (Date.now() - lastLedgerAuditAt >= 60 * 60 * 1000) {
          try {
            const audit = await auditNoaLedger(repositories.db);
            lastLedgerAuditAt = Date.now();
            if (!audit.healthy) console.error('[NOA] Ledger integrity requires attention:', {
              walletsWithIssues: audit.walletsWithIssues,
              walletIds: audit.wallets.filter((wallet) => !wallet.healthy).map((wallet) => wallet.walletId)
            });
          } catch (error) { console.error('[NOA] Ledger audit failed:', error.message); }
        }
        return { chatRecovery, released, reconciled, imageDraftsRecovered };
      } finally { financialSweepRunning = false; }
    };

    await sweepExpiredNoaReservations().catch((error) => {
      console.error('[NOA] Initial reservation cleanup failed:', error.message);
    });

    noaExpiryTimer = setInterval(() => {
      sweepExpiredNoaReservations().catch((error) => {
        console.error('[NOA] Reservation cleanup failed:', error.message);
      });
    }, 60_000);
    noaExpiryTimer.unref?.();

    // Cost-based Noa prices follow the free-market USD rate. A failed fetch keeps
    // the last accepted rate in force; held or rejected rates are logged for the
    // admin pricing page. NOA_USD_RATE_REFRESH=off disables fetching (manual rate).
    if (String(process.env.NOA_USD_RATE_REFRESH || 'on').toLowerCase() !== 'off') {
      const refreshIntervalMs = Math.max(5 * 60_000, Number(process.env.NOA_USD_RATE_REFRESH_MS) || 15 * 60_000);
      const refreshUsdRate = async () => {
        const result = await noaPricingService.refreshRate();
        if (!['accepted', 'skipped'].includes(result.status)) {
          console.warn('[NOA_PRICING] USD rate refresh:', { status: result.status, reason: result.reason });
        }
        return result;
      };
      await refreshUsdRate().catch((error) => {
        console.error('[NOA_PRICING] Initial USD rate refresh failed:', error.message);
      });
      usdRateTimer = setInterval(() => {
        refreshUsdRate().catch((error) => {
          console.error('[NOA_PRICING] USD rate refresh failed:', error.message);
        });
      }, refreshIntervalMs);
      usdRateTimer.unref?.();
    }

    // Opt-in nightly personalization summaries; the service itself checks the
    // admin switch, the Tehran 03:00-06:00 window and per-day idempotency.
    stopPersonalizationNightly = personalizationNightlyService.start();
  } catch (err) {
    console.error('[BOOT] Database initialization failed:', err.message);
    throw err;
  }

  const { port, host, defaultModel, metisBaseUrl, defaultTimeoutMs, ai } = runtimeConfig;

  server = app.listen(port, host, () => {
    log('BOOT', 'backend_started', {
      host,
      port,
      model: defaultModel,
      baseUrl: metisBaseUrl,
      timeoutMs: defaultTimeoutMs
    });
  });

  server.keepAliveTimeout = 65000;
  server.headersTimeout = 66000;
  server.requestTimeout = Math.max(190000, Number(ai?.vision?.timeoutMs || 45000) + 15000);

  if (installSignalHandlers && !serverSignalHandlersInstalled) {
    serverSignalHandlersInstalled = true;
    const handler = async () => {
      await shutdown();
      process.exit(0);
    };
    process.once('SIGINT', handler);
    process.once('SIGTERM', handler);
  }

  return { app, server, videoWorkerRuntime, imageToImageWorkerRuntime, shutdown };
}

if (require.main === module) {
  startServer().catch(() => {
    process.exitCode = 1;
  });
}

module.exports = { app, startServer };
