import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Button, InlineMessage } from '../../design-system/components';
import { handleAdminResponse } from '../admin.types';
import '../dashboard/DashboardTab.css';
import './ErrorsTab.css';

type ErrorRange = '24h' | '7d' | '30d' | '90d';
type GroupStatus = 'new' | 'acknowledged' | 'resolved';
type StatusFilter = 'all' | GroupStatus;

type ErrorGroup = {
  fingerprint: string;
  errorType: string;
  endpoint: string | null;
  statusCode: number | null;
  count: number;
  affectedUsers: number;
  firstSeen: string;
  lastSeen: string;
  sampleMessage: string;
  status: GroupStatus;
  regressed: boolean;
};

type Occurrence = {
  id: number;
  createdAt: string;
  userId: string | null;
  requestId: string | null;
  statusCode: number | null;
  details: string;
};

type GroupDetail = {
  group: ErrorGroup;
  occurrences: Occurrence[];
  timeline: Array<{ timestamp: string; count: number }>;
};

type GroupsPayload = {
  items: ErrorGroup[];
  meta: { range: string; generatedAt: string; total: number };
};

const RANGE_OPTIONS: Array<{ value: ErrorRange; label: string }> = [
  { value: '24h', label: '۲۴ ساعت' },
  { value: '7d', label: '۷ روز' },
  { value: '30d', label: '۳۰ روز' },
  { value: '90d', label: '۹۰ روز' }
];

const STATUS_FILTERS: Array<{ value: StatusFilter; label: string }> = [
  { value: 'all', label: 'همه' },
  { value: 'new', label: 'جدید' },
  { value: 'acknowledged', label: 'دیده‌شده' },
  { value: 'resolved', label: 'حل‌شده' }
];

const STATUS_LABELS: Record<GroupStatus, string> = {
  new: 'جدید',
  acknowledged: 'دیده‌شده',
  resolved: 'حل‌شده'
};

const faNumber = (value: number) =>
  new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 0 }).format(Number.isFinite(value) ? value : 0);

const formatDateTime = (value?: string | null) => {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('fa-IR', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  }).format(date);
};

const formatRelative = (value?: string | null) => {
  if (!value) return '—';
  const time = new Date(value).getTime();
  if (Number.isNaN(time)) return '—';
  const diff = Math.max(0, Date.now() - time);
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return 'همین الان';
  if (minutes < 60) return `${faNumber(minutes)} دقیقه پیش`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${faNumber(hours)} ساعت پیش`;
  return `${faNumber(Math.floor(hours / 24))} روز پیش`;
};

const formatTimelineLabel = (value: string, range: ErrorRange) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(
    'fa-IR',
    range === '24h' ? { hour: '2-digit', minute: '2-digit' } : { month: 'short', day: 'numeric' }
  ).format(date);
};

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard unavailable */
    }
  };
  return (
    <button type="button" className="errors-copy" onClick={() => void copy()} aria-label={label}>
      {copied ? 'کپی شد' : 'کپی'}
    </button>
  );
}

function IdCell({ value, label, onOpen }: { value: string | null; label: string; onOpen?: (id: string) => void }) {
  if (!value) return <span className="errors-muted">—</span>;
  return (
    <span className="errors-id">
      <code dir="ltr" title={value}>{value}</code>
      <CopyButton value={value} label={`${label}: ${value}`} />
      {onOpen ? (
        <button type="button" className="errors-link" onClick={() => onOpen(value)} aria-label={`پرونده کاربر ${value}`}>
          پرونده
        </button>
      ) : null}
    </span>
  );
}

function StatusBadges({ group }: { group: ErrorGroup }) {
  return (
    <span className="errors-badges">
      <span className={`errors-badge errors-badge--${group.status}`}>{STATUS_LABELS[group.status]}</span>
      {group.regressed ? <span className="errors-badge errors-badge--regressed">بازگشته</span> : null}
    </span>
  );
}

type DetailPanelProps = {
  fingerprint: string;
  range: ErrorRange;
  onClose: () => void;
  onChanged: () => void;
  onOpenUser?: (userId: string) => void;
};

function DetailPanel({ fingerprint, range, onClose, onChanged, onOpenUser }: DetailPanelProps) {
  const [detail, setDetail] = useState<GroupDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [updating, setUpdating] = useState(false);
  const [expanded, setExpanded] = useState<number | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const id = ++seq.current;
    setLoading(true);
    setError('');
    try {
      const response = await fetch(
        `/api/admin/monitoring/error-groups/${encodeURIComponent(fingerprint)}?range=${range}&limit=50`,
        { credentials: 'include' }
      );
      const result = await handleAdminResponse(response, 'بارگذاری جزئیات خطا ناموفق بود.');
      if (id === seq.current && result.ok) setDetail(result.data as GroupDetail);
    } catch (err) {
      if (id === seq.current) setError(err instanceof Error ? err.message : 'بارگذاری جزئیات خطا ناموفق بود.');
    } finally {
      if (id === seq.current) setLoading(false);
    }
  }, [fingerprint, range]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const changeStatus = async (status: GroupStatus) => {
    setUpdating(true);
    setError('');
    try {
      const response = await fetch(
        `/api/admin/monitoring/error-groups/${encodeURIComponent(fingerprint)}/status`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ status })
        }
      );
      const result = await handleAdminResponse(response, 'تغییر وضعیت ناموفق بود.');
      if (result.ok) {
        await load();
        onChanged();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تغییر وضعیت ناموفق بود.');
    } finally {
      setUpdating(false);
    }
  };

  const timeline = useMemo(
    () => (detail?.timeline || []).map((item) => ({ ...item, label: formatTimelineLabel(item.timestamp, range) })),
    [detail?.timeline, range]
  );
  const group = detail?.group;

  return (
    <div className="errors-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <aside className="errors-panel" role="dialog" aria-modal="true" aria-label="جزئیات گروه خطا">
        <header className="errors-panel__head">
          <div className="errors-panel__title">
            {group ? (
              <>
                <strong dir="ltr">{group.errorType}</strong>
                <span dir="ltr" className="errors-muted">{group.endpoint || '—'}</span>
              </>
            ) : <strong>جزئیات خطا</strong>}
          </div>
          <button ref={closeRef} type="button" className="errors-close" onClick={onClose} aria-label="بستن">×</button>
        </header>

        {error ? <InlineMessage text={error} variant="error" /> : null}
        {loading && !detail ? <div className="errors-skeleton" aria-label="در حال بارگذاری جزئیات"><div /><div /><div /></div> : null}

        {group ? (
          <div className="errors-panel__body">
            <div className="errors-panel__summary">
              <StatusBadges group={group} />
              <span>{faNumber(group.count)} رخداد</span>
              <span>{faNumber(group.affectedUsers)} کاربر</span>
              <span>اولین بار: {formatDateTime(group.firstSeen)}</span>
              <span>آخرین بار: {formatDateTime(group.lastSeen)}</span>
            </div>

            <div className="errors-actions">
              {group.status !== 'acknowledged' && group.status !== 'resolved' ? (
                <Button size="sm" variant="secondary" disabled={updating} onClick={() => void changeStatus('acknowledged')}>دیده شد</Button>
              ) : null}
              {group.status !== 'resolved' ? (
                <Button size="sm" disabled={updating} onClick={() => void changeStatus('resolved')}>حل شد</Button>
              ) : null}
              {group.status !== 'new' ? (
                <Button size="sm" variant="secondary" disabled={updating} onClick={() => void changeStatus('new')}>بازگشایی</Button>
              ) : null}
            </div>

            <section className="errors-section">
              <h4>پیام نمونه</h4>
              <pre className="errors-pre" dir="ltr">{group.sampleMessage || '—'}</pre>
            </section>

            {timeline.length ? (
              <section className="errors-section">
                <h4>روند رخدادها</h4>
                <div className="errors-chart" dir="ltr">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={timeline} margin={{ top: 4, right: 4, left: -22, bottom: 0 }}>
                      <CartesianGrid vertical={false} stroke="var(--monitoring-grid)" />
                      <XAxis dataKey="label" tick={{ fontSize: 11 }} minTickGap={24} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Bar dataKey="count" name="رخداد" fill="var(--monitoring-danger)" radius={[3, 3, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </section>
            ) : null}

            <section className="errors-section">
              <h4>آخرین رخدادها</h4>
              <p className="errors-hint">
                با شناسه درخواست (Request ID) می‌توانید همین درخواست را در لاگ‌ها و سایر بخش‌های پایش ردیابی کنید.
              </p>
              {!detail || detail.occurrences.length === 0 ? (
                <div className="errors-empty">رخدادی برای نمایش وجود ندارد.</div>
              ) : (
                <div className="errors-table-wrap">
                  <table className="errors-table">
                    <thead>
                      <tr>
                        <th>زمان</th>
                        <th>شناسه کاربر</th>
                        <th>شناسه درخواست</th>
                        <th>کد</th>
                        <th>جزئیات</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail?.occurrences.map((item) => (
                        <tr key={item.id}>
                          <td>{formatDateTime(item.createdAt)}</td>
                          <td><IdCell value={item.userId} label="کپی شناسه کاربر" onOpen={onOpenUser} /></td>
                          <td><IdCell value={item.requestId} label="کپی شناسه درخواست" /></td>
                          <td dir="ltr">{item.statusCode ?? '—'}</td>
                          <td>
                            {item.details ? (
                              <>
                                <button
                                  type="button"
                                  className="errors-link"
                                  aria-expanded={expanded === item.id}
                                  onClick={() => setExpanded(expanded === item.id ? null : item.id)}
                                >
                                  {expanded === item.id ? 'بستن' : 'نمایش'}
                                </button>
                                {expanded === item.id ? <pre className="errors-pre" dir="ltr">{item.details}</pre> : null}
                              </>
                            ) : <span className="errors-muted">—</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        ) : null}
      </aside>
    </div>
  );
}

export default function ErrorsTab({ onOpenUser }: { onOpenUser?: (userId: string) => void } = {}) {
  const [range, setRange] = useState<ErrorRange>('7d');
  const [status, setStatus] = useState<StatusFilter>('all');
  const [searchInput, setSearchInput] = useState('');
  const [query, setQuery] = useState('');
  const [payload, setPayload] = useState<GroupsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const seq = useRef(0);
  const lastTrigger = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(searchInput.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const load = useCallback(async () => {
    const id = ++seq.current;
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ range, status });
      if (query) params.set('q', query);
      const response = await fetch(`/api/admin/monitoring/error-groups?${params.toString()}`, { credentials: 'include' });
      const result = await handleAdminResponse(response, 'بارگذاری گروه‌های خطا ناموفق بود.');
      if (id === seq.current && result.ok) setPayload(result.data as GroupsPayload);
    } catch (err) {
      if (id === seq.current) setError(err instanceof Error ? err.message : 'بارگذاری گروه‌های خطا ناموفق بود.');
    } finally {
      if (id === seq.current) setLoading(false);
    }
  }, [range, status, query]);

  useEffect(() => {
    void load();
  }, [load]);

  const items = payload?.items || [];
  const summary = useMemo(() => ({
    groups: items.length,
    fresh: items.filter((item) => item.status === 'new').length,
    occurrences: items.reduce((sum, item) => sum + item.count, 0)
  }), [items]);

  const closePanel = useCallback(() => {
    setSelected(null);
    lastTrigger.current?.focus();
  }, []);

  return (
    <div className="errors-center monitoring-center" aria-busy={loading}>
      <section className="monitoring-toolbar errors-toolbar" aria-label="کنترل‌های خطاها">
        <div className="monitoring-toolbar__intro">
          <div>
            <h3>خطاهای سامانه</h3>
            <p>خطاهای مشابه گروه‌بندی شده‌اند؛ برای دیدن کاربر و درخواست، روی هر گروه بزنید.</p>
          </div>
        </div>
        <div className="monitoring-toolbar__controls">
          <label>
            <span>بازه</span>
            <select value={range} onChange={(event) => setRange(event.target.value as ErrorRange)} aria-label="بازه زمانی">
              {RANGE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>
          <label>
            <span>وضعیت</span>
            <select value={status} onChange={(event) => setStatus(event.target.value as StatusFilter)} aria-label="فیلتر وضعیت">
              {STATUS_FILTERS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>
          <label className="errors-search">
            <span>جست‌وجو</span>
            <input
              type="search"
              dir="auto"
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder="نوع خطا، مسیر یا پیام"
              aria-label="جست‌وجوی خطاها"
            />
          </label>
          <Button variant="secondary" size="sm" onClick={() => void load()} disabled={loading}>
            {loading ? 'در حال بروزرسانی' : 'بروزرسانی'}
          </Button>
        </div>
      </section>

      {error ? <InlineMessage text={error} variant="error" /> : null}

      {payload ? (
        <div className="errors-chips" aria-label="خلاصه">
          <span className="errors-chip">گروه‌ها: <strong>{faNumber(summary.groups)}</strong></span>
          <span className={`errors-chip${summary.fresh ? ' errors-chip--alert' : ''}`}>جدید: <strong>{faNumber(summary.fresh)}</strong></span>
          <span className="errors-chip">کل رخدادها: <strong>{faNumber(summary.occurrences)}</strong></span>
        </div>
      ) : null}

      {loading && !payload ? (
        <div className="errors-skeleton" aria-label="در حال بارگذاری خطاها"><div /><div /><div /><div /></div>
      ) : null}

      {payload && items.length === 0 ? (
        <div className="errors-empty">خطایی در این بازه ثبت نشده</div>
      ) : null}

      {items.length ? (
        <ul className="errors-list">
          {items.map((group) => (
            <li key={group.fingerprint}>
              <button
                type="button"
                className={`errors-row errors-row--${group.status}${group.regressed ? ' is-regressed' : ''}`}
                onClick={(event) => {
                  lastTrigger.current = event.currentTarget;
                  setSelected(group.fingerprint);
                }}
              >
                <span className="errors-row__main">
                  <strong dir="ltr">{group.errorType}</strong>
                  <span dir="ltr" className="errors-muted">
                    {group.endpoint || '—'}{group.statusCode ? ` · ${group.statusCode}` : ''}
                  </span>
                </span>
                <StatusBadges group={group} />
                <span className="errors-row__stat"><strong>{faNumber(group.count)}</strong><small>رخداد</small></span>
                <span className="errors-row__stat"><strong>{faNumber(group.affectedUsers)}</strong><small>کاربر</small></span>
                <span className="errors-row__stat errors-row__time"><strong>{formatRelative(group.lastSeen)}</strong><small>آخرین بار</small></span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {selected ? (
        <DetailPanel
          key={selected}
          fingerprint={selected}
          range={range}
          onClose={closePanel}
          onChanged={() => void load()}
          onOpenUser={onOpenUser}
        />
      ) : null}
    </div>
  );
}
