'use strict';

const express = require('express');
const multer = require('multer');
const { rateLimit } = require('express-rate-limit');
const { validate: isUuid } = require('uuid');
const { assertConversationAccess } = require('../conversations/conversation-access');
const { MAX_PDF_BYTES, extractDocument } = require('./document-text');

function createDocumentRouter({ requireAuthenticated, repository, conversationsRepository }) {
  const router = express.Router();
  const upload = multer({ storage: multer.memoryStorage(), limits: { files: 1, fileSize: MAX_PDF_BYTES } }).single('file');
  const limiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false });
  router.post('/documents', requireAuthenticated, limiter, (req, res, next) => {
    upload(req, res, (error) => {
      if (error) return res.status(error.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ code: error.code || 'DOCUMENT_UPLOAD_FAILED', message: 'بارگذاری فایل انجام نشد.' });
      next();
    });
  }, async (req, res) => {
    try {
      const conversationId = String(req.body?.conversationId || '').trim();
      if (!isUuid(conversationId)) return res.status(400).json({ code: 'DOCUMENT_CONVERSATION_REQUIRED', message: 'گفتگو معتبر نیست.' });
      await assertConversationAccess({ conversationsRepository, userId: req.user.id, conversationId, claim: false });
      if (!req.file) return res.status(400).json({ code: 'DOCUMENT_EMPTY', message: 'فایلی انتخاب نشده است.' });
      const extracted = await extractDocument(req.file);
      const document = await repository.create({ ownerUserId: req.user.id, conversationId, extracted });
      return res.status(201).json({ document });
    } catch (error) {
      const status = Number(error?.statusCode) || 500;
      if (status >= 500) return res.status(500).json({ code: 'DOCUMENT_UPLOAD_FAILED', message: 'خواندن فایل انجام نشد. دوباره تلاش کنید.' });
      return res.status(status).json({ code: error.code || 'DOCUMENT_UPLOAD_FAILED', message: status === 404 ? 'گفتگو پیدا نشد.' : error.message });
    }
  });
  router.delete('/documents', requireAuthenticated, async (req, res) => {
    try {
      const conversationId = String(req.query.conversationId || '').trim();
      if (conversationId) {
        if (!isUuid(conversationId)) return res.status(400).json({ code: 'DOCUMENT_CONVERSATION_REQUIRED' });
        await assertConversationAccess({ conversationsRepository, userId: req.user.id, conversationId, claim: false });
      }
      await repository.deleteForOwner({ ownerUserId: req.user.id, conversationId: conversationId || null });
      return res.status(204).end();
    } catch (error) {
      const status = Number(error?.statusCode) || 500;
      return res.status(status).json({ code: status === 404 ? 'CONVERSATION_NOT_FOUND' : 'DOCUMENT_DELETE_FAILED' });
    }
  });
  router.delete('/documents/:documentId', requireAuthenticated, async (req, res) => {
    try {
      const conversationId = String(req.query.conversationId || '').trim();
      if (!isUuid(conversationId)) return res.status(400).json({ code: 'DOCUMENT_CONVERSATION_REQUIRED' });
      await assertConversationAccess({ conversationsRepository, userId: req.user.id, conversationId, claim: false });
      await repository.delete({ id: req.params.documentId, ownerUserId: req.user.id, conversationId });
      return res.status(204).end();
    } catch (error) {
      const status = Number(error?.statusCode) || 500;
      return res.status(status).json({ code: status === 404 ? 'DOCUMENT_NOT_FOUND' : 'DOCUMENT_DELETE_FAILED' });
    }
  });
  return router;
}

module.exports = { createDocumentRouter };
