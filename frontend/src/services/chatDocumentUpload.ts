import { safeFetch } from './chatStream';
import { authHeadersFor, captureAuthSnapshot, StaleAccountError } from '../authTransition';

export type UploadedDocument = { documentId: string; name: string; pageCount: number };

export async function uploadChatDocument(file: File, conversationId: string, accountId: string, fetchImpl: typeof safeFetch = safeFetch): Promise<UploadedDocument> {
  const snapshot = captureAuthSnapshot();
  if (!snapshot || snapshot.userId !== accountId) throw new StaleAccountError();
  const body = new FormData();
  body.append('file', file);
  body.append('conversationId', conversationId);
  const response = await fetchImpl('/api/uploads/documents', {
    method: 'POST', credentials: 'include', headers: authHeadersFor(snapshot), body
  });
  let data: { document?: UploadedDocument; message?: string } = {};
  try { data = await response.json(); } catch { /* proxy errors can be HTML */ }
  if (!response.ok) throw new Error(data.message || (response.status === 413 ? 'حجم فایل بیش از حد مجاز است.' : 'بارگذاری فایل انجام نشد.'));
  if (!data.document?.documentId) throw new Error('شناسهٔ فایل از سرور دریافت نشد.');
  return data.document;
}

export async function deleteChatDocuments(accountId: string, conversationId?: string, fetchImpl: typeof safeFetch = safeFetch): Promise<void> {
  const snapshot = captureAuthSnapshot();
  if (!snapshot || snapshot.userId !== accountId) throw new StaleAccountError();
  const query = conversationId ? `?conversationId=${encodeURIComponent(conversationId)}` : '';
  const response = await fetchImpl(`/api/uploads/documents${query}`, {
    method: 'DELETE', credentials: 'include', headers: authHeadersFor(snapshot)
  });
  if (!response.ok) throw new Error('حذف فایل‌های گفتگو انجام نشد. دوباره تلاش کنید.');
}

export async function deleteChatDocument(accountId: string, conversationId: string, documentId: string, fetchImpl: typeof safeFetch = safeFetch): Promise<void> {
  const snapshot = captureAuthSnapshot();
  if (!snapshot || snapshot.userId !== accountId) throw new StaleAccountError();
  const response = await fetchImpl(`/api/uploads/documents/${encodeURIComponent(documentId)}?conversationId=${encodeURIComponent(conversationId)}`, {
    method: 'DELETE', credentials: 'include', headers: authHeadersFor(snapshot)
  });
  if (!response.ok) throw new Error('حذف فایل انجام نشد. دوباره تلاش کنید.');
}
