function createPromptService({ fileStore, configPath, systemPromptPath, defaultModel, defaultTimeoutMs, fallbackSystemPrompt }) {
  let systemPromptCache = null;
  let systemPromptVersion = null;
  const safeFallbackSystemPrompt = typeof fallbackSystemPrompt === 'string' && fallbackSystemPrompt.trim()
    ? fallbackSystemPrompt.trim()
    : 'تو یک دستیار هوش مصنوعی فارسی، مفید، امن و کودک‌پسند هستی. پاسخ را روشن و دقیق بده.';

  const getRuntimeConfig = async () => {
    try {
      const parsed = await fileStore.readJson(configPath);
      return {
        model: typeof parsed?.model === 'string' && parsed.model.trim() ? parsed.model.trim() : defaultModel,
        timeoutMs: Number.isFinite(Number(parsed?.timeoutMs)) ? Number(parsed.timeoutMs) : defaultTimeoutMs
      };
    } catch (_error) {
      return {
        model: defaultModel,
        timeoutMs: defaultTimeoutMs
      };
    }
  };

  const getSystemPrompt = async () => {
    // An edited file is used from the next message on, without a restart.
    const version = typeof fileStore.stat === 'function'
      ? await fileStore.stat(systemPromptPath).then((stat) => stat.mtimeMs, () => systemPromptVersion)
      : systemPromptVersion;
    if (systemPromptCache && version === systemPromptVersion) {
      return systemPromptCache;
    }

    try {
      const loadedPrompt = (await fileStore.readFile(systemPromptPath, 'utf8')).trim();
      systemPromptCache = loadedPrompt || safeFallbackSystemPrompt;
      systemPromptVersion = version;
      return systemPromptCache;
    } catch (_error) {
      // A file caught in the middle of an edit must not replace a good prompt.
      if (!systemPromptCache) systemPromptCache = safeFallbackSystemPrompt;
      return systemPromptCache;
    }
  };

  const invalidateSystemPromptCache = () => {
    systemPromptCache = null;
  };

  return {
    getRuntimeConfig,
    getSystemPrompt,
    invalidateSystemPromptCache
  };
}

module.exports = { createPromptService };
