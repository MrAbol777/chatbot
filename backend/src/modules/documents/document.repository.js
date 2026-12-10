'use strict';

const { v4: uuidv4, validate: isUuid } = require('uuid');
const { MAX_DOCUMENTS_PER_TURN, buildDocumentContext, normalizeDocumentName, fail } = require('./document-text');

const publicDocument = (row) => ({
  documentId: String(row.document_id),
  name: normalizeDocumentName(row.file_name),
  pageCount: Number(row.page_count)
});

class DocumentRepository {
  constructor(db) { this.db = db; }

  async create({ ownerUserId, conversationId, extracted }) {
    await this.db.init();
    const [counts] = await this.db.query(
      `SELECT COUNT(*) AS document_count FROM uploaded_documents WHERE owner_user_id = ? AND conversation_id = ?`,
      [String(ownerUserId), String(conversationId)]
    );
    if (Number(counts[0]?.document_count || 0) >= 20) {
      throw fail('DOCUMENT_CONVERSATION_LIMIT', 'در هر گفتگو حداکثر ۲۰ فایل می‌توانید بارگذاری کنید.', 429);
    }
    const documentId = uuidv4();
    const now = new Date();
    await this.db.query(
      `INSERT INTO uploaded_documents
       (document_id, owner_user_id, conversation_id, file_name, mime_type, size_bytes, page_count, extracted_chars, pages_json, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
      [documentId, String(ownerUserId), String(conversationId), extracted.name, extracted.mimeType,
        extracted.sizeBytes, extracted.pageCount, extracted.chars, JSON.stringify(extracted.pages), now, now]
    );
    return { documentId, name: extracted.name, pageCount: extracted.pageCount };
  }

  async getContext({ ids, ownerUserId, conversationId, question }) {
    if (!Array.isArray(ids) || ids.length > MAX_DOCUMENTS_PER_TURN || ids.some((id) => typeof id !== 'string' || !isUuid(id))) {
      throw fail('DOCUMENT_IDS_INVALID', 'شناسهٔ فایل معتبر نیست.');
    }
    const uniqueIds = [...new Set(ids)];
    if (uniqueIds.length === 0) return { block: '', chars: 0, documents: [] };
    await this.db.init();
    const [rows] = await this.db.query(
      `SELECT document_id, file_name, page_count, pages_json FROM uploaded_documents
       WHERE document_id IN (?) AND owner_user_id = ? AND conversation_id = ? AND status = 'active'`,
      [uniqueIds, String(ownerUserId), String(conversationId)]
    );
    if (rows.length !== uniqueIds.length) throw fail('DOCUMENT_NOT_FOUND', 'فایل پیدا نشد.', 404);
    const byId = new Map(rows.map((row) => [String(row.document_id), row]));
    const documents = uniqueIds.map((id) => {
      const row = byId.get(id);
      const pages = typeof row.pages_json === 'string' ? JSON.parse(row.pages_json) : row.pages_json;
      return { ...publicDocument(row), pages: Array.isArray(pages) ? pages : [] };
    });
    return buildDocumentContext(documents, question);
  }

  async delete({ id, ownerUserId, conversationId }) {
    if (!isUuid(String(id || ''))) throw fail('DOCUMENT_NOT_FOUND', 'فایل پیدا نشد.', 404);
    await this.db.init();
    const [result] = await this.db.query(
      `DELETE FROM uploaded_documents WHERE document_id = ? AND owner_user_id = ? AND conversation_id = ?`,
      [id, String(ownerUserId), String(conversationId)]
    );
    if (!result.affectedRows) throw fail('DOCUMENT_NOT_FOUND', 'فایل پیدا نشد.', 404);
  }

  async deleteForOwner({ ownerUserId, conversationId = null }) {
    await this.db.init();
    if (conversationId) {
      await this.db.query(
        `DELETE FROM uploaded_documents WHERE owner_user_id = ? AND conversation_id = ?`,
        [String(ownerUserId), String(conversationId)]
      );
      return;
    }
    await this.db.query(`DELETE FROM uploaded_documents WHERE owner_user_id = ?`, [String(ownerUserId)]);
  }
}

module.exports = { DocumentRepository };
