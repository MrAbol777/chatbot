import { useLayoutEffect, useRef } from 'react';

export const DEFAULT_ROUTE_LOADER_LABEL = 'در حال آماده‌سازی دانوآ…';

/** Kept exported for callers; the loader itself now renders a zero-PNG app-shell skeleton. */
export const ROUTE_LOADER_MESSAGES = [
  'چند لحظه‌ی کوتاه…',
  'فضای کارت داره مرتب می‌شه…',
  'کلی ایده‌ی تازه منتظرته…',
  'تقریباً رسیدیم!',
] as const;

type BootRoute = 'chat' | 'studio' | 'profile' | 'default';

const resolveBootRoute = (pathname: string): BootRoute => {
  if (pathname === '/chat' || pathname.startsWith('/chat/')) return 'chat';
  if (pathname === '/studio' || pathname.startsWith('/studio/')) return 'studio';
  if (pathname === '/profile' || pathname.startsWith('/profile/')) return 'profile';
  return 'default';
};

/**
 * Shared clock for every loader animation. React fallbacks adopt the start time
 * of the static loader in index.html, so when React swaps it out (or one
 * fallback replaces another) the shimmer carries on from the same phase instead
 * of visibly restarting.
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
 * fully styled immediately with zero external images. The markup must stay
 * identical to the pre-React loader inside `#root` in index.html; RouteLoader.test.tsx enforces that.
 */
export default function RouteLoader({ label = DEFAULT_ROUTE_LOADER_LABEL }: RouteLoaderProps) {
  const loaderRef = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    if (typeof document !== 'undefined' && typeof window !== 'undefined') {
      document.documentElement.setAttribute('data-boot-route', resolveBootRoute(window.location.pathname));
    }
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
      <span className="app-route-loading__sr">{label}</span>
      <div className="arl-shell arl-shell--chat" aria-hidden="true">
        <div className="arl-sidebar">
          <div className="arl-sb-head">
            <div className="arl-sb-brand">
              <span className="arl-sk arl-sk--circle arl-sk--brand-strong arl-sb-orb"></span>
              <span className="arl-sk arl-sb-title"></span>
            </div>
            <div className="arl-sb-icons">
              <span className="arl-sk arl-sk--circle arl-sk--soft arl-sb-icon"></span>
              <span className="arl-sk arl-sk--circle arl-sk--soft arl-sb-icon"></span>
            </div>
          </div>
          <div className="arl-sb-actions">
            <span className="arl-sk arl-sk--brand arl-sb-new arl-d1"></span>
            <span className="arl-sk arl-sk--soft arl-sb-studio arl-d2"></span>
          </div>
          <div className="arl-sb-list">
            <span className="arl-sk arl-sk--soft arl-sb-group arl-d1"></span>
            <span className="arl-sk arl-sk--soft arl-sb-item arl-w-82 arl-d1"></span>
            <span className="arl-sk arl-sk--soft arl-sb-item arl-w-66 arl-d2"></span>
            <span className="arl-sk arl-sk--soft arl-sb-item arl-w-74 arl-d2"></span>
            <span className="arl-sk arl-sk--soft arl-sb-item arl-w-58 arl-d3"></span>
            <span className="arl-sk arl-sk--soft arl-sb-item arl-w-70 arl-d3"></span>
          </div>
          <div className="arl-sb-footer">
            <span className="arl-sk arl-sk--soft arl-sb-wallet arl-d2"></span>
            <div className="arl-sb-account">
              <span className="arl-sk arl-sk--circle arl-sk--brand arl-sb-avatar"></span>
              <span className="arl-sk arl-sk--soft arl-sb-name"></span>
              <span className="arl-sk arl-sk--circle arl-sk--soft arl-sb-support"></span>
            </div>
          </div>
        </div>
        <div className="arl-chat-main">
          <div className="arl-mobile-bar">
            <span className="arl-sk arl-sk--circle arl-mobile-btn"></span>
            <span className="arl-sk arl-sk--circle arl-sk--soft arl-mobile-btn"></span>
          </div>
          <div className="arl-chat-welcome">
            <span className="arl-sk arl-chat-greeting"></span>
            <span className="arl-sk arl-sk--brand arl-chat-headline arl-d1"></span>
            <span className="arl-sk arl-sk--soft arl-chat-sub arl-d2"></span>
          </div>
          <div className="arl-chat-stage">
            <div className="arl-chat-composer">
              <span className="arl-sk arl-sk--soft arl-chat-prompt arl-d1"></span>
              <div className="arl-chat-toolbar">
                <div className="arl-chat-tools">
                  <span className="arl-sk arl-sk--circle arl-sk--soft arl-chat-plus arl-d1"></span>
                  <span className="arl-sk arl-sk--pill arl-sk--brand arl-chat-mode arl-d2"></span>
                  <span className="arl-sk arl-sk--pill arl-sk--soft arl-chat-mode--sm arl-d2"></span>
                </div>
                <span className="arl-sk arl-sk--circle arl-sk--brand-strong arl-chat-send arl-d3"></span>
              </div>
            </div>
            <div className="arl-chat-starters">
              <div className="arl-chat-card">
                <span className="arl-sk arl-sk--sky arl-chat-card-icon arl-d1"></span>
                <div className="arl-chat-card-lines">
                  <span className="arl-sk arl-chat-card-line arl-d1"></span>
                  <span className="arl-sk arl-sk--soft arl-chat-card-line--sub arl-d2"></span>
                </div>
              </div>
              <div className="arl-chat-card">
                <span className="arl-sk arl-sk--brand arl-chat-card-icon arl-d2"></span>
                <div className="arl-chat-card-lines">
                  <span className="arl-sk arl-chat-card-line arl-d2"></span>
                  <span className="arl-sk arl-sk--soft arl-chat-card-line--sub arl-d3"></span>
                </div>
              </div>
              <div className="arl-chat-card">
                <span className="arl-sk arl-sk--amber arl-chat-card-icon arl-d3"></span>
                <div className="arl-chat-card-lines">
                  <span className="arl-sk arl-chat-card-line arl-d3"></span>
                  <span className="arl-sk arl-sk--soft arl-chat-card-line--sub arl-d3"></span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
      <div className="arl-shell arl-shell--studio" aria-hidden="true">
        <div className="arl-topbar">
          <span className="arl-sk arl-sk--pill arl-pill-btn"></span>
          <span className="arl-sk arl-sk--pill arl-sk--brand arl-pill-btn arl-d1"></span>
        </div>
        <div className="arl-studio-hero">
          <span className="arl-sk arl-sk--circle arl-sk--brand-strong arl-studio-orb"></span>
          <span className="arl-sk arl-chat-greeting arl-d1"></span>
          <span className="arl-sk arl-sk--brand arl-studio-title arl-d2"></span>
        </div>
        <div className="arl-studio-grid">
          <div className="arl-studio-card">
            <span className="arl-sk arl-sk--brand arl-studio-art arl-d1"></span>
            <div className="arl-studio-meta">
              <span className="arl-sk arl-chat-card-line arl-w-58 arl-d1"></span>
              <span className="arl-sk arl-sk--soft arl-chat-card-line--sub arl-d2"></span>
            </div>
          </div>
          <div className="arl-studio-card">
            <span className="arl-sk arl-sk--sky arl-studio-art arl-d2"></span>
            <div className="arl-studio-meta">
              <span className="arl-sk arl-chat-card-line arl-w-58 arl-d2"></span>
              <span className="arl-sk arl-sk--soft arl-chat-card-line--sub arl-d3"></span>
            </div>
          </div>
          <div className="arl-studio-card">
            <span className="arl-sk arl-sk--amber arl-studio-art arl-d3"></span>
            <div className="arl-studio-meta">
              <span className="arl-sk arl-chat-card-line arl-w-58 arl-d3"></span>
              <span className="arl-sk arl-sk--soft arl-chat-card-line--sub arl-d3"></span>
            </div>
          </div>
        </div>
      </div>
      <div className="arl-shell arl-shell--profile" aria-hidden="true">
        <div className="arl-topbar">
          <span className="arl-sk arl-sk--pill arl-pill-btn"></span>
          <span className="arl-sk arl-sk--circle arl-mobile-btn arl-d1"></span>
        </div>
        <div className="arl-profile-hero">
          <span className="arl-sk arl-sk--circle arl-sk--brand-strong arl-profile-avatar"></span>
          <div className="arl-profile-id">
            <span className="arl-sk arl-chat-headline arl-d1"></span>
            <span className="arl-sk arl-sk--soft arl-chat-sub arl-d2"></span>
          </div>
          <span className="arl-sk arl-sk--brand arl-profile-wallet arl-d2"></span>
        </div>
        <div className="arl-profile-body">
          <div className="arl-profile-tabs">
            <span className="arl-sk arl-sk--brand arl-profile-tab"></span>
            <span className="arl-sk arl-sk--soft arl-profile-tab arl-d1"></span>
            <span className="arl-sk arl-sk--soft arl-profile-tab arl-d2"></span>
            <span className="arl-sk arl-sk--soft arl-profile-tab arl-d3"></span>
          </div>
          <div className="arl-profile-panel">
            <div className="arl-profile-stats">
              <span className="arl-sk arl-sk--brand arl-profile-stat arl-d1"></span>
              <span className="arl-sk arl-sk--soft arl-profile-stat arl-d1"></span>
              <span className="arl-sk arl-sk--sky arl-profile-stat arl-d2"></span>
              <span className="arl-sk arl-sk--amber arl-profile-stat arl-d3"></span>
            </div>
            <div className="arl-profile-shortcuts">
              <span className="arl-sk arl-sk--soft arl-profile-shortcut arl-d2"></span>
              <span className="arl-sk arl-sk--brand arl-profile-shortcut arl-d3"></span>
            </div>
          </div>
        </div>
      </div>
      <div className="arl-shell arl-shell--default" aria-hidden="true">
        <span className="arl-default-orb"></span>
        <span className="arl-sk arl-sk--brand arl-default-line arl-d1"></span>
        <span className="arl-sk arl-sk--soft arl-default-sub arl-d2"></span>
      </div>
    </main>
  );
}
