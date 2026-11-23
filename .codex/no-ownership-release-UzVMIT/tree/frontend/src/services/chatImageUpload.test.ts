import { describe, expect, it, vi } from 'vitest';
import { uploadChatImage } from './chatImageUpload';

const file = new File([new Uint8Array(10)], 'a.jpg', { type: 'image/jpeg' });

describe('uploadChatImage', () => {
  it('sends a single file and returns its imageId', async () => {
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      expect((init?.body as FormData).getAll('images')).toHaveLength(1);
      return new Response(JSON.stringify({ images: [{ imageId: ' abc ' }] }), { status: 200 });
    });
    await expect(uploadChatImage(file, fetchImpl)).resolves.toBe('abc');
  });

  it('surfaces the server error message', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ error: 'فرمت تصویر مجاز نیست.' }), { status: 400 }));
    await expect(uploadChatImage(file, fetchImpl)).rejects.toThrow('فرمت تصویر مجاز نیست.');
  });

  it('handles an HTML 413 page from the proxy instead of a JSON parse error', async () => {
    const fetchImpl = vi.fn(async () => new Response('<html>413 Request Entity Too Large</html>', { status: 413 }));
    await expect(uploadChatImage(file, fetchImpl)).rejects.toThrow('حجم تصویر برای سرور زیاد است.');
  });

  it('handles a 502 during restarts', async () => {
    const fetchImpl = vi.fn(async () => new Response('<html>502</html>', { status: 502 }));
    await expect(uploadChatImage(file, fetchImpl)).rejects.toThrow('سرور موقتاً');
  });

  it('fails when the server returns no imageId', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ images: [] }), { status: 200 }));
    await expect(uploadChatImage(file, fetchImpl)).rejects.toThrow('شناسه تصویر');
  });
});
