import Icon from './Icon';
import { Button, Dialog } from '../design-system/components';
import { formatDecimalFa } from '../noa/decimal';
import type { InsufficientBalanceDetails } from '../noa/insufficientBalance';
import type { NoaDailyFree } from '../noa/noa.types';
import './InsufficientBalanceDialog.css';

type Props = {
  open: boolean;
  billingError: InsufficientBalanceDetails | null;
  onClose: () => void;
  onOpenWallet: () => void;
  dailyFree?: NoaDailyFree | null;
};

// Chat and image reading are the actions the daily allowance covers.
const FREE_ELIGIBLE_ACTIONS = new Set(['text_chat', 'image_understanding']);

const actionLabels: Record<string, string> = {
  text_chat: 'ادامه‌ی گفتگو',
  image_understanding: 'خواندن تصویر',
  image_generation: 'ساخت تصویر',
  image_edit: 'ویرایش تصویر',
  image_to_image: 'ویرایش تصویر',
  video_generation: 'ساخت ویدیو',
  web_search: 'جستجو در اینترنت'
};

const formatNoa = (value?: string) => value ? `${formatDecimalFa(value)} نوآ` : '—';

export default function InsufficientBalanceDialog({ open, billingError, onClose, onOpenWallet, dailyFree = null }: Props) {
  const freeRefillsTomorrow = Boolean(
    dailyFree?.enabled &&
    Number(dailyFree.remainingNoa) <= 0 &&
    FREE_ELIGIBLE_ACTIONS.has(billingError?.actionKey || 'text_chat')
  );
  const actionLabel = actionLabels[billingError?.actionKey || ''] || 'این درخواست';
  const hasBreakdown = Boolean(
    billingError?.balanceNoa || billingError?.requiredNoa || billingError?.shortfallNoa
  );

  return (
    <Dialog
      open={open}
      title="اعتبار نوآ کافی نیست"
      onClose={onClose}
      showFooter={false}
      panelClassName="insufficient-balance-dialog"
    >
      <div className="insufficient-balance-dialog__content" dir="rtl">
        <span className="insufficient-balance-dialog__icon" aria-hidden="true">
          <Icon name="credit-card" size={24} />
        </span>
        <p className="insufficient-balance-dialog__lead">
          برای {actionLabel}، اعتبار کیف پولت کافی نیست.
        </p>

        {hasBreakdown ? (
          <dl className="insufficient-balance-dialog__breakdown" aria-label="جزئیات اعتبار موردنیاز">
            <div>
              <dt>موجودی فعلی</dt>
              <dd>{formatNoa(billingError?.balanceNoa)}</dd>
            </div>
            <div>
              <dt>هزینه درخواست</dt>
              <dd>{formatNoa(billingError?.requiredNoa)}</dd>
            </div>
            {billingError?.shortfallNoa ? (
              <div className="insufficient-balance-dialog__shortfall">
                <dt>حداقل شارژ لازم</dt>
                <dd>{formatNoa(billingError.shortfallNoa)}</dd>
              </div>
            ) : null}
          </dl>
        ) : (
          <p className="insufficient-balance-dialog__hint">
            برای ادامه، کیف پول نوآ را شارژ کن و دوباره درخواستت را ثبت کن.
          </p>
        )}

        {freeRefillsTomorrow ? (
          <p className="insufficient-balance-dialog__hint">
            پیام‌های رایگان امروزت تموم شده؛ فردا دوباره پر می‌شن.
          </p>
        ) : null}

        <p className="insufficient-balance-dialog__hint">
          اگه خودت نمی‌تونی شارژ کنی، این صفحه رو به مامان یا بابات نشون بده.
        </p>

        <p className="insufficient-balance-dialog__preserve" role="status">
          ایده و تنظیماتت حفظ شده‌اند.
        </p>

        <div className="insufficient-balance-dialog__actions">
          <Button
            type="button"
            startIcon={<Icon name="credit-card" size={18} />}
            onClick={onOpenWallet}
          >
            شارژ کیف پول
          </Button>
          <Button type="button" variant="secondary" onClick={onClose}>
            بازگشت و ویرایش
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
