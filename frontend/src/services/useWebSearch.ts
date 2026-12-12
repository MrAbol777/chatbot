import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  DEFAULT_WEB_SEARCH_ON,
  NO_WEB_SEARCH,
  clearSavedWebSearchOn,
  fetchWebSearchOptions,
  pickWebSearchLevel,
  readSavedWebSearchLevel,
  readSavedWebSearchOn,
  saveWebSearchLevel,
  saveWebSearchOn,
  type WebSearchLevel,
  type WebSearchOptions
} from './webSearch';

// The switch stays on until the user turns it off, like the search toggle in
// ChatGPT or Gemini: a child who asks about the dollar and then about gold
// should not have to switch it on again. The answer is billed by its tokens, and
// the model only searches when it needs to, so leaving it on costs no more than
// a plain answer unless a search really happens.
export const WEB_SEARCH_STAYS_ON = true;

/**
 * The state behind the "جستجوی عمیق" button: what the server offers, whether
 * the user switched it on, and the level they picked.
 */
export function useWebSearch(signedIn: boolean) {
  const [options, setOptions] = useState<WebSearchOptions>(NO_WEB_SEARCH);
  // What the user chose. It is remembered, and it outlives a moment when the
  // server offers no search; whether search actually applies is `on` below.
  const [wantedOn, setWantedOn] = useState<boolean>(readSavedWebSearchOn);
  const [wantedLevel, setWantedLevel] = useState<WebSearchLevel>(readSavedWebSearchLevel);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    const next = await fetchWebSearchOptions(signal);
    if (!signal?.aborted) setOptions(next);
  }, []);

  useEffect(() => {
    if (!signedIn) {
      setOptions(NO_WEB_SEARCH);
      // The next person on a shared device must not inherit a previous choice.
      setWantedOn(DEFAULT_WEB_SEARCH_ON);
      clearSavedWebSearchOn();
      return undefined;
    }
    const controller = new AbortController();
    void refresh(controller.signal);
    return () => controller.abort();
  }, [signedIn, refresh]);

  const level = useMemo(() => pickWebSearchLevel(wantedLevel, options), [wantedLevel, options]);
  const available = level !== null;
  const on = wantedOn && available;

  const setOn = useCallback((next: boolean) => {
    setWantedOn(next);
    saveWebSearchOn(next);
  }, []);

  const selectLevel = useCallback((next: WebSearchLevel) => {
    setWantedLevel(next);
    saveWebSearchLevel(next);
  }, []);

  /** What to send with a message; nothing unless it is on, on offer, and the turn is plain text. */
  const requestFor = useCallback(
    (hasAttachments: boolean) => (on && level && !hasAttachments ? { level } : undefined),
    [on, level]
  );

  /** Call after a message went out: the switch stays on unless this is set otherwise. */
  const consume = useCallback(() => {
    if (!WEB_SEARCH_STAYS_ON) setOn(false);
  }, [setOn]);

  return { options, available, on, level, setOn, selectLevel, requestFor, consume, refresh };
}

export type WebSearchState = ReturnType<typeof useWebSearch>;
