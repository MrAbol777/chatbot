import { FormEvent, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon from '../components/Icon';
import { Button, Dialog, InlineMessage } from '../design-system/components';
import { formatDecimalFa, formatTomanFa, formatWalletBalanceCompactFa, formatWalletBalanceExactFa, normalizePositiveDecimal } from './decimal';
import { createIdempotencyKey, fetchNoaReceiptImage, listNoaReceipts, submitNoaReceipt } from './noa.service';
import type { NoaReceipt, NoaWallet } from './noa.types';
import './NoaWalletPanel.css';

const RECEIPT_MAX_BYTES = 5 * 1024 * 1024;
const ACCEPTED_RECEIPT_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

type Props = {
  wallet: NoaWallet | null;
  walletLoading: boolean;
  walletError: string;
  onRefreshWallet: () => Promise<NoaWallet | null>;
  refreshVersion?: number;
};

type FormErrors = {
  receipt?: string;
};

const statusLabels: Record<NoaReceipt['status'], string> = {
  pending: 'در انتظار بررسی',
  approved: 'تأیید شده',
  rejected: 'رد شده'
};

function formatDate(value: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('fa-IR', {
    dateStyle: 'medium',
    timeStyle: 'short'
  }).format(date);
}

function validateFile(file: File | null): string | undefined {
  if (!file) return 'تصویر رسید را انتخاب کنید.';
  if (!ACCEPTED_RECEIPT_TYPES.has(file.type)) return 'فرمت رسید باید JPEG، PNG یا WebP باشد.';
  if (file.size > RECEIPT_MAX_BYTES) return 'حجم تصویر رسید باید حداکثر ۵ مگابایت باشد.';
  return undefined;
}

function formatCardNumber(cardNumber: string): string {
  return cardNumber.replace(/(\d{4})(?=\d)/g, '$1-');
}

function NoaWalletPanel({ wallet, walletLoading, walletError, onRefreshWallet, refreshVersion = 0 }: Props) {
  const receiptId = useId();
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [receiptPreviewUrl, setReceiptPreviewUrl] = useState('');
  const [dragging, setDragging] = useState(false);
  const [errors, setErrors] = useState<FormErrors>({});
  const [receipts, setReceipts] = useState<NoaReceipt[]>([]);
  const [receiptsLoading, setReceiptsLoading] = useState(true);
  const [receiptsError, setReceiptsError] = useState('');
  const [receiptsOpen, setReceiptsOpen] = useState(false);
  const [cardCopied, setCardCopied] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [receiptEnlarged, setReceiptEnlarged] = useState(false);
  const [receiptOriginalSize, setReceiptOriginalSize] = useState(false);
  const [returnToReceiptPreview, setReturnToReceiptPreview] = useState(false);
  const [previewReceipt, setPreviewReceipt] = useState<NoaReceipt | null>(null);
  const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null);
  const [previewImageError, setPreviewImageError] = useState('');
  const [previewImageLoading, setPreviewImageLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; kind: 'success' | 'error' } | null>(null);
  const idempotencyRef = useRef<{ signature: string; key: string } | null>(null);
  const receiptsHeadingRef = useRef<HTMLHeadingElement>(null);
  const topUpRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (!receiptFile || validateFile(receiptFile) || typeof URL.createObjectURL !== 'function') {
      setReceiptPreviewUrl('');
      return;
    }
    const url = URL.createObjectURL(receiptFile);
    setReceiptPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [receiptFile]);

  const selectReceipt = (file: File | null) => {
    setReceiptFile(file);
    setErrors({ receipt: file ? validateFile(file) : undefined });
    setFeedback(null);
    // File state owns the selection, so a picker/drop change can reselect the same file.
    const input = document.getElementById(receiptId) as HTMLInputElement | null;
    if (input) input.value = '';
  };

  const refreshReceipts = async () => {
    setReceiptsLoading(true);
    setReceiptsError('');
    try {
      setReceipts(await listNoaReceipts());
    } catch (cause) {
      setReceiptsError(cause instanceof Error ? cause.message : 'دریافت وضعیت رسیدها انجام نشد.');
    } finally {
      setReceiptsLoading(false);
    }
  };

  useEffect(() => {
    void refreshReceipts();
  }, []);

  useEffect(() => {
    if (refreshVersion > 0) void refreshReceipts();
  }, [refreshVersion]);

  useEffect(() => {
    if (feedback?.kind !== 'success') return;
    const timeoutId = window.setTimeout(() => setFeedback(null), 6500);
    return () => window.clearTimeout(timeoutId);
  }, [feedback?.kind]);

  useEffect(() => {
    if (!previewReceipt) return;
    let active = true;
    let objectUrl = '';
    setPreviewImageLoading(true);
    setPreviewImageError('');

    void fetchNoaReceiptImage(previewReceipt.receiptId)
      .then((image) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(image);
        setPreviewImageUrl(objectUrl);
      })
      .catch((cause) => {
        if (!active) return;
        setPreviewImageError(cause instanceof Error ? cause.message : 'نمایش تصویر رسید انجام نشد.');
      })
      .finally(() => {
        if (active) setPreviewImageLoading(false);
      });

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [previewReceipt]);

  const openReceiptPreview = (receipt: NoaReceipt) => {
    setPreviewImageUrl(null);
    setPreviewImageError('');
    setPreviewImageLoading(true);
    setPreviewReceipt(receipt);
  };

  const closeReceiptPreview = () => {
    setPreviewReceipt(null);
    setPreviewImageUrl(null);
    setPreviewImageError('');
    setPreviewImageLoading(false);
  };

  const copyCardNumber = async () => {
    const cardNumber = wallet?.bankTransferAccount?.cardNumber;
    if (!cardNumber) return;
    try {
      await navigator.clipboard.writeText(cardNumber);
      setCardCopied(true);
      window.setTimeout(() => setCardCopied(false), 2200);
    } catch {
      setFeedback({ text: 'کپی شماره کارت انجام نشد. لطفاً شماره را دستی کپی کنید.', kind: 'error' });
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const fileError = validateFile(receiptFile);
    const nextErrors: FormErrors = {
      receipt: fileError
    };
    setErrors(nextErrors);
    setFeedback(null);
    if (Object.values(nextErrors).some(Boolean) || !receiptFile) return;
    setReviewOpen(false);

    const signature = [
      receiptFile.name,
      receiptFile.size,
      receiptFile.lastModified
    ].join('|');
    if (idempotencyRef.current?.signature !== signature) {
      idempotencyRef.current = { signature, key: createIdempotencyKey('manual-receipt') };
    }

    setSubmitting(true);
    try {
      await submitNoaReceipt({
        receipt: receiptFile,
        idempotencyKey: idempotencyRef.current.key
      });
      setFeedback({
        text: 'رسید با موفقیت ثبت شد و پس از بررسی واحد مالی، نوآ به کیف پول اضافه می‌شود.',
        kind: 'success'
      });
      setReceiptFile(null);
      idempotencyRef.current = null;
      const input = document.getElementById(receiptId) as HTMLInputElement | null;
      if (input) input.value = '';
      await Promise.all([refreshReceipts(), onRefreshWallet()]);
    } catch (cause) {
      setFeedback({
        text: cause instanceof Error ? cause.message : 'ثبت رسید انجام نشد. دوباره تلاش کنید.',
        kind: 'error'
      });
    } finally {
      setSubmitting(false);
    }
  };

  const bankTransferUnavailable = !walletLoading && !wallet?.bankTransferAccount;
  const hasReservedBalance = wallet
    ? normalizePositiveDecimal(wallet.reservedBalance) !== null
    : false;
  const exactBalance = formatWalletBalanceExactFa(wallet?.availableBalance);
  const displayBalance = wallet && Math.abs(Number(wallet.availableBalance)) >= 1_000_000
    ? formatWalletBalanceCompactFa(wallet.availableBalance) : exactBalance;
  const dailyFree = wallet?.dailyFree?.enabled ? wallet.dailyFree : null;
  const freeRemaining = dailyFree?.globalCapReached ? 0 : Number(dailyFree?.remainingNoa || 0);
  const freeTotal = Number(dailyFree?.dailyNoa || 0);
  const freeRatio = freeTotal > 0 ? Math.max(0, Math.min(1, freeRemaining / freeTotal)) : 0;
  const freeCaption = dailyFree?.globalCapReached
    ? 'سهمیه رایگان امروز برای همه کاربران تمام شده است.'
    : 'برای گفتگو و تحلیل تصویر؛ جدا از موجودی کیف پول.';
  const pendingCount = receipts.filter((receipt) => receipt.status === 'pending').length;
  const visibleReceipts = receiptsOpen ? receipts : receipts.slice(0, 3);
  const scrollToTopUp = () => {
    topUpRef.current?.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    topUpRef.current?.focus({ preventScroll: true });
  };
  const openReceiptReview = () => {
    setReceiptEnlarged(false);
    setReceiptOriginalSize(false);
    setReturnToReceiptPreview(false);
    setReviewOpen(true);
  };
  const closeReceiptReview = () => {
    if (receiptEnlarged) {
      setReceiptEnlarged(false);
      setReceiptOriginalSize(false);
      setReturnToReceiptPreview(true);
    } else {
      setReviewOpen(false);
    }
  };

  return (
    <section className="noa-wallet" aria-label="مدیریت اعتبار نوآ">
      <div className={`noa-wallet__summary${dailyFree ? ' noa-wallet__summary--with-free' : ''}`}>
      <section className="noa-wallet__balance" aria-label="موجودی کیف پول" aria-busy={walletLoading}>
        <div className="noa-wallet__balance-header">
          <div className="noa-wallet__balance-heading"><Icon name="wallet" size={20} aria-hidden="true" /><span>موجودی قابل استفاده</span></div>
          <Button className="noa-wallet__top-up" type="button" variant="secondary" title="افزایش موجودی" aria-label="افزایش موجودی" startIcon={<Icon name="plus" size={18} aria-hidden="true" />} onClick={scrollToTopUp}>افزایش موجودی</Button>
        </div>
        <div className="noa-wallet__balance-main">
          <strong><bdi>{walletLoading && !wallet ? 'در حال دریافت…' : displayBalance}</bdi><span>نوآ</span></strong>
          {displayBalance !== exactBalance ? <p className="noa-wallet__exact-balance">موجودی دقیق: <bdi>{exactBalance}</bdi> نوآ</p> : null}
        </div>
        {wallet ? (
          <dl className={`noa-wallet__balance-meta${hasReservedBalance ? '' : ' noa-wallet__balance-meta--single'}`}>
            <div>
              <dt>نرخ تبدیل فعلی</dt>
              <dd>هر نوآ {formatTomanFa(wallet.exchangeRate.tomanPerNoa)}</dd>
            </div>
            {hasReservedBalance ? (
              <div>
                <dt>اعتبار رزروشده</dt>
                <dd>{formatWalletBalanceExactFa(wallet.reservedBalance)} نوآ</dd>
              </div>
            ) : null}
          </dl>
        ) : null}
      </section>
      {dailyFree ? (
        <section className="noa-wallet__free" aria-labelledby={`${receiptId}-free-title`}>
          <div className="noa-wallet__free-heading"><Icon name="sparkles" size={20} aria-hidden="true" /><h2 id={`${receiptId}-free-title`}>سهمیه رایگان امروز</h2><span>روزانه</span></div>
          <p className="noa-wallet__free-amount"><strong>{formatDecimalFa(String(freeRemaining))}</strong><span>از {formatDecimalFa(dailyFree.dailyNoa)} نوآ باقی مانده</span></p>
          <progress className="noa-wallet__free-progress" max={1} value={freeRatio} aria-label="سهمیه رایگان باقی‌مانده" aria-valuetext={`${formatDecimalFa(String(freeRemaining))} از ${formatDecimalFa(dailyFree.dailyNoa)} نوآ`} />
          <p className="noa-wallet__free-caption">{freeCaption}</p>
          {dailyFree.resetsAt ? <span className="noa-wallet__free-reset">نوبت بعد: {formatDate(dailyFree.resetsAt)}</span> : null}
          <details className="noa-wallet__free-details">
            <summary>{dailyFree.globalCapReached ? 'سهمیه امروز تمام شده است' : 'جزئیات سهمیه و زمان تمدید'}<Icon name="chevron-down" size={16} aria-hidden="true" /></summary>
            <p>{freeCaption}</p>
            {dailyFree.resetsAt ? <span>نوبت بعد: {formatDate(dailyFree.resetsAt)}</span> : null}
          </details>
        </section>
      ) : null}
      </div>

      {feedback?.kind === 'success' && typeof document !== 'undefined' ? createPortal(
        <section className="noa-success-notice" role="status" aria-live="polite" aria-label="ثبت موفق رسید">
          <span className="noa-success-notice__icon" aria-hidden="true"><Icon name="check-circle" size={24} /></span>
          <div className="noa-success-notice__content">
            <div className="noa-success-notice__meta"><span>کیف پول نوآ</span><time>اکنون</time></div>
            <strong>رسید با موفقیت ثبت شد</strong>
            <p>رسید شما در صف بررسی مالی است؛ پس از تأیید، نوآ به کیف پول اضافه می‌شود.</p>
          </div>
          <Button
            className="noa-success-notice__dismiss"
            type="button"
            variant="ghost"
            iconOnly
            startIcon={<Icon name="x-close" size={18} aria-hidden="true" />}
            aria-label="بستن پیام ثبت موفق رسید"
            onClick={() => setFeedback(null)}
          />
          <Button
            className="noa-success-notice__action"
            type="button"
            variant="secondary"
            size="sm"
            startIcon={<Icon name="book" size={17} aria-hidden="true" />}
            onClick={() => {
              setReceiptsOpen(true);
              setFeedback(null);
              receiptsHeadingRef.current?.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
              receiptsHeadingRef.current?.focus({ preventScroll: true });
            }}
          >
            مشاهده وضعیت رسید
          </Button>
        </section>,
        document.body
      ) : null}

      <div className="noa-wallet__live">
        {walletError ? <InlineMessage text={walletError} variant="error" /> : null}
        {feedback?.kind === 'error' ? <InlineMessage text={feedback.text} variant="error" /> : null}
      </div>

      <div className="noa-wallet__grid">
        <form id="noa-receipt-form" className="noa-receipt-form" onSubmit={handleSubmit} noValidate>
          <header className="noa-receipt-form__header">
            <div className="noa-wallet__section-title">
              <span className="noa-wallet__section-icon" aria-hidden="true"><Icon name="upload" size={20} /></span>
              <div>
                <h2 ref={topUpRef} tabIndex={-1}>افزایش موجودی نوآ</h2>
                <p>واریز بانکی و ثبت رسید، در دو مرحله</p>
              </div>
            </div>
          </header>

          <section className="noa-bank-transfer" aria-labelledby="noa-bank-transfer-title">
            <div className="noa-bank-transfer__heading">
              <span className="noa-workflow-step" aria-hidden="true">۱</span>
              <div>
                <h3 id="noa-bank-transfer-title">واریز به کارت مقصد</h3>
                <p>مبلغ دلخواه را به کارت زیر واریز کنید.</p>
              </div>
            </div>
            {wallet?.bankTransferAccount ? (
                <div className="noa-bank-transfer__details">
                  <dl>
                    <div className="noa-card-number">
                      <button
                        className="noa-card-number__copy"
                        type="button"
                        onClick={() => void copyCardNumber()}
                        aria-label={cardCopied ? 'شماره کارت کپی شد' : `کپی شماره کارت ${formatCardNumber(wallet.bankTransferAccount.cardNumber)}`}
                        title={cardCopied ? 'شماره کارت کپی شد' : 'برای کپی شماره کارت بزنید'}
                      >
                        <span className="noa-card-number__label">شماره کارت</span>
                        <span className="noa-card-number__value" dir="ltr">
                          {formatCardNumber(wallet.bankTransferAccount.cardNumber)}
                          <Icon name={cardCopied ? 'check' : 'copy'} size={19} aria-hidden="true" />
                        </span>
                      </button>
                    </div>
                    <div>
                      <dt>به نام</dt>
                      <dd>{wallet.bankTransferAccount.cardHolderName}</dd>
                    </div>
                  </dl>
                </div>
            ) : (
              <p className="noa-bank-transfer__pending" role="status">{walletLoading ? 'در حال دریافت اطلاعات کارت مقصد…' : 'اطلاعات کارت واریز در دسترس نیست. پیش از واریز، دوباره تلاش کنید.'}</p>
            )}
          </section>

          <section className="noa-upload-card" aria-labelledby={`${receiptId}-upload-title`}>
            <div className="noa-upload-card__heading">
                <span className="noa-workflow-step" aria-hidden="true">۲</span>
                <div>
                  <h3 id={`${receiptId}-upload-title`}>تصویر رسید را بفرستید</h3>
                  <p>
                    {receiptFile
                      ? 'رسید انتخاب شد؛ پیش از ثبت نهایی، جزئیات آن را بررسی کنید.'
                      : 'تصویر رسید را انتخاب کنید؛ سپس آن را برای بررسی مالی ثبت کنید.'}
                  </p>
                </div>
            </div>
            <div className="noa-file-field" data-invalid={Boolean(errors.receipt)} data-dragging={dragging}
              onDragOver={(event) => { event.preventDefault(); if (!submitting) setDragging(true); }}
              onDragLeave={(event) => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false); }}
              onDrop={(event) => { event.preventDefault(); setDragging(false); if (!submitting) selectReceipt(event.dataTransfer.files[0] || null); }}>
              <input
                id={receiptId}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                aria-label="انتخاب تصویر رسید"
                onChange={(event) => selectReceipt(event.target.files?.[0] || null)}
                aria-invalid={Boolean(errors.receipt)}
                aria-describedby={`${receiptId}-${errors.receipt ? 'error' : 'help'}`}
                disabled={submitting}
              />
              <label htmlFor={receiptId}>
                {receiptPreviewUrl ? <img src={receiptPreviewUrl} alt="پیش‌نمایش رسید انتخاب‌شده" /> : <Icon name="upload" size={24} aria-hidden="true" />}
                <span>{receiptFile ? receiptFile.name : 'انتخاب تصویر رسید'}</span>
                <small>JPEG، PNG یا WebP · حداکثر ۵ مگابایت</small>
                <em>{receiptFile ? 'برای تغییر تصویر بزنید' : 'یا تصویر را اینجا رها کنید'}</em>
              </label>
            </div>
            {receiptFile ? <button className="noa-file-remove" type="button" disabled={submitting} onClick={() => selectReceipt(null)}><Icon name="x-close" size={15} aria-hidden="true" />حذف تصویر انتخاب‌شده</button> : null}
            <div className="noa-upload-card__actions">
              <div className="noa-upload-card__feedback">
                {errors.receipt ? (
                  <span id={`${receiptId}-error`} role="alert">{errors.receipt}</span>
                ) : (
                  <small id={`${receiptId}-help`}>پس از بررسی واحد مالی، اعتبار نوآ به کیف پول شما اضافه می‌شود.</small>
                )}
              </div>
              <Button
                className="noa-upload-card__review"
                type="button"
                variant="primary"
                size="md"
                endIcon={<Icon name="chevron-left" size={18} aria-hidden="true" />}
                aria-haspopup="dialog"
                onClick={openReceiptReview}
                disabled={submitting || walletLoading || !receiptFile || Boolean(errors.receipt) || !wallet?.bankTransferAccount}
              >
                ادامه و بررسی رسید
              </Button>
            </div>
          </section>

          {bankTransferUnavailable ? (
            <p className="noa-receipt-submit-hint" id={`${receiptId}-bank-transfer-hint`} role="status">
              پس از دریافت اطلاعات کارت مقصد، می‌توانید رسید را ثبت کنید.
            </p>
          ) : null}

        </form>

          <Dialog
            open={reviewOpen}
            title={receiptEnlarged ? 'تصویر رسید انتخاب‌شده' : 'تأیید ثبت رسید'}
            panelClassName={`noa-wallet-dialog ${receiptEnlarged ? 'noa-wallet-dialog--receipt-expanded' : 'noa-wallet-dialog--review'}`}
            onClose={closeReceiptReview}
            closeLabel={receiptEnlarged ? 'بازگشت به بررسی رسید' : 'بستن پنجره'}
            showFooter={false}
          >
          {receiptEnlarged && receiptPreviewUrl ? (
            <div className="noa-receipt-zoom">
              <p>برای دیدن بخش‌های دیگر، تصویر را جابه‌جا کنید.</p>
              <div className={`noa-receipt-zoom__canvas${receiptOriginalSize ? ' noa-receipt-zoom__canvas--original' : ''}`} tabIndex={0} role="region" aria-label="تصویر بزرگ رسید؛ قابل پیمایش">
                <img src={receiptPreviewUrl} alt="تصویر بزرگ رسید انتخاب‌شده" />
              </div>
              <div className="noa-receipt-zoom__actions">
                <Button type="button" variant="secondary" aria-pressed={receiptOriginalSize} startIcon={<Icon name={receiptOriginalSize ? 'reset-zoom' : 'zoom-in'} size={18} aria-hidden="true" />} onClick={() => setReceiptOriginalSize((current) => !current)}>
                  {receiptOriginalSize ? 'جا دادن تصویر در قاب' : 'نمایش اندازه اصلی'}
                </Button>
                <Button type="button" variant="secondary" autoFocus onClick={closeReceiptReview}>بازگشت به بررسی</Button>
              </div>
            </div>
          ) : (
          <div className="noa-submit-dialog">
            <div className="noa-submit-dialog__body">
            <p>رسید شما برای بررسی مالی آماده است. پس از تأیید، اعتبار نوآ به کیف پول اضافه می‌شود.</p>
            {receiptPreviewUrl ? (
              <button className="noa-submit-dialog__enlarge" type="button" aria-label="بزرگ‌نمایی رسید" autoFocus={returnToReceiptPreview} onClick={() => setReceiptEnlarged(true)}>
                <img className="noa-submit-dialog__image" src={receiptPreviewUrl} alt="تصویر رسید پیش از ثبت نهایی" />
                <span><Icon name="zoom-in" size={18} aria-hidden="true" />بزرگ‌نمایی رسید</span>
              </button>
            ) : null}
            <dl>
              <div><dt>فایل انتخاب‌شده</dt><dd>{receiptFile?.name || '—'}</dd></div>
              <div><dt>نرخ فعلی</dt><dd>{wallet ? `هر نوآ ${formatTomanFa(wallet.exchangeRate.tomanPerNoa)}` : '—'}</dd></div>
            </dl>
            </div>
            <div className="noa-submit-dialog__actions">
              <Button type="button" variant="secondary" onClick={() => setReviewOpen(false)} disabled={submitting}>بازگشت</Button>
              <Button
                type="submit"
                form="noa-receipt-form"
                aria-describedby={bankTransferUnavailable ? `${receiptId}-bank-transfer-hint` : undefined}
                disabled={submitting || walletLoading || !wallet || !wallet.bankTransferAccount || !receiptFile}
              >
                {submitting ? <Icon className="noa-spinner" name="spinner" size={20} aria-hidden="true" /> : <Icon name="upload" size={20} aria-hidden="true" />}
                {submitting ? 'در حال ثبت امن رسید…' : 'ثبت رسید برای بررسی'}
              </Button>
            </div>
          </div>
          )}
          </Dialog>

          <Dialog open={Boolean(previewReceipt)} title="تصویر رسید واریز" panelClassName="noa-wallet-dialog" onClose={closeReceiptPreview} showFooter={false}>
            <div className="noa-receipt-preview">
              {previewImageLoading ? (
                <div className="noa-receipt-preview__loading" role="status">
                  <Icon className="noa-spinner" name="spinner" size={24} aria-hidden="true" />
                  <span>در حال بارگذاری تصویر رسید…</span>
                </div>
              ) : null}
              {previewImageError ? (
                <InlineMessage text={previewImageError} variant="error" />
              ) : null}
              {previewImageUrl ? (
                <img src={previewImageUrl} alt={`تصویر رسید ثبت‌شده در ${formatDate(previewReceipt?.submittedAt || null)}`} />
              ) : null}
              {!previewImageLoading && !previewImageError && !previewImageUrl ? (
                <InlineMessage text="تصویر رسید برای نمایش در دسترس نیست." variant="help" />
              ) : null}
            </div>
          </Dialog>

        <aside className="noa-wallet__aside">
        <section className="noa-receipts" aria-labelledby="noa-receipts-title" aria-busy={receiptsLoading}>
          <div className="noa-receipts__header">
            <div className="noa-wallet__section-title">
              <span className="noa-wallet__section-icon" aria-hidden="true"><Icon name="book" size={20} /></span>
              <div>
                <h2 id="noa-receipts-title" ref={receiptsHeadingRef} tabIndex={-1}>رسیدهای اخیر</h2>
                <p>{receiptsLoading ? 'در حال دریافت وضعیت رسیدها…' : pendingCount ? `${formatDecimalFa(String(pendingCount))} رسید در انتظار بررسی` : 'وضعیت واریزها را اینجا پیگیری کنید'}</p>
              </div>
            </div>
            {receipts.length > 3 ? <button
              className="noa-receipts__toggle"
              type="button"
              onClick={() => setReceiptsOpen((current) => !current)}
              aria-expanded={receiptsOpen}
              aria-controls="noa-receipts-content"
            >
              <span>{receiptsOpen ? 'نمایش کمتر' : 'مشاهده همه'}</span>
              <Icon name={receiptsOpen ? 'chevron-up' : 'chevron-down'} size={18} aria-hidden="true" />
            </button> : null}
          </div>

          <div className="noa-receipts__content-shell">
            <div
              id="noa-receipts-content"
              className="noa-receipts__content"
            >
              {receiptsError ? <InlineMessage text={receiptsError} variant="error" /> : null}
              {receiptsLoading ? (
                <div className="noa-receipts__loading" role="status">در حال دریافت رسیدها…</div>
              ) : receipts.length === 0 ? receiptsError ? null : (
                <div className="noa-receipts__empty">
                  <Icon name="credit-card" size={28} aria-hidden="true" />
                  <strong>هنوز رسیدی ثبت نشده است</strong>
                  <span>پس از ثبت واریز، وضعیت آن در این بخش نمایش داده می‌شود.</span>
                </div>
              ) : (
                <div className="noa-receipts__list">
                  {visibleReceipts.map((receipt) => (
                    <article className="noa-receipt-item" key={receipt.receiptId}>
                      <div className="noa-receipt-item__header">
                        <span className={`noa-status noa-status--${receipt.status}`}><Icon name={receipt.status === 'pending' ? 'clock' : receipt.status === 'approved' ? 'check-circle' : 'alert-triangle'} size={14} aria-hidden="true" />{statusLabels[receipt.status]}</span>
                        <button className="noa-receipt-item__link" type="button" onClick={() => openReceiptPreview(receipt)} aria-label={`مشاهده تصویر رسید${receipt.submittedAt ? ` ثبت‌شده در ${formatDate(receipt.submittedAt)}` : ''}`}><Icon name="attach-image" size={17} aria-hidden="true" /><span>تصویر رسید</span></button>
                      </div>
                      <dl>
                        {receipt.status === 'approved' ? <><div><dt>مبلغ تأییدشده</dt><dd>{formatTomanFa(receipt.verifiedToman)}</dd></div><div><dt>اعتبار افزوده‌شده</dt><dd>{formatWalletBalanceExactFa(receipt.approvedNoa || receipt.calculatedNoa)} نوآ</dd></div></> : null}
                        <div><dt>زمان ثبت</dt><dd>{formatDate(receipt.submittedAt)}</dd></div>
                      </dl>
                      {receipt.reviewReason ? <p className="noa-receipt-item__reason">{receipt.reviewReason}</p> : null}
                    </article>
                  ))}
                </div>
              )}
            </div>
          </div>
        </section>
        <section className="noa-wallet__help" aria-labelledby={`${receiptId}-help-title`}>
          <h2 id={`${receiptId}-help-title`}><Icon name="info-circle" size={18} aria-hidden="true" />درباره افزایش اعتبار</h2>
          <p>واریز بانکی پس از بررسی رسید تأیید می‌شود؛ ارسال رسید به‌تنهایی موجودی را افزایش نمی‌دهد.</p>
          <details><summary>نوآ چطور محاسبه می‌شود؟<Icon name="chevron-down" size={15} aria-hidden="true" /></summary><p>مبلغ تأییدشدهٔ واریز با نرخ تبدیل زمان ثبت رسید به نوآ تبدیل می‌شود. نرخ فعلی بالای همین صفحه نمایش داده شده است.</p></details>
          <details><summary>اگر رسید تأیید نشد چه کنم؟<Icon name="chevron-down" size={15} aria-hidden="true" /></summary><p>دلیل بررسی را در بخش رسیدهای اخیر ببینید. اطلاعات و تصویر رسید را بررسی و در صورت نیاز رسید درست را ثبت کنید.</p></details>
        </section>
        </aside>
      </div>
    </section>
  );
}

export default NoaWalletPanel;
