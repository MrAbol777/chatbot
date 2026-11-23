import { beforeEach, describe, expect, it, vi } from 'vitest';
import { deleteChatDocument, deleteChatDocuments, uploadChatDocument } from './chatDocumentUpload';

vi.mock('../authTransition', () => ({
  captureAuthSnapshot: () => ({ userId: 'u1', token: 'test' }),
  authHeadersFor: () => ({ Authorization: 'Bearer test' }),
  StaleAccountError: class StaleAccountError extends Error {}
}));

describe('uploadChatDocument', () => {
  beforeEach(() => vi.clearAllMocks());

  it('sends one file with the conversation id and returns server metadata', async () => {
    const file = new File(['این فایل متنی است.'], 'lesson.txt', { type: 'text/plain' });
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      expect((init?.body as FormData).get('conversationId')).toBe('c1');
      expect((init?.body as FormData).getAll('file')).toHaveLength(1);
      return new Response(JSON.stringify({ document: { documentId: 'id1', name: 'lesson.txt', pageCount: 1 } }), { status: 201 });
    });
    await expect(uploadChatDocument(file, 'c1', 'u1', fetchImpl)).resolves.toEqual({ documentId: 'id1', name: 'lesson.txt', pageCount: 1 });
  });

  it('preserves a useful server error and an HTML proxy failure', async () => {
    const file = new File(['x'], 'scan.pdf');
    const badPdf = vi.fn(async () => new Response(JSON.stringify({ message: 'PDF اسکن‌شده پشتیبانی نمی‌شود.' }), { status: 400 }));
    await expect(uploadChatDocument(file, 'c1', 'u1', badPdf)).rejects.toThrow('اسکن‌شده');
    const proxy = vi.fn(async () => new Response('<html>413</html>', { status: 413 }));
    await expect(uploadChatDocument(file, 'c1', 'u1', proxy)).rejects.toThrow('حجم فایل');
  });

  it('refuses a stale account before making a request', async () => {
    const fetchImpl = vi.fn();
    await expect(uploadChatDocument(new File(['x'], 'x.txt'), 'c1', 'u2', fetchImpl)).rejects.toThrow();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('deletes documents for a conversation or the current owner', async () => {
    const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) => new Response(null, { status: 204 }));
    await deleteChatDocuments('u1', 'c1', fetchImpl);
    await deleteChatDocuments('u1', undefined, fetchImpl);
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([
      '/api/uploads/documents?conversationId=c1',
      '/api/uploads/documents'
    ]);
  });

  it('deletes an uploaded draft document within its conversation', async () => {
    const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) => new Response(null, { status: 204 }));
    await deleteChatDocument('u1', 'c1', 'd1', fetchImpl);
    expect(fetchImpl.mock.calls[0][0]).toBe('/api/uploads/documents/d1?conversationId=c1');
    expect(fetchImpl.mock.calls[0][1]?.method).toBe('DELETE');
  });
});
