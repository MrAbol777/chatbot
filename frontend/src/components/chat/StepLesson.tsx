import { useContext, useEffect, useRef, useState, type CSSProperties, type TouchEvent } from 'react';
import { PUBLIC_ASSETS } from '../../config/publicAssets';
import Icon from '../Icon';
import { AnswerActionsContext } from './answerActions';
import './StepLesson.css';

export interface LessonStep {
  title: string;
  detail: string;
}

const MAX_STEPS = 12;
const SWIPE_PX = 48;
/** Fired on a step when the reader speaks a word in it, so the lesson turns its page. */
export const STEP_SPOKEN_EVENT = 'danoa:step-spoken';

const plain = (text: string) => text.replace(/\*\*|__|`/g, '').trim();
const fa = (value: number) => value.toLocaleString('fa-IR');

/** One step per line: "title | detail". A line without "|" is still a step, never dropped. */
export function readLessonSteps(content: string, isStreaming = false): LessonStep[] {
  const lines = content.split(/\r?\n/);
  // While it is being written, a last line with no "|" is only half a title.
  if (isStreaming && lines.length && !lines[lines.length - 1].includes('|')) lines.pop();
  return lines
    .map((line) => line.replace(/^\s*(?:[-*•]|[0-9۰-۹]+[.)-])\s+/, '').trim())
    .filter(Boolean)
    .slice(0, MAX_STEPS)
    .map((line) => {
      const cut = line.indexOf('|');
      return cut < 0
        ? { title: plain(line), detail: '' }
        : { title: plain(line.slice(0, cut)), detail: plain(line.slice(cut + 1).replace(/\|\s*$/, '')) };
    })
    .filter((step) => step.title);
}

interface MarkdownNode { type: string; tagName?: string; value?: string; children?: MarkdownNode[] }
const SHORT_STEP = 60;
/** Parts a one-step card cannot show in plain words. */
const RICH = new Set(['pre', 'img', 'table', 'input']);

const textOf = (node: MarkdownNode): string => node.value ?? (node.children ?? []).map(textOf).join('');
const hasRich = (node: MarkdownNode): boolean => RICH.has(node.tagName ?? '') || (node.children ?? []).some(hasRich);

/** Steps out of an ordinary numbered list, or null when it would lose something as a lesson. */
export function stepsFromList(list: unknown): LessonStep[] | null {
  const node = list as MarkdownNode | undefined;
  const items = (node?.children ?? []).filter((child) => child.tagName === 'li');
  if (items.length < 3 || items.length > MAX_STEPS || items.some(hasRich)) return null;
  const steps = items.map((item, index) => {
    const whole = textOf(item).replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n').trim();
    const inner = (item.children ?? []).filter((child) => child.tagName || child.value?.trim());
    const first = inner[0]?.tagName === 'p' ? inner[0].children?.[0] : inner[0];
    const bold = first?.tagName === 'strong' ? textOf(first).trim() : '';
    if (bold && bold.length <= SHORT_STEP) return { title: bold.replace(/[:：]$/, '').trim(), detail: whole.slice(bold.length).replace(/^[\s:：–—-]+/, '') };
    if (whole.length <= SHORT_STEP) return { title: whole, detail: '' };
    const cut = /^.{4,60}?[.:؛!؟](?=\s)/u.exec(whole)?.[0];
    return cut ? { title: cut.replace(/[.:؛]$/, ''), detail: whole.slice(cut.length).trim() } : { title: `قدم ${fa(index + 1)}`, detail: whole };
  });
  return steps.every((step) => step.title) ? steps : null;
}

export const stuckMessage = (title: string) => `تو قدم «${title}» گیر کردم. همین یه قدم رو ساده‌تر و با جزئیات بیشتر بگو.`;
export const QUIZ_MESSAGE = 'یه سؤال کوتاه از همین قدم‌ها ازم بپرس، ببینم یاد گرفتم یا نه.';

/**
 * A how-to shown one step at a time: Danoa walks along the path and waits for
 * the child. It can be used while the later steps are still being written.
 */
export function StepLesson({ content = '', steps: givenSteps, isStreaming = false }: { content?: string; steps?: LessonStep[]; isStreaming?: boolean }) {
  const steps = givenSteps ?? readLessonSteps(content, isStreaming);
  const actions = useContext(AnswerActionsContext);
  const [position, setPosition] = useState(0);
  const [furthest, setFurthest] = useState(0);
  const [showAll, setShowAll] = useState(false);
  const [finished, setFinished] = useState(false);
  const [moved, setMoved] = useState<'next' | 'back' | ''>('');
  const listRef = useRef<HTMLOListElement>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);

  const total = steps.length;
  const current = Math.min(position, Math.max(0, total - 1));
  const isLast = current === total - 1;

  const goTo = (index: number) => {
    if (index < 0 || index >= total) return;
    setMoved(index >= current ? 'next' : 'back');
    setFinished(false);
    setPosition(index);
    setFurthest((value) => Math.max(value, index));
  };

  useEffect(() => {
    const list = listRef.current;
    if (!list) return undefined;
    const onSpoken = (event: Event) => {
      const index = Number((event.target as HTMLElement).dataset.step);
      if (!Number.isInteger(index)) return;
      setFinished(false);
      setPosition(index);
      setFurthest((value) => Math.max(value, index));
    };
    list.addEventListener(STEP_SPOKEN_EVENT, onSpoken);
    return () => list.removeEventListener(STEP_SPOKEN_EVENT, onSpoken);
  }, [total > 0]);

  if (!total) return isStreaming ? <div className="lesson is-empty" aria-hidden="true" /> : null;

  const onTouchStart = (event: TouchEvent) => { touch.current = { x: event.touches[0].clientX, y: event.touches[0].clientY }; };
  const onTouchEnd = (event: TouchEvent) => {
    const from = touch.current;
    touch.current = null;
    if (!from || showAll) return;
    const dx = event.changedTouches[0].clientX - from.x;
    const dy = event.changedTouches[0].clientY - from.y;
    if (Math.abs(dx) < SWIPE_PX || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    // Right-to-left pages: pulling to the right brings the next one in.
    goTo(dx > 0 ? current + 1 : current - 1);
  };

  return (
    <figure
      className={`lesson ${showAll ? 'is-all' : 'is-stepping'} ${finished ? 'is-finished' : ''}`}
      dir="rtl"
      aria-label="آموزش قدم‌به‌قدم"
      style={{ ['--count' as string]: total, ['--at' as string]: current, ['--ball' as string]: `var(--ball-${(current % 5) + 1})` } as CSSProperties}
    >
      {!showAll ? (
        <div className="lesson__path" role="group" aria-label="قدم‌ها">
          <span className="lesson__line" aria-hidden="true"><i /></span>
          <span className="lesson__walker" aria-hidden="true"><img key={finished ? 'end' : current} src={PUBLIC_ASSETS.danoaMark} alt="" width={30} height={30} /></span>
          {steps.map((step, index) => {
            const isDone = finished || index < furthest || (index === furthest && index !== current);
            return (
              <button
                key={index}
                type="button"
                className={`lesson__stop ${index === current && !finished ? 'is-current' : ''} ${isDone && (index !== current || finished) ? 'is-done' : ''}`}
                aria-label={`قدم ${fa(index + 1)}: ${step.title}`}
                aria-current={index === current ? 'step' : undefined}
                onClick={() => goTo(index)}
              >
                <b>{isDone && (index !== current || finished) ? <Icon name="check" size={14} aria-hidden="true" /> : fa(index + 1)}</b>
              </button>
            );
          })}
        </div>
      ) : null}

      <div className="lesson__stage" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
        <ol className="lesson__steps" ref={listRef}>
          {steps.map((step, index) => {
            const isShown = showAll || (index === current && !finished);
            return (
              <li
                key={index}
                data-step={index}
                className={`lesson__step ${isShown ? 'is-shown' : ''} ${isShown && moved && !showAll ? `came-${moved}` : ''}`}
                style={{ ['--ball' as string]: `var(--ball-${(index % 5) + 1})` } as CSSProperties}
              >
                <span className="lesson__number" aria-hidden="true">{fa(index + 1)}</span>
                <div className="lesson__text">
                  <strong className="lesson__title" dir="auto">{step.title}</strong>
                  {step.detail ? <p className="lesson__detail" dir="auto">{step.detail}</p> : null}
                </div>
              </li>
            );
          })}
        </ol>
        {finished ? (
          <div className="lesson__finish" role="status" data-not-spoken="">
            <span className="lesson__party" aria-hidden="true"><img src={PUBLIC_ASSETS.danoaMark} alt="" width={46} height={46} /><i /><i /><i /><i /><i /><i /><i /><i /></span>
            <strong>آفرین! هر {fa(total)} قدم رو رفتی</strong>
          </div>
        ) : null}
      </div>

      <span className="visually-hidden" aria-live="polite" data-not-spoken="">
        {moved && !finished && !showAll ? `قدم ${fa(current + 1)} از ${fa(total)}: ${steps[current].title}. ${steps[current].detail}` : ''}
      </span>

      <div className="lesson__bar">
        {finished ? (
          <>
            {actions ? (
              <button type="button" className="lesson__main" disabled={actions.disabled} onClick={() => actions.onAsk(QUIZ_MESSAGE)}>
                ازم سؤال بپرس
                <Icon name="question" size={16} aria-hidden="true" />
              </button>
            ) : null}
            <button type="button" className="lesson__soft" onClick={() => { setFurthest(0); goTo(0); }}>
              <Icon name="retry" size={15} aria-hidden="true" />
              از اول
            </button>
          </>
        ) : !showAll ? (
          <>
            {isLast && isStreaming ? (
              <span className="lesson__more" role="status" aria-label="قدم بعدی داره نوشته می‌شه" data-not-spoken=""><span className="answer-balls" aria-hidden="true"><i /><i /><i /></span></span>
            ) : (
              <button
                type="button"
                className="lesson__main"
                onClick={() => {
                  if (!isLast) { goTo(current + 1); return; }
                  setMoved('');
                  setFinished(true);
                }}
              >
                {isLast ? 'تموم شد!' : 'قدم بعدی'}
                <Icon name={isLast ? 'check' : 'chevron-left'} size={16} aria-hidden="true" />
              </button>
            )}
            {current > 0 ? <button type="button" className="lesson__soft" onClick={() => goTo(current - 1)}>قبلی</button> : null}
            {actions ? (
              <button type="button" className="lesson__soft lesson__stuck" disabled={actions.disabled} onClick={() => actions.onAsk(stuckMessage(steps[current].title))}>
                <Icon name="question" size={15} aria-hidden="true" />
                گیر کردم
              </button>
            ) : null}
          </>
        ) : null}
        {total > 1 ? (
          <button type="button" className="lesson__view" aria-pressed={showAll} onClick={() => { setShowAll((value) => !value); setFinished(false); setMoved(''); }}>
            {showAll ? 'یکی‌یکی نشونم بده' : 'همه با هم'}
          </button>
        ) : null}
      </div>
    </figure>
  );
}

export default StepLesson;
