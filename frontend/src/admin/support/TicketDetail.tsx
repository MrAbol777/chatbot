import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import Icon from '../../components/Icon';
import { Button, useNotification } from '../../design-system/components';
import TicketComposer, { type ComposerSendInput } from './TicketComposer';
import {
  errorMessage, fetchTicket, isAbort, isConflict, revealPhone, sendReply, updateTicket
} from './supportAdmin.api';
import {
  CATEGORY_LABELS, CATEGORY_ORDER, MESSAGE_KIND_LABELS, PRIORITY_LABELS, PRIORITY_ORDER, STATUS_LABELS, STATUS_ORDER,
  type AdminTicketDetail, type AdminTicketMessage, type AdminTicketSummary, type AssignableAdmin, type ReplyTemplate,
  type TicketCategory, type TicketFieldChanges, type TicketPriority, type TicketStatus
} from './supportAdmin.model';
import {
  formatDateTime, formatElapsed, formatNumber, formatRelative, isValidAdminUsername, parseUserAgent
} from './supportAdmin.utils';
import { CategoryChip, PriorityBadge, SkeletonLines, StatusBadge } from './SupportBits';

export type TicketDetailHandle = {
  resolve: () => void;
  assignToMe: () => void;
  focusComposer: () => void;
  focusHeading: () => void;
  refreshQuiet: () => Promise<void>;
  reload: () => Promise<void>;
};

type Props = {
  ticketId: string;
  me: string;
  admins: AssignableAdmin[];
  scheme: 'light' | 'dark';
  compact: boolean;
  now: Date;
  templates: ReplyTemplate[];
  templatesLoading: boolean;
  templatesError: string;
  onReloadTemplates: () => void;
  onTemplatesChanged: (templates: ReplyTemplate[]) => void;
  onBack: () => void;
  onOpenTicket: (id: string) => void;
  onTicketChanged: (ticket: AdminTicketSummary) => void;
  /** Called after each successful (non-quiet) load, e.g. to move focus. */
  onLoaded?: () => void;
};

type FieldKey = 'status' | 'priority' | 'category' | 'assignee';

const applyOptimistic = (ticket: AdminTicketDetail, changes: TicketFieldChanges, me: string): AdminTicketDetail => ({
  ...ticket,
  status: changes.status ?? ticket.status,
  priority: changes.priority ?? ticket.priority,
  category: changes.category ?? ticket.category,
  assignedAdminUsername: changes.assignToMe ? me : changes.assignee !== undefined ? changes.assignee : ticket.assignedAdminUsername
});

function successText(changes: TicketFieldChanges, me: string) {
  if (changes.status) return `وضعیت به «${STATUS_LABELS[changes.status]}» تغییر کرد.`;
  if (changes.priority) return `اولویت به «${PRIORITY_LABELS[changes.priority]}» تغییر کرد.`;
  if (changes.category) return `دسته به «${CATEGORY_LABELS[changes.category]}» تغییر کرد.`;
  if (changes.assignToMe || changes.assignee === me) return 'تیکت به شما سپرده شد.';
  if (changes.assignee) return `تیکت به ${changes.assignee} واگذار شد.`;
  return 'تیکت بدون مسئول شد.';
}

const TicketDetail = forwardRef<TicketDetailHandle, Props>(function TicketDetail({
  ticketId, me, admins, scheme, compact, now, templates, templatesLoading, templatesError,
  onReloadTemplates, onTemplatesChanged, onBack, onOpenTicket, onTicketChanged, onLoaded
}, ref) {
  const { notify, confirm } = useNotification();
  const [ticket, setTicket] = useState<AdminTicketDetail | null>(null);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadError, setLoadError] = useState('');
  const [remote, setRemote] = useState<AdminTicketDetail | null>(null);
  const [conflict, setConflict] = useState(false);
  const [savingField, setSavingField] = useState<FieldKey | null>(null);
  const [phone, setPhone] = useState<string | null>(null);
  const [phoneLoading, setPhoneLoading] = useState(false);
  const [assignInput, setAssignInput] = useState('');
  const [assignInputError, setAssignInputError] = useState('');
  const ticketRef = useRef<AdminTicketDetail | null>(null);
  const busyRef = useRef(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);
  const onLoadedRef = useRef(onLoaded);
  const articleRef = useRef<HTMLElement>(null);
  const [wide, setWide] = useState(true);

  ticketRef.current = ticket;
  onLoadedRef.current = onLoaded;

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoadState('loading');
    setLoadError('');
    try {
      const item = await fetchTicket(ticketId, signal);
      setTicket(item);
      setRemote(null);
      setConflict(false);
      setLoadState('ready');
      stickToBottomRef.current = true;
      window.setTimeout(() => onLoadedRef.current?.(), 0);
    } catch (error) {
      if (isAbort(error)) return;
      setLoadError(errorMessage(error, 'دریافت جزئیات درخواست انجام نشد.'));
      setLoadState('error');
    }
  }, [ticketId]);

  useEffect(() => {
    const controller = new AbortController();
    setTicket(null);
    setPhone(null);
    setAssignInput('');
    setAssignInputError('');
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  // Side panels start expanded only when the detail column is wide enough to show them beside the thread.
  useEffect(() => {
    const node = articleRef.current;
    if (!node || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width || 0;
      if (width > 0) setWide(width > 760);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [loadState]);

  // Keep the thread pinned to the newest message unless the admin scrolled up to read.
  useLayoutEffect(() => {
    const node = threadRef.current;
    if (node && stickToBottomRef.current) node.scrollTop = node.scrollHeight;
  }, [ticket?.messages.length, ticketId, loadState]);

  const onThreadScroll = () => {
    const node = threadRef.current;
    if (node) stickToBottomRef.current = node.scrollHeight - node.scrollTop - node.clientHeight < 80;
  };

  const markConflict = useCallback(async () => {
    setConflict(true);
    try { setRemote(await fetchTicket(ticketId)); } catch { /* banner still offers a manual refresh */ }
  }, [ticketId]);

  const applyRemote = useCallback(async () => {
    if (remote) {
      setTicket(remote);
      onTicketChanged(remote);
      setRemote(null);
      setConflict(false);
      return;
    }
    await load();
  }, [load, onTicketChanged, remote]);

  const change = useCallback(async (field: FieldKey, changes: TicketFieldChanges) => {
    const current = ticketRef.current;
    if (!current || busyRef.current) return;
    if (changes.status === 'closed' && current.status !== 'closed') {
      const ok = await confirm({
        title: 'بستن درخواست',
        message: `درخواست ${current.code} بسته می‌شود. اگر کاربر دوباره پیام بدهد، خودکار باز خواهد شد.`,
        confirmText: 'بستن درخواست',
        variant: 'danger'
      });
      if (!ok) return;
    }
    busyRef.current = true;
    setSavingField(field);
    const optimistic = applyOptimistic(current, changes, me);
    setTicket(optimistic);
    onTicketChanged(optimistic);
    try {
      const result = await updateTicket(current.id, changes, current.updatedAt);
      setTicket(result.item);
      onTicketChanged(result.item);
      if (result.changed) notify.success(successText(changes, me));
    } catch (error) {
      setTicket(current);
      onTicketChanged(current);
      if (isConflict(error)) void markConflict();
      notify.error(errorMessage(error, 'ذخیره‌ی تغییرات انجام نشد؛ تغییر برگردانده شد.'));
    } finally {
      busyRef.current = false;
      setSavingField(null);
    }
  }, [confirm, markConflict, me, notify, onTicketChanged]);

  const send = useCallback(async (input: ComposerSendInput) => {
    const current = ticketRef.current;
    if (!current || busyRef.current) return false;
    busyRef.current = true; // also pauses background refresh so it cannot race the reply
    try {
      const item = await sendReply(current.id, { ...input, expectedUpdatedAt: current.updatedAt });
      stickToBottomRef.current = true;
      setTicket(item);
      onTicketChanged(item);
      notify.success(input.isInternal
        ? 'یادداشت داخلی ثبت شد.'
        : input.nextStatus === 'resolved' ? 'پاسخ ارسال شد و درخواست حل‌شده شد.'
          : input.nextStatus === 'keep' ? 'پاسخ برای کاربر ارسال شد.' : 'پاسخ ارسال شد؛ درخواست در انتظار کاربر است.');
      return true;
    } catch (error) {
      if (isConflict(error)) void markConflict();
      notify.error(errorMessage(error, input.isInternal ? 'ثبت یادداشت انجام نشد.' : 'ارسال پاسخ انجام نشد؛ متن شما حفظ شده است.'));
      return false;
    } finally {
      busyRef.current = false;
    }
  }, [markConflict, notify, onTicketChanged]);

  useImperativeHandle(ref, () => ({
    resolve: () => { if (ticketRef.current && ticketRef.current.status !== 'resolved') void change('status', { status: 'resolved' }); },
    assignToMe: () => { if (ticketRef.current && ticketRef.current.assignedAdminUsername !== me) void change('assignee', { assignToMe: true }); },
    focusComposer: () => composerRef.current?.focus(),
    focusHeading: () => headingRef.current?.focus(),
    refreshQuiet: async () => {
      const current = ticketRef.current;
      if (!current || busyRef.current) return;
      try {
        const fresh = await fetchTicket(current.id);
        if (ticketRef.current?.id !== fresh.id || busyRef.current || ticketRef.current !== current) return;
        if (fresh.updatedAt === ticketRef.current.updatedAt) setTicket(fresh); // e.g. a colleague's internal note
        else setRemote(fresh);
      } catch { /* keep the current view; the next poll retries */ }
    },
    reload: () => load()
  }), [change, load, me]);

  const doRevealPhone = async () => {
    if (!ticket || phoneLoading) return;
    setPhoneLoading(true);
    try {
      setPhone(await revealPhone(ticket.id) || 'ثبت نشده');
    } catch (error) {
      notify.error(errorMessage(error, 'نمایش شماره انجام نشد.'));
    } finally {
      setPhoneLoading(false);
    }
  };

  const submitAssignInput = () => {
    const value = assignInput.trim();
    if (!isValidAdminUsername(value)) { setAssignInputError('نام کاربری معتبر وارد کنید (حروف، عدد و . _ - @).'); return; }
    setAssignInputError('');
    void change('assignee', { assignee: value });
  };

  if (loadState === 'loading' && !ticket) {
    return <div className="st-detail st-detail--state"><SkeletonLines count={5} label="در حال بارگذاری جزئیات درخواست…" /></div>;
  }

  if (loadState === 'error' || !ticket) {
    return (
      <div className="st-detail st-detail--state">
        {compact ? <Button variant="ghost" size="sm" onClick={onBack} startIcon={<Icon name="chevron-right" size={16} />}>بازگشت به فهرست</Button> : null}
        <div className="st-state st-state--error" role="alert">
          <Icon name="alert-triangle" size={28} aria-hidden="true" />
          <p>{loadError || 'دریافت جزئیات درخواست انجام نشد.'}</p>
          <Button variant="secondary" size="sm" onClick={() => void load()} startIcon={<Icon name="retry" size={16} />}>تلاش دوباره</Button>
        </div>
      </div>
    );
  }

  const ua = parseUserAgent(ticket.context?.userAgent);
  const events = ticket.messages.filter((message) => message.kind === 'event');
  const adminOptions = admins.some((admin) => admin.username === ticket.assignedAdminUsername) || !ticket.assignedAdminUsername
    ? admins
    : [...admins, { username: ticket.assignedAdminUsername, role: '' }];

  return (
    <article className="st-detail" ref={articleRef} aria-labelledby={`st-detail-title-${ticket.id}`}>
      <header className="st-detail__header">
        {compact ? (
          <Button variant="ghost" size="sm" className="st-detail__back" onClick={onBack} startIcon={<Icon name="chevron-right" size={16} />}>
            بازگشت به فهرست
          </Button>
        ) : null}
        <div className="st-detail__title">
          <span className="st-detail__code" dir="ltr">{ticket.code}</span>
          <h3 id={`st-detail-title-${ticket.id}`} ref={headingRef} tabIndex={-1}>{ticket.subject}</h3>
          <p className="st-detail__meta">
            <StatusBadge status={ticket.status} />
            <PriorityBadge priority={ticket.priority} />
            <CategoryChip category={ticket.category} />
            {ticket.overdue ? <span className="st-badge st-badge--overdue">{`معوق · ${formatElapsed(ticket.awaitingSince, now)} بی‌پاسخ`}</span>
              : ticket.unanswered ? <span className="st-badge st-badge--waiting">{`در انتظار پاسخ · ${formatElapsed(ticket.awaitingSince, now)}`}</span> : null}
            <span className="st-muted">{`ایجاد: ${formatDateTime(ticket.createdAt)}`}</span>
          </p>
        </div>
      </header>

      <div className="st-editors" role="group" aria-label="ویرایش درخواست">
        <label className="st-field">
          <span>وضعیت</span>
          <select value={ticket.status} disabled={savingField !== null} onChange={(event) => void change('status', { status: event.target.value as TicketStatus })}>
            {STATUS_ORDER.map((value) => <option key={value} value={value}>{STATUS_LABELS[value]}</option>)}
          </select>
        </label>
        <label className="st-field">
          <span>اولویت</span>
          <select value={ticket.priority} disabled={savingField !== null} onChange={(event) => void change('priority', { priority: event.target.value as TicketPriority })}>
            {PRIORITY_ORDER.map((value) => <option key={value} value={value}>{PRIORITY_LABELS[value]}</option>)}
          </select>
        </label>
        <label className="st-field">
          <span>دسته</span>
          <select value={ticket.category} disabled={savingField !== null} onChange={(event) => void change('category', { category: event.target.value as TicketCategory })}>
            {CATEGORY_ORDER.map((value) => <option key={value} value={value}>{CATEGORY_LABELS[value]}</option>)}
          </select>
        </label>
        {adminOptions.length ? (
          <label className="st-field">
            <span>مسئول</span>
            <select
              value={ticket.assignedAdminUsername || ''}
              disabled={savingField !== null}
              onChange={(event) => void change('assignee', { assignee: event.target.value || null })}
            >
              <option value="">بدون مسئول</option>
              {adminOptions.map((admin) => (
                <option key={admin.username} value={admin.username}>{admin.username === me ? `${admin.username} (شما)` : admin.username}</option>
              ))}
            </select>
          </label>
        ) : (
          <div className="st-field">
            <label htmlFor={`st-assign-${ticket.id}`}>واگذاری به (نام کاربری)</label>
            <div className="st-inline-input">
              <input
                id={`st-assign-${ticket.id}`}
                dir="ltr"
                value={assignInput}
                placeholder={ticket.assignedAdminUsername || 'username'}
                onChange={(event) => setAssignInput(event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); submitAssignInput(); } }}
                aria-invalid={Boolean(assignInputError) || undefined}
                aria-describedby={assignInputError ? `st-assign-err-${ticket.id}` : undefined}
              />
              <Button size="sm" variant="secondary" onClick={submitAssignInput} disabled={savingField !== null}>واگذاری</Button>
            </div>
            {assignInputError ? <small id={`st-assign-err-${ticket.id}`} className="st-error-text">{assignInputError}</small> : null}
          </div>
        )}
        <div className="st-editors__actions">
          {ticket.assignedAdminUsername !== me ? (
            <Button size="sm" variant="secondary" onClick={() => void change('assignee', { assignToMe: true })} loading={savingField === 'assignee'} startIcon={<Icon name="user" size={16} />}>
              برداشتن تیکت
            </Button>
          ) : <span className="st-chip st-chip--me">مسئول: شما</span>}
        </div>
      </div>

      {remote || conflict ? (
        <div className="st-banner" role="status">
          <Icon name="info-circle" size={18} aria-hidden="true" />
          <span>این درخواست در همین حین تغییر کرده است{remote?.unanswered && !ticket.unanswered ? ' (پیام تازه‌ای از کاربر رسیده)' : ''}. برای دیدن آخرین نسخه تازه‌سازی کنید؛ متن پیش‌نویس شما حفظ می‌شود.</span>
          <Button size="sm" onClick={() => void applyRemote()}>تازه‌سازی</Button>
        </div>
      ) : null}

      <div className="st-detail__body">
        <section className="st-thread-wrap" aria-label="گفت‌وگو">
          <div className="st-thread" ref={threadRef} onScroll={onThreadScroll} tabIndex={0} aria-label="پیام‌های درخواست">
            {ticket.messages.map((message) => <ThreadMessage key={message.id} message={message} userName={ticket.userName} now={now} />)}
          </div>
          <TicketComposer
            ticketId={ticket.id}
            code={ticket.code}
            userName={ticket.userName}
            category={ticket.category}
            scheme={scheme}
            textareaRef={composerRef}
            templates={templates}
            templatesLoading={templatesLoading}
            templatesError={templatesError}
            onReloadTemplates={onReloadTemplates}
            onTemplatesChanged={onTemplatesChanged}
            onSend={send}
          />
        </section>

        <aside className="st-side" aria-label="اطلاعات درخواست">
          <details className="st-panel" open={wide}>
            <summary>{wide ? 'کاربر' : `کاربر: ${ticket.userName || 'بی‌نام'}`}</summary>
            <dl className="st-dl">
              <dt>نام</dt><dd>{ticket.userName || 'ثبت نشده'}</dd>
              <dt>موبایل</dt>
              <dd>
                <span dir="ltr">{phone || ticket.userPhone || 'ثبت نشده'}</span>
                {ticket.canRevealPhone && !phone && ticket.userPhone ? (
                  <button type="button" className="st-link" onClick={() => void doRevealPhone()} disabled={phoneLoading}>
                    {phoneLoading ? 'در حال دریافت…' : 'نمایش کامل'}
                  </button>
                ) : null}
              </dd>
              <dt>سن</dt><dd>{ticket.userAge != null ? `${formatNumber(ticket.userAge)} سال` : 'ثبت نشده'}</dd>
              <dt>شناسه</dt><dd dir="ltr" className="st-mono">{ticket.userId}</dd>
            </dl>
          </details>

          <details className="st-panel" open={wide}>
            <summary>زمینه‌ی فنی</summary>
            {ticket.context ? (
              <dl className="st-dl">
                {ua ? <><dt>مرورگر</dt><dd dir="ltr">{ua.browser}</dd><dt>سیستم‌عامل</dt><dd dir="ltr">{`${ua.os} · ${ua.device}`}</dd></> : null}
                {ticket.context.viewport ? <><dt>اندازه‌ی صفحه</dt><dd dir="ltr">{ticket.context.viewport}</dd></> : null}
                {ticket.context.sourcePath ? <><dt>مسیر</dt><dd dir="ltr" className="st-mono">{ticket.context.sourcePath}</dd></> : null}
                {ticket.context.pageUrl ? <><dt>نشانی صفحه</dt><dd dir="ltr" className="st-mono">{ticket.context.pageUrl}</dd></> : null}
                {ticket.context.userAgent ? (
                  <><dt>User-Agent</dt><dd><details className="st-raw"><summary>نمایش متن کامل</summary><code dir="ltr">{ticket.context.userAgent}</code></details></dd></>
                ) : null}
              </dl>
            ) : <p className="st-muted">اطلاعات فنی همراه این درخواست ثبت نشده است.</p>}
          </details>

          <details className="st-panel" open={wide}>
            <summary>{`درخواست‌های دیگر کاربر (${formatNumber(ticket.userTicketCount)})`}</summary>
            {ticket.userTickets.length ? (
              <ul className="st-links">
                {ticket.userTickets.map((other) => (
                  <li key={other.id}>
                    <button type="button" className="st-link-row" onClick={() => onOpenTicket(other.id)}>
                      <span dir="ltr" className="st-row__code">{other.code}</span>
                      <span className="st-link-row__subject">{other.subject}</span>
                      <StatusBadge status={other.status} />
                    </button>
                  </li>
                ))}
                {ticket.userTicketCount > ticket.userTickets.length ? (
                  <li className="st-muted">{`و ${formatNumber(ticket.userTicketCount - ticket.userTickets.length)} مورد قدیمی‌تر`}</li>
                ) : null}
              </ul>
            ) : <p className="st-muted">این اولین درخواست کاربر است.</p>}
          </details>

          <details className="st-panel" open={wide}>
            <summary>تاریخچه‌ی فعالیت</summary>
            <ol className="st-timeline">
              <li><time dateTime={ticket.createdAt || undefined}>{formatDateTime(ticket.createdAt)}</time><span>درخواست توسط کاربر ثبت شد.</span></li>
              {events.map((event) => (
                <li key={event.id}><time dateTime={event.createdAt || undefined}>{formatDateTime(event.createdAt)}</time><span>{event.body}</span></li>
              ))}
              {ticket.lastAdminReplyAt ? <li><time dateTime={ticket.lastAdminReplyAt}>{formatDateTime(ticket.lastAdminReplyAt)}</time><span>آخرین پاسخ عمومی پشتیبانی</span></li> : null}
            </ol>
            <p className="st-hint">این تاریخچه فقط برای پشتیبان‌ها نمایش داده می‌شود.</p>
          </details>
        </aside>
      </div>
    </article>
  );
});

function ThreadMessage({ message, userName, now }: { message: AdminTicketMessage; userName: string | null; now: Date }) {
  const time = <time dateTime={message.createdAt || undefined} title={formatDateTime(message.createdAt)}>{formatRelative(message.createdAt, now)}</time>;
  if (message.kind === 'event' || message.kind === 'system') {
    return (
      <div className={`st-msg st-msg--${message.kind}`}>
        <Icon name={message.kind === 'event' ? 'clock' : 'info-circle'} size={14} aria-hidden="true" />
        <span className="st-visually-hidden">{MESSAGE_KIND_LABELS[message.kind]}: </span>
        <span className="st-msg__text">{message.body}</span>
        {message.kind === 'system' ? <span className="st-msg__tag">قابل مشاهده برای کاربر</span> : null}
        {time}
      </div>
    );
  }
  const author = message.kind === 'user' ? (userName || 'کاربر') : (message.authorId || 'پشتیبانی');
  return (
    <div className={`st-msg st-msg--${message.kind}`}>
      <div className="st-msg__head">
        {message.kind === 'note' ? <Icon name="shield" size={14} aria-hidden="true" /> : null}
        <strong>{author}</strong>
        <span className="st-msg__tag">{MESSAGE_KIND_LABELS[message.kind]}</span>
        {time}
      </div>
      <p className="st-msg__body">{message.body}</p>
    </div>
  );
}

export default TicketDetail;
