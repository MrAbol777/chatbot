// Phone photos are routinely larger than the upload limit (5 MB on production)
// and some pickers hand over HEIC/HEIF or files without a MIME type. Instead of
// rejecting those in the browser, re-encode anything the browser can decode
// into a smaller JPEG/WebP that the server accepts.

export type PrepareImageErrorCode = 'NOT_AN_IMAGE' | 'UNDECODABLE' | 'TOO_LARGE';

export class PrepareImageError extends Error {
  code: PrepareImageErrorCode;

  constructor(code: PrepareImageErrorCode, message: string) {
    super(message);
    this.name = 'PrepareImageError';
    this.code = code;
  }
}

type DecodedImage = {
  source: CanvasImageSource;
  width: number;
  height: number;
  release: () => void;
};

export type PrepareImageDeps = {
  decode: (file: File) => Promise<DecodedImage>;
  encode: (image: DecodedImage, width: number, height: number, type: string, quality: number) => Promise<Blob | null>;
};

const IMAGE_EXTENSION_PATTERN = /\.(jpe?g|png|webp|heic|heif|gif|bmp|avif)$/i;
// Long-side sizes tried in order; 2048px keeps text in screenshots readable.
const DIMENSION_STEPS = [2560, 2048, 1600, 1280];
const QUALITY_STEPS = [0.86, 0.76];

export const looksLikeImage = (file: File) =>
  file.type.startsWith('image/') || (!file.type && IMAGE_EXTENSION_PATTERN.test(file.name));

const pickOutputType = (allowedTypes: Set<string>) => {
  if (allowedTypes.has('image/jpeg')) return 'image/jpeg';
  if (allowedTypes.has('image/webp')) return 'image/webp';
  return 'image/png';
};

const extensionForType = (type: string) => (type === 'image/jpeg' ? '.jpg' : type === 'image/webp' ? '.webp' : '.png');

const renameForType = (name: string, type: string) => {
  const base = name.replace(/\.[^./\\]+$/, '') || 'image';
  return `${base}${extensionForType(type)}`;
};

const defaultDecode: PrepareImageDeps['decode'] = async (file) => {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return { source: bitmap, width: bitmap.width, height: bitmap.height, release: () => bitmap.close() };
    } catch {
      // Fall through to <img>, which can decode some formats bitmap cannot.
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.decoding = 'async';
    image.src = url;
    await image.decode();
    return {
      source: image,
      width: image.naturalWidth,
      height: image.naturalHeight,
      release: () => URL.revokeObjectURL(url)
    };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
};

const defaultEncode: PrepareImageDeps['encode'] = (image, width, height, type, quality) =>
  new Promise((resolve) => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) {
      resolve(null);
      return;
    }
    if (type === 'image/jpeg') {
      // JPEG has no alpha; transparent PNG areas would otherwise turn black.
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, width, height);
    }
    context.drawImage(image.source, 0, 0, width, height);
    canvas.toBlob((blob) => resolve(blob), type, quality);
  });

const defaultDeps: PrepareImageDeps = { decode: defaultDecode, encode: defaultEncode };

/**
 * Returns the original file when the server already accepts it, otherwise a
 * re-encoded copy that fits `maxBytes`. Throws PrepareImageError when the file
 * is not an image, cannot be decoded by this browser, or cannot be shrunk.
 */
export async function prepareImageForUpload(
  file: File,
  options: { allowedTypes: Set<string>; maxBytes: number },
  deps: PrepareImageDeps = defaultDeps
): Promise<File> {
  const { allowedTypes, maxBytes } = options;
  if (allowedTypes.has(file.type) && file.size <= maxBytes) {
    return file;
  }
  if (!looksLikeImage(file)) {
    throw new PrepareImageError('NOT_AN_IMAGE', 'فایل انتخاب‌شده تصویر نیست.');
  }

  let decoded: DecodedImage;
  try {
    decoded = await deps.decode(file);
  } catch {
    throw new PrepareImageError(
      'UNDECODABLE',
      'این مرورگر نمی‌تواند این فرمت تصویر را باز کند. لطفاً عکس را به JPG یا PNG تبدیل کنید یا از گالری دوباره انتخاب کنید.'
    );
  }

  try {
    if (!decoded.width || !decoded.height) {
      throw new PrepareImageError('UNDECODABLE', 'تصویر خراب است یا قابل خواندن نیست.');
    }
    const outputType = pickOutputType(allowedTypes);
    const longSide = Math.max(decoded.width, decoded.height);
    for (const maxSide of DIMENSION_STEPS) {
      const scale = Math.min(1, maxSide / longSide);
      const width = Math.max(1, Math.round(decoded.width * scale));
      const height = Math.max(1, Math.round(decoded.height * scale));
      for (const quality of QUALITY_STEPS) {
        const blob = await deps.encode(decoded, width, height, outputType, quality);
        if (blob && blob.size > 0 && blob.size <= maxBytes) {
          return new File([blob], renameForType(file.name, outputType), {
            type: outputType,
            lastModified: file.lastModified
          });
        }
      }
    }
  } finally {
    decoded.release();
  }

  throw new PrepareImageError('TOO_LARGE', 'حجم تصویر حتی پس از فشرده‌سازی بیشتر از حد مجاز است.');
}
