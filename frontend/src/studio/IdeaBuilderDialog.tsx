import { Fragment, useEffect, useRef, useState } from 'react';
import Icon from '../components/Icon';
import { Dialog } from '../design-system/components';
import './IdeaBuilderDialog.css';

export type IdeaPart = { key: string; question: string; options: readonly string[]; joiner: string };
type Picks = Record<string, string>;

/** Builder: a sentence with tappable blanks. List: pick one ready-made idea. */
export type IdeaBuilderMode =
  | { kind: 'builder'; parts: readonly IdeaPart[] }
  | { kind: 'list'; options: readonly string[]; cardLabel: string; hint: string };

type Props = {
  open: boolean;
  title: string;
  mode: IdeaBuilderMode;
  /** Start from a fresh random idea when the dialog opens (e.g. the prompt box is empty). */
  randomizeOnOpen: boolean;
  onClose: () => void;
  onUse: (idea: string) => void;
};

const pickOne = <T,>(list: readonly T[]) => list[Math.floor(Math.random() * list.length)];
const randomPicks = (parts: readonly IdeaPart[]): Picks => Object.fromEntries(parts.map((part) => [part.key, pickOne(part.options)]));
export const composeIdea = (parts: readonly IdeaPart[], picks: Picks) => parts
  .map((part, index) => (picks[part.key] ? `${index ? part.joiner : ''}${picks[part.key]}` : ''))
  .join('');
export const makeRandomIdea = (parts: readonly IdeaPart[]) => composeIdea(parts, randomPicks(parts));

export default function IdeaBuilderDialog({ open, title, mode, randomizeOnOpen, onClose, onUse }: Props) {
  const parts = mode.kind === 'builder' ? mode.parts : [];
  const [picks, setPicks] = useState<Picks>(() => randomPicks(parts));
  const [activeKey, setActiveKey] = useState<string | null>(parts[0]?.key ?? null);
  const [listPick, setListPick] = useState(mode.kind === 'list' ? mode.options[0] : '');
  const [spinning, setSpinning] = useState(false);
  const spinTimerRef = useRef<number | null>(null);

  const stopSpin = () => {
    if (spinTimerRef.current !== null) window.clearInterval(spinTimerRef.current);
    spinTimerRef.current = null;
    setSpinning(false);
  };
  useEffect(() => () => { if (spinTimerRef.current !== null) window.clearInterval(spinTimerRef.current); }, []);

  useEffect(() => {
    if (!open) { stopSpin(); return; }
    if (mode.kind === 'builder') {
      if (randomizeOnOpen) setPicks(randomPicks(mode.parts));
      setActiveKey(mode.parts[0]?.key ?? null);
    }
    // Reset only when the dialog opens.
  }, [open]);

  const idea = mode.kind === 'builder' ? composeIdea(parts, picks) : listPick;
  const activePart = parts.find((part) => part.key === activeKey);

  // "Spin": the blanks flicker through options and stop one after another, like a slot machine.
  const spin = () => {
    if (mode.kind === 'list') {
      let next = listPick;
      while (next === listPick && mode.options.length > 1) next = pickOne(mode.options);
      setListPick(next);
      return;
    }
    setActiveKey(null);
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) { setPicks(randomPicks(parts)); return; }
    stopSpin(); setSpinning(true);
    let tick = 0;
    const lastStop = 5 + (parts.length - 1) * 3;
    spinTimerRef.current = window.setInterval(() => {
      tick += 1;
      setPicks((current) => Object.fromEntries(parts.map((part, index) => [part.key, tick < 5 + index * 3 ? pickOne(part.options) : current[part.key]])));
      if (tick >= lastStop) stopSpin();
    }, 75);
  };

  // Choosing a piece fills that blank and moves on to the next one.
  const choose = (key: string, option: string) => {
    setPicks((current) => ({ ...current, [key]: option }));
    const index = parts.findIndex((part) => part.key === key);
    setActiveKey(parts[index + 1]?.key ?? null);
  };

  const close = () => { stopSpin(); onClose(); };
  const use = () => { stopSpin(); onUse(idea); };

  return <Dialog open={open} title={title} onClose={close} showFooter={false} panelClassName="idea-builder-dialog" closeLabel="بستن ایده‌ساز">
    <div className="idea-builder" dir="rtl">
      {mode.kind === 'list' ? <>
        <div className="idea-builder__card"><small>{mode.cardLabel}</small><p className="idea-builder__sentence">{listPick}</p></div>
        <div className="idea-builder__options">
          <span className="idea-builder__question">{mode.hint}</span>
          <div className="idea-builder__chips" role="group" aria-label={mode.cardLabel}>
            {mode.options.map((option) => <button type="button" key={option} className="idea-builder__chip" aria-pressed={listPick === option} onClick={() => setListPick(option)}>{option}</button>)}
          </div>
        </div>
      </> : <>
        <div className={`idea-builder__card${spinning ? ' is-spinning' : ''}`}>
          <small>ایده‌ی تو</small>
          <p className="idea-builder__sentence" aria-live={spinning ? 'off' : 'polite'}>
            {parts.map((part, index) => {
              // A joiner like "، " belongs to the piece before it: the comma is glued on with a
              // word joiner (U+2060) so a wrapped line never starts with "،".
              const commaJoiner = part.joiner.startsWith('،');
              const glueNextComma = parts[index + 1]?.joiner.startsWith('،');
              return <Fragment key={part.key}>
              {index ? (commaJoiner ? part.joiner.slice(1) : part.joiner) : ''}
              <button type="button" className="idea-builder__blank" aria-pressed={activeKey === part.key} aria-label={`${part.question} ${picks[part.key]}`} onClick={() => setActiveKey(activeKey === part.key ? null : part.key)} disabled={spinning}>
                {picks[part.key]}<Icon name="chevron-down" size={14} aria-hidden="true" />
              </button>{glueNextComma ? '\u2060،' : ''}
            </Fragment>;
            })}
          </p>
        </div>
        {activePart ? <div className="idea-builder__options" key={activePart.key}>
          <span className="idea-builder__question"><b aria-hidden="true">{(parts.indexOf(activePart) + 1).toLocaleString('fa-IR')}/{parts.length.toLocaleString('fa-IR')}</b>{activePart.question}</span>
          <div className="idea-builder__chips" role="group" aria-label={activePart.question}>
            {activePart.options.map((option) => <button type="button" key={option} className="idea-builder__chip" aria-pressed={picks[activePart.key] === option} onClick={() => choose(activePart.key, option)}>{option}</button>)}
          </div>
        </div> : <p className="idea-builder__hint"><Icon name="info-circle" size={16} aria-hidden="true" />روی هر تکه‌ی رنگی بزن تا عوضش کنی، یا «بچرخون» رو بزن.</p>}
      </>}
      <div className="idea-builder__actions">
        <button type="button" className="idea-builder__shuffle" onClick={spin} disabled={spinning}><Icon name="retry" size={18} className={spinning ? 'idea-builder__spin' : undefined} aria-hidden="true" />بچرخون</button>
        <button type="button" className="idea-builder__use" onClick={use} disabled={spinning || idea.trim().length < 3}><Icon name="check" size={18} aria-hidden="true" />همینو بنویس</button>
      </div>
    </div>
  </Dialog>;
}
