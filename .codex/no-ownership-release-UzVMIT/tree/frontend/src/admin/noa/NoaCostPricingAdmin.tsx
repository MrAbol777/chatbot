import { FormEvent, useCallback, useEffect, useState } from 'react';
import { Button, InlineMessage } from '../../design-system/components';
import {
  fetchAdminNoaCostPricing,
  fetchAdminNoaMarginReport,
  refreshAdminNoaUsdRate,
  reviewAdminNoaUsdRate,
  saveAdminNoaActionCost,
  saveAdminNoaModelCost,
  setAdminNoaManualUsdRate,
  updateAdminNoaPricingPolicy
} from '../../noa/noa.service';
import { formatDecimalFa, formatTomanFa, toAsciiDigits } from '../../noa/decimal';
import type {
  AdminNoaActionCost,
  AdminNoaCostPricing,
  AdminNoaMarginReport,
  AdminNoaModelCost,
  NoaChatPricingMode
} from '../../noa/noa.types';

type Feedback = { kind: 'success' | 'error'; text: string } | null;

const ACTION_LABELS: Record<string, string> = {
  text_chat: 'گفتگوی متنی',
  image_understanding: 'تحلیل تصویر',
  image_generation: 'ساخت تصویر از متن',
  image_to_image: 'ویرایش تصویر با مرجع',
  video_generation: 'ساخت ویدیو'
};

const MODE_LABELS: Record<NoaChatPricingMode, { title: string; help: string }> = {
  fixed: { title: 'قیمت ثابت', help: 'هر پیام قیمت ثابت جدول قیمت‌ها را دارد.' },
  shadow: { title: 'آزمایشی (سایه)', help: 'قیمت ثابت کسر می‌شود و قیمت توکنی فقط برای مقایسه ثبت می‌شود.' },
  token: { title: 'توکنی (زنده)', help: 'هزینهٔ واقعی همهٔ مدل‌های هر پیام × نرخ دلار + سود کسر می‌شود.' }
};

const STATUS_LABELS: Record<string, string> = {
  accepted: 'پذیرفته',
  rejected: 'ردشده',
  pending_review: 'در انتظار بررسی'
};

const REASON_LABELS: Record<string, string> = {
  out_of_bounds: 'خارج از بازهٔ مجاز',
  jump_exceeds_limit: 'پرش بیش از حد مجاز',
  manual_entry: 'ورود دستی',
  manual_rate_locked: 'نرخ دستی قفل است'
};

const cleanDecimal = (value: string) => toAsciiDigits(value).replace(/[^\d.]/g, '');

function formatDate(value: string | null): string {
  if (!value) return '—';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return new Intl.DateTimeFormat('fa-IR', { dateStyle: 'short', timeStyle: 'short' }).format(parsed);
}

const errorText = (error: unknown, fallback: string) => (error instanceof Error && error.message ? error.message : fallback);

export type CostPricingPart = 'rate' | 'models' | 'actions' | 'report';

// One component, four independent views: the Noa page shows exactly one part
// at a time, so each stays short instead of stacking into a single long page.
function NoaCostPricingAdmin({ part }: { part: CostPricingPart }) {
  const [data, setData] = useState<AdminNoaCostPricing | null>(null);
  const [report, setReport] = useState<AdminNoaMarginReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [savingKey, setSavingKey] = useState('');
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [policyDraft, setPolicyDraft] = useState<AdminNoaCostPricing['policy'] | null>(null);
  const [manualRate, setManualRate] = useState('');
  const [manualLock, setManualLock] = useState(false);
  const [modelDrafts, setModelDrafts] = useState<Record<string, AdminNoaModelCost>>({});
  const [newModel, setNewModel] = useState({ modelKey: '', inputUsdPerMillion: '', outputUsdPerMillion: '' });
  const [actionDrafts, setActionDrafts] = useState<Record<string, AdminNoaActionCost>>({});

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [overview, margin] = await Promise.all([
        fetchAdminNoaCostPricing(),
        part === 'report' ? fetchAdminNoaMarginReport(7) : Promise.resolve(null)
      ]);
      setData(overview);
      if (margin) setReport(margin);
      setPolicyDraft(overview.policy);
      setModelDrafts(Object.fromEntries(overview.modelCosts.map((item) => [item.modelKey, item])));
      setActionDrafts(Object.fromEntries(overview.actionCosts.map((item) => [item.actionKey, item])));
    } catch (error) {
      setFeedback({ kind: 'error', text: errorText(error, 'دریافت قیمت‌گذاری انجام نشد.') });
    } finally {
      setLoading(false);
    }
  }, [part]);

  useEffect(() => { void load(); }, [load]);

  const run = async (key: string, work: () => Promise<string>) => {
    setSavingKey(key);
    setFeedback(null);
    try {
      const text = await work();
      setFeedback({ kind: 'success', text });
      await load();
    } catch (error) {
      setFeedback({ kind: 'error', text: errorText(error, 'عملیات انجام نشد.') });
    } finally {
      setSavingKey('');
    }
  };

  const savePolicy = (event: FormEvent) => {
    event.preventDefault();
    if (!policyDraft || !data) return;
    void run('policy', async () => {
      await updateAdminNoaPricingPolicy({
        markupPercent: policyDraft.markupPercent,
        chatPricingMode: policyDraft.chatPricingMode,
        fallbackModelKey: policyDraft.fallbackModelKey,
        rateMinToman: policyDraft.rateMinToman,
        rateMaxToman: policyDraft.rateMaxToman,
        maxRateJumpPercent: policyDraft.maxRateJumpPercent,
        rateStaleAfterMinutes: Number(policyDraft.rateStaleAfterMinutes),
        expectedVersion: data.policy.version
      });
      return 'سیاست قیمت‌گذاری ذخیره شد.';
    });
  };

  const submitManualRate = (event: FormEvent) => {
    event.preventDefault();
    if (!manualRate) return;
    void run('manual-rate', async () => {
      await setAdminNoaManualUsdRate({ tomanPerUsd: manualRate, lock: manualLock });
      setManualRate('');
      return manualLock ? 'نرخ دستی ثبت و قفل شد.' : 'نرخ دستی ثبت شد.';
    });
  };

  const policy = data?.policy;
  const pendingRates = data?.recentRates.filter((rate) => rate.status === 'pending_review') || [];

  return (
    <div className="noa-cost-pricing" aria-busy={loading}>
      <div role="status" aria-live="polite">
        {feedback ? <InlineMessage text={feedback.text} variant={feedback.kind} /> : null}
      </div>

      {part === 'rate' ? (<>
      <p className="noa-cost-pricing__hint">
        نرخ دلار هر ۱۵ دقیقه از ارزدیجیتال خوانده می‌شود؛ قیمت نوآ = هزینهٔ دلاری × نرخ × (۱ + سود) ÷ تومان هر نوآ.
      </p>
      {data?.alerts.map((alert) => {
        const text = alert.code === 'NO_ACCEPTED_RATE' ? 'هنوز هیچ نرخ دلار پذیرفته‌ای ثبت نشده؛ چت با قیمت ثابت حساب می‌شود.'
          : alert.code === 'RATE_STALE' ? `آخرین نرخ دلار ${formatDecimalFa(String(alert.ageMinutes ?? 0))} دقیقه پیش ثبت شده و کهنه است.`
            : alert.code === 'RATE_PENDING_REVIEW' ? 'یک تغییر بزرگ نرخ دلار منتظر تأیید شماست.'
              : alert.code === 'UNPRICED_MODELS' ? `این مدل‌ها هزینه ندارند و با مدل جایگزین حساب شدند: ${(alert.models || []).join('، ')}`
                : alert.code;
        return <InlineMessage key={alert.code} text={text} variant="error" />;
      })}

      <div className="noa-finance__overview">
        <article>
          <span>نرخ دلار فعال</span>
          <strong>{data?.currentRate ? formatTomanFa(data.currentRate.tomanPerUsd) : '—'}</strong>
          <small>
            {data?.currentRate
              ? `${data.currentRate.source === 'manual' ? 'دستی' : 'ارزدیجیتال'} · ${formatDate(data.currentRate.observedAt)}`
              : 'ثبت نشده'}
          </small>
        </article>
        <article>
          <span>نوآ به ازای هر دلار هزینه</span>
          <strong>{data?.noaPerUsd ? formatDecimalFa(data.noaPerUsd) : '—'}</strong>
          <small>با {formatDecimalFa(policy?.markupPercent || '0')}٪ سود · هر نوآ {formatTomanFa(data?.tomanPerNoa || '0')}</small>
        </article>
        <article>
          <span>حالت قیمت چت</span>
          <strong>{policy ? MODE_LABELS[policy.chatPricingMode].title : '—'}</strong>
          <small>{policy ? MODE_LABELS[policy.chatPricingMode].help : ''}</small>
        </article>
      </div>

      {pendingRates.length > 0 ? (
        <div className="noa-cost-pricing__pending">
          {pendingRates.map((rate) => (
            <div key={rate.rateId} className="noa-cost-pricing__pending-row">
              <span>نرخ {formatTomanFa(rate.tomanPerUsd)} ({REASON_LABELS[rate.reason || ''] || rate.reason}) — {formatDate(rate.observedAt)}</span>
              <Button type="button" size="sm" disabled={Boolean(savingKey)}
                onClick={() => void run(`review:${rate.rateId}`, async () => { await reviewAdminNoaUsdRate(rate.rateId, 'accept'); return 'نرخ پذیرفته شد.'; })}>
                پذیرش
              </Button>
              <Button type="button" size="sm" variant="secondary" disabled={Boolean(savingKey)}
                onClick={() => void run(`review:${rate.rateId}`, async () => { await reviewAdminNoaUsdRate(rate.rateId, 'reject'); return 'نرخ رد شد.'; })}>
                رد
              </Button>
            </div>
          ))}
        </div>
      ) : null}

      <div className="noa-cost-pricing__row">
        <Button type="button" variant="secondary" loading={savingKey === 'refresh'} disabled={Boolean(savingKey)}
          onClick={() => void run('refresh', async () => {
            const result = await refreshAdminNoaUsdRate();
            if (result.status === 'accepted') return `نرخ جدید پذیرفته شد: ${formatTomanFa(result.tomanPerUsd || '0')}`;
            if (result.status === 'skipped') return 'نرخ دستی قفل است؛ نرخ خودکار خوانده نشد.';
            throw new Error(result.status === 'failed'
              ? `خواندن نرخ از ارزدیجیتال ناموفق بود (${result.reason || 'نامشخص'}).`
              : `نرخ خوانده‌شده ${STATUS_LABELS[result.status] || result.status} شد (${REASON_LABELS[result.reason || ''] || result.reason}).`);
          })}>
          دریافت نرخ دلار الان
        </Button>
        <form className="noa-rate-form" onSubmit={submitManualRate}>
          <label htmlFor="noa-manual-usd">
            <span>نرخ دستی دلار (تومان)</span>
            <input id="noa-manual-usd" type="text" inputMode="decimal" value={manualRate}
              onChange={(event) => setManualRate(cleanDecimal(event.target.value))} disabled={Boolean(savingKey)} />
          </label>
          <label className="noa-switch">
            <input type="checkbox" checked={manualLock} onChange={(event) => setManualLock(event.target.checked)} />
            <span>قفل کن</span>
          </label>
          <Button type="submit" disabled={!manualRate || Boolean(savingKey)}>ثبت</Button>
        </form>
        {policy?.manualRateLocked ? (
          <Button type="button" size="sm" variant="secondary" disabled={Boolean(savingKey)}
            onClick={() => void run('unlock', async () => {
              await updateAdminNoaPricingPolicy({ manualRateLocked: false, expectedVersion: policy.version });
              return 'قفل نرخ دستی برداشته شد؛ نرخ خودکار دوباره خوانده می‌شود.';
            })}>
            برداشتن قفل نرخ دستی
          </Button>
        ) : null}
      </div>

      {policyDraft ? (
        <form className="noa-cost-pricing__policy" onSubmit={savePolicy}>
          <fieldset>
            <legend>حالت قیمت‌گذاری چت</legend>
            {(Object.keys(MODE_LABELS) as NoaChatPricingMode[]).map((mode) => (
              <label key={mode} className="noa-switch">
                <input type="radio" name="noa-chat-mode" value={mode} checked={policyDraft.chatPricingMode === mode}
                  onChange={() => setPolicyDraft({ ...policyDraft, chatPricingMode: mode })} />
                <span><strong>{MODE_LABELS[mode].title}</strong> — {MODE_LABELS[mode].help}</span>
              </label>
            ))}
          </fieldset>
          <div className="noa-cost-pricing__grid">
            <label htmlFor="noa-markup"><span>درصد سود</span>
              <input id="noa-markup" type="text" inputMode="decimal" value={policyDraft.markupPercent}
                onChange={(event) => setPolicyDraft({ ...policyDraft, markupPercent: cleanDecimal(event.target.value) })} />
            </label>
            <label htmlFor="noa-fallback-model"><span>مدل جایگزین برای مدل بی‌قیمت</span>
              <select id="noa-fallback-model" value={policyDraft.fallbackModelKey}
                onChange={(event) => setPolicyDraft({ ...policyDraft, fallbackModelKey: event.target.value })}>
                {data?.modelCosts.map((model) => <option key={model.modelKey} value={model.modelKey}>{model.modelKey}</option>)}
              </select>
            </label>
            <label htmlFor="noa-rate-min"><span>کف نرخ دلار (تومان)</span>
              <input id="noa-rate-min" type="text" inputMode="decimal" value={policyDraft.rateMinToman}
                onChange={(event) => setPolicyDraft({ ...policyDraft, rateMinToman: cleanDecimal(event.target.value) })} />
            </label>
            <label htmlFor="noa-rate-max"><span>سقف نرخ دلار (تومان)</span>
              <input id="noa-rate-max" type="text" inputMode="decimal" value={policyDraft.rateMaxToman}
                onChange={(event) => setPolicyDraft({ ...policyDraft, rateMaxToman: cleanDecimal(event.target.value) })} />
            </label>
            <label htmlFor="noa-rate-jump"><span>حداکثر پرش خودکار (٪)</span>
              <input id="noa-rate-jump" type="text" inputMode="decimal" value={policyDraft.maxRateJumpPercent}
                onChange={(event) => setPolicyDraft({ ...policyDraft, maxRateJumpPercent: cleanDecimal(event.target.value) })} />
            </label>
            <label htmlFor="noa-rate-stale"><span>هشدار کهنگی نرخ (دقیقه)</span>
              <input id="noa-rate-stale" type="text" inputMode="numeric" value={String(policyDraft.rateStaleAfterMinutes)}
                onChange={(event) => setPolicyDraft({ ...policyDraft, rateStaleAfterMinutes: Number(toAsciiDigits(event.target.value).replace(/\D/g, '')) || 0 })} />
            </label>
          </div>
          <Button type="submit" loading={savingKey === 'policy'} disabled={Boolean(savingKey)}>ذخیرهٔ سیاست</Button>
        </form>
      ) : null}

      </>) : null}

      {part === 'models' ? (<>
      <h4>هزینهٔ مدل‌ها <small>(دلار برای هر یک میلیون توکن)</small></h4>
      <div className="noa-cost-pricing__table-wrap">
        <table className="noa-cost-pricing__table">
          <thead><tr><th scope="col">مدل</th><th scope="col">ورودی</th><th scope="col">خروجی</th><th scope="col">فعال</th><th scope="col"><span className="sr-only">ذخیره</span></th></tr></thead>
          <tbody>
            {Object.values(modelDrafts).map((model) => (
              <tr key={model.modelKey}>
                <th scope="row" dir="ltr">{model.modelKey}{model.note ? <small>{model.note}</small> : null}</th>
                <td><input aria-label={`هزینهٔ ورودی ${model.modelKey}`} type="text" inputMode="decimal" dir="ltr" value={model.inputUsdPerMillion}
                  onChange={(event) => setModelDrafts({ ...modelDrafts, [model.modelKey]: { ...model, inputUsdPerMillion: cleanDecimal(event.target.value) } })} /></td>
                <td><input aria-label={`هزینهٔ خروجی ${model.modelKey}`} type="text" inputMode="decimal" dir="ltr" value={model.outputUsdPerMillion}
                  onChange={(event) => setModelDrafts({ ...modelDrafts, [model.modelKey]: { ...model, outputUsdPerMillion: cleanDecimal(event.target.value) } })} /></td>
                <td><input aria-label={`فعال بودن ${model.modelKey}`} type="checkbox" checked={model.isActive}
                  onChange={(event) => setModelDrafts({ ...modelDrafts, [model.modelKey]: { ...model, isActive: event.target.checked } })} /></td>
                <td><Button type="button" size="sm" disabled={Boolean(savingKey)}
                  onClick={() => void run(`model:${model.modelKey}`, async () => {
                    await saveAdminNoaModelCost({ ...model, expectedVersion: model.version });
                    return `هزینهٔ ${model.modelKey} ذخیره شد.`;
                  })}>ذخیره</Button></td>
              </tr>
            ))}
            <tr>
              <th scope="row"><input aria-label="شناسهٔ مدل جدید" type="text" dir="ltr" placeholder="model-id" value={newModel.modelKey}
                onChange={(event) => setNewModel({ ...newModel, modelKey: event.target.value.trim() })} /></th>
              <td><input aria-label="هزینهٔ ورودی مدل جدید" type="text" inputMode="decimal" dir="ltr" value={newModel.inputUsdPerMillion}
                onChange={(event) => setNewModel({ ...newModel, inputUsdPerMillion: cleanDecimal(event.target.value) })} /></td>
              <td><input aria-label="هزینهٔ خروجی مدل جدید" type="text" inputMode="decimal" dir="ltr" value={newModel.outputUsdPerMillion}
                onChange={(event) => setNewModel({ ...newModel, outputUsdPerMillion: cleanDecimal(event.target.value) })} /></td>
              <td />
              <td><Button type="button" size="sm" disabled={Boolean(savingKey) || !newModel.modelKey || !newModel.inputUsdPerMillion || !newModel.outputUsdPerMillion}
                onClick={() => void run('model:new', async () => {
                  await saveAdminNoaModelCost({ ...newModel, isActive: true });
                  setNewModel({ modelKey: '', inputUsdPerMillion: '', outputUsdPerMillion: '' });
                  return 'مدل جدید اضافه شد.';
                })}>افزودن</Button></td>
            </tr>
          </tbody>
        </table>
      </div>

      </>) : null}

      {part === 'actions' ? (<>
      <h4>هزینهٔ دلاری هر واحد عملیات</h4>
      <p className="noa-cost-pricing__hint">با روشن کردن «خودکار»، قیمت نوآی آن عملیات با هر تغییر نرخ دلار یا سود دوباره محاسبه می‌شود.</p>
      <div className="noa-pricing-grid">
        {Object.values(actionDrafts).map((action) => (
          <article className="noa-pricing-card" key={action.actionKey}>
            <div className="noa-pricing-card__head">
              <strong>{ACTION_LABELS[action.actionKey] || action.actionKey}</strong>
              <label className="noa-switch">
                <input type="checkbox" checked={action.autoPrice}
                  onChange={(event) => setActionDrafts({ ...actionDrafts, [action.actionKey]: { ...action, autoPrice: event.target.checked } })} />
                <span>خودکار</span>
              </label>
            </div>
            <label htmlFor={`noa-action-cost-${action.actionKey}`}>
              <span>هزینهٔ دلاری هر واحد</span>
              <input id={`noa-action-cost-${action.actionKey}`} type="text" inputMode="decimal" dir="ltr" value={action.usdUnitCost || ''}
                onChange={(event) => setActionDrafts({ ...actionDrafts, [action.actionKey]: { ...action, usdUnitCost: cleanDecimal(event.target.value) || null } })} />
            </label>
            <div className="noa-pricing-card__footer">
              <small>نسخه {action.version}</small>
              <Button type="button" size="sm" disabled={Boolean(savingKey)}
                onClick={() => void run(`action:${action.actionKey}`, async () => {
                  await saveAdminNoaActionCost({ actionKey: action.actionKey, usdUnitCost: action.usdUnitCost, autoPrice: action.autoPrice, expectedVersion: action.version });
                  return 'هزینهٔ عملیات ذخیره شد.';
                })}>ذخیره</Button>
            </div>
          </article>
        ))}
      </div>

      </>) : null}

      {part === 'report' ? (<>
      <h4>گزارش ۷ روز اخیر</h4>
      <div className="noa-cost-pricing__table-wrap">
        <table className="noa-cost-pricing__table">
          <thead>
            <tr><th scope="col">عملیات</th><th scope="col">حالت</th><th scope="col">تعداد</th><th scope="col">کسرشده (نوآ)</th>
              <th scope="col">از سهمیه رایگان</th><th scope="col">وصول‌نشده</th><th scope="col">قیمت توکنی (سایه)</th></tr>
          </thead>
          <tbody>
            {report?.rows.map((row) => (
              <tr key={`${row.actionKey}:${row.pricingMode}`}>
                <th scope="row">{ACTION_LABELS[row.actionKey] || row.actionKey}</th>
                <td>{row.pricingMode === 'token' ? 'توکنی' : 'ثابت'}</td>
                <td>{formatDecimalFa(String(row.reservations))}</td>
                <td>{formatDecimalFa(row.chargedNoa)}</td>
                <td>{formatDecimalFa(row.freeNoa)}</td>
                <td>{formatDecimalFa(row.uncollectedNoa)}</td>
                <td>{row.shadowSamples ? `${formatDecimalFa(row.shadowTokenNoa)} (${formatDecimalFa(String(row.shadowSamples))} نمونه)` : '—'}</td>
              </tr>
            ))}
            {report && report.rows.length === 0 ? <tr><td colSpan={7}>در این بازه عملیات پرداخت‌شده‌ای نیست.</td></tr> : null}
          </tbody>
        </table>
      </div>

      </>) : null}

      {part === 'rate' ? (<>
      <h4>آخرین نرخ‌های خوانده‌شده</h4>
      <ul className="noa-cost-pricing__rates">
        {data?.recentRates.slice(0, 8).map((rate) => (
          <li key={rate.rateId}>
            <span>{formatTomanFa(rate.tomanPerUsd)}</span>
            <span>{STATUS_LABELS[rate.status]}{rate.reason ? ` · ${REASON_LABELS[rate.reason] || rate.reason}` : ''}</span>
            <small>{rate.source === 'manual' ? 'دستی' : rate.source} · {formatDate(rate.observedAt)}</small>
          </li>
        ))}
      </ul>
      </>) : null}
    </div>
  );
}

export default NoaCostPricingAdmin;
