import { FormEvent, useCallback, useEffect, useId, useMemo, useState } from 'react';
import { Button, InlineMessage, TextAreaField, TextField } from '../design-system/components';
import {
  addPersonalizationMemory,
  deleteAutoSummary,
  deletePersonalizationMemory,
  forgetEverythingLearned,
  getPersonalization,
  getPersonalizationErrorMessage,
  restoreAutoSummary,
  saveAutoSummary,
  savePersonalization,
  type PersonalizationSettings as Settings,
  type PersonalizationState
} from './personalization.service';
import { buildPreview } from './previewSample';
import './PersonalizationSettings.css';

type Scope = 'form' | 'memory' | 'summary' | 'forget';
type Notice = { scope: Scope; kind: 'success' | 'error'; text: string } | null;

const GRADES = Array.from({ length: 12 }, (_, index) => index + 1);
const faNumber = new Intl.NumberFormat('fa-IR');

const formatDate = (iso: string | null) => {
  if (!iso) return '';
  try {
    return new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
  } catch {
    return '';
  }
};

function CompletenessRing({ percent }: { percent: number }) {
  const radius = 20;
  const circumference = 2 * Math.PI * radius;
  return (
    <div className="personalization__ring" role="img" aria-label={`پروفایل دانوآ ${faNumber.format(percent)} درصد کامل است`}>
      <svg viewBox="0 0 48 48" aria-hidden="true">
        <circle className="personalization__ring-track" cx="24" cy="24" r={radius} />
        <circle className="personalization__ring-fill" cx="24" cy="24" r={radius}
          strokeDasharray={circumference} strokeDashoffset={circumference * (1 - percent / 100)} />
      </svg>
      <span aria-hidden="true">{faNumber.format(percent)}٪</span>
    </div>
  );
}

function PersonalizationSettings() {
  const baseId = useId();
  const [state, setState] = useState<PersonalizationState | null>(null);
  const [form, setForm] = useState<Settings | null>(null);
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [memoryDraft, setMemoryDraft] = useState('');
  const [summaryDraft, setSummaryDraft] = useState('');
  const [confirmForget, setConfirmForget] = useState(false);

  const applyState = useCallback((next: PersonalizationState) => {
    setState(next);
    setForm(next.settings);
    setSummaryDraft(next.autoSummary.text);
  }, []);

  useEffect(() => {
    let active = true;
    getPersonalization()
      .then((next) => { if (active) applyState(next); })
      .catch((error) => { if (active) setLoadError(getPersonalizationErrorMessage(error)); });
    return () => { active = false; };
  }, [applyState]);

  const run = async (scope: Scope, action: () => Promise<void>, success?: string) => {
    setNotice(null);
    setSaving(true);
    try {
      await action();
      if (success) setNotice({ scope, kind: 'success', text: success });
    } catch (error) {
      setNotice({ scope, kind: 'error', text: getPersonalizationErrorMessage(error) });
    } finally {
      setSaving(false);
    }
  };

  const preview = useMemo(() => form
    ? buildPreview({ persona: form.persona, level: form.responseLevel, nickname: form.nickname, interests: form.interests })
    : null, [form]);

  const completeness = useMemo(() => {
    if (!form || !state) return 0;
    const checks = [Boolean(form.nickname.trim()), form.grade !== null, form.interests.length > 0];
    if (state.policy.freeText) checks.push(Boolean(form.aboutText.trim()));
    if (state.policy.memory) checks.push(form.memoryEnabled && state.memories.length > 0);
    return Math.round((checks.filter(Boolean).length / checks.length) * 100);
  }, [form, state]);

  if (loadError) {
    return <section className="personalization"><InlineMessage variant="error" text={loadError} /></section>;
  }
  if (!state || !form || !preview) {
    return <section className="personalization" aria-busy="true"><p className="personalization__muted">در حال بارگذاری شخصی‌سازی…</p></section>;
  }
  if (!state.enabled) {
    return (
      <section className="personalization">
        <h2>شخصی‌سازی دانوآ</h2>
        <p className="personalization__muted">شخصی‌سازی فعلاً غیرفعال است.</p>
      </section>
    );
  }

  const { options, policy } = state;
  const patch = (values: Partial<Settings>) => setForm((current) => (current ? { ...current, ...values } : current));
  const toggleInterest = (interest: string) => {
    const has = form.interests.includes(interest);
    if (!has && form.interests.length >= options.limits.interestCount) return;
    patch({ interests: has ? form.interests.filter((item) => item !== interest) : [...form.interests, interest] });
  };
  const noticeFor = (scope: Scope) => (notice?.scope === scope ? <InlineMessage variant={notice.kind} text={notice.text} /> : null);

  const onSave = (event: FormEvent) => {
    event.preventDefault();
    void run('form', async () => {
      const next = await savePersonalization({
        nickname: form.nickname,
        grade: form.grade,
        interests: form.interests,
        responseLevel: form.responseLevel,
        persona: form.persona,
        ...(policy.freeText ? { aboutText: form.aboutText } : {}),
        ...(policy.memory ? { memoryEnabled: form.memoryEnabled } : {}),
        ...(policy.autoUpdate ? { autoUpdateEnabled: form.autoUpdateEnabled } : {})
      });
      applyState(next);
    }, 'شخصی‌سازی ذخیره شد. از پیام بعدی اعمال می‌شود.');
  };

  const onAddMemory = (event: FormEvent) => {
    event.preventDefault();
    const content = memoryDraft.trim();
    if (!content) return;
    void run('memory', async () => {
      const { memories } = await addPersonalizationMemory(content);
      setState((current) => (current ? { ...current, memories } : current));
      setMemoryDraft('');
    }, 'خاطره ذخیره شد.');
  };

  const onDeleteMemory = (id: string) => void run('memory', async () => {
    const { memories } = await deletePersonalizationMemory(id);
    setState((current) => (current ? { ...current, memories } : current));
  }, 'خاطره پاک شد.');

  const onForget = () => {
    if (!confirmForget) {
      setConfirmForget(true);
      return;
    }
    setConfirmForget(false);
    void run('forget', async () => applyState(await forgetEverythingLearned()), 'هر چیزی که دانوآ یاد گرفته بود پاک شد.');
  };

  const memoryOn = policy.memory && state.settings.memoryEnabled;
  const summaryOn = policy.autoUpdate && state.settings.autoUpdateEnabled;
  const showLearning = policy.memory || policy.autoUpdate;
  const unsaved = JSON.stringify(form) !== JSON.stringify(state.settings);

  return (
    <section className="personalization" aria-labelledby={`${baseId}-title`} data-clarity-mask="true">
      <header className="personalization__header">
        <div>
          <span className="personalization__eyebrow">دانوآ مخصوص تو</span>
          <h2 id={`${baseId}-title`}>شخصی‌سازی دانوآ</h2>
          <p className="personalization__muted">انتخاب کن دانوآ چطور با تو حرف بزند. هر وقت خواستی عوضش کن.</p>
        </div>
        <div className="personalization__progress">
          <CompletenessRing percent={completeness} />
          <p>{completeness === 100 ? 'دانوآ تو را خوب می‌شناسد!' : 'هر چه بیشتر بگویی، جواب‌ها شبیه‌تر به خودت می‌شود.'}</p>
        </div>
      </header>

      <div className="personalization__layout">
        <aside className="personalization__preview" aria-labelledby={`${baseId}-preview`}>
          <h3 id={`${baseId}-preview`}>دانوآ اینطوری جواب می‌دهد</h3>
          <div className="personalization__chat" dir="rtl">
            <p className="personalization__bubble personalization__bubble--user">{preview.question}</p>
            <p className="personalization__bubble personalization__bubble--bot">{preview.answer}</p>
          </div>
          <p className="personalization__muted personalization__muted--small">
            نمونه‌ای ساده با تنظیمات فعلی تو. جواب واقعی دانوآ به سؤالت بستگی دارد.
          </p>
        </aside>

        <div className="personalization__main">
          <form className="personalization__form" onSubmit={onSave}>
            <fieldset className="personalization__group">
              <legend>لحن دانوآ</legend>
              <div className="personalization__cards">
                {options.personas.map((persona) => (
                  <label key={persona.id} className={`personalization__card${form.persona === persona.id ? ' is-selected' : ''}`}>
                    <input className="visually-hidden" type="radio" name={`${baseId}-persona`} value={persona.id}
                      checked={form.persona === persona.id} onChange={() => patch({ persona: persona.id })} />
                    <strong>{persona.label}</strong>
                    <span>{persona.description}</span>
                  </label>
                ))}
              </div>
            </fieldset>

            <fieldset className="personalization__group">
              <legend>سطح توضیح</legend>
              <div className="personalization__segments">
                {options.levels.map((level) => (
                  <label key={level.id} className={`personalization__segment${form.responseLevel === level.id ? ' is-selected' : ''}`}>
                    <input className="visually-hidden" type="radio" name={`${baseId}-level`} value={level.id}
                      checked={form.responseLevel === level.id} onChange={() => patch({ responseLevel: level.id })} />
                    <span>{level.label}</span>
                  </label>
                ))}
              </div>
            </fieldset>

            <div className="personalization__row">
              <TextField label="دانوآ تو را چه صدا بزند؟" value={form.nickname} maxLength={options.limits.nickname}
                placeholder="مثلاً سارا" autoComplete="off" onChange={(event) => patch({ nickname: event.target.value })} />
              <label className="ds-field">
                <span className="ds-field__label">پایه تحصیلی</span>
                <select className="ds-field__input" value={form.grade ?? ''}
                  onChange={(event) => patch({ grade: event.target.value ? Number(event.target.value) : null })}>
                  <option value="">نمی‌خواهم بگویم</option>
                  {GRADES.map((grade) => <option key={grade} value={grade}>پایه {faNumber.format(grade)}</option>)}
                </select>
              </label>
            </div>

            <fieldset className="personalization__group">
              <legend>به چه چیزهایی علاقه داری؟ <small>({faNumber.format(form.interests.length)} از {faNumber.format(options.limits.interestCount)})</small></legend>
              <div className="personalization__chips">
                {options.interests.map((interest) => {
                  const selected = form.interests.includes(interest);
                  const locked = !selected && form.interests.length >= options.limits.interestCount;
                  return (
                    <button key={interest} type="button" className={`personalization__chip${selected ? ' is-selected' : ''}`}
                      aria-pressed={selected} disabled={locked} onClick={() => toggleInterest(interest)}>
                      {interest}
                    </button>
                  );
                })}
              </div>
            </fieldset>

            {policy.freeText ? (
              <TextAreaField label="چیزی که دوست داری دانوآ درباره‌ات بداند" rows={3} maxLength={options.limits.about}
                value={form.aboutText} helperText={`شماره تلفن، ایمیل، آدرس یا رمز ننویس. (${faNumber.format(form.aboutText.length)} از ${faNumber.format(options.limits.about)})`}
                onChange={(event) => patch({ aboutText: event.target.value })} />
            ) : (
              <p className="personalization__note">
                نوشتن توضیح دلخواه، حافظه و یادگیری شبانه برای کاربران ۱۳ سال به بالا فعال می‌شود.
              </p>
            )}

            {showLearning ? (
              <fieldset className="personalization__group">
                <legend>یادگیری دانوآ درباره تو</legend>
                {policy.memory ? (
                  <label className="personalization__switch">
                    <input type="checkbox" role="switch" checked={form.memoryEnabled}
                      onChange={(event) => patch({ memoryEnabled: event.target.checked })} />
                    <span className="personalization__switch-copy">
                      <strong>حافظه</strong>
                      <span>دانوآ فقط چیزهایی را یادش بماند که خودت اضافه می‌کنی.</span>
                    </span>
                  </label>
                ) : null}
                {policy.autoUpdate ? (
                  <label className="personalization__switch">
                    <input type="checkbox" role="switch" checked={form.autoUpdateEnabled}
                      onChange={(event) => patch({ autoUpdateEnabled: event.target.checked })} />
                    <span className="personalization__switch-copy">
                      <strong>به‌روزرسانی شبانه</strong>
                      <span>هر شب پیام‌های خودت در ۲۴ ساعت گذشته خلاصه می‌شود تا دانوآ تو را بهتر بشناسد. هر لحظه می‌توانی آن را ببینی، ویرایش یا پاک کنی.</span>
                    </span>
                  </label>
                ) : null}
              </fieldset>
            ) : null}

            <div className="personalization__savebar">
              <Button type="submit" loading={saving}>ذخیره شخصی‌سازی</Button>
              {unsaved ? <span className="personalization__unsaved">تغییرات ذخیره نشده</span> : null}
            </div>
            {noticeFor('form')}
          </form>

          {memoryOn ? (
            <section className="personalization__block" aria-labelledby={`${baseId}-memories`}>
              <h3 id={`${baseId}-memories`}>خاطره‌های من <small>({faNumber.format(state.memories.length)} از {faNumber.format(options.limits.memoryCount)})</small></h3>
              {state.memories.length === 0 ? (
                <p className="personalization__muted">هنوز چیزی اضافه نکرده‌ای.</p>
              ) : (
                <ul className="personalization__memories">
                  {state.memories.map((memory) => (
                    <li key={memory.id}>
                      <span>{memory.content}</span>
                      <button type="button" className="personalization__link" disabled={saving}
                        aria-label={`پاک کردن خاطره: ${memory.content}`} onClick={() => onDeleteMemory(memory.id)}>
                        پاک کن
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {state.memories.length < options.limits.memoryCount ? (
                <form className="personalization__memory-form" onSubmit={onAddMemory}>
                  <TextField label="چیز تازه‌ای که دانوآ یادش بماند" value={memoryDraft} maxLength={options.limits.memoryItem}
                    placeholder="مثلاً: عاشق نجوم هستم" autoComplete="off" onChange={(event) => setMemoryDraft(event.target.value)} />
                  <Button type="submit" variant="secondary" disabled={!memoryDraft.trim() || saving}>اضافه کن</Button>
                </form>
              ) : (
                <p className="personalization__note">به سقف خاطره‌ها رسیدی؛ برای افزودن مورد تازه، یکی را پاک کن.</p>
              )}
              {noticeFor('memory')}
            </section>
          ) : null}

          {summaryOn ? (
            <section className="personalization__block" aria-labelledby={`${baseId}-summary`}>
              <h3 id={`${baseId}-summary`}>آنچه دانوآ درباره تو می‌داند</h3>
              {state.autoSummary.updatedAt ? (
                <p className="personalization__muted">آخرین به‌روزرسانی: {formatDate(state.autoSummary.updatedAt)}</p>
              ) : (
                <p className="personalization__muted">هنوز چیزی ثبت نشده؛ بعد از اولین شب پر می‌شود. می‌توانی خودت هم بنویسی.</p>
              )}
              <TextAreaField label="خلاصه (قابل ویرایش)" rows={3} maxLength={options.limits.summary}
                value={summaryDraft} placeholder="مثلاً: عاشق فضا و ریاضی است."
                onChange={(event) => setSummaryDraft(event.target.value)} />
              <div className="personalization__actions">
                <Button variant="secondary" disabled={saving || summaryDraft.trim() === state.autoSummary.text}
                  onClick={() => void run('summary', async () => applyState(await saveAutoSummary(summaryDraft)), 'خلاصه ذخیره شد.')}>
                  ذخیره ویرایش
                </Button>
                <Button variant="ghost" disabled={saving || !state.autoSummary.canRestore}
                  onClick={() => void run('summary', async () => applyState(await restoreAutoSummary()), 'نسخه قبلی برگردانده شد.')}>
                  بازگرداندن نسخه قبلی
                </Button>
                <Button variant="ghost" disabled={saving || !state.autoSummary.text}
                  onClick={() => void run('summary', async () => applyState(await deleteAutoSummary()), 'خلاصه پاک شد.')}>
                  پاک کردن خلاصه
                </Button>
              </div>
              {noticeFor('summary')}
            </section>
          ) : null}

          {showLearning ? (
            <div className="personalization__forget">
              <div>
                <strong>حریم خصوصی تو</strong>
                <p className="personalization__muted personalization__muted--small">
                  هر وقت بخواهی، همه خاطره‌ها و خلاصه‌ای که دانوآ ساخته پاک می‌شود. انتخاب‌های لحن و علایقت می‌ماند.
                </p>
              </div>
              <div className="personalization__forget-actions">
                <Button variant={confirmForget ? 'danger' : 'secondary'} size="sm" disabled={saving} onClick={onForget}>
                  {confirmForget ? 'بله، همه را پاک کن' : 'فراموش کردن همه‌چیز'}
                </Button>
                {confirmForget ? (
                  <button type="button" className="personalization__link personalization__link--neutral" onClick={() => setConfirmForget(false)}>انصراف</button>
                ) : null}
              </div>
              {noticeFor('forget')}
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}

export default PersonalizationSettings;
