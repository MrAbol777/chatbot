import { KeyboardEvent, RefObject, useEffect, useId, useRef, useState } from 'react';
import Icon from '../../components/Icon';
import { Button } from '../../design-system/components';
import TemplatesDialog from './TemplatesDialog';
import { MAX_MESSAGE_LENGTH, type ReplyNextStatus, type ReplyTemplate, type TicketCategory } from './supportAdmin.model';
import { applyTemplateVariables, formatNumber, readDraft, writeDraft, type TicketDraft } from './supportAdmin.utils';

export type ComposerSendInput = { body: string; isInternal: boolean; nextStatus: ReplyNextStatus };

type Props = {
  ticketId: string;
  code: string;
  userName: string | null;
  category: TicketCategory;
  scheme: 'light' | 'dark';
  textareaRef: RefObject<HTMLTextAreaElement>;
  templates: ReplyTemplate[];
  templatesLoading: boolean;
  templatesError: string;
  onReloadTemplates: () => void;
  onTemplatesChanged: (templates: ReplyTemplate[]) => void;
  /** Resolves true when the message was stored. */
  onSend: (input: ComposerSendInput) => Promise<boolean>;
};

export default function TicketComposer({
  ticketId, code, userName, category, scheme, textareaRef, templates, templatesLoading, templatesError,
  onReloadTemplates, onTemplatesChanged, onSend
}: Props) {
  const [draft, setDraft] = useState<TicketDraft>(() => readDraft(ticketId));
  const [sending, setSending] = useState<ReplyNextStatus | 'note' | null>(null);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const sendingRef = useRef(false);
  const counterId = useId();
  const hintId = useId();

  useEffect(() => { setDraft(readDraft(ticketId)); }, [ticketId]);

  const update = (next: TicketDraft) => {
    setDraft(next);
    writeDraft(ticketId, next);
  };

  const isNote = draft.mode === 'note';
  const length = draft.body.length;
  const tooLong = length > MAX_MESSAGE_LENGTH;
  const canSend = Boolean(draft.body.trim()) && !tooLong && !sending;

  const submit = async (nextStatus: ReplyNextStatus) => {
    if (!canSend || sendingRef.current) return;
    sendingRef.current = true;
    setSending(isNote ? 'note' : nextStatus);
    try {
      const ok = await onSend({ body: draft.body.trim(), isInternal: isNote, nextStatus });
      if (ok) update({ body: '', mode: draft.mode });
    } finally {
      sendingRef.current = false;
      setSending(null);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      void submit('waiting_user');
    }
  };

  const insertTemplate = (template: ReplyTemplate) => {
    const text = applyTemplateVariables(template.body, { code, userName });
    const area = textareaRef.current;
    const start = area?.selectionStart ?? draft.body.length;
    const end = area?.selectionEnd ?? draft.body.length;
    const before = draft.body.slice(0, start);
    const after = draft.body.slice(end);
    const glue = before && !before.endsWith('\n') ? '\n' : '';
    const nextBody = `${before}${glue}${text}${after}`;
    update({ ...draft, body: nextBody });
    setTemplatesOpen(false);
    window.setTimeout(() => {
      const caret = before.length + glue.length + text.length;
      textareaRef.current?.focus();
      textareaRef.current?.setSelectionRange(caret, caret);
    }, 0);
  };

  return (
    <div className={`st-composer${isNote ? ' is-note' : ''}`}>
      <div className="st-composer__modes" role="radiogroup" aria-label="نوع پیام">
        <button type="button" role="radio" aria-checked={!isNote} className={`st-mode${!isNote ? ' is-active' : ''}`} onClick={() => update({ ...draft, mode: 'reply' })}>
          <Icon name="send" size={15} aria-hidden="true" /> پاسخ عمومی
        </button>
        <button type="button" role="radio" aria-checked={isNote} className={`st-mode st-mode--note${isNote ? ' is-active' : ''}`} onClick={() => update({ ...draft, mode: 'note' })}>
          <Icon name="shield" size={15} aria-hidden="true" /> یادداشت داخلی
        </button>
        <span className="st-composer__spacer" />
        <Button variant="ghost" size="sm" startIcon={<Icon name="file-text" size={16} />} onClick={() => { setTemplatesOpen(true); if (!templates.length && !templatesLoading) onReloadTemplates(); }}>
          پاسخ آماده
        </Button>
      </div>

      {isNote ? (
        <p className="st-composer__warning" id={hintId}>
          <Icon name="alert-triangle" size={15} aria-hidden="true" />
          یادداشت داخلی فقط برای پشتیبان‌ها نمایش داده می‌شود و وضعیت درخواست را تغییر نمی‌دهد.
        </p>
      ) : (
        <p className="st-visually-hidden" id={hintId}>این پاسخ برای کاربر ارسال می‌شود. با Ctrl+Enter ارسال کنید.</p>
      )}

      <label className="st-visually-hidden" htmlFor={`st-composer-${ticketId}`}>{isNote ? 'متن یادداشت داخلی' : 'متن پاسخ به کاربر'}</label>
      <textarea
        id={`st-composer-${ticketId}`}
        ref={textareaRef}
        className="st-composer__input"
        value={draft.body}
        onChange={(event) => update({ ...draft, body: event.target.value })}
        onKeyDown={onKeyDown}
        placeholder={isNote ? 'یادداشتی برای همکاران بنویسید…' : 'پاسخ خود را برای کاربر بنویسید…'}
        rows={3}
        aria-describedby={`${hintId} ${counterId}`}
        aria-invalid={tooLong || undefined}
      />

      <div className="st-composer__footer">
        <span id={counterId} className={`st-composer__counter${tooLong ? ' is-error' : ''}`}>
          {tooLong ? `متن از سقف ${formatNumber(MAX_MESSAGE_LENGTH)} نویسه بیشتر است · ` : ''}
          {`${formatNumber(length)} / ${formatNumber(MAX_MESSAGE_LENGTH)}`}
          <span className="st-composer__kbd" aria-hidden="true"> · Ctrl+Enter</span>
        </span>
        <div className="st-composer__actions">
          {isNote ? (
            <Button className="st-btn-note" onClick={() => void submit('keep')} disabled={!canSend} loading={sending === 'note'}>
              ثبت یادداشت داخلی
            </Button>
          ) : (
            <>
              <Button variant="ghost" size="sm" onClick={() => void submit('keep')} disabled={!canSend} loading={sending === 'keep'} title="وضعیت فعلی درخواست حفظ می‌شود">
                ارسال بدون تغییر وضعیت
              </Button>
              <Button variant="secondary" onClick={() => void submit('resolved')} disabled={!canSend} loading={sending === 'resolved'}>
                پاسخ و حل‌شده
              </Button>
              <Button onClick={() => void submit('waiting_user')} disabled={!canSend} loading={sending === 'waiting_user'}>
                پاسخ و منتظر کاربر
              </Button>
            </>
          )}
        </div>
      </div>

      <TemplatesDialog
        open={templatesOpen}
        scheme={scheme}
        templates={templates}
        loading={templatesLoading}
        error={templatesError}
        ticketCategory={category}
        onPick={insertTemplate}
        onReload={onReloadTemplates}
        onChanged={onTemplatesChanged}
        onClose={() => setTemplatesOpen(false)}
      />
    </div>
  );
}
