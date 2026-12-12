import { FormEvent, useCallback, useEffect, useId, useMemo, useState } from 'react';
import { Button, InlineMessage, TextAreaField, TextField } from '../design-system/components';
import Icon, { type IconName } from '../components/Icon';
import { PUBLIC_ASSETS } from '../config/publicAssets';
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
  type PersonaId,
  type PersonalizationState
} from './personalization.service';
import { buildPreview } from './previewSample';
import './PersonalizationSettings.css';

type Scope = 'form' | 'memory' | 'summary' | 'forget';
type Notice = { scope: Scope; kind: 'success' | 'error'; text: string } | null;

const GRADES = Array.from({ length: 12 }, (_, index) => index + 1);
const faNumber = new Intl.NumberFormat('fa-IR');
const PERSONA_ICONS: Record<PersonaId, IconName> = { friendly: 'sparkles', patient_teacher: 'book', curious_coach: 'lightbulb' };

const formatDate = (iso: string | null) => {
  if (!iso) return '';
  try {
    return new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
  } catch {
    return '';
  }
};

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
  const [step, setStep] = useState(0);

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
  const steps = [
    { id: 'tone', label: 'لحن', done: true },
    { id: 'length', label: 'طول جواب', done: true },
    { id: 'name', label: 'اسم و پایه', done: Boolean(form.nickname.trim()) || form.grade !== null },
    { id: 'interests', label: 'علاقه‌ها', done: form.interests.length > 0 },
    { id: 'learning', label: 'یادگیری', done: !policy.freeText || Boolean(form.aboutText.trim()) }
  ] as const;
  const current = steps[step];
  const goTo = (index: number) => setStep(Math.max(0, Math.min(steps.length - 1, index)));
  // Single-choice steps move on by themselves, after a short beat so the choice is seen.
  const advanceFrom = (from: number) => window.setTimeout(() => setStep((currentStep) => (currentStep === from ? from + 1 : currentStep)), 420);
  const saved = notice?.scope === 'form' && notice.kind === 'success';

  return (
    <section className="personalization" aria-labelledby={`${baseId}-title`} data-clarity-mask="true">
      <header className="pz-hero">
        <div className="pz-hero__mascot" aria-hidden="true">
          <img key={form.persona} src={PUBLIC_ASSETS.danoaMark} width={72} height={72} alt="" className="pz-hero__mark" />
          <span className="pz-hero__badge"><Icon name={PERSONA_ICONS[form.persona] || 'sparkles'} size={18} /></span>
        </div>
        <div className="pz-hero__talk" role="group" aria-label="دانوآ اینطوری جواب می‌دهد">
          <span className="pz-hero__question">{preview.question}</span>
          <p className="pz-hero__bubble" key={`${form.persona}-${form.responseLevel}-${form.nickname}`}><span className="pz-clamp">{preview.answer}</span></p>
        </div>
      </header>
      <div className="pz-title">
        <h2 id={`${baseId}-title`}>دانوآی خودت رو بساز</h2>
        <div className="pz-hero__progress" role="img" aria-label={`پروفایل دانوآ ${faNumber.format(completeness)} درصد کامل است`}>
          <span className="pz-hero__progress-bar" aria-hidden="true"><i style={{ width: `${completeness}%` }} /></span>
          <strong aria-hidden="true">{completeness === 100 ? 'دانوآ کاملاً مال توئه!' : `دانوآ ٪${faNumber.format(completeness)} مال توئه`}</strong>
        </div>
      </div>

      <form className="pz-builder" onSubmit={onSave}>
        <ol className="pz-steps" aria-label="مرحله‌های ساختن دانوآ">
          {steps.map((item, index) => (
            <li key={item.id}>
              <button type="button" className={`pz-steps__btn${index === step ? ' is-current' : ''}${item.done ? ' is-done' : ''}`} aria-current={index === step ? 'step' : undefined} onClick={() => goTo(index)}>
                <span className="pz-steps__dot" aria-hidden="true">{item.done && index !== step ? <Icon name="check" size={12} /> : faNumber.format(index + 1)}</span>
                <span className="pz-steps__label">{item.label}</span>
              </button>
            </li>
          ))}
        </ol>

        <div className="pz-step" key={current.id}>
          {current.id === 'tone' ? (
            <fieldset className="personalization__group">
              <legend>لحن دانوآ</legend>
              <p className="pz-step__ask">دانوآ چطوری باهات حرف بزنه؟</p>
              <div className="personalization__cards">
                {options.personas.map((persona) => (
                  <label key={persona.id} className={`personalization__card${form.persona === persona.id ? ' is-selected' : ''}`}>
                    <input className="visually-hidden" type="radio" name={`${baseId}-persona`} value={persona.id}
                      checked={form.persona === persona.id} onChange={() => { patch({ persona: persona.id }); advanceFrom(0); }} />
                    <span className="pz-card__icon" aria-hidden="true"><Icon name={PERSONA_ICONS[persona.id] || 'sparkles'} size={22} /></span>
                    <strong>{persona.label}</strong>
                    <span>{persona.description}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          ) : null}

          {current.id === 'length' ? (
            <fieldset className="personalization__group">
              <legend>طول پاسخ</legend>
              <p className="pz-step__ask">جواب‌هاش چقدر باشه؟</p>
              <div className="pz-lengths">
                {options.levels.map((level, index) => (
                  <label key={level.id} className={`pz-length${form.responseLevel === level.id ? ' is-selected' : ''}`}>
                    <input className="visually-hidden" type="radio" name={`${baseId}-level`} value={level.id}
                      checked={form.responseLevel === level.id} onChange={() => { patch({ responseLevel: level.id }); advanceFrom(1); }} />
                    <span className="pz-length__lines" aria-hidden="true">{Array.from({ length: index + 1 }, (_, line) => <i key={line} />)}</span>
                    <span>{level.label}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          ) : null}

          {current.id === 'name' ? (
            <div className="personalization__group">
              <p className="pz-step__ask">دانوآ تو رو چی صدا بزنه؟</p>
              <TextField label="دانوآ تو را چه صدا بزند؟" value={form.nickname} maxLength={options.limits.nickname}
                placeholder="مثلاً سارا جون" autoComplete="off" onChange={(event) => patch({ nickname: event.target.value })} />
              <fieldset className="personalization__group">
                <legend>پایه تحصیلی</legend>
                <div className="pz-grades">
                  <label className={form.grade === null ? 'is-selected' : undefined}>
                    <input className="visually-hidden" type="radio" name={`${baseId}-grade`} checked={form.grade === null} onChange={() => patch({ grade: null })} />
                    <span>نمی‌خوام بگم</span>
                  </label>
                  {GRADES.map((grade) => (
                    <label key={grade} className={form.grade === grade ? 'is-selected' : undefined}>
                      <input className="visually-hidden" type="radio" name={`${baseId}-grade`} checked={form.grade === grade} onChange={() => patch({ grade })} />
                      <span>پایه {faNumber.format(grade)}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            </div>
          ) : null}

          {current.id === 'interests' ? (
            <fieldset className="personalization__group">
              <legend>به چه چیزهایی علاقه داری؟ <small>({faNumber.format(form.interests.length)} از {faNumber.format(options.limits.interestCount)})</small></legend>
              <p className="pz-step__ask">هر چی دوست داری انتخاب کن؛ دانوآ مثال‌هاش رو از همینا می‌زنه.</p>
              <div className="personalization__chips">
                {options.interests.map((interest) => {
                  const selected = form.interests.includes(interest);
                  const locked = !selected && form.interests.length >= options.limits.interestCount;
                  return (
                    <button key={interest} type="button" className={`personalization__chip${selected ? ' is-selected' : ''}`}
                      aria-pressed={selected} disabled={locked} onClick={() => toggleInterest(interest)}>
                      {selected ? <Icon name="check" size={14} aria-hidden="true" /> : null}{interest}
                    </button>
                  );
                })}
              </div>
            </fieldset>
          ) : null}

          {current.id === 'learning' ? (
            <div className="personalization__group">
              <p className="pz-step__ask">دانوآ چیزایی که بهش می‌گی رو یادش بمونه؟</p>
              {policy.freeText ? (
                <TextAreaField label="چیزی که دوست داری دانوآ درباره‌ات بداند" rows={3} maxLength={options.limits.about}
                  value={form.aboutText} helperText={`شماره تلفن، ایمیل، آدرس یا رمز ننویس. (${faNumber.format(form.aboutText.length)} از ${faNumber.format(options.limits.about)})`}
                  onChange={(event) => patch({ aboutText: event.target.value })} />
              ) : (
                <p className="personalization__note">نوشتن توضیح دلخواه، حافظه و یادگیری شبانه برای کاربران ۱۳ سال به بالا فعال می‌شود.</p>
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
            </div>
          ) : null}

          <div className="pz-step__nav">
            {step > 0 ? <button type="button" className="pz-btn pz-btn--ghost" onClick={() => goTo(step - 1)}><Icon name="chevron-right" size={16} aria-hidden="true" />قبلی</button> : <span />}
            {step < steps.length - 1
              ? <button type="button" className="pz-btn pz-btn--soft" onClick={() => goTo(step + 1)}>بعدی<Icon name="chevron-left" size={16} aria-hidden="true" /></button>
              : <button type="submit" className="pz-btn pz-btn--hero" disabled={saving}><Icon name="sparkles" size={18} aria-hidden="true" />دانوآمو بساز!</button>}
          </div>
        </div>

        <div className="personalization__savebar">
          {unsaved ? <span className="personalization__unsaved">تغییرات ذخیره نشده</span> : <span className="personalization__muted personalization__muted--small">همه‌چیز ذخیره شده.</span>}
          <Button type="submit" loading={saving}>ذخیره شخصی‌سازی</Button>
        </div>
        {saved ? (
          <div className="pz-done" role="status">
            <span className="pz-confetti" aria-hidden="true">{Array.from({ length: 12 }, (_, index) => <i key={index} />)}</span>
            <span className="pz-done__icon" aria-hidden="true"><Icon name="check" size={22} /></span>
            <div><strong>دانوآ آماده‌ست!</strong><p>{notice?.text}</p></div>
          </div>
        ) : noticeFor('form')}
      </form>

      {memoryOn || summaryOn || showLearning ? (
        <section className="pz-notebook" aria-labelledby={`${baseId}-notebook`}>
          <h3 id={`${baseId}-notebook`} className="pz-notebook__title"><Icon name="book" size={18} aria-hidden="true" />دفترچه‌ی دانوآ</h3>

          {memoryOn ? (
            <section className="personalization__block" aria-labelledby={`${baseId}-memories`}>
              <h3 id={`${baseId}-memories`}>خاطره‌های من <small>({faNumber.format(state.memories.length)} از {faNumber.format(options.limits.memoryCount)})</small></h3>
              <ul className="pz-notes">
                {state.memories.map((memory) => (
                  <li key={memory.id} className="pz-note">
                    <span>{memory.content}</span>
                    <button type="button" className="pz-note__remove" disabled={saving}
                      aria-label={`پاک کردن خاطره: ${memory.content}`} onClick={() => onDeleteMemory(memory.id)}>
                      <Icon name="x-close" size={14} aria-hidden="true" />
                    </button>
                  </li>
                ))}
                {state.memories.length < options.limits.memoryCount ? (
                  <li className="pz-note pz-note--new">
                    <form className="pz-note__form" onSubmit={onAddMemory}>
                      <TextField label="چیز تازه‌ای که دانوآ یادش بماند" value={memoryDraft} maxLength={options.limits.memoryItem}
                        placeholder="مثلاً: عاشق نجوم هستم" autoComplete="off" onChange={(event) => setMemoryDraft(event.target.value)} />
                      <Button type="submit" variant="secondary" disabled={!memoryDraft.trim() || saving}>اضافه کن</Button>
                    </form>
                  </li>
                ) : null}
              </ul>
              {state.memories.length === 0 ? <p className="personalization__muted">هنوز چیزی اضافه نکرده‌ای.</p> : null}
              {state.memories.length >= options.limits.memoryCount ? (
                <p className="personalization__note">به سقف خاطره‌ها رسیدی؛ برای افزودن مورد تازه، یکی را پاک کن.</p>
              ) : null}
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
        </section>
      ) : null}
    </section>
  );
}

export default PersonalizationSettings;
