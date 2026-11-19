import { describe, expect, it, vi } from 'vitest';
import { PrepareImageError, prepareImageForUpload, type PrepareImageDeps } from './prepareImageForUpload';

const MB = 1024 * 1024;
const allowedTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);

const fileOf = (name: string, type: string, size: number) => new File([new Uint8Array(size)], name, { type });

const makeDeps = (encodedSizes: number[], dims = { width: 4032, height: 3024 }) => {
  const release = vi.fn();
  const sizes = [...encodedSizes];
  const deps: PrepareImageDeps = {
    decode: vi.fn(async () => ({ source: {} as CanvasImageSource, ...dims, release })),
    encode: vi.fn(async (_image, _w, _h, type) => new Blob([new Uint8Array(sizes.shift() ?? 1)], { type }))
  };
  return { deps, release };
};

describe('prepareImageForUpload', () => {
  it('returns an accepted, small file untouched', async () => {
    const file = fileOf('a.png', 'image/png', 1000);
    const { deps } = makeDeps([]);
    await expect(prepareImageForUpload(file, { allowedTypes, maxBytes: 5 * MB }, deps)).resolves.toBe(file);
    expect(deps.decode).not.toHaveBeenCalled();
  });

  it('shrinks a large phone photo into a JPEG under the limit', async () => {
    const { deps, release } = makeDeps([200_000]);
    const result = await prepareImageForUpload(fileOf('IMG_1.jpg', 'image/jpeg', 9 * MB), { allowedTypes, maxBytes: 5 * MB }, deps);
    expect(result.type).toBe('image/jpeg');
    expect(result.name).toBe('IMG_1.jpg');
    expect(result.size).toBeLessThanOrEqual(5 * MB);
    // long side capped at 2560 while keeping the aspect ratio
    expect(deps.encode).toHaveBeenCalledWith(expect.anything(), 2560, 1920, 'image/jpeg', 0.86);
    expect(release).toHaveBeenCalled();
  });

  it('converts HEIC and type-less image files when the browser can decode them', async () => {
    const { deps } = makeDeps([300_000, 300_000]);
    const heic = await prepareImageForUpload(fileOf('photo.HEIC', 'image/heic', 2 * MB), { allowedTypes, maxBytes: 5 * MB }, deps);
    expect(heic).toMatchObject({ name: 'photo.jpg', type: 'image/jpeg' });
    const untyped = await prepareImageForUpload(fileOf('photo.heif', '', 2 * MB), { allowedTypes, maxBytes: 5 * MB }, deps);
    expect(untyped.type).toBe('image/jpeg');
  });

  it('steps quality and size down until the result fits', async () => {
    const { deps } = makeDeps([6 * MB, 6 * MB, 4 * MB]);
    const result = await prepareImageForUpload(fileOf('big.png', 'image/png', 20 * MB), { allowedTypes, maxBytes: 5 * MB }, deps);
    expect(result.size).toBe(4 * MB);
    expect(deps.encode).toHaveBeenCalledTimes(3);
  });

  it('rejects non-images and undecodable files with a clear code', async () => {
    const { deps } = makeDeps([]);
    await expect(prepareImageForUpload(fileOf('doc.pdf', 'application/pdf', 10), { allowedTypes, maxBytes: 5 * MB }, deps))
      .rejects.toMatchObject({ code: 'NOT_AN_IMAGE' });
    deps.decode = vi.fn(async () => { throw new Error('nope'); });
    await expect(prepareImageForUpload(fileOf('x.heic', 'image/heic', 10), { allowedTypes, maxBytes: 5 * MB }, deps))
      .rejects.toBeInstanceOf(PrepareImageError);
  });

  it('reports TOO_LARGE when no step fits', async () => {
    const { deps, release } = makeDeps(Array(8).fill(9 * MB));
    await expect(prepareImageForUpload(fileOf('huge.jpg', 'image/jpeg', 30 * MB), { allowedTypes, maxBytes: 5 * MB }, deps))
      .rejects.toMatchObject({ code: 'TOO_LARGE' });
    expect(release).toHaveBeenCalledTimes(1);
  });
});
