import Icon from '../../components/Icon';
import { Button } from '../../design-system/components';
import type { AdminTicketSummary } from './supportAdmin.model';
import { formatElapsed, formatNumber, formatRelative, formatDateTime } from './supportAdmin.utils';
import { AssigneeAvatar, CategoryChip, PriorityBadge, SkeletonLines, StatusBadge } from './SupportBits';

type Props = {
  items: AdminTicketSummary[];
  total: number;
  page: number;
  pageSize: number;
  loading: boolean;
  refreshing: boolean;
  error: string;
  onRetry: () => void;
  selectedId: string;
  cursorId: string;
  checked: Set<string>;
  me: string;
  now: Date;
  pendingCount: number;
  hasFilters: boolean;
  onApplyPending: () => void;
  onOpen: (id: string) => void;
  onToggle: (id: string) => void;
  onToggleAll: (checked: boolean) => void;
  onPage: (page: number) => void;
  onClearFilters: () => void;
};

export default function TicketList({
  items, total, page, pageSize, loading, refreshing, error, onRetry, selectedId, cursorId, checked, me, now,
  pendingCount, hasFilters, onApplyPending, onOpen, onToggle, onToggleAll, onPage, onClearFilters
}: Props) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const allChecked = items.length > 0 && items.every((item) => checked.has(item.id));
  const someChecked = !allChecked && items.some((item) => checked.has(item.id));

  return (
    <div className="st-list" aria-busy={loading || refreshing}>
      <div className="st-list__head">
        <label className="st-check">
          <input
            type="checkbox"
            checked={allChecked}
            ref={(node) => { if (node) node.indeterminate = someChecked; }}
            onChange={(event) => onToggleAll(event.target.checked)}
            disabled={!items.length}
            aria-label="انتخاب همه‌ی درخواست‌های این صفحه"
          />
        </label>
        <strong id="st-list-title">درخواست‌ها</strong>
        <span className="st-list__count" aria-live="polite">
          {loading ? '…' : error ? '—' : `${formatNumber(total)} مورد`}
          {refreshing ? <Icon name="spinner" size={14} className="st-spin" aria-hidden="true" /> : null}
        </span>
      </div>

      {pendingCount > 0 ? (
        <button type="button" className="st-new-pill" onClick={onApplyPending}>
          <Icon name="arrow-up" size={15} aria-hidden="true" />
          {`${formatNumber(pendingCount)} تیکت جدید`}
        </button>
      ) : null}

      {loading ? <SkeletonLines count={7} label="در حال بارگذاری درخواست‌ها…" /> : null}

      {!loading && error ? (
        <div className="st-state st-state--error" role="alert">
          <Icon name="alert-triangle" size={28} aria-hidden="true" />
          <p>{error}</p>
          <Button variant="secondary" size="sm" onClick={onRetry} startIcon={<Icon name="retry" size={16} />}>تلاش دوباره</Button>
        </div>
      ) : null}

      {!loading && !error && items.length === 0 ? (
        <div className="st-state">
          <Icon name="check-circle" size={30} aria-hidden="true" />
          <p>{hasFilters ? 'درخواستی با این فیلترها پیدا نشد.' : 'هیچ درخواستی برای نمایش وجود ندارد.'}</p>
          {hasFilters ? <Button variant="secondary" size="sm" onClick={onClearFilters}>نمایش همه‌ی درخواست‌های فعال</Button> : null}
        </div>
      ) : null}

      {!loading && !error && items.length > 0 ? (
        <ul className="st-list__rows" aria-labelledby="st-list-title">
          {items.map((item) => {
            const isSelected = item.id === selectedId;
            const isChecked = checked.has(item.id);
            const waitingFor = item.unanswered ? formatElapsed(item.awaitingSince, now) : '';
            return (
              <li
                key={item.id}
                className={[
                  'st-row',
                  isSelected ? 'is-selected' : '',
                  item.id === cursorId ? 'is-cursor' : '',
                  isChecked ? 'is-checked' : '',
                  item.unanswered ? 'is-unanswered' : '',
                  item.overdue ? 'is-overdue' : ''
                ].filter(Boolean).join(' ')}
              >
                <label className="st-check st-row__check">
                  <input type="checkbox" checked={isChecked} onChange={() => onToggle(item.id)} aria-label={`انتخاب ${item.code}`} />
                </label>
                <button
                  type="button"
                  className="st-row__main"
                  data-ticket-open={item.id}
                  aria-current={isSelected ? 'true' : undefined}
                  onClick={() => onOpen(item.id)}
                >
                  <span className="st-row__line st-row__line--top">
                    <span className="st-row__code" dir="ltr">{item.code}</span>
                    {item.unanswered ? <span className="st-dot" title="پیام کاربر بی‌پاسخ مانده"><span className="st-visually-hidden">پیام جدید کاربر</span></span> : null}
                    <time className="st-row__time" dateTime={item.lastMessageAt || undefined} title={formatDateTime(item.lastMessageAt)}>
                      {formatRelative(item.lastMessageAt, now)}
                    </time>
                  </span>
                  <span className="st-row__subject" title={item.subject}>{item.subject}</span>
                  <span className="st-row__user">
                    <span>{item.userName || 'کاربر بی‌نام'}</span>
                    {item.userPhone ? <span className="st-row__phone" dir="ltr">{item.userPhone}</span> : null}
                  </span>
                  <span className="st-row__meta">
                    <StatusBadge status={item.status} />
                    <PriorityBadge priority={item.priority} quiet />
                    <CategoryChip category={item.category} />
                    {item.overdue ? (
                      <span className="st-badge st-badge--overdue">{`معوق · ${waitingFor}`}</span>
                    ) : waitingFor ? (
                      <span className="st-badge st-badge--waiting">{`در انتظار ${waitingFor}`}</span>
                    ) : null}
                    <span className="st-row__spacer" />
                    <AssigneeAvatar username={item.assignedAdminUsername} me={me} />
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}

      {!loading && !error && total > pageSize ? (
        <nav className="st-pager" aria-label="صفحه‌بندی درخواست‌ها">
          <Button variant="ghost" size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)} startIcon={<Icon name="chevron-right" size={16} />}>قبلی</Button>
          <span>{`صفحه‌ی ${formatNumber(page)} از ${formatNumber(pages)}`}</span>
          <Button variant="ghost" size="sm" disabled={page >= pages} onClick={() => onPage(page + 1)} endIcon={<Icon name="chevron-left" size={16} />}>بعدی</Button>
        </nav>
      ) : null}
    </div>
  );
}
