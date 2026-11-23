import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, InlineMessage } from '../../design-system/components';
import { handleAdminResponse } from '../admin.types';
import CopyButton from './CopyButton';
import {
  EVENT_LABELS,
  KIND_CHIPS,
  KIND_LABELS,
  RANGE_OPTIONS,
  buildChips,
  faNumber,
  formatDate,
  formatDateTime,
  formatRelative,
  formatTime,
  groupByDay,
  type TimelineEvent,
  type TimelinePayload,
  type TimelineRange,
  type TimelineSummary
} from './userTimeline.model';

const FALLBACK_ERROR = 'بارگذاری پرونده کاربر ناموفق بود.';

type StatTileProps = { label: string; value: number; failed?: number; extra?: string };

function StatTile({ label, value, failed = 0, extra }: StatTileProps) {
  return (
    <div className={`utl-tile${failed > 0 ? ' utl-tile--bad' : ''}`}>
      <span className="utl-tile__label">{label}</span>
      <strong className="utl-tile__value">{faNumber(value)}</strong>
      {failed > 0 ? <span className="utl-tile__bad">{faNumber(failed)} ناموفق</span> : null}
      {extra ? <span className="utl-tile__extra">{extra}</span> : null}
    </div>
  );
}

function SummaryStrip({ summary }: { summary: TimelineSummary }) {
  return (
    <div className="utl-tiles" aria-label="خلاصه فعالیت">
      <StatTile
        label="درخواست‌ها"
        value={summary.requests}
        failed={summary.failedRequests}
        extra={summary.serverErrors > 0 ? `${faNumber(summary.serverErrors)} خطای سرور` : undefined}
      />
      <StatTile label="خطای ثبت‌شده" value={summary.errorsLogged} failed={summary.errorsLogged} />
      <StatTile label="پیام‌های چت" value={summary.chatMessagesSent} />
      <StatTile label="تصویرها" value={summary.images.total} failed={summary.images.failed} />
      <StatTile label="ویدیوها" value={summary.videos.total} failed={summary.videos.failed} />
      <StatTile label="تیکت‌ها" value={summary.supportTickets} />
    </div>
  );
}

function EventItem({ event }: { event: TimelineEvent }) {
  const known = EVENT_LABELS[event.type];
  const chips = buildChips(event.detail);
  const severity = event.severity === 'error' || event.severity === 'warning' ? event.severity : 'info';
  return (
    <li className={`utl-event utl-event--${severity}`} data-severity={severity}>
      <time className="utl-event__time" dateTime={event.timestamp}>{formatTime(event.timestamp)}</time>
      <span className="utl-event__dot" aria-hidden="true" />
      <div className="utl-event__body">
        <div className="utl-event__head">
          <strong className={`utl-event__title${known ? '' : ' is-unknown'}`} dir={known ? undefined : 'ltr'}>
            {known || event.type}
          </strong>
          <span className="utl-event__kind">{KIND_LABELS[event.kind] || event.kind}</span>
        </div>
        {chips.length ? (
          <ul className="utl-chips">
            {chips.map((chip) => (
              <li key={chip.key} className={`utl-chip${chip.tone ? ` utl-chip--${chip.tone}` : ''}${chip.key === 'message' ? ' utl-chip--wide' : ''}`}>
                <span className="utl-chip__label">{chip.label}</span>
                <span className="utl-chip__value" dir={chip.ltr ? 'ltr' : 'auto'}>{chip.value}</span>
                {chip.copy ? <CopyButton value={chip.value} label={`کپی ${chip.label}: ${chip.value}`} /> : null}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </li>
  );
}

type UserDetailProps = {
  userId: string;
  onBack: () => void;
};

export default function UserDetail({ userId, onBack }: UserDetailProps) {
  const [range, setRange] = useState<TimelineRange>('7d');
  const [selectedKinds, setSelectedKinds] = useState<string[]>([]);
  const [onlyProblems, setOnlyProblems] = useState(false);
  const [data, setData] = useState<TimelinePayload | null>(null);
  const [events, setEvents] = useState<TimelineEvent[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [notFound, setNotFound] = useState(false);
  const seq = useRef(0);
  const backRef = useRef<HTMLButtonElement>(null);

  const kindsParam = useMemo(
    () => KIND_CHIPS.filter((chip) => selectedKinds.includes(chip.key)).flatMap((chip) => chip.kinds).join(','),
    [selectedKinds]
  );

  const fetchPage = useCallback(async (before?: string) => {
    const params = new URLSearchParams({ range, limit: '100' });
    if (kindsParam) params.set('kinds', kindsParam);
    if (before) params.set('before', before);
    const response = await fetch(
      `/api/admin/monitoring/users/${encodeURIComponent(userId)}/timeline?${params.toString()}`,
      { credentials: 'include' }
    );
    if (response.status === 404) return 'not-found' as const;
    const result = await handleAdminResponse(response, FALLBACK_ERROR);
    return result.ok ? (result.data as TimelinePayload) : null;
  }, [userId, range, kindsParam]);

  const load = useCallback(async () => {
    const id = ++seq.current;
    setLoading(true);
    setLoadingMore(false);
    setError('');
    setNotFound(false);
    try {
      const page = await fetchPage();
      if (id !== seq.current) return;
      if (page === 'not-found') {
        setNotFound(true);
        setData(null);
        setEvents([]);
        setCursor(null);
      } else if (page) {
        setData(page);
        setEvents(page.events || []);
        setCursor(page.nextCursor || null);
      }
    } catch (err) {
      if (id === seq.current) setError(err instanceof Error ? err.message : FALLBACK_ERROR);
    } finally {
      if (id === seq.current) setLoading(false);
    }
  }, [fetchPage]);

  useEffect(() => {
    void load();
  }, [load]);

  const loadMore = async () => {
    if (!cursor || loadingMore) return;
    const id = ++seq.current;
    setLoadingMore(true);
    setError('');
    try {
      const page = await fetchPage(cursor);
      if (id !== seq.current) return;
      if (page && page !== 'not-found') {
        setEvents((current) => [...current, ...(page.events || [])]);
        setCursor(page.nextCursor || null);
      }
    } catch (err) {
      if (id === seq.current) setError(err instanceof Error ? err.message : FALLBACK_ERROR);
    } finally {
      if (id === seq.current) setLoadingMore(false);
    }
  };

  useEffect(() => {
    backRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      const target = event.target as HTMLElement | null;
      if (target && ['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName)) return;
      onBack();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onBack]);

  const toggleKind = (key: string) =>
    setSelectedKinds((current) => (current.includes(key) ? current.filter((item) => item !== key) : [...current, key]));

  const visibleEvents = useMemo(
    () => (onlyProblems ? events.filter((event) => event.severity === 'warning' || event.severity === 'error') : events),
    [events, onlyProblems]
  );
  const groups = useMemo(() => groupByDay(visibleEvents), [visibleEvents]);

  const user = data?.user;
  const summary = data?.summary;
  const lastError = summary?.lastError;

  return (
    <div className="utl-detail" aria-busy={loading}>
      <div className="utl-back-row">
        <button ref={backRef} type="button" className="utl-back" onClick={onBack}>
          <span aria-hidden="true">→</span> بازگشت به فهرست کاربران
        </button>
      </div>

      {error ? <InlineMessage text={error} variant="error" /> : null}

      {notFound ? (
        <div className="utl-empty">
          <strong>کاربر پیدا نشد</strong>
          <span>ممکن است این کاربر حذف شده باشد یا شناسه نادرست باشد.</span>
        </div>
      ) : null}

      {loading && !data && !notFound && !error ? (
        <div className="utl-skeleton" aria-label="در حال بارگذاری پرونده"><div /><div /><div /><div /></div>
      ) : null}

      {user ? (
        <header className="utl-head">
          <div className="utl-head__who">
            <h3>{user.name || 'بدون نام'}</h3>
            {user.isBanned ? <span className="utl-badge utl-badge--banned">مسدود</span> : null}
          </div>
          <dl className="utl-head__meta">
            <div><dt>تلفن</dt><dd dir="ltr">{user.phoneMasked || '—'}</dd></div>
            {user.age !== null && user.age !== undefined ? <div><dt>سن</dt><dd>{faNumber(user.age)} سال</dd></div> : null}
            <div><dt>ثبت‌نام</dt><dd>{formatDate(user.registeredAt)}</dd></div>
            <div><dt>آخرین فعالیت</dt><dd>{formatRelative(user.lastActive)}</dd></div>
          </dl>
        </header>
      ) : null}

      {summary ? <SummaryStrip summary={summary} /> : null}

      {lastError ? (
        <div className="utl-lasterror" role="note">
          <div>
            <strong>آخرین خطا</strong>
            <span>{formatRelative(lastError.timestamp)} · {formatDateTime(lastError.timestamp)}</span>
          </div>
          <div className="utl-lasterror__info">
            <code dir="ltr">{lastError.type}</code>
            {lastError.endpoint ? <code dir="ltr">{lastError.endpoint}</code> : null}
            {lastError.requestId ? (
              <span className="utl-lasterror__req">
                <code dir="ltr">{lastError.requestId}</code>
                <CopyButton value={lastError.requestId} label={`کپی شناسه درخواست: ${lastError.requestId}`} />
              </span>
            ) : null}
          </div>
        </div>
      ) : null}

      {!notFound ? (
        <section className="utl-controls" aria-label="فیلتر خط زمانی">
          <label className="utl-field">
            <span>بازه</span>
            <select value={range} onChange={(event) => setRange(event.target.value as TimelineRange)} aria-label="بازه زمانی">
              {RANGE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>
          <div className="utl-kinds" role="group" aria-label="نوع رویداد">
            {KIND_CHIPS.map((chip) => (
              <button
                key={chip.key}
                type="button"
                className={`utl-kind${selectedKinds.includes(chip.key) ? ' is-on' : ''}`}
                aria-pressed={selectedKinds.includes(chip.key)}
                onClick={() => toggleKind(chip.key)}
              >
                {chip.label}
              </button>
            ))}
          </div>
          <label className="utl-toggle">
            <input type="checkbox" checked={onlyProblems} onChange={(event) => setOnlyProblems(event.target.checked)} />
            <span>فقط مشکل‌ها</span>
          </label>
        </section>
      ) : null}

      {data && groups.length === 0 && !loading ? (
        <div className="utl-empty">
          <strong>{onlyProblems && events.length ? 'مشکلی در این بخش دیده نشد' : 'رویدادی در این بازه ثبت نشده'}</strong>
          <span>{onlyProblems && events.length ? 'همهٔ رویدادهای بارگذاری‌شده عادی هستند.' : 'بازه یا نوع رویداد را تغییر دهید.'}</span>
        </div>
      ) : null}

      {groups.length ? (
        <div className={`utl-timeline${loading ? ' is-loading' : ''}`}>
          {groups.map((group) => (
            <section key={group.key} className="utl-day" aria-label={group.label}>
              <h4 className="utl-day__head">{group.label}</h4>
              <ol className="utl-events">
                {group.events.map((event) => <EventItem key={event.id} event={event} />)}
              </ol>
            </section>
          ))}
        </div>
      ) : null}

      {cursor ? (
        <div className="utl-more">
          <Button variant="secondary" size="sm" onClick={() => void loadMore()} disabled={loadingMore || loading}>
            {loadingMore ? 'در حال بارگذاری' : 'نمایش بیشتر'}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
