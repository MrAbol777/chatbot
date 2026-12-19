import React from 'react';
import ReactDOM from 'react-dom/client';
import { initializeColorMode } from './theme/colorMode';
import './styles/fonts.css';
import './design-system/tokens/tokens.css';
import './design-system/styles/base.css';
import './design-system/styles/components.css';
import './ProfessionalExperience.css';
import { installAuthenticatedFetch } from './auth/danoaSession';
import { AppErrorBoundary } from './components/AppErrorBoundary';
import { ToastProvider } from './design-system/components';
import { initializeClarity } from './analytics/clarity';
import { getCanonicalLandingUrl, resolveEntryRoute } from './entryRoute';
import LandingEntry from './LandingEntry';
import RouteLoader, { rememberBootLoaderClock } from './components/RouteLoader';

const stopColorModeSync = initializeColorMode();
if (import.meta.hot) import.meta.hot.dispose(stopColorModeSync);

const initialPathname = window.location.pathname;
const entryRoute = resolveEntryRoute(initialPathname);

// The Royanik assistant page runs inside another site's frame for students:
// no analytics, and no Danoa session/CSRF fetch patching.
if (entryRoute !== 'royanik-embed') {
  installAuthenticatedFetch();
  initializeClarity();
}

const canonicalLandingUrl = getCanonicalLandingUrl(window.location);
if (canonicalLandingUrl) {
  window.history.replaceState(window.history.state, '', canonicalLandingUrl);
}

const preloadRetryKey = `danoa:preload-retry:${window.location.pathname}`;
window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();
  const previousRetryAt = Number(window.sessionStorage.getItem(preloadRetryKey) || 0);
  if (!Number.isFinite(previousRetryAt) || Date.now() - previousRetryAt > 60_000) {
    window.sessionStorage.setItem(preloadRetryKey, String(Date.now()));
    window.location.reload();
  }
});

// Global unhandled error/rejection listeners (production-safe)
window.addEventListener('unhandledrejection', (event) => {
  console.error('[unhandledrejection]', event.reason);
});

window.addEventListener('error', (event) => {
  console.error('[window:error]', event.message, event.filename, event.lineno, event.error);
});

const LazyApp = React.lazy(() => import('./App'));
const LazyAdminLogin = React.lazy(() => import('./AdminLogin'));
const LazyAdminPanel = React.lazy(() => import('./AdminPanel'));
const LazyRoyanikEmbed = React.lazy(() => import('./royanik-embed/RoyanikEmbed'));

import type { AdminIdentity } from './admin/admin.types';

function AdminEntry() {
  const [authenticated, setAuthenticated] = React.useState(false);
  const [initialIdentity, setInitialIdentity] = React.useState<AdminIdentity | null>(null);
  const [checking, setChecking] = React.useState(true);

  React.useEffect(() => {
    let mounted = true;
    fetch('/api/admin/me', { credentials: 'include' })
      .then(async (response) => {
        if (!mounted) return;
        if (response.ok) {
          const payload = await response.json().catch(() => null);
          if (!mounted) return;
          setInitialIdentity(payload?.admin ?? null);
          setAuthenticated(true);
        } else {
          setAuthenticated(false);
        }
      })
      .catch(() => {
        if (mounted) setAuthenticated(false);
      })
      .finally(() => {
        if (mounted) setChecking(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  if (checking) return <RouteLoader label="در حال بررسی دسترسی مدیریت…" />;
  return (
    <React.Suspense fallback={<RouteLoader label="در حال آماده‌سازی پنل مدیریت…" />}>
      {authenticated ? <LazyAdminPanel initialIdentity={initialIdentity} /> : <LazyAdminLogin onLoginSuccess={() => setAuthenticated(true)} />}
    </React.Suspense>
  );
}

const Root = entryRoute === 'admin'
  ? AdminEntry
  : entryRoute === 'landing'
    ? LandingEntry
    : entryRoute === 'royanik-embed'
      ? LazyRoyanikEmbed
      : LazyApp;

const rootElement = document.getElementById('root')!;
// Lets React's loader continue the static index.html loader's animations seamlessly.
rememberBootLoaderClock(rootElement);

ReactDOM.createRoot(rootElement).render(
  <React.StrictMode>
    <AppErrorBoundary>
      <ToastProvider>
        <React.Suspense fallback={<RouteLoader />}>
          <Root />
        </React.Suspense>
      </ToastProvider>
    </AppErrorBoundary>
  </React.StrictMode>
);
