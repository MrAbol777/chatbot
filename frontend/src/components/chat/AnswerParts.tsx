import React, { createContext, useContext, useMemo, useState } from 'react';
import Icon from '../Icon';
import { AnswerActionsContext, TeachContext } from './answerActions';
import { StepLesson, stepsFromList } from './StepLesson';
import './AnswerParts.css';


const InHeadingContext = createContext(false);

interface StepList {
  done: ReadonlySet<string>;
  toggle: (id: string) => void;
}
const StepListContext = createContext<StepList | null>(null);

/** Inside a list item, a numbered list is a detail of that item, not a lesson. */
const NestedContext = createContext(false);

const MAX_TERM_LENGTH = 40;

/** The word a child can ask about: short, plain text with letters in it. */
const termOf = (children: React.ReactNode): string | null => {
  const parts = React.Children.toArray(children);
  if (parts.length !== 1 || typeof parts[0] !== 'string') return null;
  const text = parts[0].trim();
  // "با کابل:" is a label and "۶۰ سانتی‌متر" a measure; neither is a word to look up.
  if (/[:：]$/.test(text) || /^[0-9۰-۹٠-٩]/.test(text)) return null;
  const term = text.replace(/[\s.،؛!؟?]+$/u, '');
  return term.length > 1 && term.length <= MAX_TERM_LENGTH && /\p{L}/u.test(term) ? term : null;
};

export const buildExplainTermMessage = (term: string) => `«${term}» یعنی چی؟ ساده و کوتاه بگو.`;

/** A key word. Tapping it offers "یعنی چی؟"; only that second tap sends a question. */
export const AnswerTerm: React.FC<{ children?: React.ReactNode }> = ({ children }) => {
  const actions = useContext(AnswerActionsContext);
  const inHeading = useContext(InHeadingContext);
  const [open, setOpen] = useState(false);
  const term = termOf(children);
  if (!actions || inHeading || !term) return <strong>{children}</strong>;

  const toggle = () => setOpen((value) => !value);
  return (
    <>
      {/* Not a <button>: the reader skips buttons, and this word belongs to the sentence. */}
      <strong
        className={`answer-term ${open ? 'is-open' : ''}`}
        role="button"
        tabIndex={0}
        aria-expanded={open}
        onClick={toggle}
        onKeyDown={(event) => {
          if (event.key === 'Escape') setOpen(false);
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          toggle();
        }}
      >
        {children}
      </strong>
      {open ? (
        <button
          type="button"
          className="answer-term__ask"
          aria-label={`${term} یعنی چی؟`}
          disabled={actions.disabled}
          onClick={() => {
            setOpen(false);
            actions.onAsk(buildExplainTermMessage(term));
          }}
        >
          <Icon name="question" size={14} aria-hidden="true" />
          یعنی چی؟
        </button>
      ) : null}
    </>
  );
};

export const AnswerHeading: React.FC<{ level: 1 | 2 | 3 | 4; children?: React.ReactNode }> = ({ level, children }) => {
  const Tag = `h${level}` as const;
  return <InHeadingContext.Provider value><Tag>{children}</Tag></InHeadingContext.Provider>;
};

/** A numbered list: every number is a coloured ball that can be ticked off. */
export const AnswerSteps: React.FC<{ children?: React.ReactNode; start?: number; node?: unknown }> = ({ children, start = 1, node }) => {
  const actions = useContext(AnswerActionsContext);
  const nested = useContext(NestedContext);
  const teach = useContext(TeachContext);
  const [chosen, setChosen] = useState<boolean | null>(null);
  const asLesson = chosen ?? teach;
  const lessonSteps = useMemo(() => (actions && !nested && start === 1 ? stepsFromList(node) : null), [Boolean(actions), nested, start, node]);
  const [done, setDone] = useState<ReadonlySet<string>>(() => new Set());
  const total = React.Children.toArray(children).filter(React.isValidElement).length;
  const list = useMemo<StepList>(() => ({
    done,
    toggle: (id) => setDone((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    })
  }), [done]);

  if (asLesson && lessonSteps) {
    return (
      <>
        <StepLesson steps={lessonSteps} />
        <button type="button" className="answer-steps__switch" onClick={() => setChosen(false)}>برگرد به فهرست</button>
      </>
    );
  }

  return (
    <StepListContext.Provider value={list}>
      {lessonSteps ? (
        <button type="button" className="answer-steps__switch is-play" onClick={() => setChosen(true)}>
          <span className="answer-balls is-still" aria-hidden="true"><i /><i /><i /></span>
          قدم‌به‌قدم نشونم بده
        </button>
      ) : null}
      <ol className="answer-steps" start={start} style={{ counterReset: `answer-step ${start - 1}` }}>{children}</ol>
      {actions && total > 1 && done.size === total ? (
        <p className="answer-steps__cheer" role="status">
          <span className="answer-balls is-still" aria-hidden="true"><i /><i /><i /></span>
          آفرین! همه‌ش رو انجام دادی.
        </p>
      ) : null}
    </StepListContext.Provider>
  );
};

export const AnswerBullets: React.FC<{ children?: React.ReactNode; className?: string }> = ({ children, className = '' }) => (
  <StepListContext.Provider value={null}><ul className={`answer-bullets ${className}`.trim()}>{children}</ul></StepListContext.Provider>
);

export const AnswerItem: React.FC<{ children?: React.ReactNode; className?: string }> = ({ children, className = '' }) => {
  const actions = useContext(AnswerActionsContext);
  const steps = useContext(StepListContext);
  const id = React.useId();
  if (className.includes('task-list-item')) return <li className={className}>{children}</li>;
  const isDone = Boolean(steps?.done.has(id));
  // Markdown leaves bare newlines between blocks; they would show as empty lines.
  const body = React.Children.toArray(children).filter((child) => typeof child !== 'string' || child.trim());
  return (
    <li className={isDone ? 'is-done' : undefined}>
      {steps && actions ? (
        <button
          type="button"
          className="answer-ball"
          aria-pressed={isDone}
          aria-label="این قدم رو انجام دادم"
          title={isDone ? 'انجام شد' : 'انجامش دادی؟ بزن روش'}
          onClick={() => steps.toggle(id)}
        >
          {isDone ? <Icon name="check" size={15} aria-hidden="true" /> : null}
        </button>
      ) : <span className="answer-ball" aria-hidden="true" />}
      <div className="answer-item__body"><NestedContext.Provider value>{body}</NestedContext.Provider></div>
    </li>
  );
};

/** Three bouncing balls at the end of the text while Danoa is writing. */
export const WritingBalls: React.FC = () => (
  <span className="answer-balls" role="img" aria-label="در حال نوشتن"><i /><i /><i /></span>
);
