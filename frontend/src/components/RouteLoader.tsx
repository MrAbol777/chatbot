import { useLayoutEffect, useRef } from 'react';
import { PUBLIC_ASSETS } from '../config/publicAssets';

export const DEFAULT_ROUTE_LOADER_LABEL = 'در حال آماده‌سازی دانوآ…';

/** Rotated by pure CSS (`.app-route-loading__tips`), so no timers are needed. */
export const ROUTE_LOADER_MESSAGES = [
  'دانوآ داره آماده می‌شه…',
  'چند لحظه صبر کن، الان میام!',
  'کلی ایده‌ی تازه تو راهه…',
  'تقریباً رسیدیم!',
] as const;

/**
 * Shared clock for every loader animation. React fallbacks adopt the start time
 * of the static loader in index.html, so when React swaps it out (or one
 * fallback replaces another) the logo, orbit, progress bar and messages carry
 * on from the same phase instead of visibly restarting.
 */
let loaderEpoch: CSSNumberish | null = null;

const collectAnimations = (element: Element | null | undefined): Animation[] => {
  if (!element || typeof element.getAnimations !== 'function') return [];
  try {
    return element.getAnimations({ subtree: true });
  } catch {
    return [];
  }
};

const currentTimelineTime = (): CSSNumberish | null =>
  typeof document !== 'undefined' && document.timeline ? document.timeline.currentTime : null;

/** Call once before React's first render replaces the static loader in `container`. */
export function rememberBootLoaderClock(container: Element | null) {
  const animations = collectAnimations(container?.querySelector('.app-route-loading'));
  if (animations.length === 0) return;
  loaderEpoch = animations.find((animation) => animation.startTime !== null)?.startTime ?? currentTimelineTime();
}

type RouteLoaderProps = {
  /** Short status announced to assistive tech, e.g. «در حال آماده‌سازی استودیو…». */
  label?: string;
};

/**
 * The one loading screen used by every lazy route/Suspense fallback.
 *
 * Styles live inline in index.html (not in a lazy CSS chunk) so this renders
 * fully styled immediately. The markup must stay identical to the pre-React
 * loader inside `#root` in index.html; RouteLoader.test.tsx enforces that.
 */
export default function RouteLoader({ label = DEFAULT_ROUTE_LOADER_LABEL }: RouteLoaderProps) {
  const loaderRef = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    const animations = collectAnimations(loaderRef.current);
    if (animations.length === 0) return;
    if (loaderEpoch === null) {
      loaderEpoch = animations.find((animation) => animation.startTime !== null)?.startTime ?? currentTimelineTime();
    }
    if (loaderEpoch === null) return;
    for (const animation of animations) {
      animation.startTime = loaderEpoch;
    }
  }, []);

  return (
    <main ref={loaderRef} className="app-route-loading" role="status" aria-live="polite">
      <span className="app-route-loading__visual" aria-hidden="true">
        <span className="app-route-loading__spinner"></span>
        <span className="app-route-loading__brand">
          <img src={PUBLIC_ASSETS.loaderMark} alt="" width="72" height="72" />
        </span>
      </span>
      <strong className="app-route-loading__label">{label}</strong>
      <span className="app-route-loading__progress" aria-hidden="true"></span>
      <span className="app-route-loading__tips" aria-hidden="true">
        {ROUTE_LOADER_MESSAGES.map((message) => (
          <span key={message}>{message}</span>
        ))}
      </span>
    </main>
  );
}
