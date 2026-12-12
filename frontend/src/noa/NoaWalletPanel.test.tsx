import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import NoaWalletPanel from './NoaWalletPanel';
import type { NoaWallet } from './noa.types';

const previousScrollIntoView = HTMLElement.prototype.scrollIntoView;
beforeEach(() => {
  const NativeURL = URL;
  let previewIndex = 0;
  vi.stubGlobal('URL', class extends NativeURL {
    static createObjectURL = vi.fn(() => `blob:receipt-preview-${++previewIndex}`);
    static revokeObjectURL = vi.fn();
  });
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, writable: true, value: vi.fn() });
});
afterEach(() => {
  if (previousScrollIntoView) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, writable: true, value: previousScrollIntoView });
  else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
});

const wallet: NoaWallet = {
  currency: 'NOA',
  availableBalance: '3.000000',
  reservedBalance: '0.000000',
  totalBalance: '3.000000',
  updatedAt: null,
  bankTransferAccount: {
    cardNumber: '6037991234567890',
    cardHolderName: 'نام دارنده کارت',
    version: '1',
    updatedAt: null
  },
  exchangeRate: {
    fiatCurrency: 'TOMAN',
    tomanPerNoa: '10000.000000',
    version: '1'
  },
  dailyFree: null
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json' }
});

describe('NoaWalletPanel', () => {
  it('starts with an overview, opens top-up explicitly and preserves the chosen file when returning to the wallet', async () => {
    vi.mocked(fetch).mockResolvedValue(json({ items: [] }));
    const user = userEvent.setup();
    render(<NoaWalletPanel wallet={wallet} walletLoading={false} walletError="" onRefreshWallet={async () => wallet} />);
    const overview = screen.getByRole('region', { name: 'موجودی کیف پول' });
    expect(overview).toBeVisible();
    expect(screen.getByRole('region', { name: 'رسیدهای اخیر' })).toBeVisible();
    const form = screen.getByLabelText('انتخاب تصویر رسید').closest('form')!;
    expect(form).toHaveAttribute('hidden');
    expect(screen.queryByRole('button', { name: 'ادامه و بررسی رسید' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'افزایش موجودی' }));
    expect(form).not.toHaveAttribute('hidden');
    expect(screen.getByRole('heading', { name: 'افزایش موجودی نوآ' })).toHaveFocus();
    expect(screen.queryByRole('region', { name: 'موجودی کیف پول' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'رسیدهای اخیر' })).not.toBeInTheDocument();
    await user.upload(screen.getByLabelText('انتخاب تصویر رسید'), new File(['receipt-image'], 'kept-receipt.png', { type: 'image/png' }));
    expect(screen.getByRole('img', { name: 'پیش‌نمایش رسید انتخاب‌شده' })).toHaveAttribute('src', 'blob:receipt-preview-1');
    await user.click(screen.getByRole('button', { name: 'بازگشت به کیف پول' }));
    expect(overview).toBeVisible();
    expect(overview).toHaveFocus();
    expect(form).toHaveAttribute('hidden');
    await user.click(screen.getByRole('button', { name: 'افزایش موجودی' }));
    expect(screen.getByText('kept-receipt.png')).toBeVisible();
    expect(screen.getByRole('img', { name: 'پیش‌نمایش رسید انتخاب‌شده' })).toHaveAttribute('src', 'blob:receipt-preview-1');
    expect(screen.getByRole('button', { name: 'ادامه و بررسی رسید' })).toBeEnabled();
    expect(vi.mocked(fetch).mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
  });

  it('keeps three receipts visible and expands only the remaining records with a keyboard action', async () => {
    vi.mocked(fetch).mockResolvedValue(json({ items: [1, 2, 3, 4, 5].map((index) => ({
      receiptId: `receipt-${index}`, status: 'pending', submittedAt: null, reviewReason: `رسید شماره ${index}`
    })) }));
    const user = userEvent.setup();
    render(<NoaWalletPanel wallet={wallet} walletLoading={false} walletError="" onRefreshWallet={async () => wallet} />);
    const history = screen.getByRole('region', { name: 'رسیدهای اخیر' });
    await within(history).findByText('رسید شماره 1');
    expect(within(history).getAllByRole('article')).toHaveLength(3);
    const firstReceipt = within(history).getAllByRole('article')[0];
    expect(firstReceipt.querySelector('details')).not.toHaveAttribute('open');
    expect(within(firstReceipt).getByText('رسید شماره 1')).not.toBeVisible();
    await user.click(firstReceipt.querySelector('summary')!);
    expect(within(firstReceipt).getByText('رسید شماره 1')).toBeVisible();
    expect(within(history).queryByText('رسید شماره 4')).not.toBeInTheDocument();
    const expand = within(history).getByRole('button', { name: 'مشاهده همه' });
    expect(expand).toHaveAttribute('aria-expanded', 'false');
    expect(document.getElementById(expand.getAttribute('aria-controls')!)).not.toHaveAttribute('aria-hidden');
    expand.focus();
    await user.keyboard('{Enter}');
    expect(within(history).getAllByRole('article')).toHaveLength(5);
    expect(within(history).getByText('رسید شماره 5')).not.toBeVisible();
    await user.click(within(history).getAllByRole('article')[4].querySelector('summary')!);
    expect(within(history).getByText('رسید شماره 5')).toBeVisible();
    expect(within(history).getByRole('button', { name: 'نمایش کمتر' })).toHaveAttribute('aria-expanded', 'true');
    await user.click(within(history).getByRole('button', { name: 'نمایش کمتر' }));
    expect(within(history).getAllByRole('article')).toHaveLength(3);
  });

  it('does not offer show-all for exactly three receipts or count a pending receipt as credited', async () => {
    vi.mocked(fetch).mockResolvedValue(json({ items: [1, 2, 3].map((index) => ({
      receiptId: `receipt-${index}`, status: 'pending', submittedAt: null, verifiedToman: '9990000', approvedNoa: '999'
    })) }));
    render(<NoaWalletPanel wallet={wallet} walletLoading={false} walletError="" onRefreshWallet={async () => wallet} />);
    await screen.findAllByText('در انتظار بررسی');
    expect(screen.getAllByRole('article')).toHaveLength(3);
    await userEvent.setup().click(screen.getAllByRole('article')[0].querySelector('summary')!);
    expect(screen.queryByRole('button', { name: 'مشاهده همه' })).not.toBeInTheDocument();
    expect(screen.queryByText('اعتبار افزوده‌شده')).not.toBeInTheDocument();
    expect(screen.queryByText('مبلغ تأییدشده')).not.toBeInTheDocument();
    expect(screen.queryByText(/۹۹۹/)).not.toBeInTheDocument();
  });

  it('reveals exact large balances on demand and keeps micro credit accessible without rounding', async () => {
    vi.mocked(fetch).mockResolvedValue(json({ items: [] }));
    const props = { walletLoading: false, walletError: '', onRefreshWallet: async () => wallet };
    const { rerender } = render(<NoaWalletPanel {...props} wallet={{ ...wallet, availableBalance: '7866666647.366009' }} />);
    const balance = screen.getByRole('region', { name: 'موجودی کیف پول' });
    expect(within(balance).getByText('۷٫۸ میلیارد')).toBeVisible();
    expect(within(balance).getByLabelText('۷٬۸۶۶٬۶۶۶٬۶۴۷٫۳۶۶۰۰۹ نوآ')).toBeInTheDocument();
    expect(within(balance).getByText('۷٬۸۶۶٬۶۶۶٬۶۴۷٫۳۶۶۰۰۹')).not.toBeVisible();
    const detailsToggle = within(balance).getByText('جزئیات موجودی');
    expect(detailsToggle.closest('details')).not.toHaveAttribute('open');
    await userEvent.setup().click(detailsToggle);
    expect(within(balance).getByText('۷٬۸۶۶٬۶۶۶٬۶۴۷٫۳۶۶۰۰۹')).toBeVisible();
    rerender(<NoaWalletPanel {...props} wallet={{ ...wallet, availableBalance: '0.000009', reservedBalance: '1.000009' }} />);
    expect(within(balance).getByLabelText('۰٫۰۰۰۰۰۹ نوآ')).toBeVisible();
    expect(within(balance).getByLabelText('۰٫۰۰۰۰۰۹ نوآ')).toHaveTextContent('۰٫۰۰۰۰۰۹');
    expect(within(balance).getByText('اعتبار رزروشده').parentElement).toHaveTextContent('۱٫۰۰۰۰۰۹ نوآ');
    expect(within(balance).queryByText('۰')).not.toBeInTheDocument();
  });

  it('estimates what the balance can make only from active server prices, without rounding up', async () => {
    vi.mocked(fetch).mockResolvedValue(json({ items: [] }));
    const user = userEvent.setup();
    const price = (actionKey: string, unitPrice: string, isActive = true) => ({ actionKey, unit: '', unitPrice, isActive, version: '1', updatedAt: null });
    const props = { walletLoading: false, walletError: '', onRefreshWallet: async () => wallet, wallet: { ...wallet, availableBalance: '0.600000' } };
    const { rerender } = render(<NoaWalletPanel {...props} />);
    const title = 'با نوآهایت چه می‌توانی بسازی؟';
    expect(screen.queryByRole('region', { name: title })).not.toBeInTheDocument();

    rerender(<NoaWalletPanel {...props} prices={[price('text_chat', '0.120000'), price('image_generation', '1.700000'), price('video_generation', '0.800000', false)]} />);
    const ideas = screen.getByRole('region', { name: title });
    // Chat can be billed by tokens, so no message estimate is shown even though a text_chat price exists.
    expect(within(ideas).getAllByRole('button')).toHaveLength(1);
    expect(within(ideas).queryByText(/پیام/)).not.toBeInTheDocument();
    expect(ideas).toHaveTextContent('برای این کار هنوز نوآی کافی نداری.');

    rerender(<NoaWalletPanel {...props} prices={[price('text_chat', '0.120000'), price('image_generation', '0.120000'), price('video_generation', '0.800000')]} />);
    expect(within(ideas).getAllByRole('button')).toHaveLength(2);
    expect(within(ideas).queryByText(/پیام/)).not.toBeInTheDocument();
    // 0.6 / 0.12 is exactly 5, and 0.6 Noa is not enough for one second of video.
    expect(within(ideas).getByRole('button', { name: /تصویر/ })).toHaveTextContent('۵');
    const video = within(ideas).getByRole('button', { name: /ثانیه ویدیو/ });
    await user.click(video);
    expect(video).toHaveAttribute('aria-pressed', 'true');
    expect(ideas).toHaveTextContent('هر ثانیه ویدیو ۰٫۸ نوآ است.');
    expect(ideas).toHaveTextContent('برای این کار هنوز نوآی کافی نداری.');
  });

  it('does not claim the history is empty when receipt loading fails', async () => {
    vi.mocked(fetch).mockResolvedValue(json({ error: 'RECEIPTS_UNAVAILABLE', message: 'دریافت رسیدها موقتاً ممکن نیست.' }, 503));
    render(<NoaWalletPanel wallet={wallet} walletLoading={false} walletError="" onRefreshWallet={async () => wallet} />);
    await screen.findByText('دریافت رسیدها موقتاً ممکن نیست.');
    expect(screen.queryByText('هنوز رسیدی ثبت نشده است')).not.toBeInTheDocument();
  });

  it('distinguishes loading bank details from unavailable details and waits for a card before allowing review', async () => {
    vi.mocked(fetch).mockResolvedValue(json({ items: [] }));
    const props = { walletError: '', onRefreshWallet: async () => wallet };
    const { rerender } = render(<NoaWalletPanel {...props} wallet={null} walletLoading />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'افزایش موجودی' }));
    expect(screen.getByText('در حال دریافت اطلاعات کارت مقصد…')).toBeInTheDocument();
    expect(screen.queryByText(/اطلاعات کارت واریز در دسترس نیست/)).not.toBeInTheDocument();
    expect(screen.queryByText('پس از دریافت اطلاعات کارت مقصد، می‌توانی رسید را ثبت کنی.')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('انتخاب تصویر رسید'), { target: { files: [new File(['image'], 'receipt.png', { type: 'image/png' })] } });
    expect(screen.getByRole('button', { name: 'ادامه و بررسی رسید' })).toBeDisabled();
    rerender(<NoaWalletPanel {...props} wallet={{ ...wallet, bankTransferAccount: null }} walletLoading={false} />);
    expect(screen.getByText(/اطلاعات کارت واریز در دسترس نیست/)).toBeInTheDocument();
    expect(screen.getByText('پس از دریافت اطلاعات کارت مقصد، می‌توانی رسید را ثبت کنی.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'ادامه و بررسی رسید' })).toBeDisabled();
    rerender(<NoaWalletPanel {...props} wallet={wallet} walletLoading={false} />);
    expect(screen.getByRole('button', { name: 'ادامه و بررسی رسید' })).toBeEnabled();
  });

  it('rejects invalid dropped files and supports picker A, drop B, picker A and removal without submitting', async () => {
    vi.mocked(fetch).mockResolvedValue(json({ items: [] }));
    const user = userEvent.setup();
    render(<NoaWalletPanel wallet={wallet} walletLoading={false} walletError="" onRefreshWallet={async () => wallet} />);
    await user.click(screen.getByRole('button', { name: 'افزایش موجودی' }));
    const input = screen.getByLabelText('انتخاب تصویر رسید');
    const dropzone = input.parentElement!;
    const review = screen.getByRole('button', { name: 'ادامه و بررسی رسید' });
    fireEvent.drop(dropzone, { dataTransfer: { files: [new File(['pdf'], 'receipt.pdf', { type: 'application/pdf' })] } });
    expect(screen.getByRole('alert')).toHaveTextContent('فرمت رسید باید JPEG، PNG یا WebP باشد.');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(document.getElementById(input.getAttribute('aria-describedby')!)).toHaveTextContent('فرمت رسید باید JPEG، PNG یا WebP باشد.');
    expect(review).toBeDisabled();
    fireEvent.drop(dropzone, { dataTransfer: { files: [new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'large.png', { type: 'image/png' })] } });
    expect(screen.getByRole('alert')).toHaveTextContent('حجم تصویر رسید باید حداکثر ۵ مگابایت باشد.');
    const first = new File(['first-image'], 'first.png', { type: 'image/png' });
    const second = new File(['second-image'], 'second.png', { type: 'image/png' });
    await user.upload(input, first);
    expect(screen.getByText('first.png')).toBeVisible();
    expect(screen.getByRole('img', { name: 'پیش‌نمایش رسید انتخاب‌شده' })).toHaveAttribute('src', 'blob:receipt-preview-1');
    fireEvent.drop(dropzone, { dataTransfer: { files: [second] } });
    expect(screen.getByText('second.png')).toBeVisible();
    await user.upload(input, first);
    expect(screen.getByText('first.png')).toBeVisible();
    expect(screen.queryByText('second.png')).not.toBeInTheDocument();
    expect(review).toBeEnabled();
    await user.click(screen.getByRole('button', { name: 'حذف تصویر انتخاب‌شده' }));
    expect(screen.queryByRole('img', { name: 'پیش‌نمایش رسید انتخاب‌شده' })).not.toBeInTheDocument();
    expect(review).toBeDisabled();
    await user.upload(input, first);
    expect(review).toBeEnabled();
    expect(vi.mocked(URL.revokeObjectURL)).toHaveBeenCalledWith('blob:receipt-preview-1');
    expect(vi.mocked(fetch).mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
  });

  it('shows reserved credit in the balance details only when the reserved balance is positive', async () => {
    vi.mocked(fetch).mockResolvedValue(json({ items: [] }));
    const props = {
      walletLoading: false,
      walletError: '',
      onRefreshWallet: async () => wallet
    };
    const { rerender } = render(<NoaWalletPanel {...props} wallet={wallet} />);

    expect(screen.getByText('نرخ تبدیل فعلی')).not.toBeVisible();
    expect(screen.queryByText('اعتبار رزروشده')).not.toBeInTheDocument();

    rerender(
      <NoaWalletPanel
        {...props}
        wallet={{ ...wallet, reservedBalance: '1.250000', totalBalance: '4.250000' }}
      />
    );

    await userEvent.setup().click(screen.getByText('جزئیات موجودی'));
    expect(screen.getByText('اعتبار رزروشده')).toBeVisible();
  });

  it('shows the remaining daily free allowance and lets mobile users reveal its reset details', async () => {
    const user = userEvent.setup();
    vi.mocked(fetch).mockResolvedValue(json({ items: [] }));
    const props = {
      walletLoading: false,
      walletError: '',
      onRefreshWallet: async () => wallet
    };
    const dailyFree = {
      enabled: true,
      dailyNoa: '0.600000',
      usedNoa: '0.240000',
      remainingNoa: '0.360000',
      globalCapReached: false,
      resetsAt: '2026-10-30T00:00:00Z'
    };
    const { rerender } = render(<NoaWalletPanel {...props} wallet={wallet} />);
    expect(screen.queryByText(/سهمیه رایگان امروز/)).not.toBeInTheDocument();

    rerender(<NoaWalletPanel {...props} wallet={{ ...wallet, dailyFree }} />);
    expect(screen.getByText(/سهمیه رایگان امروز/)).toBeInTheDocument();
    const progress = screen.getByRole('progressbar', { name: 'سهمیه رایگان باقی‌مانده' }) as HTMLProgressElement;
    expect(progress.value).toBeCloseTo(0.6);
    expect(progress).toHaveAttribute('aria-valuetext', '۰٫۳۶ از ۰٫۶ نوآ');
    const detailsToggle = screen.getByText('جزئیات سهمیه و زمان تمدید');
    const details = detailsToggle.closest('details')!;
    expect(details).not.toHaveAttribute('open');
    await user.click(detailsToggle);
    expect(details).toHaveAttribute('open');
    expect(within(details).getByText(/نوبت بعد:/)).toBeVisible();

    rerender(
      <NoaWalletPanel {...props} wallet={{ ...wallet, dailyFree: { ...dailyFree, globalCapReached: true, remainingNoa: '0.000000' } }} />
    );
    expect(screen.getByText('سهمیه امروز تمام شده است')).toBeInTheDocument();
    expect(progress.value).toBe(0);

    rerender(<NoaWalletPanel {...props} wallet={{ ...wallet, dailyFree: { ...dailyFree, enabled: false } }} />);
    expect(screen.queryByText(/سهمیه رایگان امروز/)).not.toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
  });

  it('submits a manual receipt with only its image and never sends a transaction identifier', async () => {
    const user = userEvent.setup();
    const refreshWallet = vi.fn(async () => wallet);
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === '/api/noa/receipts' && (!init?.method || init.method === 'GET')) {
        return json({ items: [] });
      }
      if (url === '/api/noa/receipts' && init?.method === 'POST') {
        return json({
          receipt: {
            receiptId: 'receipt-1',
            declaredToman: null,
            verifiedToman: null,
            calculatedNoa: null,
            approvedNoa: null,
            status: 'pending',
            submittedAt: null,
            reviewedAt: null,
            reviewReason: null
          }
        }, 201);
      }
      throw new Error(`Unexpected request: ${url}`);
    });

    render(
      <NoaWalletPanel
        wallet={wallet}
        walletLoading={false}
        walletError=""
        onRefreshWallet={refreshWallet}
      />
    );

    expect(await screen.findByText('هنوز رسیدی ثبت نشده است')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'افزایش موجودی' }));
    const receiptInput = screen.getByLabelText('انتخاب تصویر رسید');
    const reviewButton = screen.getByRole('button', { name: 'ادامه و بررسی رسید' });
    expect(reviewButton).toBeDisabled();
    expect(receiptInput.compareDocumentPosition(reviewButton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    expect(await screen.findAllByText('هنوز رسیدی ثبت نشده است')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'مشاهده همه' })).not.toBeInTheDocument();
    expect(document.getElementById('noa-receipts-content')).not.toHaveAttribute('aria-hidden');
    expect(screen.getByText('نام دارنده کارت')).toBeInTheDocument();
    expect(screen.getByText('6037-9912-3456-7890')).toBeInTheDocument();
    const receipt = new File(['receipt-image'], 'receipt.png', { type: 'image/png' });
    await user.upload(receiptInput, receipt);
    expect(reviewButton).toBeEnabled();
    await user.click(reviewButton);
    expect(screen.getByRole('dialog', { name: 'تأیید ثبت رسید' })).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
    const enlarge = screen.getByRole('button', { name: 'بزرگ‌نمایی رسید' });
    await user.click(enlarge);
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(screen.getByRole('dialog', { name: 'تصویر رسید انتخاب‌شده' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'تصویر بزرگ رسید انتخاب‌شده' })).toHaveAttribute('src', 'blob:receipt-preview-1');
    expect(screen.queryByRole('button', { name: 'ثبت رسید برای بررسی' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'نمایش اندازه اصلی' }));
    expect(screen.getByRole('button', { name: 'جا دادن تصویر در قاب' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: 'جا دادن تصویر در قاب' }));
    expect(screen.getByRole('button', { name: 'نمایش اندازه اصلی' })).toHaveAttribute('aria-pressed', 'false');
    await user.keyboard('{Escape}');
    expect(screen.getByRole('dialog', { name: 'تأیید ثبت رسید' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'بزرگ‌نمایی رسید' })).toHaveFocus();
    expect(within(screen.getByRole('dialog', { name: 'تأیید ثبت رسید' })).getByText('receipt.png')).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(reviewButton).toHaveFocus();
    await user.click(reviewButton);
    await user.click(screen.getByRole('button', { name: 'ثبت رسید برای بررسی' }));

    await waitFor(() => expect(screen.getByRole('status', { name: 'ثبت موفق رسید' })).toBeInTheDocument());
    expect(screen.getByRole('region', { name: 'موجودی کیف پول' })).toBeVisible();
    expect(screen.getByRole('region', { name: 'رسیدهای اخیر' })).toBeVisible();
    expect(receiptInput.closest('form')).toHaveAttribute('hidden');
    expect(screen.queryByRole('button', { name: 'ادامه و بررسی رسید' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'رسیدهای اخیر' })).toHaveFocus();
    expect(screen.getByText('رسید با موفقیت ثبت شد')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'مشاهده وضعیت رسید' })).toBeInTheDocument();
    const postCall = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST');
    expect(postCall).toBeDefined();
    const body = postCall?.[1]?.body as FormData;
    expect(body.get('receipt')).toBeInstanceOf(File);
    expect(body.get('transactionId')).toBeNull();
    expect(body.get('transferReference')).toBeNull();
    expect(body.get('paidAmount')).toBeNull();
    expect(refreshWallet).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'مشاهده وضعیت رسید' }));
    const historyHeading = screen.getByRole('heading', { name: 'رسیدهای اخیر' });
    expect(historyHeading).toHaveFocus();
    expect(historyHeading.scrollIntoView).toHaveBeenCalled();
  });

  it('previews a receipt inside a dialog without navigating away from the wallet', async () => {
    const user = userEvent.setup();
    const createObjectUrl = vi.fn(() => 'blob:receipt-preview');
    const revokeObjectUrl = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectUrl });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeObjectUrl });

    const fetchMock = vi.mocked(fetch);
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === '/api/noa/receipts' && (!init?.method || init.method === 'GET')) {
        return json({
          items: [{
            receiptId: 'receipt-1',
            status: 'pending',
            submittedAt: '2026-08-09T10:00:00.000Z',
            verifiedToman: null,
            approvedNoa: null,
            calculatedNoa: null
          }]
        });
      }
      if (url === '/api/noa/receipts/receipt-1/image') {
        return new Response(new Blob(['image-bytes'], { type: 'image/png' }), {
          headers: { 'Content-Type': 'image/png' }
        });
      }
      throw new Error(`Unexpected request: ${url}`);
    });

    render(
      <NoaWalletPanel
        wallet={wallet}
        walletLoading={false}
        walletError=""
        onRefreshWallet={async () => wallet}
      />
    );

    await waitFor(() => expect(screen.getAllByRole('article')).toHaveLength(1));
    const historyReceipt = screen.getAllByRole('article')[0];
    expect(within(historyReceipt).getByRole('button', { name: /مشاهده تصویر رسید/ })).not.toBeVisible();
    await user.click(historyReceipt.querySelector('summary')!);
    expect(within(historyReceipt).getByRole('button', { name: /مشاهده تصویر رسید/ })).toBeVisible();
    await user.click(within(historyReceipt).getByRole('button', { name: /مشاهده تصویر رسید/ }));

    expect(screen.getByRole('dialog', { name: 'تصویر رسید واریز' })).toBeInTheDocument();
    expect(await screen.findByRole('img', { name: /تصویر رسید ثبت‌شده/ })).toHaveAttribute('src', 'blob:receipt-preview');
    expect(fetchMock).toHaveBeenCalledWith('/api/noa/receipts/receipt-1/image', expect.objectContaining({
      credentials: 'include'
    }));
  });
});
