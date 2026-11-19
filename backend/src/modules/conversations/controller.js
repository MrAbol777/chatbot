// Account-intent binding. The browser says which account it MEANT to act for (`expectedAccountId`, captured from
// a server-verified identity). The server compares it with the authenticated principal BEFORE reading or
// writing anything. The value is a claim, not authentication: it never selects or overrides the account, it
// can only make a request fail, which prevents one account's local data from being stored under another when
// the browser's credentials and screen state disagree (login/logout/other-tab transitions).
//   sync   (writes conversation content): REQUIRED. Without it the request is refused (400), so an older client
//          or an inconsistent one can never write under whatever credentials happen to be attached.
//   load / create: verified when present; an absent value keeps the previous contract (they return or create
//          data for the principal only and write no client-supplied conversation content).
const MAX_ACCOUNT_ID_LENGTH = 191;
const intentOf = (body) => {
  const value = body?.expectedAccountId;
  if (value === undefined) return { present: false };
  if (typeof value !== 'string' || !value.trim() || value.length > MAX_ACCOUNT_ID_LENGTH) return { present: true, valid: false };
  return { present: true, valid: true, value: value.trim() };
};

function createConversationsController({ conversationsService, resolveOwner }) {
  // Returns true when the request may proceed; otherwise it has already answered (nothing was touched).
  const checkIntent = (req, res, owner, { required }) => {
    const intent = intentOf(req.body);
    if (!intent.present && !required) return true;
    if (!intent.present || !intent.valid) {
      res.status(400).json({ error: 'ACCOUNT_INTENT_REQUIRED' });
      return false;
    }
    if (intent.value !== String(owner.userId)) {
      res.status(409).json({ error: 'ACCOUNT_MISMATCH' });
      return false;
    }
    return true;
  };

  const requireOwner = async (req, res) => {
    const owner = await resolveOwner(req, res);
    if (owner?.error) {
      res.status(401).json({ error: owner.error });
      return null;
    }
    if (!owner?.userId) {
      res.status(401).json({ error: 'AUTHENTICATION_REQUIRED' });
      return null;
    }
    return owner;
  };

  const create = async (req, res) => {
    try {
      const owner = await requireOwner(req, res);
      if (!owner) return undefined;
      if (!checkIntent(req, res, owner, { required: false })) return undefined;
      const result = await conversationsService.createConversation({
        userId: owner.userId,
        profile: req.body?.profile
      });
      return res.status(201).json(result);
    } catch (error) {
      await conversationsService.logSyncError(error);
      return res.status(500).json({ error: 'ساخت گفتگوی جدید با خطا مواجه شد.' });
    }
  };

  const load = async (req, res) => {
    try {
      const owner = await requireOwner(req, res);
      if (!owner) return undefined;
      if (!checkIntent(req, res, owner, { required: false })) return undefined;
      const result = await conversationsService.loadConversations({
        userId: owner.userId,
        profile: req.body?.profile
      });
      return res.json(result);
    } catch (error) {
      await conversationsService.logLoadError(error);
      return res.status(500).json({ error: 'بارگذاری گفتگوها با خطا مواجه شد.' });
    }
  };

  const sync = async (req, res) => {
    try {
      const owner = await requireOwner(req, res);
      if (!owner) return undefined;
      if (!checkIntent(req, res, owner, { required: true })) return undefined;
      const result = await conversationsService.syncConversations({
        userId: owner.userId,
        profile: req.body?.profile,
        items: req.body?.items
      });
      return res.json(result);
    } catch (error) {
      await conversationsService.logSyncError(error);
      return res.status(500).json({ error: 'ذخیره گفتگوها با خطا مواجه شد.' });
    }
  };

  const updateTitle = async (req, res) => {
    try {
      const owner = await requireOwner(req, res);
      if (!owner) return undefined;
      const result = await conversationsService.updateManualTitle({
        userId: owner.userId,
        conversationId: req.params?.conversationId,
        title: req.body?.title
      });
      return res.json(result);
    } catch (error) {
      if (error?.code === 'TITLE_REQUIRED' || error?.code === 'TITLE_TOO_LONG') {
        return res.status(400).json({ error: error.code });
      }
      if (error?.code === 'CONVERSATION_FORBIDDEN') return res.status(403).json({ error: error.code });
      if (error?.code === 'CONVERSATION_NOT_FOUND') return res.status(404).json({ error: error.code });
      return res.status(500).json({ error: 'ویرایش عنوان با خطا مواجه شد.' });
    }
  };

  return {
    create,
    load,
    sync,
    updateTitle
  };
}

module.exports = { createConversationsController };
