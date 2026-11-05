import { FormEvent, KeyboardEvent, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import Icon from '../components/Icon';
import { Button, Card, InlineMessage, TextAreaField, TextField } from '../design-system/components';
import {
  createSupportTicket,
  getSupportErrorMessage,
  getSupportTicket,
  listSupportTickets,
  sendSupportMessage,
  supportCategoryLabels,
  supportStatusLabels,
  type SupportCategory,
  type SupportTicket
} from './support.service';
import './SupportCenter.css';

type Props = { onBackToChat: () => void };
type Pane = 'list' | 'detail';
type TicketFilter = 'all' | 'active' | 'completed';
type FieldErrors = { subject?: string; message?: string };

export const SUPPORT_ISSUE_KEY = 'danoa:support-issue-summary';
export const SUPPORT_SOURCE_KEY = 'danoa:support-source-path';
export const SUPPORT_NEW_DRAFT_KEY = 'danoa:support-draft:new';
export const supportReplyDraftKey = (id: string) => `danoa:support-draft:${id}`;
const MAX_ISSUE_LENGTH = 2000;
const DETAIL_POLL_MS = 8000;
const LIST_POLL_EVERY = 4; // list refresh every 4 detail polls (~32s)
const OFFLINE_AFTER_FAILURES = 3;
const NEW_REPLY_ANNOUNCEMENT = 'پاسخ جدید از پشتیبانی';
const CLOSED_STATUSES = new Set(['resolved', 'closed']);
const normalizeTicketSearch = (value: string) => value.trim().toLocaleLowerCase('fa-IR')
  .replace(/[يى]/g, 'ی').replace(/ك/g, 'ک').replace(/\s+/g, ' ');

const readSession = (key: string) => { try { return sessionStorage.getItem(key) || ''; } catch { return ''; } };
const writeSession = (key: string, value: string) => { try { if (value) sessionStorage.setItem(key, value); else sessionStorage.removeItem(key); } catch { /* optional convenience */ } };

const readNewDraft = (): { subject: string; category: SupportCategory; message: string } => {
  try {
    const draft = JSON.parse(readSession(SUPPORT_NEW_DRAFT_KEY) || '{}') as Partial<{ subject: string; category: SupportCategory; message: string }>;
    return {
      subject: typeof draft.subject === 'string' ? draft.subject : '',
      category: draft.category && draft.category in supportCategoryLabels ? draft.category : 'technical',
      message: typeof draft.message === 'string' ? draft.message : ''
    };
  } catch {
    return { subject: '', category: 'technical', message: '' };
  }
};

// Only the pathname leaves the browser; never a full referrer URL with query strings.
const getSourcePath = () => {
  const stored = readSession(SUPPORT_SOURCE_KEY);
  if (stored) { try { return new URL(stored, window.location.origin).pathname; } catch { /* fall through */ } }
  return window.location.pathname;
};

const dateFormatter = new Intl.DateTimeFormat('fa-IR', { year: 'numeric', month: '2-digit', day: '2-digit' });
const timeFormatter = new Intl.DateTimeFormat('fa-IR', { hour: '2-digit', minute: '2-digit' });

function DateTime({ value, dateOnly = false, className }: { value: string; dateOnly?: boolean; className?: string }) {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return null;
  return <time className={className} dateTime={value}>{dateFormatter.format(date)}{dateOnly ? null : <>{' '}<bdi dir="ltr">{timeFormatter.format(date)}</bdi></>}</time>;
}

const submitOnShortcut = (event: KeyboardEvent<HTMLTextAreaElement>) => {
  if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey)) return;
  event.preventDefault();
  event.currentTarget.form?.requestSubmit();
};

function SupportCenter({ onBackToChat }: Props) {
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [ticketSearch, setTicketSearch] = useState('');
  const [ticketFilter, setTicketFilter] = useState<TicketFilter>('all');
  const [listStatus, setListStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [listError, setListError] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [selected, setSelected] = useState<SupportTicket | null>(null);
  const [detailError, setDetailError] = useState('');
  const [showNew, setShowNew] = useState(false);
  const [pane, setPane] = useState<Pane>('list');
  const [subject, setSubject] = useState(() => readNewDraft().subject);
  const [category, setCategory] = useState<SupportCategory>(() => readNewDraft().category);
  const [message, setMessage] = useState(() => readNewDraft().message);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState('');
  const [reply, setReply] = useState('');
  const [replyError, setReplyError] = useState('');
  const [creating, setCreating] = useState(false);
  const [sending, setSending] = useState(false);
  const [reopenOpen, setReopenOpen] = useState(false);
  const [connectionLost, setConnectionLost] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const [confirmation, setConfirmation] = useState('');

  const mountedRef = useRef(false);
  const activeIdRef = useRef('');
  const selectedRef = useRef<SupportTicket | null>(null);
  const failuresRef = useRef(0);
  const nearBottomRef = useRef(true);
  const lastScrolledIdRef = useRef('');
  const focusHeadingRef = useRef(false);
  const focusNewRef = useRef(false);
  const focusListRef = useRef(false);
  const previousRef = useRef<{ pane: Pane }>({ pane: 'list' });
  const messagesRef = useRef<HTMLDivElement>(null);
  const threadHeadingRef = useRef<HTMLHeadingElement>(null);
  const listHeadingRef = useRef<HTMLHeadingElement>(null);
  const subjectRef = useRef<HTMLInputElement>(null);
  const messageRef = useRef<HTMLTextAreaElement>(null);
  const replyRef = useRef<HTMLTextAreaElement>(null);
  const formErrorRef = useRef<HTMLDivElement>(null);

  const selectTicket = useCallback((id: string) => { activeIdRef.current = id; setSelectedId(id); }, []);

  const markConnection = useCallback((ok: boolean) => {
    if (ok) { failuresRef.current = 0; setConnectionLost(false); return; }
    failuresRef.current += 1;
    if (failuresRef.current >= OFFLINE_AFTER_FAILURES) setConnectionLost(true);
  }, []);

  const applySelected = useCallback((item: SupportTicket, announce: boolean) => {
    const previous = selectedRef.current;
    if (announce && previous?.id === item.id) {
      const known = new Set(previous.messages.map((entry) => entry.id));
      if (item.messages.some((entry) => entry.authorType === 'admin' && !known.has(entry.id))) setAnnouncement(NEW_REPLY_ANNOUNCEMENT);
    }
    selectedRef.current = item;
    setSelected(item);
    setTickets((current) => current.map((ticket) => ticket.id === item.id ? { ...ticket, ...item } : ticket));
  }, []);

  const loadTickets = useCallback(async (quiet = false) => {
    if (!quiet) { setListStatus('loading'); setListError(''); }
    try {
      const items = await listSupportTickets();
      if (!mountedRef.current) return;
      setTickets(items); setListStatus('ready'); setListError(''); markConnection(true);
      if (!activeIdRef.current && items[0]) selectTicket(items[0].id);
    } catch (err) {
      if (!mountedRef.current) return;
      markConnection(false);
      if (!quiet) { setListStatus('error'); setListError(getSupportErrorMessage(err)); }
    }
  }, [markConnection, selectTicket]);

  const loadDetail = useCallback(async (id: string, quiet = false) => {
    if (!id) return;
    try {
      const item = await getSupportTicket(id);
      // A slower response for a ticket the user already left must never render under the new subject.
      if (!mountedRef.current || activeIdRef.current !== id) return;
      markConnection(true); setDetailError('');
      applySelected(item, quiet);
    } catch (err) {
      if (!mountedRef.current || activeIdRef.current !== id) return;
      markConnection(false);
      if (!quiet) setDetailError(getSupportErrorMessage(err, 'جزئیات درخواست بارگذاری نشد.'));
    }
  }, [applySelected, markConnection]);

  useEffect(() => {
    mountedRef.current = true;
    void loadTickets();
    return () => { mountedRef.current = false; };
  }, [loadTickets]);

  // Prefill from the in-chat "report problem" launcher. Read in an effect so StrictMode re-runs stay harmless;
  // the key is consumed once (the text then lives on in the new-request draft until it is sent).
  useEffect(() => {
    const issue = readSession(SUPPORT_ISSUE_KEY).trim().slice(0, MAX_ISSUE_LENGTH);
    if (!issue) return;
    writeSession(SUPPORT_ISSUE_KEY, '');
    const intro = `هنگام کار با دانوآ با این مشکل روبه‌رو شدم:\n${issue}\n\n`;
    setCategory('technical');
    setMessage((current) => current.includes(issue) ? current : `${intro}${current}`.slice(0, 10000));
    previousRef.current = { pane: 'list' };
    setShowNew(true); setPane('detail');
  }, []);

  useEffect(() => {
    writeSession(SUPPORT_NEW_DRAFT_KEY, subject || message ? JSON.stringify({ subject, category, message }) : '');
  }, [subject, category, message]);

  useEffect(() => {
    if (!selectedId) return;
    setDetailError(''); setReplyError(''); setReopenOpen(false);
    setReply(readSession(supportReplyDraftKey(selectedId)));
    void loadDetail(selectedId);
  }, [loadDetail, selectedId]);

  useEffect(() => {
    let tick = 0;
    const canPoll = () => !document.hidden && navigator.onLine !== false;
    const refresh = (withList: boolean) => {
      if (activeIdRef.current) void loadDetail(activeIdRef.current, true);
      if (withList) void loadTickets(true);
    };
    const timer = window.setInterval(() => {
      if (!canPoll()) return;
      tick += 1;
      refresh(tick % LIST_POLL_EVERY === 0);
    }, DETAIL_POLL_MS);
    const handleVisible = () => { if (canPoll()) refresh(true); };
    const handleOffline = () => setConnectionLost(true);
    document.addEventListener('visibilitychange', handleVisible);
    window.addEventListener('online', handleVisible);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisible);
      window.removeEventListener('online', handleVisible);
      window.removeEventListener('offline', handleOffline);
    };
  }, [loadDetail, loadTickets]);

  useEffect(() => {
    if (!announcement) return undefined;
    const timer = window.setTimeout(() => setAnnouncement(''), 5000);
    return () => window.clearTimeout(timer);
  }, [announcement]);

  const detail = selected && selected.id === selectedId ? selected : null;
  const activeTicket = tickets.find((item) => item.id === selectedId) || detail;
  const isClosed = Boolean(activeTicket && CLOSED_STATUSES.has(activeTicket.status));
  const searchTerm = normalizeTicketSearch(ticketSearch);
  const visibleTickets = tickets.filter((item) =>
    (ticketFilter === 'all' || (ticketFilter === 'completed') === CLOSED_STATUSES.has(item.status)) &&
    (!searchTerm || normalizeTicketSearch(`${item.subject} ${item.code}`).includes(searchTerm))
  );

  useLayoutEffect(() => {
    const box = messagesRef.current;
    // On mobile, the selected ticket may load while its pane is hidden.
    // Scroll when the pane becomes visible, rather than consuming that update offscreen.
    if (!box || !detail || box.clientHeight === 0) return;
    const switched = lastScrolledIdRef.current !== detail.id;
    lastScrolledIdRef.current = detail.id;
    if (!switched && !nearBottomRef.current) return;
    if (box.scrollHeight > box.clientHeight + 1) box.scrollTop = box.scrollHeight;
    else if (!switched) box.lastElementChild?.scrollIntoView?.({ block: 'nearest' });
    nearBottomRef.current = true;
  }, [detail?.id, detail?.messages.length, pane, showNew]);

  useEffect(() => {
    if (focusNewRef.current && subjectRef.current) {
      focusNewRef.current = false;
      subjectRef.current.focus();
    }
    if (focusListRef.current && listHeadingRef.current) {
      focusListRef.current = false;
      listHeadingRef.current.focus();
    }
    if (!focusHeadingRef.current || !threadHeadingRef.current) return;
    focusHeadingRef.current = false;
    threadHeadingRef.current.focus();
  });

  useEffect(() => { if (formError) formErrorRef.current?.scrollIntoView?.({ block: 'nearest' }); }, [formError]);
  useEffect(() => { if (reopenOpen) replyRef.current?.focus(); }, [reopenOpen]);

  const openTicket = (id: string) => {
    focusHeadingRef.current = true;
    setConfirmation(''); setShowNew(false); setPane('detail');
    if (id !== activeIdRef.current) { nearBottomRef.current = true; selectTicket(id); }
  };

  const openNew = () => {
    focusNewRef.current = true;
    if (!showNew) previousRef.current = { pane };
    setConfirmation(''); setFieldErrors({}); setFormError(''); setShowNew(true); setPane('detail');
  };

  const closeNew = () => {
    setShowNew(false); setFieldErrors({}); setFormError('');
    writeSession(SUPPORT_ISSUE_KEY, '');
    if (!activeIdRef.current && tickets[0]) selectTicket(tickets[0].id);
    setPane(previousRef.current.pane);
    document.getElementById('support-create-request')?.focus();
  };

  const handleCreate = async (event: FormEvent) => {
    event.preventDefault();
    if (creating) return;
    const trimmedSubject = subject.trim();
    const trimmedMessage = message.trim();
    const errors: FieldErrors = {};
    if (!trimmedSubject) errors.subject = 'موضوع را بنویسید.';
    if (!trimmedMessage) errors.message = 'توضیح مشکل را بنویسید.';
    setFieldErrors(errors); setFormError('');
    if (errors.subject) { subjectRef.current?.focus(); return; }
    if (errors.message) { messageRef.current?.focus(); return; }
    setCreating(true);
    try {
      const item = await createSupportTicket({
        subject: trimmedSubject, category, message: trimmedMessage,
        context: { sourcePath: getSourcePath(), pageUrl: window.location.origin + window.location.pathname, userAgent: navigator.userAgent, viewport: `${window.innerWidth}x${window.innerHeight}` }
      });
      if (!mountedRef.current) return;
      setTickets((current) => [item, ...current.filter((ticket) => ticket.id !== item.id)]);
      setListStatus('ready');
      selectTicket(item.id); selectedRef.current = item; setSelected(item);
      setShowNew(false); setPane('detail'); setSubject(''); setMessage(''); setCategory('technical');
      writeSession(SUPPORT_NEW_DRAFT_KEY, ''); writeSession(SUPPORT_ISSUE_KEY, ''); writeSession(SUPPORT_SOURCE_KEY, '');
      setConfirmation(`درخواست شما با کد ${item.code} ثبت شد.`);
      focusHeadingRef.current = true;
    } catch (err) {
      if (mountedRef.current) setFormError(getSupportErrorMessage(err, 'ثبت درخواست ناموفق بود. دوباره تلاش کنید.'));
    } finally {
      if (mountedRef.current) setCreating(false);
    }
  };

  const handleReply = async (event: FormEvent) => {
    event.preventDefault();
    const id = selectedId;
    const body = reply.trim();
    if (!id || sending) return;
    if (!body) { setReplyError('متن پیام را بنویسید.'); replyRef.current?.focus(); return; }
    setSending(true); setReplyError('');
    try {
      const item = await sendSupportMessage(id, body);
      if (!mountedRef.current) return;
      writeSession(supportReplyDraftKey(id), '');
      if (activeIdRef.current === id) {
        nearBottomRef.current = true;
        applySelected(item, false);
        setReply(''); setReopenOpen(false); setConfirmation('');
      } else {
        setTickets((current) => current.map((ticket) => ticket.id === item.id ? { ...ticket, ...item } : ticket));
      }
    } catch (err) {
      if (mountedRef.current && activeIdRef.current === id) setReplyError(getSupportErrorMessage(err, 'ارسال پیام ناموفق بود. دوباره تلاش کنید.'));
    } finally {
      if (mountedRef.current) setSending(false);
    }
  };

  const updateReply = (value: string) => { setReply(value); setReplyError(''); writeSession(supportReplyDraftKey(selectedId), value); };
  // With no tickets yet, show the form directly without an empty list.
  const isEmpty = listStatus === 'ready' && tickets.length === 0;
  const formVisible = showNew || isEmpty;

  const replyForm = (
    <form className="support-reply" onSubmit={handleReply} noValidate>
      <TextAreaField ref={replyRef} label="پیام جدید" aria-label="پیام جدید" value={reply} onChange={(event) => updateReply(event.target.value)} onKeyDown={submitOnShortcut} placeholder="پاسخ یا توضیح تکمیلی خود را بنویسید…" rows={2} maxLength={10000} readOnly={sending} errorText={replyError || undefined} />
      <div className="support-reply__actions">
        <span className="support-shortcut" aria-hidden="true"><bdi dir="ltr">Ctrl + Enter</bdi> برای ارسال</span>
        <Button type="submit" loading={sending} startIcon={<Icon name="send" size={18} aria-hidden="true" />} aria-keyshortcuts="Control+Enter">ارسال</Button>
      </div>
    </form>
  );

  return (
    <main className="support-page" aria-labelledby="support-page-title" data-empty={isEmpty || undefined}>
      <header className="support-page__header">
        <button type="button" className="support-back" onClick={onBackToChat} aria-label="بازگشت به گفتگو">
          <Icon name="chevron-right" size={22} aria-hidden="true" />
        </button>
        <h1 id="support-page-title">پشتیبانی</h1>
        <p>درخواست‌ها و پاسخ‌ها را همین‌جا دنبال کنید.</p>
        {isEmpty ? null : <Button id="support-create-request" className="support-page__create" onClick={openNew} startIcon={<Icon name="plus" size={18} aria-hidden="true" />}>درخواست جدید</Button>}
      </header>

      {connectionLost ? <div className="support-connection" role="status"><Icon name="info-circle" size={16} aria-hidden="true" /><span>اتصال قطع است. با برقراری دوباره‌ی اتصال، پیام‌ها خودکار به‌روز می‌شوند.</span></div> : null}
      <div className="support-sr-only" role="status" aria-live="polite">{announcement}</div>

      <div className="support-layout" data-pane={isEmpty ? 'detail' : pane} data-empty={isEmpty || undefined}>
        {isEmpty ? null : <Card className="support-list-card" padding="sm">
          <div className="support-list-card__header">
            <h2 id="support-list-title" ref={listHeadingRef} tabIndex={-1}>درخواست‌های من</h2>
            {listStatus === 'ready' ? <span className="support-count" aria-label={`${tickets.length.toLocaleString('fa-IR')} درخواست`}>{tickets.length.toLocaleString('fa-IR')}</span> : null}
          </div>
          {listStatus === 'ready' && tickets.length > 0 ? (
            <div className="support-list-filters">
              <label className="support-list-search">
                <span className="support-sr-only">جستجوی درخواست‌ها</span>
                <Icon name="search" size={18} aria-hidden="true" />
                <input type="search" value={ticketSearch} onChange={(event) => setTicketSearch(event.target.value)} placeholder="موضوع یا کد درخواست" />
              </label>
              <div className="support-list-filter-buttons" role="group" aria-label="وضعیت درخواست‌ها">
                {([['all', 'همه'], ['active', 'در جریان'], ['completed', 'پایان‌یافته']] as const).map(([value, label]) => (
                  <button key={value} type="button" aria-pressed={ticketFilter === value} onClick={() => setTicketFilter(value)}>{label}</button>
                ))}
              </div>
              {searchTerm || ticketFilter !== 'all' ? <button className="support-list-filter-reset" type="button" onClick={() => { setTicketSearch(''); setTicketFilter('all'); }}>پاک کردن فیلترها</button> : null}
            </div>
          ) : null}
          <div className="support-list-body">
            {listStatus === 'loading' ? <p className="support-muted" role="status">در حال بارگذاری…</p> : null}
            {listStatus === 'error' ? (
              <div className="support-list-error" role="alert">
                <strong>فهرست درخواست‌ها بارگذاری نشد.</strong>
                <span>{listError}</span>
                <Button variant="secondary" size="sm" onClick={() => void loadTickets()}>تلاش دوباره</Button>
              </div>
            ) : null}
            {listStatus === 'ready' && tickets.length > 0 ? (
              <ul className="support-ticket-list" aria-labelledby="support-list-title">
                {visibleTickets.map((ticket) => {
                  const active = ticket.id === selectedId && !showNew;
                  return (
                    <li key={ticket.id}>
                      <button type="button" className={`support-ticket-row${active ? ' is-active' : ''}${ticket.status === 'waiting_user' ? ' is-waiting' : ''}`} onClick={() => openTicket(ticket.id)} aria-current={active ? 'true' : undefined}>
                        <span className="support-ticket-row__copy">
                          <strong title={ticket.subject}>{ticket.subject}</strong>
                          <span className="support-ticket-row__meta"><bdi dir="ltr" className="support-ticket-row__code">{ticket.code}</bdi><span className={`support-status support-status--${ticket.status}`}>{supportStatusLabels[ticket.status]}</span></span>
                        </span>
                        <DateTime className="support-ticket-row__time" value={ticket.updatedAt} dateOnly />
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : null}
            {listStatus === 'ready' && tickets.length > 0 && visibleTickets.length === 0 ? (
              <p className="support-muted" role="status">درخواستی با این فیلتر پیدا نشد.</p>
            ) : null}
          </div>
        </Card>}

        <Card className="support-thread-card" padding="md">
          {formVisible ? (
            <form className="support-form" onSubmit={handleCreate} noValidate aria-labelledby="support-form-title">
              <div className="support-thread-header">
                <div className="support-thread-header__copy"><span className="support-eyebrow">{isEmpty ? 'شروع گفتگو با پشتیبانی' : 'درخواست جدید'}</span><h2 id="support-form-title">چه مشکلی پیش آمده؟</h2></div>
                {isEmpty ? null : <button type="button" className="support-close" onClick={closeNew} aria-label="بستن فرم"><Icon name="x-close" size={20} aria-hidden="true" /></button>}
              </div>
              <fieldset className="support-form__fields" disabled={creating}>
                <legend className="support-sr-only">اطلاعات درخواست</legend>
                <TextField ref={subjectRef} label="موضوع" aria-label="موضوع" value={subject} onChange={(event) => { setSubject(event.target.value); setFieldErrors((current) => ({ ...current, subject: undefined })); }} placeholder="مثلاً: ساخت تصویر کامل نمی‌شود" maxLength={255} aria-required="true" errorText={fieldErrors.subject} />
                <label className="ds-field support-select-field">
                  <span className="ds-field__label">نوع درخواست</span>
                  <select className="ds-field__input support-select" value={category} onChange={(event) => setCategory(event.target.value as SupportCategory)}>{Object.entries(supportCategoryLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
                </label>
                <TextAreaField ref={messageRef} label="توضیح مشکل" aria-label="توضیح مشکل" value={message} onChange={(event) => { setMessage(event.target.value); setFieldErrors((current) => ({ ...current, message: undefined })); }} onKeyDown={submitOnShortcut} placeholder="چه اتفاقی افتاد؟ اگر پیغام خطایی دیدید، متن آن را هم بنویسید." rows={7} maxLength={10000} aria-required="true" helperText="هرچه جزئیات بیشتری بنویسید (متن خطا، مراحلی که انجام دادید)، بررسی سریع‌تر می‌شود." errorText={fieldErrors.message} />
              </fieldset>
              <div className="support-form__footer">
                <p className="support-form__privacy">آدرس صفحه، نوع مرورگر و اندازه‌ی صفحه همراه درخواست ثبت می‌شود؛ محتوای گفتگوی بچه ارسال نمی‌شود.</p>
                {formError ? <div ref={formErrorRef} className="support-form__error"><InlineMessage text={formError} variant="error" /></div> : null}
                <Button type="submit" loading={creating} aria-keyshortcuts="Control+Enter">ثبت درخواست</Button>
              </div>
            </form>
          ) : activeTicket ? (
            <section className="support-thread" aria-labelledby="support-thread-title">
              <button type="button" className="support-list-back" onClick={() => { focusListRef.current = true; setPane('list'); }}><Icon name="chevron-right" size={18} aria-hidden="true" />بازگشت به لیست</button>
              <div className="support-thread-header">
                <div className="support-thread-header__copy">
                  <div className="support-thread-header__meta"><bdi dir="ltr" className="support-eyebrow">{activeTicket.code}</bdi><span className={`support-status support-status--${activeTicket.status}`}>{supportStatusLabels[activeTicket.status]}</span></div>
                  <h2 id="support-thread-title" ref={threadHeadingRef} tabIndex={-1} title={activeTicket.subject}>{activeTicket.subject}</h2>
                </div>
              </div>
              {confirmation ? <InlineMessage className="support-confirmation" text={confirmation} variant="success" /> : null}
              {detailError ? (
                <div className="support-detail-error" role="alert"><span>{detailError}</span><Button variant="secondary" size="sm" onClick={() => void loadDetail(selectedId)}>تلاش دوباره</Button></div>
              ) : null}
              <div
                ref={messagesRef}
                className="support-messages"
                role="region"
                aria-label="پیام‌های این درخواست"
                aria-busy={!detail && !detailError}
                tabIndex={0}
                onScroll={(event) => { const box = event.currentTarget; nearBottomRef.current = box.scrollHeight - box.scrollTop - box.clientHeight < 80; }}
              >
                {detail ? detail.messages.map((item) => (
                  <article key={item.id} className={`support-message support-message--${item.authorType}`}>
                    <div className="support-message__meta"><strong>{item.authorName}</strong><DateTime value={item.createdAt} /></div>
                    <p>{item.body}</p>
                  </article>
                )) : detailError ? null : (
                  <>
                    <span className="support-sr-only">در حال بارگذاری پیام‌ها…</span>
                    <div className="support-message support-message--user support-message--skeleton" aria-hidden="true"><span /><span /></div>
                    <div className="support-message support-message--admin support-message--skeleton" aria-hidden="true"><span /><span /></div>
                    <div className="support-message support-message--user support-message--skeleton" aria-hidden="true"><span /></div>
                  </>
                )}
              </div>
              {isClosed ? (
                <>
                  <div className={`support-closed support-closed--${activeTicket.status}`}>
                    <Icon name="info-circle" size={18} aria-hidden="true" />
                    <p>{activeTicket.status === 'resolved' ? 'این درخواست حل شده است.' : 'این درخواست بسته شده است.'} اگر هنوز مشکل دارید، یک پیام بفرستید تا دوباره باز شود.</p>
                    {!reopenOpen ? <Button variant="secondary" size="sm" onClick={() => setReopenOpen(true)}>نوشتن پیام</Button> : null}
                  </div>
                  {reopenOpen ? replyForm : null}
                </>
              ) : replyForm}
            </section>
          ) : (
            <div className="support-thread-placeholder">
              <span className="support-thread-placeholder__icon"><Icon name="chat-dots" size={24} aria-hidden="true" /></span>
              <p>{listStatus === 'loading' ? 'در حال آماده‌سازی درخواست‌های شما…' : listStatus === 'error' ? 'پس از بارگذاری فهرست، گفتگوی هر درخواست اینجا نمایش داده می‌شود.' : 'یک درخواست را از فهرست انتخاب کنید.'}</p>
            </div>
          )}
        </Card>
      </div>
    </main>
  );
}

export default SupportCenter;
