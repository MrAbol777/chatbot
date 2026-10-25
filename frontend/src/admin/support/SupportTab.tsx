import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Icon from '../../components/Icon';
import { Button, Dialog, useNotification } from '../../design-system/components';
import type { AdminIdentity } from '../admin.types';
import TicketList from './TicketList';
import TicketDetail, { type TicketDetailHandle } from './TicketDetail';
import TemplatesDialog from './TemplatesDialog';
import {
  bulkUpdate, errorMessage, exportUrl, fetchAdmins, fetchStats, fetchTemplates, fetchTickets
} from './supportAdmin.api';
import {
  CATEGORY_LABELS, CATEGORY_ORDER, DEFAULT_FILTERS, PAGE_SIZE, POLL_INTERVAL_MS, PRESETS, PRIORITY_LABELS, PRIORITY_ORDER,
  SEARCH_DEBOUNCE_MS, SORT_LABELS, STATUS_LABELS, STATUS_ORDER,
  type AdminTicketSummary, type AssignableAdmin, type BulkAction, type PresetId, type ReplyTemplate, type SupportStats,
  type TicketCategory, type TicketFilters, type TicketListResult, type TicketPriority, type TicketSort, type TicketStatus
} from './supportAdmin.model';
import {
  countAdvancedFilters, detectPreset, filtersToSearch, formatDuration, formatNumber, isTypingTarget,
  parseFiltersFromSearch, readScheme, writeScheme
} from './supportAdmin.utils';
import './SupportTab.css';

type Props = { adminIdentity?: AdminIdentity | null };

const COMPACT_BREAKPOINT = 900;
const EXPORT_ROLES = new Set(['admin', 'superadmin']);
const SUMMARY_KEYS: Array<keyof AdminTicketSummary> = [
  'status', 'priority', 'category', 'assignedAdminUsername', 'lastMessageAt', 'updatedAt', 'resolvedAt',
  'awaitingSince', 'lastAdminReplyAt', 'unanswered', 'overdue'
];

const SHORTCUTS: Array<[string, string]> = [
  ['j / k', 'رفتن به درخواست بعدی / قبلی'],
  ['Enter', 'باز کردن درخواست انتخاب‌شده'],
  ['x', 'انتخاب یا لغو انتخاب ردیف برای عملیات گروهی'],
  ['r', 'رفتن به کادر پاسخ'],
  ['e', 'علامت‌گذاری به‌عنوان حل‌شده'],
  ['a', 'برداشتن تیکت (سپردن به خودم)'],
  ['/', 'رفتن به جست‌وجو'],
  ['Ctrl + Enter', 'ارسال پاسخ (داخل کادر پاسخ)'],
  ['Esc', 'بستن جزئیات در نمای موبایل'],
  ['?', 'نمایش همین راهنما']
];

export default function SupportTab({ adminIdentity = null }: Props) {
  const { notify, confirm } = useNotification();
  const initial = useMemo(() => parseFiltersFromSearch(window.location.search), []);
  const [filters, setFilters] = useState<TicketFilters>(initial.filters);
  const [searchInput, setSearchInput] = useState(initial.filters.q);
  const [selectedId, setSelectedId] = useState(initial.ticketId);
  const [cursorId, setCursorId] = useState(initial.ticketId);
  const [list, setList] = useState<TicketListResult>({ items: [], total: 0, page: 1, pageSize: PAGE_SIZE });
  const [listLoading, setListLoading] = useState(true);
  const [listRefreshing, setListRefreshing] = useState(false);
  const [listError, setListError] = useState('');
  const [pending, setPending] = useState<{ result: TicketListResult; count: number } | null>(null);
  const [stats, setStats] = useState<SupportStats | null>(null);
  const [statsError, setStatsError] = useState('');
  const [checked, setChecked] = useState<Set<string>>(() => new Set());
  const [admins, setAdmins] = useState<AssignableAdmin[]>([]);
  const [meFromApi, setMeFromApi] = useState('');
  const [templates, setTemplates] = useState<ReplyTemplate[]>([]);
  const [templatesLoading, setTemplatesLoading] = useState(false);
  const [templatesError, setTemplatesError] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(() => countAdvancedFilters(initial.filters) > 0);
  const [helpOpen, setHelpOpen] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkStatus, setBulkStatus] = useState<TicketStatus>('in_progress');
  const [bulkPriority, setBulkPriority] = useState<TicketPriority>('high');
  const [scheme, setScheme] = useState<'light' | 'dark'>(readScheme);
  const [compact, setCompact] = useState(false);
  const [now, setNow] = useState(() => new Date());

  const rootRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listPaneRef = useRef<HTMLDivElement>(null);
  const detailRef = useRef<TicketDetailHandle>(null);
  const filtersRef = useRef(filters);
  const listRef = useRef(list);
  const requestRef = useRef(0);
  const focusDetailRef = useRef(false);
  const returnFocusRef = useRef('');
  const statsTimerRef = useRef<number | undefined>(undefined);

  filtersRef.current = filters;
  listRef.current = list;

  const me = adminIdentity?.username || meFromApi;
  const canExport = EXPORT_ROLES.has(String(adminIdentity?.role || '').toLowerCase());
  const activePreset = detectPreset(filters);
  const advancedCount = countAdvancedFilters(filters);
  const filtersKey = JSON.stringify(filters);

  // ---------- data loading ----------
  const loadStats = useCallback(async () => {
    try {
      setStats(await fetchStats());
      setStatsError('');
    } catch (error) {
      setStatsError(errorMessage(error, 'دریافت آمار انجام نشد.'));
    }
  }, []);

  const scheduleStats = useCallback(() => {
    window.clearTimeout(statsTimerRef.current);
    statsTimerRef.current = window.setTimeout(() => { void loadStats(); }, 600);
  }, [loadStats]);

  /** initial: skeleton + replace; replace: silent replace; quiet: merge in place and offer new rows via the pill. */
  const loadList = useCallback(async (mode: 'initial' | 'replace' | 'quiet') => {
    const requestId = ++requestRef.current;
    if (mode === 'initial') { setListLoading(true); setListError(''); }
    else setListRefreshing(true);
    try {
      const fresh = await fetchTickets(filtersRef.current);
      if (requestId !== requestRef.current) return;
      const current = listRef.current;
      if (mode !== 'quiet' || current.items.length === 0) {
        setList(fresh);
        setPending(null);
      } else {
        const byId = new Map(fresh.items.map((item) => [item.id, item]));
        const known = new Set(current.items.map((item) => item.id));
        const newCount = fresh.items.filter((item) => !known.has(item.id)).length;
        setList({ ...current, total: fresh.total, items: current.items.map((item) => byId.get(item.id) || item) });
        setPending(newCount ? { result: fresh, count: newCount } : null);
      }
      setListError('');
    } catch (error) {
      if (requestId !== requestRef.current) return;
      // A failed background poll keeps the visible list; only foreground loads show the error state.
      if (mode !== 'quiet') setListError(errorMessage(error, 'دریافت فهرست درخواست‌ها انجام نشد.'));
    } finally {
      if (requestId === requestRef.current) { setListLoading(false); setListRefreshing(false); }
    }
  }, []);

  const loadTemplates = useCallback(async () => {
    setTemplatesLoading(true);
    try {
      setTemplates(await fetchTemplates());
      setTemplatesError('');
    } catch (error) {
      setTemplatesError(errorMessage(error, 'دریافت پاسخ‌های آماده انجام نشد.'));
    } finally {
      setTemplatesLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStats();
    void loadTemplates();
    fetchAdmins()
      .then((result) => { setAdmins(result.items || []); setMeFromApi(result.me || ''); })
      .catch(() => { /* assignee falls back to a validated username input */ });
  }, [loadStats, loadTemplates]);

  useEffect(() => {
    setChecked(new Set());
    void loadList('initial');
  }, [filtersKey, loadList]);

  // Live updates: every 15s while the browser tab is visible, and immediately when it becomes visible again.
  useEffect(() => {
    const tick = () => {
      if (document.visibilityState !== 'visible') return;
      setNow(new Date());
      void loadList('quiet');
      void loadStats();
      void detailRef.current?.refreshQuiet();
    };
    const timer = window.setInterval(tick, POLL_INTERVAL_MS);
    const onVisibility = () => { if (document.visibilityState === 'visible') tick(); };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [loadList, loadStats]);

  useEffect(() => () => window.clearTimeout(statsTimerRef.current), []);

  // ---------- URL state ----------
  useEffect(() => {
    const search = filtersToSearch(filters, selectedId);
    if (window.location.search !== search) {
      window.history.replaceState(window.history.state, '', `${window.location.pathname}${search}${window.location.hash}`);
    }
  }, [filters, selectedId]);

  useEffect(() => () => {
    if (new URLSearchParams(window.location.search).get('tab') === 'support') {
      window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.hash}`);
    }
  }, []);

  // Debounced search.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setFilters((current) => (current.q === searchInput ? current : { ...current, q: searchInput, page: 1 }));
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  // ---------- layout ----------
  useEffect(() => {
    const node = rootRef.current;
    if (!node || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width || node.clientWidth;
      if (width > 0) setCompact(width < COMPACT_BREAKPOINT);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const toggleScheme = () => {
    const next = scheme === 'dark' ? 'light' : 'dark';
    setScheme(next);
    writeScheme(next);
  };

  // ---------- filters ----------
  const updateFilters = (patch: Partial<TicketFilters>) => setFilters((current) => ({ ...current, ...patch, page: patch.page ?? 1 }));

  const applyPreset = (id: PresetId) => {
    const preset = PRESETS.find((item) => item.id === id);
    if (!preset) return;
    setFilters({ ...preset.filters, q: filtersRef.current.q });
  };

  const resetFilters = () => {
    setSearchInput('');
    setFilters({ ...DEFAULT_FILTERS });
  };

  const toggleStatusFilter = (status: TicketStatus) => {
    const set = new Set(filters.statuses);
    if (set.has(status)) set.delete(status); else set.add(status);
    updateFilters({ statuses: STATUS_ORDER.filter((value) => set.has(value)) });
  };

  // ---------- selection / navigation ----------
  const focusRow = useCallback((id: string) => {
    const node = listPaneRef.current?.querySelector<HTMLButtonElement>(`[data-ticket-open="${id.replace(/["\\]/g, '')}"]`);
    node?.focus();
    node?.scrollIntoView?.({ block: 'nearest' });
  }, []);

  const openTicket = useCallback((id: string) => {
    focusDetailRef.current = true;
    returnFocusRef.current = id;
    setSelectedId(id);
    setCursorId(id);
  }, []);

  const closeDetail = useCallback(() => {
    const id = returnFocusRef.current || selectedId;
    setSelectedId('');
    window.setTimeout(() => focusRow(id), 0);
  }, [focusRow, selectedId]);

  const onDetailLoaded = useCallback(() => {
    if (!focusDetailRef.current) return;
    focusDetailRef.current = false;
    detailRef.current?.focusHeading();
  }, []);

  const onTicketChanged = useCallback((ticket: AdminTicketSummary) => {
    setList((current) => {
      if (!current.items.some((item) => item.id === ticket.id)) return current;
      return {
        ...current,
        items: current.items.map((item) => {
          if (item.id !== ticket.id) return item;
          const next = { ...item };
          for (const key of SUMMARY_KEYS) (next as Record<string, unknown>)[key] = ticket[key];
          return next;
        })
      };
    });
    scheduleStats();
  }, [scheduleStats]);

  const toggleChecked = useCallback((id: string) => {
    setChecked((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }, []);

  const toggleAll = (value: boolean) => setChecked(value ? new Set(list.items.map((item) => item.id)) : new Set());

  const applyPending = () => {
    if (!pending) return;
    setList(pending.result);
    setPending(null);
    listPaneRef.current?.scrollTo?.({ top: 0 });
  };

  // ---------- bulk ----------
  const runBulk = async (action: BulkAction, value: string | null, label: string, danger = false) => {
    const ids = [...checked];
    if (!ids.length || bulkBusy) return;
    const ok = await confirm({
      title: 'عملیات گروهی',
      message: `«${label}» برای ${formatNumber(ids.length)} درخواست انتخاب‌شده انجام شود؟`,
      confirmText: 'انجام شود',
      variant: danger ? 'danger' : 'default'
    });
    if (!ok) return;
    setBulkBusy(true);
    try {
      const result = await bulkUpdate(ids, action, value);
      const parts = [`${formatNumber(result.updated.length)} درخواست به‌روزرسانی شد`];
      if (result.unchanged.length) parts.push(`${formatNumber(result.unchanged.length)} مورد از قبل همین وضعیت را داشت`);
      if (result.failed.length) parts.push(`${formatNumber(result.failed.length)} مورد ناموفق بود`);
      const text = `${parts.join('؛ ')}.`;
      if (result.failed.length) notify.warning(text); else notify.success(text);
      setChecked(new Set(result.failed.map((item) => item.id)));
      if (selectedId && ids.includes(selectedId)) void detailRef.current?.reload();
      await Promise.all([loadList('replace'), loadStats()]);
    } catch (error) {
      notify.error(errorMessage(error, 'عملیات گروهی انجام نشد.'));
    } finally {
      setBulkBusy(false);
    }
  };

  // ---------- keyboard shortcuts ----------
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      if (isTypingTarget(event.target)) return;
      if (document.querySelector('[aria-modal="true"]')) return;
      const items = listRef.current.items;
      const move = (delta: number) => {
        if (!items.length) return;
        const index = items.findIndex((item) => item.id === (cursorId || selectedId));
        const nextIndex = index < 0 ? 0 : Math.min(items.length - 1, Math.max(0, index + delta));
        const id = items[nextIndex].id;
        setCursorId(id);
        focusRow(id);
      };
      switch (event.key) {
        case 'j': event.preventDefault(); move(1); break;
        case 'k': event.preventDefault(); move(-1); break;
        case 'Enter': {
          const target = event.target as HTMLElement | null;
          if (target?.closest('button, a, summary, [role="radio"]')) return; // native activation
          if (cursorId) { event.preventDefault(); openTicket(cursorId); }
          break;
        }
        case 'x': if (cursorId) { event.preventDefault(); toggleChecked(cursorId); } break;
        case 'r': if (selectedId) { event.preventDefault(); detailRef.current?.focusComposer(); } break;
        case 'e': if (selectedId) { event.preventDefault(); detailRef.current?.resolve(); } break;
        case 'a': if (selectedId) { event.preventDefault(); detailRef.current?.assignToMe(); } break;
        case '/': event.preventDefault(); searchRef.current?.focus(); break;
        case '?': event.preventDefault(); setHelpOpen(true); break;
        case 'Escape': if (compact && selectedId) { event.preventDefault(); closeDetail(); } break;
        default: break;
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [closeDetail, compact, cursorId, focusRow, openTicket, selectedId, toggleChecked]);

  // ---------- render ----------
  const statCards: Array<{ key: string; label: string; sub?: string; value: number | undefined; onClick?: () => void; tone?: string; active?: boolean }> = [
    ...STATUS_ORDER.map((status) => ({
      key: status,
      label: STATUS_LABELS[status],
      value: stats?.byStatus[status],
      tone: `status-${status}`,
      active: filters.statuses.length === 1 && filters.statuses[0] === status && !filters.unanswered && !filters.overdue && !filters.assignee,
      onClick: () => setFilters({ ...DEFAULT_FILTERS, statuses: [status], q: filtersRef.current.q })
    })),
    { key: 'unanswered', label: 'بدون پاسخ', value: stats?.unanswered, tone: 'warn', active: activePreset === 'unanswered', onClick: () => applyPreset('unanswered') },
    { key: 'overdue', label: 'معوق', sub: `بی‌پاسخ بیش از ${formatNumber(stats?.slaHours ?? 24)} ساعت`, value: stats?.overdue, tone: 'danger', active: activePreset === 'overdue', onClick: () => applyPreset('overdue') },
    { key: 'mine', label: 'تیکت‌های من', value: stats?.mine, tone: 'me', active: activePreset === 'mine', onClick: () => applyPreset('mine') }
  ];
  const presetCounts: Partial<Record<PresetId, number | undefined>> = {
    active: stats?.active, unanswered: stats?.unanswered, mine: stats?.mine, overdue: stats?.overdue, resolved: stats?.byStatus.resolved
  };
  const hasFilters = Boolean(filters.q.trim()) || advancedCount > 0;

  return (
    <div
      className={`st-root${compact ? ' is-compact' : ''}${selectedId ? ' has-selection' : ''}`}
      data-scheme={scheme}
      ref={rootRef}
    >
      <section className="st-stats" aria-label="خلاصه‌ی وضعیت پشتیبانی">
        {statCards.map((card) => (
          <button
            key={card.key}
            type="button"
            className={`st-stat st-stat--${card.tone}${card.active ? ' is-active' : ''}`}
            onClick={card.onClick}
            aria-pressed={card.active}
          >
            <span className="st-stat__label">{card.label}</span>
            <strong className="st-stat__value">{stats ? formatNumber(card.value ?? 0) : statsError ? '—' : <span className="st-skeleton__bar st-skeleton__bar--tiny" aria-hidden="true" />}</strong>
            {card.sub ? <small>{card.sub}</small> : null}
          </button>
        ))}
        <div className="st-stat st-stat--info">
          <span className="st-stat__label">اولین پاسخ</span>
          <strong className="st-stat__value st-stat__value--sm">{stats ? formatDuration(stats.firstResponse.averageSeconds) : statsError ? '—' : '…'}</strong>
          {stats ? <small>{stats.firstResponse.sample ? `میانگین ${formatNumber(stats.firstResponse.windowDays)} روز · ${formatNumber(stats.firstResponse.sample)} تیکت` : 'هنوز پاسخی ثبت نشده'}</small> : null}
        </div>
        {statsError ? <p className="st-stats__error" role="status">{statsError}</p> : null}
      </section>

      <div className="st-toolbar">
        <label className="st-search">
          <Icon name="search" size={17} aria-hidden="true" />
          <span className="st-visually-hidden">جست‌وجوی درخواست‌ها</span>
          <input
            ref={searchRef}
            type="search"
            value={searchInput}
            maxLength={120}
            onChange={(event) => setSearchInput(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Escape' && searchInput) { event.stopPropagation(); setSearchInput(''); } }}
            placeholder="کد، موضوع، نام یا موبایل کاربر، متن پیام…"
          />
          <kbd aria-hidden="true">/</kbd>
        </label>
        <Button
          variant={filtersOpen ? 'secondary' : 'ghost'}
          size="sm"
          aria-expanded={filtersOpen}
          aria-controls="st-filters"
          onClick={() => setFiltersOpen((value) => !value)}
          startIcon={<Icon name="settings" size={16} />}
        >
          {advancedCount ? `فیلترها (${formatNumber(advancedCount)})` : 'فیلترها'}
        </Button>
        <label className="st-field st-field--inline st-sort">
          <span>مرتب‌سازی</span>
          <select value={filters.sort} onChange={(event) => updateFilters({ sort: event.target.value as TicketSort })}>
            {(Object.keys(SORT_LABELS) as TicketSort[]).map((value) => <option key={value} value={value}>{SORT_LABELS[value]}</option>)}
          </select>
        </label>
        <span className="st-toolbar__spacer" />
        <Button variant="ghost" size="sm" className="st-collapsible" onClick={() => setManageOpen(true)} startIcon={<Icon name="file-text" size={16} />}>پاسخ‌های آماده</Button>
        {canExport ? (
          <a className="ds-button ds-button--ghost ds-button--sm st-collapsible" href={exportUrl(filters)} download>
            <span aria-hidden="true"><Icon name="download" size={16} /></span><span>خروجی CSV</span>
          </a>
        ) : null}
        <Button variant="ghost" size="sm" iconOnly aria-label="تازه‌سازی فهرست و آمار" title="تازه‌سازی" startIcon={<Icon name="retry" size={17} />} onClick={() => { void loadList('replace'); void loadStats(); }} />
        <Button variant="ghost" size="sm" iconOnly aria-pressed={scheme === 'dark'} aria-label={scheme === 'dark' ? 'حالت روشن' : 'حالت تیره'} title={scheme === 'dark' ? 'حالت روشن' : 'حالت تیره'} startIcon={<Icon name={scheme === 'dark' ? 'sparkle' : 'star'} size={17} />} onClick={toggleScheme} />
        <Button variant="ghost" size="sm" iconOnly aria-label="راهنمای میان‌برهای صفحه‌کلید" title="میان‌برها (?)" startIcon={<Icon name="question" size={17} />} onClick={() => setHelpOpen(true)} />
      </div>

      <div className="st-presets" role="group" aria-label="نماهای آماده">
        {PRESETS.map((preset) => (
          <button key={preset.id} type="button" className={`st-preset${activePreset === preset.id ? ' is-active' : ''}`} aria-pressed={activePreset === preset.id} onClick={() => applyPreset(preset.id)}>
            {preset.label}
            {presetCounts[preset.id] !== undefined ? <span className="st-preset__count">{formatNumber(presetCounts[preset.id] ?? 0)}</span> : null}
          </button>
        ))}
        {hasFilters && !activePreset ? <button type="button" className="st-preset st-preset--reset" onClick={resetFilters}>پاک‌کردن فیلترها</button> : null}
      </div>

      {filtersOpen ? (
        <fieldset className="st-filters" id="st-filters">
          <legend className="st-visually-hidden">فیلترهای پیشرفته</legend>
          <div className="st-filters__group" role="group" aria-label="وضعیت">
            <span className="st-filters__label">وضعیت</span>
            <div className="st-filters__chips">
              {STATUS_ORDER.map((status) => (
                <label key={status} className={`st-toggle${filters.statuses.includes(status) ? ' is-on' : ''}`}>
                  <input type="checkbox" checked={filters.statuses.includes(status)} onChange={() => toggleStatusFilter(status)} />
                  {STATUS_LABELS[status]}
                </label>
              ))}
            </div>
          </div>
          <label className="st-field">
            <span>دسته</span>
            <select value={filters.category} onChange={(event) => updateFilters({ category: event.target.value as TicketCategory | '' })}>
              <option value="">همه‌ی دسته‌ها</option>
              {CATEGORY_ORDER.map((value) => <option key={value} value={value}>{CATEGORY_LABELS[value]}</option>)}
            </select>
          </label>
          <label className="st-field">
            <span>اولویت</span>
            <select value={filters.priority} onChange={(event) => updateFilters({ priority: event.target.value as TicketPriority | '' })}>
              <option value="">همه‌ی اولویت‌ها</option>
              {PRIORITY_ORDER.map((value) => <option key={value} value={value}>{PRIORITY_LABELS[value]}</option>)}
            </select>
          </label>
          <label className="st-field">
            <span>مسئول</span>
            <select value={filters.assignee} onChange={(event) => updateFilters({ assignee: event.target.value })}>
              <option value="">همه</option>
              <option value="me">من</option>
              <option value="unassigned">بدون مسئول</option>
              {admins.filter((admin) => admin.username !== me).map((admin) => <option key={admin.username} value={admin.username}>{admin.username}</option>)}
              {filters.assignee && !['me', 'unassigned'].includes(filters.assignee) && !admins.some((admin) => admin.username === filters.assignee)
                ? <option value={filters.assignee}>{filters.assignee}</option> : null}
            </select>
          </label>
          <label className="st-field">
            <span>ایجاد از تاریخ (میلادی)</span>
            <input type="date" value={filters.from} max={filters.to || undefined} onChange={(event) => updateFilters({ from: event.target.value })} />
          </label>
          <label className="st-field">
            <span>تا تاریخ (میلادی)</span>
            <input type="date" value={filters.to} min={filters.from || undefined} onChange={(event) => updateFilters({ to: event.target.value })} />
          </label>
          <div className="st-filters__group st-filters__flags">
            <label className="st-toggle-line"><input type="checkbox" checked={filters.unanswered} onChange={(event) => updateFilters({ unanswered: event.target.checked })} /> فقط بدون پاسخ</label>
            <label className="st-toggle-line"><input type="checkbox" checked={filters.overdue} onChange={(event) => updateFilters({ overdue: event.target.checked })} /> فقط معوق</label>
            <Button variant="ghost" size="sm" onClick={resetFilters}>بازنشانی</Button>
          </div>
        </fieldset>
      ) : null}

      {checked.size > 0 ? (
        <div className="st-bulk" role="region" aria-label="عملیات گروهی">
          <strong aria-live="polite">{`${formatNumber(checked.size)} مورد انتخاب شد`}</strong>
          <Button size="sm" variant="secondary" disabled={bulkBusy} onClick={() => void runBulk('assign_me', null, 'برداشتن تیکت‌ها (سپردن به من)')}>برداشتن</Button>
          <span className="st-bulk__combo">
            <label className="st-visually-hidden" htmlFor="st-bulk-status">وضعیت جدید</label>
            <select id="st-bulk-status" value={bulkStatus} onChange={(event) => setBulkStatus(event.target.value as TicketStatus)} disabled={bulkBusy}>
              {STATUS_ORDER.map((value) => <option key={value} value={value}>{STATUS_LABELS[value]}</option>)}
            </select>
            <Button size="sm" variant="secondary" disabled={bulkBusy} onClick={() => void runBulk('status', bulkStatus, `تغییر وضعیت به ${STATUS_LABELS[bulkStatus]}`, bulkStatus === 'closed')}>تغییر وضعیت</Button>
          </span>
          <span className="st-bulk__combo">
            <label className="st-visually-hidden" htmlFor="st-bulk-priority">اولویت جدید</label>
            <select id="st-bulk-priority" value={bulkPriority} onChange={(event) => setBulkPriority(event.target.value as TicketPriority)} disabled={bulkBusy}>
              {PRIORITY_ORDER.map((value) => <option key={value} value={value}>{PRIORITY_LABELS[value]}</option>)}
            </select>
            <Button size="sm" variant="secondary" disabled={bulkBusy} onClick={() => void runBulk('priority', bulkPriority, `تغییر اولویت به ${PRIORITY_LABELS[bulkPriority]}`)}>تغییر اولویت</Button>
          </span>
          <Button size="sm" disabled={bulkBusy} onClick={() => void runBulk('status', 'resolved', 'علامت‌گذاری به‌عنوان حل‌شده')}>حل‌شده</Button>
          <Button size="sm" variant="danger" disabled={bulkBusy} onClick={() => void runBulk('status', 'closed', 'بستن درخواست‌ها', true)}>بستن</Button>
          <Button size="sm" variant="ghost" disabled={bulkBusy} onClick={() => setChecked(new Set())}>لغو انتخاب</Button>
        </div>
      ) : null}

      <div className="st-workspace">
        <div className="st-pane st-pane--list" ref={listPaneRef}>
          <TicketList
            items={list.items}
            total={list.total}
            page={filters.page}
            pageSize={list.pageSize || PAGE_SIZE}
            loading={listLoading}
            refreshing={listRefreshing}
            error={listError}
            onRetry={() => void loadList('initial')}
            selectedId={selectedId}
            cursorId={cursorId}
            checked={checked}
            me={me}
            now={now}
            pendingCount={pending?.count || 0}
            hasFilters={hasFilters && activePreset !== 'active'}
            onApplyPending={applyPending}
            onOpen={openTicket}
            onToggle={toggleChecked}
            onToggleAll={toggleAll}
            onPage={(page) => { updateFilters({ page }); listPaneRef.current?.scrollTo?.({ top: 0 }); }}
            onClearFilters={resetFilters}
          />
        </div>
        <div className="st-pane st-pane--detail">
          {selectedId ? (
            <TicketDetail
              ref={detailRef}
              ticketId={selectedId}
              me={me}
              admins={admins}
              scheme={scheme}
              compact={compact}
              now={now}
              templates={templates}
              templatesLoading={templatesLoading}
              templatesError={templatesError}
              onReloadTemplates={() => void loadTemplates()}
              onTemplatesChanged={setTemplates}
              onBack={closeDetail}
              onOpenTicket={openTicket}
              onTicketChanged={onTicketChanged}
              onLoaded={onDetailLoaded}
            />
          ) : (
            <div className="st-state st-state--placeholder">
              <Icon name="chat-bubble" size={34} aria-hidden="true" />
              <p>یک درخواست را از فهرست انتخاب کنید.</p>
              <small>میان‌برها: <kbd>j</kbd> <kbd>k</kbd> برای حرکت، <kbd>Enter</kbd> برای باز کردن، <kbd>?</kbd> برای راهنما</small>
            </div>
          )}
        </div>
      </div>

      <Dialog open={helpOpen} title="میان‌برهای صفحه‌کلید" onClose={() => setHelpOpen(false)} showFooter={false} panelClassName={`st-dialog st-dialog--${scheme}`}>
        <div className="st-dialog__body">
          <dl className="st-shortcuts">
            {SHORTCUTS.map(([keys, text]) => (
              <div key={keys}><dt><kbd dir="ltr">{keys}</kbd></dt><dd>{text}</dd></div>
            ))}
          </dl>
          <p className="st-hint">میان‌برها هنگام تایپ در کادرها غیرفعال‌اند.</p>
        </div>
      </Dialog>

      <TemplatesDialog
        open={manageOpen}
        scheme={scheme}
        templates={templates}
        loading={templatesLoading}
        error={templatesError}
        onReload={() => void loadTemplates()}
        onChanged={setTemplates}
        onClose={() => setManageOpen(false)}
      />
    </div>
  );
}
