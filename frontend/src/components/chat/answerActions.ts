import { createContext } from 'react';

/** What the parts of a finished answer can do. Null while it is still being written. */
export interface AnswerActions {
  onAsk: (text: string) => void;
  disabled: boolean;
}
export const AnswerActionsContext = createContext<AnswerActions | null>(null);

/** The child asked how to do something, so a numbered list in the answer opens as a lesson. */
export const TeachContext = createContext(false);

const HOW_TO = /چه\s*‌?(?:طور|جور)|چ(?:طور|جور)|چگونه|طرز\s|روش\s|مراحل|آموزش|یاد\s*(?:م\s*)?(?:بده|بگیر)|یادم\s*(?:بده|بدی)|(?:قدم|مرحله)\s*‌?به\s*‌?(?:قدم|مرحله)|how\s+(?:to|do|can)/iu;
export const asksHowTo = (question: string | undefined): boolean => HOW_TO.test(question || '');
