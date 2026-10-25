import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import Icon from '../../components/Icon';
import { Button, Dialog, InlineMessage, useNotification } from '../../design-system/components';
import { createTemplate, deleteTemplate, errorMessage, updateTemplate } from './supportAdmin.api';
import { CATEGORY_LABELS, CATEGORY_ORDER, type ReplyTemplate, type TicketCategory } from './supportAdmin.model';
import { formatNumber } from './supportAdmin.utils';

type Props = {
  open: boolean;
  scheme: 'light' | 'dark';
  templates: ReplyTemplate[];
  loading: boolean;
  error: string;
  ticketCategory?: TicketCategory | null;
  /** When omitted the dialog opens in manage-only mode. */
  onPick?: (template: ReplyTemplate) => void;
  onReload: () => void;
  onChanged: (templates: ReplyTemplate[]) => void;
  onClose: () => void;
};

type Draft = { id: string | null; title: string; body: string; category: TicketCategory | '' };
const EMPTY: Draft = { id: null, title: '', body: '', category: '' };

export default function TemplatesDialog({ open, scheme, templates, loading, error, ticketCategory, onPick, onReload, onChanged, onClose }: Props) {
  const { notify, confirm } = useNotification();
  const [query, setQuery] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  useEffect(() => {
    if (!open) { setDraft(null); setQuery(''); setFormError(''); }
    else if (!onPick) setDraft(null);
  }, [open, onPick]);

  const visible = useMemo(() => {
    const text = query.trim().toLowerCase();
    const filtered = templates.filter((item) => !text || item.title.toLowerCase().includes(text) || item.body.toLowerCase().includes(text));
    // Templates of the ticket's category first, then general ones, then the rest.
    const rank = (item: ReplyTemplate) => (ticketCategory && item.category === ticketCategory ? 0 : item.category ? 2 : 1);
    return [...filtered].sort((a, b) => rank(a) - rank(b) || a.title.localeCompare(b.title, 'fa'));
  }, [query, templates, ticketCategory]);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!draft || savingRef.current) return;
    const title = draft.title.trim();
    const body = draft.body.trim();
    if (!title) { setFormError('عنوان پاسخ آماده را وارد کنید.'); return; }
    if (!body) { setFormError('متن پاسخ آماده را وارد کنید.'); return; }
    savingRef.current = true; setSaving(true); setFormError('');
    try {
      const input = { title, body, category: draft.category || null };
      const saved = draft.id ? await updateTemplate(draft.id, input) : await createTemplate(input);
      onChanged(draft.id ? templates.map((item) => (item.id === saved.id ? saved : item)) : [...templates, saved]);
      notify.success(draft.id ? 'پاسخ آماده ویرایش شد.' : 'پاسخ آماده ذخیره شد.');
      setDraft(null);
    } catch (err) {
      setFormError(errorMessage(err, 'ذخیره‌ی پاسخ آماده انجام نشد.'));
    } finally {
      savingRef.current = false; setSaving(false);
    }
  };

  const remove = async (template: ReplyTemplate) => {
    const ok = await confirm({ title: 'حذف پاسخ آماده', message: `«${template.title}» برای همه‌ی پشتیبان‌ها حذف می‌شود. ادامه می‌دهید؟`, confirmText: 'حذف', variant: 'danger' });
    if (!ok) return;
    try {
      await deleteTemplate(template.id);
      onChanged(templates.filter((item) => item.id !== template.id));
      notify.success('پاسخ آماده حذف شد.');
    } catch (err) {
      notify.error(errorMessage(err, 'حذف پاسخ آماده انجام نشد.'));
    }
  };

  return (
    <Dialog
      open={open}
      title={draft ? (draft.id ? 'ویرایش پاسخ آماده' : 'پاسخ آماده‌ی جدید') : onPick ? 'انتخاب پاسخ آماده' : 'مدیریت پاسخ‌های آماده'}
      onClose={onClose}
      showFooter={false}
      panelClassName={`st-dialog st-dialog--${scheme} st-templates`}
      closeLabel="بستن پنجره‌ی پاسخ‌های آماده"
    >
      <div className="st-dialog__body">
        {draft ? (
          <form className="st-template-form" onSubmit={save} noValidate>
            <label className="st-field">
              <span>عنوان</span>
              <input value={draft.title} maxLength={120} onChange={(event) => setDraft({ ...draft, title: event.target.value })} placeholder="مثال: درخواست اسکرین‌شات" autoFocus />
            </label>
            <label className="st-field">
              <span>دسته (اختیاری)</span>
              <select value={draft.category} onChange={(event) => setDraft({ ...draft, category: event.target.value as TicketCategory | '' })}>
                <option value="">عمومی (همه‌ی دسته‌ها)</option>
                {CATEGORY_ORDER.map((value) => <option key={value} value={value}>{CATEGORY_LABELS[value]}</option>)}
              </select>
            </label>
            <label className="st-field">
              <span>متن</span>
              <textarea value={draft.body} rows={7} maxLength={10000} onChange={(event) => setDraft({ ...draft, body: event.target.value })} />
              <small className="st-hint">
                متغیرها: <code dir="ltr">{'{{code}}'}</code> کد درخواست، <code dir="ltr">{'{{userName}}'}</code> نام کاربر · {`${formatNumber(draft.body.length)} از ${formatNumber(10000)}`}
              </small>
            </label>
            {formError ? <InlineMessage text={formError} variant="error" /> : null}
            <div className="st-dialog__actions">
              <Button type="submit" loading={saving}>ذخیره</Button>
              <Button type="button" variant="secondary" onClick={() => { setDraft(null); setFormError(''); }} disabled={saving}>انصراف</Button>
            </div>
          </form>
        ) : (
          <>
            <div className="st-templates__toolbar">
              <label className="st-field st-field--inline">
                <span className="st-visually-hidden">جست‌وجوی پاسخ آماده</span>
                <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="جست‌وجو در عنوان یا متن…" autoFocus />
              </label>
              <Button variant="secondary" size="sm" startIcon={<Icon name="plus" size={16} />} onClick={() => setDraft({ ...EMPTY, category: ticketCategory || '' })}>
                پاسخ جدید
              </Button>
            </div>
            {loading ? <p className="st-muted" role="status">در حال بارگذاری پاسخ‌های آماده…</p> : null}
            {!loading && error ? (
              <div className="st-state st-state--error" role="alert">
                <p>{error}</p>
                <Button size="sm" variant="secondary" onClick={onReload}>تلاش دوباره</Button>
              </div>
            ) : null}
            {!loading && !error && visible.length === 0 ? (
              <p className="st-muted">{templates.length ? 'پاسخی با این عبارت پیدا نشد.' : 'هنوز پاسخ آماده‌ای ساخته نشده است.'}</p>
            ) : null}
            <ul className="st-templates__list">
              {visible.map((item) => (
                <li key={item.id} className="st-template">
                  <div className="st-template__text">
                    <strong>{item.title}</strong>
                    <span className="st-chip st-chip--soft">{item.category ? CATEGORY_LABELS[item.category] : 'عمومی'}</span>
                    <p>{item.body}</p>
                  </div>
                  <div className="st-template__actions">
                    {onPick ? <Button size="sm" onClick={() => onPick(item)}>درج</Button> : null}
                    <Button size="sm" variant="ghost" iconOnly aria-label={`ویرایش ${item.title}`} startIcon={<Icon name="edit" size={16} />} onClick={() => setDraft({ id: item.id, title: item.title, body: item.body, category: item.category || '' })} />
                    <Button size="sm" variant="ghost" iconOnly aria-label={`حذف ${item.title}`} startIcon={<Icon name="delete" size={16} />} onClick={() => void remove(item)} />
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </Dialog>
  );
}
