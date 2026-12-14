import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { PUBLIC_ASSETS } from '../../config/publicAssets';
import { answersAsMessage, type AskQuestion } from '../../utils/danoaAsk';
import Icon from '../Icon';
import './AskPanel.css';

export const ANY_ANSWER = 'فرقی نداره، خودت انتخاب کن';
/** Long enough to see the choice land, short enough not to wait for. */
const SETTLE_MS = 380;

const fa = (value: number) => value.toLocaleString('fa-IR');
const digitOf = (key: string) => {
  const index = '۰۱۲۳۴۵۶۷۸۹'.indexOf(key);
  return index >= 0 ? index : /^[0-9]$/.test(key) ? Number(key) : NaN;
};

interface Props {
  questions: AskQuestion[];
  onAnswer: (message: string) => void;
  onClose: () => void;
  /** A phone keyboard opens for the child's own answer. */
  onTyping?: (typing: boolean) => void;
}

/** Danoa asks, the child taps. Stands where the message box was until it is answered or closed. */
export function AskPanel({ questions, onAnswer, onClose, onTyping }: Props) {
  const [at, setAt] = useState(0);
  const [answers, setAnswers] = useState<string[]>([]);
  const [chosen, setChosen] = useState<string | null>(null);
  const [own, setOwn] = useState('');
  const [direction, setDirection] = useState<'next' | 'back'>('next');
  const panelRef = useRef<HTMLDivElement>(null);
  const timer = useRef<number>();
  const titleId = useId();
  const question = questions[at];
  const total = questions.length;

  useEffect(() => () => window.clearTimeout(timer.current), []);

  // Number keys work at once, unless the child is already busy somewhere else.
  useEffect(() => {
    const active = document.activeElement;
    if (!active || active === document.body || active.id === 'chat-composer-input') panelRef.current?.focus({ preventScroll: true });
  }, []);

  const settle = (answer: string) => {
    if (chosen !== null) return;
    setChosen(answer);
    const next = [...answers.slice(0, at), answer];
    setAnswers(next);
    timer.current = window.setTimeout(() => {
      if (at + 1 >= total) {
        onAnswer(answersAsMessage(questions, next));
        return;
      }
      setDirection('next');
      setAt(at + 1);
      setChosen(null);
      setOwn('');
      panelRef.current?.focus({ preventScroll: true });
    }, SETTLE_MS);
  };

  const goBack = () => {
    if (at === 0 || chosen !== null) return;
    setDirection('back');
    setAt(at - 1);
    setOwn('');
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
      return;
    }
    if ((event.target as HTMLElement).tagName === 'INPUT' || event.ctrlKey || event.metaKey || event.altKey) return;
    const option = question.options[digitOf(event.key) - 1];
    if (option) {
      event.preventDefault();
      settle(option.label);
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const stops = [...(panelRef.current?.querySelectorAll<HTMLElement>('.ask__option, .ask__own input') ?? [])];
    const index = stops.indexOf(document.activeElement as HTMLElement);
    const step = event.key === 'ArrowDown' ? 1 : -1;
    stops[index < 0 ? (step > 0 ? 0 : stops.length - 1) : (index + step + stops.length) % stops.length]?.focus();
  };

  const ownText = own.trim();
  const previous = answers[at];

  return (
    <div
      ref={panelRef}
      className={`ask ${chosen !== null ? 'is-settling' : ''}`}
      role="group"
      aria-labelledby={titleId}
      tabIndex={-1}
      dir="rtl"
      onKeyDown={handleKeyDown}
    >
      <img className="ask__peek" src={PUBLIC_ASSETS.danoaMark} alt="" width={44} height={44} aria-hidden="true" />
      <div className="ask__top">
        {total > 1 ? (
          <span className="ask__progress" role="img" aria-label={`سؤال ${fa(at + 1)} از ${fa(total)}`}>
            {questions.map((item, index) => <i key={item.text} className={index === at ? 'is-now' : index < at ? 'is-done' : ''} />)}
          </span>
        ) : null}
        <button type="button" className="ask__close" onClick={onClose} aria-label="بستن سؤال و نوشتن پیام" title="می‌خوام خودم بنویسم">
          <Icon name="x-close" size={18} aria-hidden="true" />
        </button>
      </div>

      <div key={at} className={`ask__page came-${direction}`}>
        <h2 id={titleId} className="ask__question" dir="auto" aria-live="polite">{question.text}</h2>
        <ul className="ask__options">
          {question.options.map((option, index) => {
            const isChosen = chosen === option.label;
            return (
              <li key={option.label} style={{ ['--i' as string]: index, ['--ball' as string]: `var(--ask-${index + 1})` } as CSSProperties}>
                <button
                  type="button"
                  className={`ask__option ${isChosen ? 'is-chosen' : ''} ${chosen === null && previous === option.label ? 'was-chosen' : ''}`}
                  aria-disabled={chosen !== null || undefined}
                  onClick={() => settle(option.label)}
                >
                  <span className="ask__ball" aria-hidden="true">{isChosen ? <Icon name="check" size={16} /> : fa(index + 1)}</span>
                  <span className="ask__copy">
                    <strong dir="auto">{option.label}</strong>
                    {option.hint ? <small dir="auto">{option.hint}</small> : null}
                  </span>
                  <Icon name="chevron-left" size={16} className="ask__go" aria-hidden="true" />
                </button>
              </li>
            );
          })}
          <li style={{ ['--i' as string]: question.options.length } as CSSProperties}>
            <form
              className={`ask__own ${ownText ? 'has-text' : ''}`}
              onSubmit={(event) => {
                event.preventDefault();
                if (ownText) settle(ownText);
              }}
            >
              <span className="ask__ball ask__ball--own" aria-hidden="true"><Icon name="edit" size={15} /></span>
              <input
                value={own}
                onChange={(event) => setOwn(event.target.value)}
                onFocus={() => onTyping?.(true)}
                onBlur={() => onTyping?.(false)}
                placeholder="یه چیز دیگه…"
                aria-label="یه چیز دیگه؛ خودت بنویس"
                maxLength={300}
                autoComplete="off"
                enterKeyHint="send"
                dir={own ? 'auto' : 'rtl'}
              />
              {ownText ? <button type="submit" aria-label="همین رو بفرست"><Icon name="arrow-up" size={18} aria-hidden="true" /></button> : null}
            </form>
          </li>
        </ul>
      </div>

      <div className="ask__foot">
        {at > 0 ? (
          <button type="button" onClick={goBack}><Icon name="chevron-right" size={14} aria-hidden="true" />سؤال قبلی</button>
        ) : null}
        <button type="button" className="ask__any" onClick={() => settle(ANY_ANSWER)}>فرقی نداره، خودت انتخاب کن</button>
      </div>
    </div>
  );
}

export default AskPanel;
