import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  NO_WEB_SEARCH,
  fetchWebSearchOptions,
  pickWebSearchLevel,
  readSavedWebSearchLevel,
  saveWebSearchLevel,
  type WebSearchLevel,
  type WebSearchOptions
} from './webSearch';

// Search is switched on for one message at a time. A user who forgets it is on
// would pay for every later message, so it turns itself off after a send.
// Flip this to keep it on until the user turns it off.
export const WEB_SEARCH_STAYS_ON = false;

/**
 * The state behind the "جستجوی عمیق" button: what the server offers, whether
 * the user switched it on, and the level they picked.
 */
export function useWebSearch(signedIn: boolean) {
  const [options, setOptions] = useState<WebSearchOptions>(NO_WEB_SEARCH);
  const [on, setOn] = useState(false);
  const [wantedLevel, setWantedLevel] = useState<WebSearchLevel>(readSavedWebSearchLevel);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    const next = await fetchWebSearchOptions(signal);
    if (!signal?.aborted) setOptions(next);
  }, []);

  useEffect(() => {
    if (!signedIn) {
      setOptions(NO_WEB_SEARCH);
      setOn(false);
      return undefined;
    }
    const controller = new AbortController();
    void refresh(controller.signal);
    return () => controller.abort();
  }, [signedIn, refresh]);

  const level = useMemo(() => pickWebSearchLevel(wantedLevel, options), [wantedLevel, options]);
  const available = level !== null;

  // An option that disappears (price removed, feature switched off) turns the
  // button off instead of leaving a stale request armed.
  useEffect(() => {
    if (!available) setOn(false);
  }, [available]);

  const selectLevel = useCallback((next: WebSearchLevel) => {
    setWantedLevel(next);
    saveWebSearchLevel(next);
  }, []);

  /** What to send with a message; nothing unless it is on, on sale, and the turn is plain text. */
  const requestFor = useCallback(
    (hasAttachments: boolean) => (on && level && !hasAttachments ? { level } : undefined),
    [on, level]
  );

  /** Call after a message went out. */
  const consume = useCallback(() => {
    if (!WEB_SEARCH_STAYS_ON) setOn(false);
  }, []);

  return { options, available, on, level, setOn, selectLevel, requestFor, consume, refresh };
}

export type WebSearchState = ReturnType<typeof useWebSearch>;
