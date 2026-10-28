import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { acknowledgeImageStudioOperation, fingerprintImageStudioOperation, hashStudioBytes, IMAGE_STUDIO_OPERATIONS_KEY, prepareImageStudioOperation, readPendingImageStudioOperations } from './imageStudioOperation';

const input = { prompt: 'یک قلعه در برف', aspectRatio: '1:1', operation: 'generate' as const, conversationId: 'conversation-1' };
beforeEach(() => sessionStorage.clear());

describe('durable studio operation identity', () => {
  it('hashes exact bytes correctly on HTTP contexts without SubtleCrypto', async () => {
    for (const value of ['', 'abc', 'آزمایش تصویر', 'x'.repeat(100000)]) {
      const bytes = new TextEncoder().encode(value);
      expect(await hashStudioBytes(bytes)).toBe(createHash('sha256').update(bytes).digest('hex'));
    }
  });

  it('persists before sending and reuses an unresolved identity across module reloads', async () => {
    const first = await prepareImageStudioOperation(input);
    expect(readPendingImageStudioOperations()).toEqual([first]);
    vi.resetModules();
    const reloaded = await import('./imageStudioOperation');
    expect(await reloaded.prepareImageStudioOperation(input)).toEqual(first);
    expect(await prepareImageStudioOperation({ ...input, prompt: 'یک قلعه در نور صبح' })).not.toEqual(first);
    expect(readPendingImageStudioOperations()).toHaveLength(2);
  });

  it('uses reference file content, order and source identity, independent of filenames and timestamps', async () => {
    const makeFile = (bytes: string, name: string, lastModified: number) => new File([bytes], name, { type: 'image/png', lastModified });
    const first = { ...input, operation: 'image-to-image' as const, files: [makeFile('source-1', 'original.png', 1), makeFile('source-2', 'second.png', 1)] };
    const restored = { ...first, files: [makeFile('source-1', 'restored-uuid.png', 500), makeFile('source-2', 'other.png', 1000)] };
    const original = await fingerprintImageStudioOperation(first);
    expect(await fingerprintImageStudioOperation(restored)).toBe(original);
    expect(await fingerprintImageStudioOperation({ ...first, files: [...first.files].reverse() })).not.toBe(original);
    expect(await fingerprintImageStudioOperation({ ...first, files: [makeFile('changed-source', 'original.png', 1)] })).not.toBe(original);
    expect(await fingerprintImageStudioOperation({ ...input, operation: 'edit', sourceImageId: 'image-1' })).not.toBe(await fingerprintImageStudioOperation({ ...input, operation: 'edit', sourceImageId: 'image-2' }));
  });

  it('only retires a known acknowledged operation; other unresolved attempts remain recoverable', async () => {
    const first = await prepareImageStudioOperation(input);
    const changed = await prepareImageStudioOperation({ ...input, aspectRatio: '16:9' });
    acknowledgeImageStudioOperation(changed.key);
    expect(readPendingImageStudioOperations()).toEqual([first]);
    acknowledgeImageStudioOperation(first.key);
    expect(readPendingImageStudioOperations()).toEqual([]);
    expect((await prepareImageStudioOperation(input)).key).not.toBe(first.key);
  });

  it('fails closed if durable storage is blocked or corrupt instead of inventing a replacement key', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
    await expect(prepareImageStudioOperation(input)).rejects.toThrow(/ذخیرهٔ شناسه/);
    setItem.mockRestore();
    sessionStorage.setItem(IMAGE_STUDIO_OPERATIONS_KEY, '{corrupted');
    await expect(prepareImageStudioOperation(input)).rejects.toThrow(/سوابق ارسال/);
  });
});
