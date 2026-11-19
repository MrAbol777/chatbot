import { safeFetch } from './chatStream';
import { authHeadersFor, captureAuthSnapshot, StaleAccountError } from '../authTransition';

const statusMessages: Record<number, string> = {
  401: 'برای ارسال تصویر دوباره وارد حساب شوید.',
  413: 'حجم تصویر برای سرور زیاد است.',
  429: 'تعداد درخواست‌ها زیاد است. کمی بعد دوباره تلاش کنید.'
};

/**
 * Uploads one chat image and returns its server imageId. One file per request
 * keeps every request under the reverse-proxy body limit (Nginx 10 MB), which
 * several 5 MB photos sent together used to exceed with an HTML 413 page.
 */
export async function uploadChatImage(file: File, fetchImpl: typeof safeFetch = safeFetch, accountId?: string): Promise<string> {
  const formData = new FormData();
  formData.append('images', file);
  // With `accountId` the credentials come from a fresh auth snapshot of that account (never another's token).
  let headers: Record<string, string>;
  if (accountId) {
    const snapshot = captureAuthSnapshot();
    if (!snapshot || snapshot.userId !== accountId) throw new StaleAccountError();
    headers = authHeadersFor(snapshot);
  } else {
    const token = localStorage.getItem('chat_auth_token');
    headers = token ? { Authorization: `Bearer ${token}` } : {};
  }
  const response = await fetchImpl('/api/uploads/images', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: formData
  });

  // Proxy errors (413/502/504) return HTML, so never assume a JSON body.
  let data: { images?: Array<{ imageId?: unknown }>; message?: unknown; error?: unknown } = {};
  try {
    data = await response.json();
  } catch {
    data = {};
  }

  if (!response.ok) {
    const serverMessage = typeof data.message === 'string' ? data.message : typeof data.error === 'string' ? data.error : '';
    throw new Error(
      serverMessage ||
        statusMessages[response.status] ||
        (response.status >= 500 ? 'سرور موقتاً در دسترس نیست. چند لحظه بعد دوباره تلاش کنید.' : 'آپلود تصویر ناموفق بود.')
    );
  }

  const imageId = Array.isArray(data.images) && typeof data.images[0]?.imageId === 'string' ? data.images[0].imageId.trim() : '';
  if (!imageId) {
    throw new Error('شناسه تصویر از سرور دریافت نشد.');
  }
  return imageId;
}
