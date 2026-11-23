import { lazy, Suspense, useEffect, useState } from 'react';
import { loadDanoaSession } from './auth/danoaSession';
import RouteLoader from './components/RouteLoader';

const LandingPage = lazy(() => import('./Landing'));

const getStoredBearer = () => {
  try {
    return localStorage.getItem('chat_auth_token') || '';
  } catch {
    return '';
  }
};

// A saved profile means this browser was signed in before. Only then is it worth
// holding the page back while the session is verified.
const hasReturningUserHint = () => {
  try {
    return Boolean(localStorage.getItem('chat_profile'));
  } catch {
    return false;
  }
};

/**
 * Keeps the public landing page useful for guests while sending authenticated
 * users straight to the product. First-time visitors see the landing page at once
 * (the session check runs in the background and redirects if it turns out they
 * are signed in); only returning browsers wait behind the loader, so they do not
 * flash the marketing page before being sent to chat. The landing page remains
 * lazy-loaded so this does not pull its marketing bundle into the app entry.
 */
export default function LandingEntry() {
  const [shouldShowLanding, setShouldShowLanding] = useState(() => !hasReturningUserHint());

  useEffect(() => {
    let cancelled = false;

    const checkSession = async () => {
      try {
        const session = await loadDanoaSession(getStoredBearer());
        if (cancelled) return;

        if (session.authenticated) {
          window.location.replace('/chat');
          return;
        }
      } catch {
        // If the session endpoint is temporarily unavailable, keep the public
        // landing page reachable instead of trapping visitors on a loader.
      }

      if (!cancelled) setShouldShowLanding(true);
    };

    void checkSession();
    return () => {
      cancelled = true;
    };
  }, []);

  if (!shouldShowLanding) {
    return <RouteLoader label="در حال بررسی حساب شما…" />;
  }

  return (
    <Suspense fallback={<RouteLoader />}>
      <LandingPage />
    </Suspense>
  );
}
