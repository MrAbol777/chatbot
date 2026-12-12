import { FormEvent, KeyboardEvent, ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { deleteGalleryImage, fetchProtectedImageBlobUrl, GalleryImage, getImageGenerationStatus, listGalleryImages, startImageEdit, startImageGeneration } from './services/imageGeneration';
import { getUserFacingPrompt } from './utils/userFacingPrompt';
import { getImageToImageJob, ImageToImageJob, listImageToImageJobs, startImageToImage } from './services/imageToImage';
import ImageViewer from './ImageViewer';
import ImageGenerationProgressModal from './ImageGenerationProgressModal';
import Icon from './components/Icon';
import { formatDecimalFa, formatNoaShort } from './noa/decimal';
import { fetchNoaPublicConfig } from './noa/noa.service';
import inspFoxBalloon from './assets/studio/insp-fox-balloon.webp';
import inspCatSpace from './assets/studio/insp-cat-space.webp';
import inspTreehouse from './assets/studio/insp-treehouse.webp';
import inspCandyTown from './assets/studio/insp-candy-town.webp';
import { getInsufficientBalanceDetails, isInsufficientBalanceError, type InsufficientBalanceDetails } from './noa/insufficientBalance';
import IdeaBuilderDialog, { makeRandomIdea, type IdeaPart } from './studio/IdeaBuilderDialog';
import { currentImageStudioKey, normalizeImageStudioHandoff } from './services/imageStudioHandoff';
import { getActiveStorageUser } from './accountScope';
import { PUBLIC_ASSETS } from './config/publicAssets';
import type { ImageStudioHandoff } from './types';
import { acknowledgeImageStudioOperation, fingerprintImageStudioOperation, prepareImageStudioOperation, readPendingImageStudioOperations, type PendingImageStudioOperation } from './services/imageStudioOperation';
import './ImageStudio.css';

const ratios = [
  { value: '1:1', label: 'مربع', description: 'برای عکس پروفایل و پست' },
  { value: '9:16', label: 'عمودی', description: 'برای صفحه‌ی گوشی' },
  { value: '16:9', label: 'افقی', description: 'برای صفحه‌ی کامپیوتر' }
] as const;
// Idea builder pieces: who + doing what + where + what style.
const imageIdeaParts: readonly IdeaPart[] = [
  { key: 'character', joiner: '', question: 'قهرمان قصه کیه؟', options: ['یه پنگوئن کوچولو', 'یه گربه‌ی فضانورد', 'یه دایناسور مهربون', 'یه روباه بازیگوش', 'یه ربات بامزه', 'یه خرس عروسکی', 'یه اژدهای کوچولو', 'یه جوجه‌تیغی خندون', 'یه فیل صورتی', 'یه لاک‌پشت دانشمند'] },
  { key: 'action', joiner: ' که ', question: 'داره چی کار می‌کنه؟', options: ['داره کیک تولد می‌پزه', 'داره بادبادک هوا می‌کنه', 'داره کتاب قصه می‌خونه', 'داره اسکیت‌سواری می‌کنه', 'داره گل می‌کاره', 'داره نقاشی می‌کشه', 'داره بستنی می‌خوره', 'داره ستاره‌ها رو می‌شمره'] },
  { key: 'place', joiner: '، ', question: 'کجاست؟', options: ['روی ابرها', 'وسط یه جنگل جادویی', 'کنار دریا', 'توی یه شهر آبنباتی', 'روی ماه', 'توی یه کتابخونه‌ی بزرگ', 'زیر بارون رنگی', 'بالای یه کوه برفی'] },
  { key: 'style', joiner: '، ', question: 'نقاشی چه شکلی باشه؟', options: ['به سبک کارتونی', 'با رنگ‌های آبرنگی', 'شبیه عروسک خمیری', 'سه‌بعدی و براق', 'مثل نقاشی مدادرنگی'] }
];
const editIdeas = ['پس‌زمینه رو شب پرستاره کن', 'رنگ‌ها رو شادتر کن', 'یه کلاه بامزه اضافه کن', 'همه‌جا رو برفی کن', 'یه رنگین‌کمان به آسمون اضافه کن', 'تصویر رو شبیه نقاشی آبرنگی کن', 'چند تا بادکنک رنگی اضافه کن', 'هوا رو بهاری و آفتابی کن'];
type ImageStylePreset = {
  id: string;
  label: string;
  phrase: string;
  tone: 'violet' | 'sky' | 'amber' | 'pink' | 'emerald';
};

const IMAGE_STYLE_PRESETS: readonly ImageStylePreset[] = [
  { id: '3d', label: 'سه‌بعدی', phrase: 'به سبک انیمیشن سه‌بعدی براق', tone: 'violet' },
  { id: 'watercolor', label: 'آبرنگی', phrase: 'با رنگ‌های آبرنگی لطیف', tone: 'sky' },
  { id: 'clay', label: 'خمیری', phrase: 'شبیه عروسک خمیری دست‌ساز', tone: 'amber' },
  { id: 'cartoon', label: 'کارتونی', phrase: 'به سبک کارتونی شاد و رنگی', tone: 'pink' },
  { id: 'pencil', label: 'مدادرنگی', phrase: 'مثل نقاشی مدادرنگی کتاب قصه', tone: 'emerald' }
];

const QUICK_EDIT_PRESETS: readonly { id: string; label: string; phrase: string }[] = [
  { id: 'night', label: 'شب پرستاره', phrase: 'پس‌زمینه رو شب پرستاره کن' },
  { id: 'vibrant', label: 'شادتر و رنگی‌تر', phrase: 'رنگ‌ها رو شادتر و زنده‌تر کن' },
  { id: 'snow', label: 'فضای برفی', phrase: 'همه‌جا رو برفی و زمستونی کن' },
  { id: 'watercolor-edit', label: 'سبک آبرنگی', phrase: 'تصویر رو شبیه نقاشی آبرنگی کن' }
];

const IMAGE_INSPIRATIONS: readonly {
  id: string;
  title: string;
  styleLabel: string;
  prompt: string;
  tone: ImageStylePreset['tone'];
  thumbnail: string;
}[] = [
  {
    id: 'fox-balloon',
    title: 'روباه و بالن شبانه',
    styleLabel: 'سه‌بعدی',
    tone: 'violet',
    thumbnail: inspFoxBalloon,
    prompt: 'یک روباه کوچولوی مهربان روی تپه سبز که به یک بالن بنفش درخشان در آسمان پرستاره نگاه می‌کند، به سبک انیمیشن سه‌بعدی براق'
  },
  {
    id: 'cat-space',
    title: 'گربه فضانورد روی ماه',
    styleLabel: 'سه‌بعدی',
    tone: 'sky',
    thumbnail: inspCatSpace,
    prompt: 'یک گربه بامزه با لباس فضانوردی روی سطح ماه، آسمان پرستاره بنفش و نور گرم، به سبک انیمیشن سه‌بعدی براق'
  },
  {
    id: 'treehouse',
    title: 'خانه درختی جادویی',
    styleLabel: 'آبرنگی',
    tone: 'emerald',
    thumbnail: inspTreehouse,
    prompt: 'یک خانه درختی دنج و روشن وسط جنگل جادویی با فانوس‌های طلایی و کرم‌های شب‌تاب، با رنگ‌های آبرنگی لطیف'
  },
  {
    id: 'candy-town',
    title: 'شهر آبنباتی رنگارنگ',
    styleLabel: 'خمیری',
    tone: 'amber',
    thumbnail: inspCandyTown,
    prompt: 'یک شهر خیالی ساخته شده از آبنبات و کیک زیر رنگین‌کمان، پر از نورهای شاد، شبیه عروسک خمیری دست‌ساز'
  }
];

function stripStylePhrase(text: string, phrase: string): string {
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return text
    .replace(new RegExp(`\\s*،?\\s*${escaped}\\s*،?\\s*`, 'g'), (match, offset, str) => {
      const atStart = offset === 0;
      const atEnd = offset + match.length >= str.length;
      return atStart || atEnd ? '' : '، ';
    })
    .replace(/^[،\s]+|[،\s]+$/g, '');
}

const makeIdea = () => makeRandomIdea(imageIdeaParts);
const RECENT_IMAGE_COUNT = 4;
const pendingText = ['دارم ایده‌ات رو آماده می‌کنم…', 'دارم تصویر رو می‌کشم…', 'تقریباً آماده است…'];
const requestKey = () => crypto.randomUUID?.() || `${Date.now()}-${Math.random()}`;
const MAX_REFERENCE_IMAGES = 4;
const MAX_REFERENCE_IMAGE_BYTES = 10 * 1024 * 1024;
const REFERENCE_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

type ReferenceImage = { id: string; file: File; previewUrl: string };

type StudioSessionState = {
  tab: 'create' | 'gallery';
  prompt: string;
  ratio: '1:1' | '9:16' | '16:9';
  editSourceId: string | null;
  referenceFileCount?: number;
  handoff?: ImageStudioHandoff;
};

const readStudioSession = (): StudioSessionState => {
  const fallback: StudioSessionState = { tab: 'create', prompt: '', ratio: '1:1', editSourceId: null };
  try {
    // Only the verified account's own studio state; the old shared key has no owner and is never shown.
    const key = currentImageStudioKey();
    if (!key) return fallback;
    const raw = sessionStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<StudioSessionState>;
    return {
      tab: parsed.tab === 'gallery' ? 'gallery' : 'create',
      prompt: typeof parsed.prompt === 'string' ? parsed.prompt.slice(0, 4000) : '',
      ratio: parsed.ratio === '9:16' || parsed.ratio === '16:9' ? parsed.ratio : '1:1',
      editSourceId: typeof parsed.editSourceId === 'string' ? parsed.editSourceId : null,
      referenceFileCount: Number.isInteger(parsed.referenceFileCount) && Number(parsed.referenceFileCount) >= 0 && Number(parsed.referenceFileCount) <= MAX_REFERENCE_IMAGES ? parsed.referenceFileCount : 0,
      handoff: normalizeImageStudioHandoff(parsed.handoff)
    };
  } catch {
    return fallback;
  }
};

function ProtectedImage({ src, alt, onFail }: { src: string; alt: string; onFail?: () => void }) {
  const [blobUrl, setBlobUrl] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true; let created = '';
    setFailed(false);
    fetchProtectedImageBlobUrl(src).then((url) => { created = url; if (active) setBlobUrl(url); else if (url.startsWith('blob:')) URL.revokeObjectURL(url); }).catch(() => { if (active) { setFailed(true); onFail?.(); } });
    return () => { active = false; if (created && created.startsWith('blob:')) URL.revokeObjectURL(created); };
  }, [src]);
  if (blobUrl) return <img src={blobUrl} alt={alt} loading="lazy" />;
  if (failed) return <span className="image-card-error" aria-label="بارگذاری تصویر انجام نشد"><Icon name="alert-triangle" size={22} /></span>;
  return <span className="shimmer" aria-label="در حال بارگذاری تصویر" />;
}

type SortOrder = 'newest' | 'oldest';

const completeCount = (list: GalleryImage[]) => list.filter((x) => x.status === 'COMPLETED').length;
const asGalleryImage = (job: ImageToImageJob): GalleryImage => ({
  id: job.id,
  taskId: job.id,
  originalPrompt: job.prompt,
  refinedPrompt: job.prompt,
  aspectRatio: job.aspectRatio,
  operation: 'edit',
  status: job.status === 'succeeded' ? 'COMPLETED' : job.status === 'failed' ? 'ERROR' : job.status === 'submitted' ? 'RUNNING' : 'QUEUE',
  imageUrl: job.result?.contentUrl || null,
  error: job.safeErrorMessage,
  createdAt: job.createdAt,
  updatedAt: job.updatedAt,
  source: 'image-to-image',
  inputCount: job.inputCount
});

export default function ImageStudio({
  onBack,
  backLabel = 'بازگشت به چت',
  walletBalance = null,
  onOpenWallet,
  onInsufficientBalance
}: {
  onBack: () => void;
  backLabel?: string;
  walletBalance?: string | null;
  onOpenWallet?: () => void;
  onInsufficientBalance?: (details: InsufficientBalanceDetails) => void;
}) {
  // The account this studio instance was opened for (the App also remounts the studio when the account changes).
  const ownerAtMountRef = useRef(getActiveStorageUser());
  const [savedSession] = useState(readStudioSession);
  const [handoff, setHandoff] = useState(savedSession.handoff);
  const [referencesLoading, setReferencesLoading] = useState(Boolean(savedSession.handoff?.referenceImageUrls.length));
  const [referenceRetry, setReferenceRetry] = useState(0);
  const [tab, setTab] = useState<'create' | 'gallery'>(savedSession.tab);
  const [items, setItems] = useState<GalleryImage[]>([]);
  const [prompt, setPrompt] = useState(savedSession.prompt);
  const [ratio, setRatio] = useState<'1:1' | '9:16' | '16:9'>(savedSession.ratio);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [nextCursor, setNextCursor] = useState<number | null>(null);
  const [selected, setSelected] = useState<GalleryImage | null>(null);
  const [progressItemKey, setProgressItemKey] = useState<{ id: string; source?: GalleryImage['source'] } | null>(null);
  const [editSource, setEditSource] = useState<GalleryImage | null>(null);
  const [editSourceLoading, setEditSourceLoading] = useState(Boolean(savedSession.editSourceId));
  const [editSourceRestoreFailed, setEditSourceRestoreFailed] = useState(false);
  const [error, setError] = useState('');
  const [galleryError, setGalleryError] = useState('');
  const [imagePriceNoa, setImagePriceNoa] = useState('');
  const [imageToImagePriceNoa, setImageToImagePriceNoa] = useState('');
  const [referenceImages, setReferenceImages] = useState<ReferenceImage[]>([]);
  const [requiredReferenceCount, setRequiredReferenceCount] = useState(savedSession.referenceFileCount || 0);
  const [sortOrder, setSortOrder] = useState<SortOrder>('newest');
  const [ideaPickerOpen, setIdeaPickerOpen] = useState(false);
  const [dragOverComposer, setDragOverComposer] = useState(false);
  const [placeholderIdea] = useState(makeIdea);
  const [brokenRecentIds, setBrokenRecentIds] = useState<string[]>([]);
  const [pendingOperations, setPendingOperations] = useState<PendingImageStudioOperation[]>(() => {
    try { return readPendingImageStudioOperations(); } catch { return []; }
  });
  const [currentOperationFingerprint, setCurrentOperationFingerprint] = useState('');
  const inFlight = useRef(false);
  const composerRef = useRef<HTMLDivElement | null>(null);
  const promptInputRef = useRef<HTMLTextAreaElement | null>(null);
  const referenceInputRef = useRef<HTMLInputElement | null>(null);
  const referenceUrlsRef = useRef<string[]>([]);
  const editSourceToRestoreRef = useRef(savedSession.editSourceId);

  const pendingCurrentOperation = pendingOperations.some((operation) => operation.fingerprint === currentOperationFingerprint);
  const missingReferenceFiles = requiredReferenceCount > referenceImages.length;
  useEffect(() => {
    let active = true;
    setCurrentOperationFingerprint('');
    void fingerprintImageStudioOperation({
      prompt, aspectRatio: ratio,
      operation: referenceImages.length ? 'image-to-image' : editSource ? 'edit' : 'generate',
      sourceImageId: editSource?.id, conversationId: handoff?.sourceConversationId,
      files: referenceImages.map((image) => image.file)
    }).then((fingerprint) => { if (active) setCurrentOperationFingerprint(fingerprint); }).catch(() => {});
    return () => { active = false; };
  }, [prompt, ratio, editSource?.id, handoff?.sourceConversationId, referenceImages]);

  useEffect(() => {
    if (editSourceToRestoreRef.current && !editSource) return;
    // Written only for the account this studio was opened for, and only while it is still the active one.
    const key = currentImageStudioKey();
    if (!key || getActiveStorageUser() !== ownerAtMountRef.current) return;
    try {
      sessionStorage.setItem(
        key,
        JSON.stringify({ tab, prompt, ratio, editSourceId: editSource?.id || null, referenceFileCount: Math.max(referenceImages.length, requiredReferenceCount), handoff } satisfies StudioSessionState)
      );
    } catch { /* best-effort */ }
  }, [tab, prompt, ratio, editSource?.id, handoff, referenceImages.length, requiredReferenceCount]);

  useEffect(() => {
    if (!savedSession.handoff?.referenceImageUrls.length) return;
    let active = true;
    setReferencesLoading(true);
    void Promise.all(savedSession.handoff.referenceImageUrls.map(async (url) => {
      const blobUrl = await fetchProtectedImageBlobUrl(url);
      try {
        const blob = await (await fetch(blobUrl)).blob();
        if (!REFERENCE_IMAGE_TYPES.has(blob.type) || blob.size > MAX_REFERENCE_IMAGE_BYTES) throw new Error('INVALID_REFERENCE');
        return new File([blob], `chat-reference-${requestKey()}.${blob.type === 'image/png' ? 'png' : blob.type === 'image/webp' ? 'webp' : 'jpg'}`, { type: blob.type });
      } finally { URL.revokeObjectURL(blobUrl); }
    })).then((files) => {
      if (!active) return;
      const references = files.map((file) => ({ id: requestKey(), file, previewUrl: URL.createObjectURL(file) }));
      referenceUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
      referenceUrlsRef.current = references.map((item) => item.previewUrl);
      setReferenceImages(references);
      setError('');
    }).catch(() => {
      if (active) setError('تصویر مرجع از گفتگو بارگذاری نشد. دوباره تلاش کن یا تصویر را خودت انتخاب کن.');
    }).finally(() => { if (active) setReferencesLoading(false); });
    return () => { active = false; };
  }, [savedSession.handoff, referenceRetry]);

  useEffect(() => {
    if (savedSession.handoff) promptInputRef.current?.focus();
  }, [savedSession.handoff]);

  useEffect(() => {
    const input = promptInputRef.current;
    if (!input) return;
    const minHeight = window.innerWidth <= 700 ? 78 : 96;
    input.style.height = 'auto';
    input.style.height = `${Math.min(Math.max(input.scrollHeight, minHeight), 240)}px`;
  }, [prompt]);

  useEffect(() => () => {
    referenceUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
  }, []);

  const load = async (cursor = 0) => {
    try {
      const [data, imageToImageJobs] = await Promise.all([
        listGalleryImages(cursor),
        cursor ? Promise.resolve([]) : listImageToImageJobs().catch(() => [])
      ]);
      const generated = data.items.map((item) => ({ ...item, source: 'image-generation' as const }));
      const nextItems = cursor ? generated : [...generated, ...imageToImageJobs.map(asGalleryImage)];
      setItems((old) => cursor
        ? [...old, ...nextItems.filter((item) => !old.some((current) => current.id === item.id && current.source === item.source))]
        : nextItems);
      setNextCursor(data.nextCursor);
      setGalleryError('');
    } catch (e) { setGalleryError(e instanceof Error ? e.message : 'دریافت تصاویر انجام نشد.'); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, []);
  useEffect(() => {
    let active = true;
    void fetchNoaPublicConfig()
      .then((config) => {
        if (!active) return;
        const price = config.pricingConfigs.find((item) => item.actionKey === 'image_generation' && item.isActive);
        const imageToImagePrice = config.pricingConfigs.find((item) => item.actionKey === 'image_to_image' && item.isActive);
        setImagePriceNoa(price?.unitPrice || '');
        setImageToImagePriceNoa(imageToImagePrice?.unitPrice || '');
      })
      .catch(() => {
        if (active) { setImagePriceNoa(''); setImageToImagePriceNoa(''); }
      });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    const editSourceId = editSourceToRestoreRef.current;
    if (!editSourceId) return;
    const matchingItem = items.find((item) => item.id === editSourceId && item.status === 'COMPLETED');
    if (matchingItem) {
      setEditSource(matchingItem);
      editSourceToRestoreRef.current = null;
      setEditSourceLoading(false);
      setEditSourceRestoreFailed(false);
    } else if (!loading) {
      setEditSourceLoading(false);
      setEditSourceRestoreFailed(true);
      setError('تصویر مبدا ویرایش پیدا نشد. یک تصویر مرجع انتخاب کن یا درخواست تازه‌ای شروع کن.');
    }
  }, [items, loading]);
  const generationPendingIds = useMemo(() => items.filter((x) => x.source !== 'image-to-image' && ['QUEUE', 'WAITING', 'RUNNING'].includes(x.status)).map((x) => x.id), [items]);
  const imageToImagePendingIds = useMemo(() => items.filter((x) => x.source === 'image-to-image' && ['QUEUE', 'WAITING', 'RUNNING'].includes(x.status)).map((x) => x.id), [items]);
  const progressItem = useMemo(() => progressItemKey ? items.find((item) => item.id === progressItemKey.id && item.source === progressItemKey.source) || null : null, [items, progressItemKey]);
  useEffect(() => {
    if (!generationPendingIds.length && !imageToImagePendingIds.length) return;
    let stopped = false; let delay = 1800;
    const poll = async () => {
      let hasPending = false;
      for (const id of generationPendingIds) {
        try {
          const result = await getImageGenerationStatus(id);
          if (['QUEUE', 'WAITING', 'RUNNING'].includes(result.status)) hasPending = true;
          if (!stopped) setItems((old) => old.map((x) => x.id === id ? { ...x, ...result, updatedAt: new Date().toISOString() } : x));
          if (['COMPLETED', 'ERROR'].includes(result.status)) window.dispatchEvent(new Event('noa:wallet-changed'));
        } catch { hasPending = true; }
      }
      for (const id of imageToImagePendingIds) {
        try {
          const job = asGalleryImage(await getImageToImageJob(id));
          if (['QUEUE', 'WAITING', 'RUNNING'].includes(job.status)) hasPending = true;
          if (!stopped) setItems((old) => old.map((item) => item.id === id && item.source === 'image-to-image' ? job : item));
          if (['COMPLETED', 'ERROR'].includes(job.status)) window.dispatchEvent(new Event('noa:wallet-changed'));
        } catch { hasPending = true; }
      }
      if (!stopped && hasPending) { delay = Math.min(8000, Math.round(delay * 1.35)); window.setTimeout(poll, delay); }
    };
    const timer = window.setTimeout(poll, delay);
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [generationPendingIds.join(','), imageToImagePendingIds.join(',')]);
  useEffect(() => {
    if (!selected) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    document.body.classList.add('studio-viewer-open');
    return () => {
      document.body.style.overflow = previousOverflow;
      document.body.classList.remove('studio-viewer-open');
    };
  }, [selected]);
  const submit = async (event: FormEvent) => {
    event.preventDefault(); const value = prompt.trim();
    if (missingReferenceFiles) {
      setError('برای پیگیری درخواست قبلی، تصاویر مرجع را دوباره انتخاب کن.');
      return;
    }
    if (editSourceLoading || editSourceRestoreFailed) {
      setError(editSourceLoading ? 'تصویر مبدا ویرایش هنوز در حال بارگذاری است.' : 'پیش از ویرایش، تصویر مرجع را دوباره انتخاب کن.');
      return;
    }
    if (referencesLoading || (handoff && (handoff.mode === 'edit' || handoff.referenceImageUrls.length > 0) && !referenceImages.length)) {
      setError('پیش از ساخت، تصویر مرجع را انتخاب کن.');
      return;
    }
    if (!hasEnoughPrompt || inFlight.current) {
      if (!hasEnoughPrompt) {
        setError(styleOnlyPrompt ? 'حالا موضوع تصویرت رو هم بنویس تا با این سبک بسازیم.' : 'توضیحت را کمی کامل‌تر بنویس.');
      }
      return;
    }
    inFlight.current = true; setBusy(true); setError('');
    try {
      const operation = await prepareImageStudioOperation({
        prompt: value, aspectRatio: ratio,
        operation: referenceImages.length ? 'image-to-image' : editSource ? 'edit' : 'generate',
        sourceImageId: editSource?.id, conversationId: handoff?.sourceConversationId,
        files: referenceImages.map((image) => image.file)
      });
      const key = operation.key;
      setCurrentOperationFingerprint(operation.fingerprint);
      setPendingOperations(readPendingImageStudioOperations());
      const submitted = referenceImages.length > 0
        ? asGalleryImage(await startImageToImage({ prompt: value, aspectRatio: ratio, files: referenceImages.map((item) => item.file), idempotencyKey: key }))
        : null;
      const accepted = submitted ? { taskId: submitted.id, status: submitted.status, imageUrl: submitted.imageUrl, error: submitted.error } : editSource ? await startImageEdit(editSource.id, value, ratio, key) : await startImageGeneration(value, { aspectRatio: ratio, idempotencyKey: key, conversationId: handoff?.sourceConversationId });
      const { taskId } = accepted;
      if (!taskId || typeof taskId !== 'string') throw new Error('شناسهٔ درخواست دریافت نشد. با همان درخواست دوباره بررسی کن.');
      try {
        acknowledgeImageStudioOperation(key);
        setPendingOperations(readPendingImageStudioOperations());
      } catch {
        // Keep the durable key if confirmation cannot be saved; replaying it is safe.
        setError('درخواست ثبت شد، اما تأیید آن در مرورگر ذخیره نشد. وضعیت را در تصاویر من بررسی کن.');
      }
      window.dispatchEvent(new Event('noa:wallet-changed'));
      const optimistic: GalleryImage = submitted || { id: taskId, taskId, originalPrompt: value, refinedPrompt: value, aspectRatio: ratio, operation: editSource ? 'edit' : 'generate', parentImageId: editSource?.id, status: accepted.status || 'QUEUE', imageUrl: accepted.imageUrl, error: accepted.error, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), source: 'image-generation' };
      setItems((old) => [optimistic, ...old.filter((item) => item.id !== taskId || item.source !== optimistic.source)]);
      setProgressItemKey({ id: optimistic.id, source: optimistic.source });
      referenceUrlsRef.current.forEach((url) => URL.revokeObjectURL(url)); referenceUrlsRef.current = [];
      setReferenceImages([]); setRequiredReferenceCount(0); setTab('gallery'); setEditSource(null);
      setHandoff(undefined);
      if (optimistic.status === 'COMPLETED') void load();
    } catch (e) {
      if (isInsufficientBalanceError(e) && onInsufficientBalance) {
        onInsufficientBalance(getInsufficientBalanceDetails(e));
        return;
      }
      setError(e instanceof Error ? e.message : 'درخواست انجام نشد.');
    }
    finally { inFlight.current = false; setBusy(false); }
  };
  const reuse = (item: GalleryImage, edit = false) => {
    const failedEdit = item.status === 'ERROR' && item.operation === 'edit';
    editSourceToRestoreRef.current = null;
    setEditSourceLoading(false);
    setEditSourceRestoreFailed(false);
    referenceUrlsRef.current.forEach((url) => URL.revokeObjectURL(url)); referenceUrlsRef.current = [];
    setReferenceImages([]); setRequiredReferenceCount(0);
    setPrompt(edit && !failedEdit ? '' : getUserFacingPrompt(item.originalPrompt));
    setRatio(item.aspectRatio === '9:16' || item.aspectRatio === '16:9' ? item.aspectRatio : '1:1');
    // A failed edit's output is not a valid source for another paid edit.
    setEditSource(edit && !failedEdit ? item : null);
    setHandoff(failedEdit ? {
      version: 1, prompt: getUserFacingPrompt(item.originalPrompt), mode: 'edit', referenceImageUrls: [], technical: false,
      sourceConversationId: item.conversationId || '', sourceMessageId: ''
    } : undefined);
    setSelected(null);
    setError(failedEdit ? 'برای درخواست تازهٔ ویرایش، تصویر مرجع را دوباره انتخاب کن.' : '');
    setTab('create');
  };
  const remove = async (item: GalleryImage) => { if (item.source === 'image-to-image') return; if (!confirm('این تصویر از گالری حذف شود؟')) return; try { await deleteGalleryImage(item.id); setItems((old) => old.filter((x) => x.id !== item.id)); setSelected(null); } catch (e) { setError(e instanceof Error ? e.message : 'حذف انجام نشد.'); } };
  const download = async (item: GalleryImage) => {
    if (!item.imageUrl) return;
    try {
      const url = await fetchProtectedImageBlobUrl(item.imageUrl);
      const a = document.createElement('a'); a.href = url; a.download = `danoa-${item.id}.jpg`; a.click();
      if (url.startsWith('blob:')) setTimeout(() => URL.revokeObjectURL(url), 0);
    } catch { setError('دانلود تصویر انجام نشد. دوباره امتحان کن.'); }
  };

  const sortedItems = useMemo(() => {
    const list = [...items];
    list.sort((a, b) => {
      const da = new Date(a.createdAt).getTime();
      const db = new Date(b.createdAt).getTime();
      return sortOrder === 'newest' ? db - da : da - db;
    });
    return list;
  }, [items, sortOrder]);

  const addReferenceFiles = (files: FileList | File[]) => {
    const incoming = Array.from(files);
    const available = MAX_REFERENCE_IMAGES - referenceImages.length;
    if (!available) { setError('حداکثر ۴ تصویر مرجع می‌توانی اضافه کنی.'); return; }
    if (incoming.some((file) => !REFERENCE_IMAGE_TYPES.has(file.type) || file.size > MAX_REFERENCE_IMAGE_BYTES)) {
      setError('فقط JPEG، PNG یا WebP با حجم حداکثر ۱۰ مگابایت قابل انتخاب است.'); return;
    }
    const accepted = incoming.slice(0, available).map((file) => ({ id: requestKey(), file, previewUrl: URL.createObjectURL(file) }));
    if (editSourceLoading || editSourceRestoreFailed || editSource) {
      setHandoff({ version: 1, prompt, mode: 'edit', referenceImageUrls: [], technical: false, sourceConversationId: '', sourceMessageId: '' });
    }
    editSourceToRestoreRef.current = null;
    setEditSourceLoading(false);
    setEditSourceRestoreFailed(false);
    setEditSource(null);
    referenceUrlsRef.current.push(...accepted.map((item) => item.previewUrl));
    setReferenceImages((current) => [...current, ...accepted]); setError('');
    setRequiredReferenceCount(Math.max(requiredReferenceCount, referenceImages.length + accepted.length));
  };
  const removeReferenceImage = (id: string) => {
    setRequiredReferenceCount(Math.max(0, referenceImages.length - 1));
    setReferenceImages((current) => {
      const item = current.find((reference) => reference.id === id);
      if (item) { URL.revokeObjectURL(item.previewUrl); referenceUrlsRef.current = referenceUrlsRef.current.filter((url) => url !== item.previewUrl); }
      return current.filter((reference) => reference.id !== id);
    });
  };
  const startFreshRequest = () => {
    editSourceToRestoreRef.current = null; setEditSourceLoading(false); setEditSourceRestoreFailed(false);
    referenceUrlsRef.current.forEach((url) => URL.revokeObjectURL(url)); referenceUrlsRef.current = [];
    setReferenceImages([]); setRequiredReferenceCount(0);
    setEditSource(null); setHandoff(undefined); setPrompt(''); setError('');
  };
  const imageToImageActive = referenceImages.length > 0;
  const editing = imageToImageActive || Boolean(editSource);
  const activePriceNoa = imageToImageActive ? imageToImagePriceNoa : imagePriceNoa;
  const promptLimit = imageToImageActive || editSource ? 3000 : handoff ? 4000 : 700;
  const activeStyleId = !editing ? IMAGE_STYLE_PRESETS.find((item) => prompt.includes(item.phrase))?.id || null : null;
  const promptWithoutStyles = useMemo(
    () => IMAGE_STYLE_PRESETS.reduce((acc, item) => stripStylePhrase(acc, item.phrase), prompt).trim(),
    [prompt]
  );
  const hasEnoughPrompt = editing ? prompt.trim().length >= 8 : promptWithoutStyles.length >= 8;
  const styleOnlyPrompt = !editing && Boolean(activeStyleId) && promptWithoutStyles.length === 0;
  const promptTooShort = !styleOnlyPrompt && prompt.trim().length > 0 && !hasEnoughPrompt;
  const showCounter = prompt.length >= promptLimit * 0.8;
  const needsReference = Boolean(handoff && (handoff.mode === 'edit' || handoff.referenceImageUrls.length > 0) && !referenceImages.length);
  const submitDisabled = busy || referencesLoading || missingReferenceFiles || editSourceLoading || editSourceRestoreFailed || !hasEnoughPrompt || needsReference;
  const finishedCount = completeCount(items);
  const recentImages = useMemo(() => items
    .filter((item) => item.status === 'COMPLETED' && item.imageUrl && !brokenRecentIds.includes(item.id))
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, RECENT_IMAGE_COUNT), [items, brokenRecentIds]);
  const useIdea = (idea: string) => {
    setPrompt(idea.slice(0, promptLimit)); setError(''); setIdeaPickerOpen(false);
    composerRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
  };
  const applyStylePreset = (preset: ImageStylePreset) => {
    const isActive = prompt.includes(preset.phrase);
    let next: string;
    if (isActive) {
      next = stripStylePhrase(prompt, preset.phrase);
    } else {
      const cleaned = IMAGE_STYLE_PRESETS.reduce((acc, item) => stripStylePhrase(acc, item.phrase), prompt);
      next = cleaned ? `${cleaned}، ${preset.phrase}` : preset.phrase;
    }
    setPrompt(next.slice(0, promptLimit));
    setError('');
  };
  const applyEditPreset = (phrase: string) => {
    const isActive = prompt.includes(phrase);
    const next = isActive
      ? stripStylePhrase(prompt, phrase)
      : prompt.trim()
        ? `${prompt.trim()}، ${phrase}`
        : phrase;
    setPrompt(next.slice(0, promptLimit));
    setError('');
  };
  const submitLabel = busy ? 'در حال ارسال…' : pendingCurrentOperation ? 'بررسی و ادامهٔ همین درخواست' : editing ? 'ویرایش با تصویر' : 'ساخت تصویر';

  const selectTab = (next: 'create' | 'gallery') => { setTab(next); window.requestAnimationFrame(() => document.getElementById(`image-studio-tab-${next}`)?.focus()); };
  const handleTabKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    selectTab(event.key === 'Home' ? 'create' : event.key === 'End' ? 'gallery' : tab === 'create' ? 'gallery' : 'create');
  };

  const notice = ({ label, tone = 'info', icon = 'alert-triangle', title, text, action, role }: {
    label: string; tone?: 'info' | 'warning'; icon?: 'alert-triangle' | 'chat-bubble';
    title: string; text?: ReactNode; action?: ReactNode; role?: 'status';
  }) => <section className={`image-studio__notice image-studio__notice--${tone}`} aria-label={label} role={role}>
    <span className="image-studio__notice-icon" aria-hidden="true"><Icon name={icon} size={18} /></span>
    <div className="image-studio__notice-copy"><strong>{title}</strong>{text}{action}</div>
  </section>;

  const createPanel = <div className="image-studio__create-wrap"><form className="image-studio__create" onSubmit={submit}>
    <div className="image-studio__hero">
      <span className="image-studio__hero-mark" aria-hidden="true">
        <img src={PUBLIC_ASSETS.danoaMark} width={40} height={40} alt="" />
      </span>
      <h1>
        {editing ? (
          <>چه <span className="image-studio__hero-accent">تغییری</span> بدیم؟</>
        ) : (
          <>چه تصویری <span className="image-studio__hero-accent">بسازیم</span>؟</>
        )}
      </h1>
      <p>{editing ? 'بنویس چی رو توی تصویر عوض کنیم.' : 'ایده‌ات رو بنویس، تصویرش رو ببین.'}</p>
    </div>

    {missingReferenceFiles && !referencesLoading && notice({
      label: 'بازیابی تصاویر مرجع', tone: 'warning', title: 'تصاویر مرجع را دوباره انتخاب کن',
      text: <p>همون عکس‌های قبلی رو به همون ترتیب دوباره اضافه کن تا درخواست قبلی ادامه پیدا کنه.</p>,
      action: <button type="button" className="image-studio__notice-action" onClick={startFreshRequest}>شروع درخواست تازه</button>
    })}
    {editSourceLoading && <p className="image-studio__status" role="status"><Icon name="spinner" size={16} className="image-studio__spin" aria-hidden="true" />در حال بازیابی تصویر مبدا ویرایش…</p>}
    {editSourceRestoreFailed && notice({
      label: 'تصویر مبدا در دسترس نیست', tone: 'warning', title: 'تصویر مبدا ویرایش در دسترس نیست',
      text: <p>برای ادامه، عکسی که می‌خوای ویرایش کنی رو دوباره اضافه کن.</p>,
      action: <button type="button" className="image-studio__notice-action" onClick={startFreshRequest}>شروع درخواست تازه</button>
    })}
    {pendingOperations.length > 0 && notice({
      label: 'پیگیری درخواست قبلی', tone: 'warning', role: 'status', title: 'نتیجه‌ی درخواست قبلی هنوز معلوم نیست',
      text: <p>{pendingCurrentOperation ? 'با زدن دکمه‌ی پایین، همون درخواست قبلی بررسی می‌شه و دوباره هزینه نمی‌گیره.' : 'اگه متن یا عکس‌ها رو عوض کنی، یه درخواست تازه ساخته می‌شه.'}</p>,
      action: <button type="button" className="image-studio__notice-action" onClick={() => { setTab('gallery'); void load(); }}>دیدن تصاویر من</button>
    })}
    {handoff && notice({
      label: 'درخواست منتقل‌شده از گفتگو', icon: 'chat-bubble',
      title: handoff.manual ? 'درخواست تصویرت را کامل بنویس' : 'ادامه‌ی ایده‌ات از گفتگو',
      text: <>
        <p>{handoff.manual ? 'متن کامل تصویری که می‌خوای رو اینجا بنویس.' : 'متن از گفتگو اومده؛ اگه خواستی عوضش کن و «ساخت تصویر» رو بزن.'}</p>
        {handoff.technical && <p>این یه طرح مفهومیه؛ اتصال‌های مدار بررسی نشده‌اند.</p>}
        {referencesLoading && <p role="status">در حال دریافت تصویر مرجع…</p>}
      </>,
      action: !referencesLoading && handoff.referenceImageUrls.length > 0 && referenceImages.length === 0
        ? <button type="button" className="image-studio__notice-action" onClick={() => setReferenceRetry((value) => value + 1)}>تلاش دوباره برای دریافت مرجع</button>
        : undefined
    })}
    {editSource && <section className="image-studio__notice image-studio__edit-source" aria-label="تصویر مبدا ویرایش">
      <span className="image-studio__edit-thumb">{editSource.imageUrl && <ProtectedImage src={editSource.imageUrl} alt="تصویر مبدا ویرایش" />}</span>
      <div className="image-studio__notice-copy"><strong>داری این تصویر رو ویرایش می‌کنی</strong><p>یه نسخه‌ی تازه ساخته می‌شه و عکس اصلی توی گالری می‌مونه.</p></div>
      <button type="button" className="image-studio__notice-action" onClick={() => { setEditSource(null); setPrompt(''); setTab('gallery'); }}>تغییر تصویر</button>
    </section>}

    <input ref={referenceInputRef} className="image-studio__file-input" type="file" accept="image/jpeg,image/png,image/webp" multiple tabIndex={-1} aria-hidden="true" onChange={(event) => { if (event.target.files) addReferenceFiles(event.target.files); event.currentTarget.value = ''; }} />

    <div
      ref={composerRef}
      className="image-studio__composer"
      data-drag-over={dragOverComposer || undefined}
      onDragOver={(event) => {
        if (busy) return;
        if (Array.from(event.dataTransfer.types).includes('Files')) {
          event.preventDefault();
          setDragOverComposer(true);
        }
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setDragOverComposer(false);
        }
      }}
      onDrop={(event) => {
        event.preventDefault();
        setDragOverComposer(false);
        if (!busy && event.dataTransfer.files?.length) {
          addReferenceFiles(event.dataTransfer.files);
        }
      }}
    >
      {dragOverComposer ? (
        <div className="image-studio__drop-overlay" aria-hidden="true">
          <Icon name="attach-image" size={20} />
          <span>عکس رو اینجا رها کن</span>
        </div>
      ) : null}
      {referenceImages.length > 0 && <div className="image-studio__refs" role="group" aria-label="تصاویر مرجع">
        {referenceImages.map((item, index) => <figure key={item.id} className="image-studio__ref">
          <img src={item.previewUrl} alt={index === 0 ? 'تصویر اصلی' : `تصویر مرجع ${index + 1}`} />
          {index === 0 && <figcaption>اصلی</figcaption>}
          <button type="button" onClick={() => removeReferenceImage(item.id)} aria-label={`حذف تصویر ${index + 1}`} disabled={busy}><Icon name="x-close" size={14} aria-hidden="true" /></button>
        </figure>)}
      </div>}
      <div className="image-studio__prompt-wrap">
        <label htmlFor="studio-prompt" className="image-studio__sr-only">{editing ? 'چه تغییری می‌خواهی؟' : 'چی توی ذهنت داری؟'}</label>
        <textarea ref={promptInputRef} id="studio-prompt" value={prompt} onChange={(e) => { setPrompt(e.target.value.slice(0, promptLimit)); setError(''); }} placeholder={editing ? 'مثلاً: آسمون رو صورتی کن و چند تا ستاره اضافه کن' : `مثلاً: ${placeholderIdea}`} rows={3} disabled={busy} maxLength={promptLimit} />
        {prompt.length > 0 && !busy ? (
          <button type="button" className="image-studio__clear" onClick={() => { setPrompt(''); setError(''); }} aria-label="پاک کردن متن" title="پاک کردن متن">
            <Icon name="x-close" size={14} aria-hidden="true" />
          </button>
        ) : null}
      </div>
      <div className="image-studio__styles" role="group" aria-label={editing ? 'تغییرات سریع' : 'سبک تصویر'}>
        <span className="image-studio__styles-label" aria-hidden="true">{editing ? 'تغییر:' : 'سبک:'}</span>
        <div className="image-studio__styles-track">
          {editing
            ? QUICK_EDIT_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className="image-studio__style-chip"
                aria-pressed={prompt.includes(preset.phrase)}
                disabled={busy}
                onClick={() => applyEditPreset(preset.phrase)}
              >
                {preset.label}
              </button>
            ))
            : IMAGE_STYLE_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className={`image-studio__style-chip image-studio__style-chip--${preset.tone}`}
                aria-pressed={activeStyleId === preset.id}
                disabled={busy}
                onClick={() => applyStylePreset(preset)}
              >
                <i className="image-studio__style-dot" aria-hidden="true" />
                {preset.label}
              </button>
            ))}
        </div>
      </div>
      <div className="image-studio__composer-bar">
        <div className="image-studio__tools">
          <button type="button" className="image-studio__attach" onClick={() => referenceInputRef.current?.click()} disabled={busy || referenceImages.length >= MAX_REFERENCE_IMAGES} aria-label="افزودن تصویر مرجع" title="افزودن یا رها کردن عکس (حداکثر ۴ تا)">
            <Icon name="attach-image" size={17} aria-hidden="true" />
            <span className="image-studio__attach-text" aria-hidden="true"><span className="image-studio__attach-long">افزودن </span>عکس</span>
            {referenceImages.length > 0 ? <small className="image-studio__attach-count" aria-hidden="true">{referenceImages.length.toLocaleString('fa-IR')}/{MAX_REFERENCE_IMAGES.toLocaleString('fa-IR')}</small> : null}
          </button>
          <button type="button" className="image-studio__idea-btn" onClick={() => setIdeaPickerOpen(true)} disabled={busy} aria-haspopup="dialog" aria-label="ایده بده" title="ایده‌ساز">
            <Icon name="lightbulb" size={17} aria-hidden="true" />
            <span className="image-studio__idea-label" aria-hidden="true">ایده‌ساز</span>
          </button>
          <div className="image-studio__ratios" role="group" aria-label="قاب تصویر">
            {ratios.map((option) => <button type="button" key={option.value} aria-pressed={ratio === option.value} title={`${option.label} · ${option.description}`} onClick={() => setRatio(option.value)} disabled={busy}>
              <i className={`image-studio__ratio-shape image-studio__ratio-shape--${option.value.replace(':', '-')}`} aria-hidden="true" />
              <span className="image-studio__ratio-label">{option.label}</span>
            </button>)}
          </div>
        </div>
        {showCounter && <small className="image-studio__counter" aria-live="polite">{prompt.length.toLocaleString('fa-IR')}/{promptLimit.toLocaleString('fa-IR')}</small>}
        <button type="submit" className="image-studio__submit" disabled={submitDisabled} aria-describedby={activePriceNoa ? 'image-studio-price' : undefined}>
          <span className="image-studio__submit-main">
            <Icon name={busy ? 'spinner' : 'sparkle'} size={18} className={busy ? 'image-studio__spin' : undefined} aria-hidden="true" />
            <span>{submitLabel}</span>
          </span>
          {activePriceNoa && !busy ? <small className="image-studio__submit-price" aria-hidden="true">{formatDecimalFa(activePriceNoa)} نوآ</small> : null}
        </button>
        {activePriceNoa ? <span id="image-studio-price" className="image-studio__sr-only">هزینه {formatDecimalFa(activePriceNoa)} نوآ</span> : null}
      </div>
    </div>
    {styleOnlyPrompt ? <p className="image-studio__hint">حالا موضوع تصویرت رو هم بنویس تا با این سبک بسازیم.</p>
      : promptTooShort ? <p className="image-studio__hint">یه کم بیشتر توضیح بده تا تصویر بهتری بسازیم.</p>
      : referenceImages.length > 1 ? <p className="image-studio__hint">عکس اول اصلیه؛ بقیه فقط برای الهام گرفتن‌اند.</p> : null}

  </form>
    {recentImages.length > 0 && <section className="image-studio__recent" aria-label="آخرین تصویرهات">
      <div className="image-studio__recent-head">
        <h2 className="image-studio__section-title">آخرین تصویرهات</h2>
        <button type="button" className="image-studio__link" onClick={() => setTab('gallery')}>همه‌ی تصاویر<Icon name="chevron-left" size={16} aria-hidden="true" /></button>
      </div>
      <div className="image-studio__recent-grid">
        {recentImages.map((item) => <button type="button" key={`${item.source || 'image-generation'}:${item.id}`} className="image-studio__recent-item" onClick={() => setSelected(item)} aria-label="مشاهده تصویر">
          <ProtectedImage src={item.imageUrl!} alt={getUserFacingPrompt(item.originalPrompt) || 'تصویر ساخته‌شده'} onFail={() => setBrokenRecentIds((ids) => ids.includes(item.id) ? ids : [...ids, item.id])} />
        </button>)}
      </div>
    </section>}
    {!editing ? (
      <section className="image-studio__inspirations" aria-labelledby="image-studio-inspirations-title">
        <h2 id="image-studio-inspirations-title" className="image-studio__section-title">
          <Icon name="sparkles" size={15} aria-hidden="true" />
          <span>از این ایده‌ها الهام بگیر</span>
        </h2>
        <ul className="image-studio__inspirations-list">
          {IMAGE_INSPIRATIONS.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                className={`image-studio__inspiration-card image-studio__inspiration-card--${item.tone}`}
                disabled={busy}
                onClick={() => useIdea(item.prompt)}
              >
                <img className="image-studio__inspiration-img" src={item.thumbnail} alt="" loading="lazy" decoding="async" />
                <span className="image-studio__inspiration-tag">{item.styleLabel}</span>
                <span className="image-studio__inspiration-footer">
                  <strong>{item.title}</strong>
                  <span className="image-studio__inspiration-cue" aria-hidden="true"><Icon name="plus" size={14} /></span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    ) : null}
  </div>;

  const galleryCard = (item: GalleryImage, index: number) => {
    const key = `${item.source || 'image-generation'}:${item.id}`;
    const style = { aspectRatio: item.aspectRatio.replace(':', '/') };
    const alt = getUserFacingPrompt(item.originalPrompt) || 'تصویر ساخته‌شده';
    if (item.status === 'COMPLETED' && item.imageUrl) {
      return <article className="image-card completed" style={style} key={key}>
        <button type="button" className="image-card__open" onClick={() => setSelected(item)} aria-label="مشاهده تصویر"><ProtectedImage src={item.imageUrl} alt={alt} /></button>
        <div className="image-card__actions">
          <button type="button" onClick={() => void download(item)} aria-label="دانلود تصویر" title="دانلود"><Icon name="download" size={18} aria-hidden="true" /></button>
          {item.source !== 'image-to-image' && <>
            <button type="button" onClick={() => reuse(item, true)} aria-label="ویرایش تصویر" title="ویرایش"><Icon name="edit" size={18} aria-hidden="true" /></button>
            <button type="button" onClick={() => reuse(item)} aria-label="ساخت مشابه" title="ساخت مشابه"><Icon name="sparkles" size={18} aria-hidden="true" /></button>
            <button type="button" className="image-card__delete" onClick={() => void remove(item)} aria-label="حذف تصویر" title="حذف"><Icon name="delete" size={18} aria-hidden="true" /></button>
          </>}
        </div>
      </article>;
    }
    if (item.status === 'ERROR') {
      return <button type="button" className="image-card error" style={style} key={key} onClick={() => reuse(item, item.operation === 'edit')}>
        <span className="image-card__state-icon" aria-hidden="true"><Icon name="alert-triangle" size={20} /></span>
        <strong>ساخت تصویر ناموفق بود</strong><span>آماده‌سازی درخواست تازه</span>
      </button>;
    }
    return <button type="button" className={`image-card ${item.status.toLowerCase()}`} style={style} key={key} onClick={() => setProgressItemKey({ id: item.id, source: item.source })}>
      <span className="shimmer" aria-hidden="true" />
      <span className="image-card__state-icon" aria-hidden="true"><Icon name="spinner" size={20} className="image-studio__spin" /></span>
      <strong>{pendingText[index % pendingText.length]}</strong><span>دیدن وضعیت</span>
    </button>;
  };

  const galleryPanel = <section className="image-studio__gallery">
    <div className="image-studio__gallery-head">
      <h1>تصاویر من{finishedCount > 0 && <span className="image-studio__count">{finishedCount.toLocaleString('fa-IR')} تصویر</span>}</h1>
      {items.length > 1 && <div className="image-studio__sort" role="group" aria-label="مرتب‌سازی">
        <button type="button" aria-pressed={sortOrder === 'newest'} onClick={() => setSortOrder('newest')}>جدیدترین</button>
        <button type="button" aria-pressed={sortOrder === 'oldest'} onClick={() => setSortOrder('oldest')}>قدیمی‌ترین</button>
      </div>}
    </div>
    {loading ? <div className="image-studio__grid" aria-label="در حال بارگذاری تصاویر">{Array.from({ length: 8 }).map((_, i) => <div className="image-card skeleton" key={i} aria-hidden="true" />)}</div>
      : items.length === 0 ? <div className="image-studio__empty">
        <span className="image-studio__empty-icon" aria-hidden="true"><Icon name="studio-image" size={28} /></span>
        <strong>هنوز تصویری نساختی</strong>
        <p>اولین ایده‌ات رو بنویس تا تصویرش اینجا بیاد.</p>
        <button type="button" className="image-studio__submit" onClick={() => setTab('create')}><Icon name="sparkle" size={18} aria-hidden="true" /><span>اولین تصویرت رو بساز</span></button>
      </div>
      : <>
        <div className="image-studio__grid">{sortedItems.map(galleryCard)}</div>
        {nextCursor !== null && <button className="image-studio__more" type="button" onClick={() => void load(nextCursor)}>نمایش بیشتر</button>}
      </>}
  </section>;

  return <main className="image-studio" dir="rtl">
    <div className="image-studio__shell">
      <header className={`image-studio__topbar${walletBalance !== null && walletBalance !== undefined ? ' image-studio__topbar--with-wallet' : ''}`}>
        <button type="button" className="image-studio__back" onClick={onBack} aria-label={backLabel} title={backLabel}>
          <Icon name="chevron-right" size={18} aria-hidden="true" />
          <span className="image-studio__back-label">{backLabel}</span>
        </button>
        <div className="image-studio__tabs" role="tablist" aria-label="بخش‌های استودیوی تصویر">
          <button type="button" role="tab" id="image-studio-tab-create" aria-controls="image-studio-panel" aria-selected={tab === 'create'} tabIndex={tab === 'create' ? 0 : -1} onKeyDown={handleTabKey} onClick={() => setTab('create')}><Icon name="sparkle" size={16} aria-hidden="true" /><span>ساخت تصویر</span></button>
          <button type="button" role="tab" id="image-studio-tab-gallery" aria-controls="image-studio-panel" aria-selected={tab === 'gallery'} tabIndex={tab === 'gallery' ? 0 : -1} onKeyDown={handleTabKey} onClick={() => setTab('gallery')}><Icon name="gallery" size={16} aria-hidden="true" /><span>تصاویر من</span>{finishedCount > 0 && <span className="image-studio__tab-count">{finishedCount.toLocaleString('fa-IR')}</span>}</button>
        </div>
        {walletBalance !== null && walletBalance !== undefined ? (
          <button type="button" className="image-studio__wallet" onClick={onOpenWallet} aria-label="کیف پول نوآ" title="کیف پول نوآ">
            <Icon name="wallet" size={16} aria-hidden="true" />
            <span className="image-studio__wallet-amount">{formatNoaShort(walletBalance)}</span>
            <small>نوآ</small>
          </button>
        ) : (
          <span className="image-studio__topbar-spacer" aria-hidden="true" />
        )}
      </header>
      {(error || (tab === 'gallery' && galleryError)) && <div className="image-studio__notice image-studio__notice--error" role="alert">
        <span className="image-studio__notice-icon" aria-hidden="true"><Icon name="alert-triangle" size={18} /></span>
        <p className="image-studio__notice-copy">{error || galleryError}</p>
        <button type="button" className="image-studio__notice-close" onClick={() => { setError(''); setGalleryError(''); }} aria-label="بستن پیام"><Icon name="x-close" size={16} aria-hidden="true" /></button>
      </div>}
      <div id="image-studio-panel" role="tabpanel" aria-labelledby={`image-studio-tab-${tab}`}>
        {tab === 'create' ? createPanel : galleryPanel}
      </div>
    </div>
    <IdeaBuilderDialog
      open={ideaPickerOpen}
      title={editing ? 'یه تغییر انتخاب کن' : 'ایده‌ساز'}
      mode={editing ? { kind: 'list', options: editIdeas, cardLabel: 'تغییری که می‌خوای', hint: 'یکی رو انتخاب کن؛ بعداً می‌تونی متنش رو عوض کنی.' } : { kind: 'builder', parts: imageIdeaParts }}
      randomizeOnOpen={!prompt.trim()}
      onClose={() => setIdeaPickerOpen(false)}
      onUse={useIdea}
    />
    {selected && <ImageViewer item={selected} onClose={() => setSelected(null)} onDownload={download} />}
    {progressItem ? <ImageGenerationProgressModal
      item={progressItem}
      onClose={() => setProgressItemKey(null)}
      onView={() => { setSelected(progressItem); setProgressItemKey(null); setTab('gallery'); }}
      onRetry={() => { const item = progressItem; setProgressItemKey(null); reuse(item, item.operation === 'edit'); }}
    /> : null}
  </main>;
}
