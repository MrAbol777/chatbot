import { useCallback, useSyncExternalStore } from 'react';
import type { AdminTab } from '../admin.types';

// The admin panel keeps its position in the URL: ?tab=<page>&view=<sub-view>.
// A reload, a shared link and the browser back button all land on the same
// screen. Pages only read `view` through useAdminView, so they never touch the
// URL themselves.

export type AdminRoute = {
  tab: string | null;
  view: string | null;
  user: string | null;
};

const ROUTE_EVENT = 'danoa:admin-route';

let cachedSearch: string | null = null;
let cachedRoute: AdminRoute = { tab: null, view: null, user: null };

// useSyncExternalStore needs a referentially stable snapshot, so the parsed
// route is cached per query string.
export function readAdminRoute(): AdminRoute {
  if (typeof window === 'undefined') return cachedRoute;
  const search = window.location.search;
  if (search !== cachedSearch) {
    const params = new URLSearchParams(search);
    cachedSearch = search;
    cachedRoute = { tab: params.get('tab'), view: params.get('view'), user: params.get('user') };
  }
  return cachedRoute;
}

function subscribe(listener: () => void): () => void {
  window.addEventListener('popstate', listener);
  window.addEventListener(ROUTE_EVENT, listener);
  return () => {
    window.removeEventListener('popstate', listener);
    window.removeEventListener(ROUTE_EVENT, listener);
  };
}

export function useAdminRoute(): AdminRoute {
  return useSyncExternalStore(subscribe, readAdminRoute, readAdminRoute);
}

export type AdminNavigation = {
  tab?: AdminTab;
  view?: string | null;
  user?: string | null;
};

export function buildAdminUrl(next: AdminNavigation, search = window.location.search): string {
  const params = new URLSearchParams(search);
  if (next.tab !== undefined && next.tab !== params.get('tab')) {
    // A different page starts from a clean query so a stale view or ticket
    // from the previous page cannot leak into it.
    for (const key of Array.from(params.keys())) params.delete(key);
    params.set('tab', next.tab);
  }
  if (next.view !== undefined) {
    if (next.view) params.set('view', next.view);
    else params.delete('view');
  }
  if (next.user !== undefined) {
    if (next.user) params.set('user', next.user);
    else params.delete('user');
  }
  const query = params.toString();
  return `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`;
}

export function navigateAdmin(next: AdminNavigation, mode: 'push' | 'replace' = 'push'): void {
  const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  const target = buildAdminUrl(next);
  if (target === current) return;
  if (mode === 'push') window.history.pushState(null, '', target);
  else window.history.replaceState(null, '', target);
  window.dispatchEvent(new Event(ROUTE_EVENT));
}

// The active sub-view of a page. The first entry of `views` is the default and
// is kept out of the URL so a plain page link stays clean.
export function useAdminView<T extends string>(views: readonly T[]): [T, (view: T) => void] {
  const route = useAdminRoute();
  const fallback = views[0];
  const view = (views as readonly string[]).includes(route.view || '') ? (route.view as T) : fallback;
  const setView = useCallback(
    (next: T) => navigateAdmin({ view: next === fallback ? null : next }, 'replace'),
    [fallback]
  );
  return [view, setView];
}
