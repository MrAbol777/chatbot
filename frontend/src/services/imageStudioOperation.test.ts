import { beforeEach, describe, expect, it, vi } from 'vitest';
import { imageStudioOperationsKeyFor, setActiveStorageUser } from '../accountScope';
import { acknowledgeImageStudioOperation, fingerprintImageStudioOperation, hashStudioBytes,  prepareImageStudioOperation, readPendingImageStudioOperations } from './imageStudioOperation';

const input = { prompt: 'یک قلعه در برف', aspectRatio: '1:1', operation: 'generate' as const, conversationId: 'conversation-1' };
beforeEach(() => { sessionStorage.clear(); setActiveStorageUser('studio-test-user'); });

describe('durable studio operation identity', () => {
  it('hashes exact bytes correctly on HTTP contexts without SubtleCrypto', async () => {
    const vectors = [
      ['', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
      ['abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
      ['آزمایش تصویر', 'd81d6ffa377420c7aeb45eb86e5c3b5e9b286098bda138cfeeaec5d0eac8d7d5'],
      ['x'.repeat(100000), 'd69e68988157833272305aaf21f453c800346e8a3640db6578e260215542e5d4']
    ];
    for (const [value, expected] of vectors) {
      const bytes = new TextEncoder().encode(value);
      expect(await hashStudioBytes(bytes)).toBe(expected);
    }
  });

  it('persists before sending and reuses an unresolved identity across module reloads', async () => {
    const first = await prepareImageStudioOperation(input);
    expect(readPendingImageStudioOperations()).toEqual([first]);
    vi.resetModules();
    // a real reload re-establishes the verified account from the session before the studio is used
    (await import('../accountScope')).setActiveStorageUser('studio-test-user');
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
    sessionStorage.setItem(imageStudioOperationsKeyFor('studio-test-user'), '{corrupted');
    await expect(prepareImageStudioOperation(input)).rejects.toThrow(/سوابق ارسال/);
  });
});
