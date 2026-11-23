import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, InlineMessage } from '../../design-system/components';
import { handleAdminResponse } from '../admin.types';
import '../dashboard/DashboardTab.css';
import './UserTimelineTab.css';
import UserDetail from './UserDetail';
import {
  HEALTH_LABELS,
  USER_FILTERS,
  faNumber,
  formatRelative,
  type UserFilter,
  type UserRow,
  type UsersPayload
} from './userTimeline.model';

const PAGE_SIZE = 50;
const LIST_ERROR = 'بارگذاری فهرست کاربران ناموفق بود.';

export type UserTimelineTabProps = {
  /** Preselects a user (e.g. navigating from the errors tab). */
  initialUserId?: string | null;
  /** Called once the initial user has been applied so the parent can clear it. */
  onConsumedInitialUser?: () => void;
};

function UserRowButton({ user, onOpen }: { user: UserRow; onOpen: (id: string) => void }) {
  const counters: Array<[string, number]> = [
    ['خطا', user.errors7d],
    ['درخواست ناموفق', user.failedRequests7d],
    ['تولید ناموفق', user.failedGenerations7d]
  ];
  return (
    <button type="button" className={`utl-row utl-row--${user.health}`} onClick={() => onOpen(user.userId)}>
      <span className="utl-row__who">
        <strong className={user.name ? undefined : 'is-muted'}>{user.name || 'بدون نام'}</strong>
        <span dir="ltr" className="utl-row__phone">{user.phoneMasked || '—'}</span>
      </span>
      <span className="utl-row__counters">
        {counters.filter(([, count]) => count > 0).map(([label, count]) => (
          <span key={label} className="utl-counter">{label}: <strong>{faNumber(count)}</strong></span>
        ))}
      </span>
      <span className="utl-row__active">
        <small>آخرین فعالیت</small>
        <span>{formatRelative(user.lastActive)}</span>
      </span>
      <span className="utl-row__badges">
        {user.isBanned ? <span className="utl-badge utl-badge--banned">مسدود</span> : null}
        <span className={`utl-badge utl-badge--${user.health}`}>{HEALTH_LABELS[user.health] || user.health}</span>
      </span>
    </button>
  );
}

export default function UserTimelineTab({ initialUserId = null, onConsumedInitialUser }: UserTimelineTabProps = {}) {
  const [selectedUserId, setSelectedUserId] = useState<string | null>(initialUserId || null);
  const [filter, setFilter] = useState<UserFilter>('all');
  const [searchInput, setSearchInput] = useState('');
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<UserRow[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [loading, setLoading] = useState(!initialUserId);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const seq = useRef(0);
  const consumed = useRef(false);

  // Tell the parent the preselected user was applied, once.
  useEffect(() => {
    if (initialUserId && !consumed.current) {
      consumed.current = true;
      onConsumedInitialUser?.();
    }
  }, [initialUserId, onConsumedInitialUser]);

  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(searchInput.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const listVisible = selectedUserId === null;

  const fetchPage = useCallback(async (offset: number) => {
    const params = new URLSearchParams({ filter, limit: String(PAGE_SIZE), offset: String(offset) });
    if (query) params.set('q', query);
    const response = await fetch(`/api/admin/monitoring/users?${params.toString()}`, { credentials: 'include' });
    const result = await handleAdminResponse(response, LIST_ERROR);
    return result.ok ? (result.data as UsersPayload) : null;
  }, [filter, query]);

  const load = useCallback(async () => {
    const id = ++seq.current;
    setLoading(true);
    setLoadingMore(false);
    setError('');
    try {
      const page = await fetchPage(0);
      if (id === seq.current && page) {
        setItems(page.items || []);
        setTotal(page.meta?.total ?? (page.items || []).length);
      }
    } catch (err) {
      if (id === seq.current) setError(err instanceof Error ? err.message : LIST_ERROR);
    } finally {
      if (id === seq.current) setLoading(false);
    }
  }, [fetchPage]);

  // Filters live in this component, so they survive opening/closing a user.
  useEffect(() => {
    if (listVisible) void load();
  }, [listVisible, load]);

  const loadMore = async () => {
    if (loadingMore) return;
    const id = ++seq.current;
    setLoadingMore(true);
    setError('');
    try {
      const page = await fetchPage(items.length);
      if (id === seq.current && page) {
        setItems((current) => [...current, ...(page.items || [])]);
        setTotal(page.meta?.total ?? null);
      }
    } catch (err) {
      if (id === seq.current) setError(err instanceof Error ? err.message : LIST_ERROR);
    } finally {
      if (id === seq.current) setLoadingMore(false);
    }
  };

  const closeDetail = useCallback(() => setSelectedUserId(null), []);

  if (selectedUserId) {
    return (
      <div className="utl-center monitoring-center">
        <UserDetail key={selectedUserId} userId={selectedUserId} onBack={closeDetail} />
      </div>
    );
  }

  const hasMore = total !== null && items.length < total;

  return (
    <div className="utl-center monitoring-center" aria-busy={loading}>
      <section className="monitoring-toolbar utl-toolbar" aria-label="کنترل‌های فهرست کاربران">
        <div className="monitoring-toolbar__intro">
          <div>
            <h3>پرونده کاربران</h3>
            <p>کاربران بر اساس سلامت مرتب شده‌اند؛ کاربران دارای مشکل بالاتر هستند. برای دیدن خط زمانی روی هر کاربر بزنید.</p>
          </div>
        </div>
        <div className="monitoring-toolbar__controls">
          <label className="utl-search">
            <span>جست‌وجو</span>
            <input
              type="search"
              dir="auto"
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder="نام، تلفن یا شناسه کاربر"
              aria-label="جست‌وجوی کاربران"
            />
          </label>
          <div className="utl-segment" role="group" aria-label="فیلتر کاربران">
            {USER_FILTERS.map((option) => (
              <button
                key={option.value}
                type="button"
                className={filter === option.value ? 'is-on' : ''}
                aria-pressed={filter === option.value}
                onClick={() => setFilter(option.value)}
              >
                {option.label}
              </button>
            ))}
          </div>
          <Button variant="secondary" size="sm" onClick={() => void load()} disabled={loading}>
            {loading ? 'در حال بروزرسانی' : 'بروزرسانی'}
          </Button>
        </div>
      </section>

      {error ? <InlineMessage text={error} variant="error" /> : null}

      {loading && items.length === 0 ? (
        <div className="utl-skeleton" aria-label="در حال بارگذاری کاربران"><div /><div /><div /><div /></div>
      ) : null}

      {!loading && total === 0 && !error ? (
        <div className="utl-empty">
          <strong>کاربری پیدا نشد</strong>
          <span>جست‌وجو یا فیلتر را تغییر دهید.</span>
        </div>
      ) : null}

      {items.length ? (
        <>
          {total !== null ? <p className="utl-count">{faNumber(items.length)} از {faNumber(total)} کاربر</p> : null}
          <ul className="utl-list">
            {items.map((user) => (
              <li key={user.userId}><UserRowButton user={user} onOpen={setSelectedUserId} /></li>
            ))}
          </ul>
        </>
      ) : null}

      {hasMore ? (
        <div className="utl-more">
          <Button variant="secondary" size="sm" onClick={() => void loadMore()} disabled={loadingMore || loading}>
            {loadingMore ? 'در حال بارگذاری' : 'نمایش بیشتر'}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
