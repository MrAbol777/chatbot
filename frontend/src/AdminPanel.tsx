import { type ComponentType, lazy, MouseEvent, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './styles.css';
import Icon from './components/Icon';
import { PUBLIC_ASSETS } from './config/publicAssets';
import { fetchAdminIdentity } from './noa/noa.service';
import type { AdminIdentity, AdminRole, AdminTab } from './admin/admin.types';
import {
  ROLE_ALLOWED_TABS,
  ROLE_LABELS,
  TAB_DESCRIPTIONS,
  TAB_GROUPS,
  TAB_ICONS,
  TAB_LABELS
} from './admin/admin.types';
import { buildAdminUrl, navigateAdmin, useAdminRoute } from './admin/ui/adminRoute';
import SectionBoundary from './admin/ui/SectionBoundary';
import { useForcedDarkMode } from './admin/ui/useForcedDarkMode';
import { normalizePersianSearch } from './utils/persianSearch';
import './admin/admin-shell.css';
import './admin/AdminPanel.css';

const TAB_LOADERS: Record<AdminTab, () => Promise<{ default: ComponentType<any> }>> = {
  dashboard: () => import('./admin/dashboard/DashboardTab'),
  users: () => import('./admin/users/UsersTab'),
  broadcastMessages: () => import('./admin/broadcast-messages/BroadcastMessagesTab'),
  moderation: () => import('./admin/moderation/ModerationTab'),
  imageGenerations: () => import('./admin/images/ImageGenerationsTab'),
  videoGenerations: () => import('./admin/video-generations/VideoGenerationsAdmin'),
  noaFinance: () => import('./admin/noa/NoaFinanceAdmin'),
  aiRouting: () => import('./admin/ai-routing/AiProviderManagement'),
  videoPromptProfiles: () => import('./admin/video-prompt-profiles/VideoPromptProfilesAdmin'),
  errors: () => import('./admin/errors/ErrorsTab'),
  userTimeline: () => import('./admin/user-timeline/UserTimelineTab'),
  siteSettings: () => import('./admin/settings/SiteSettingsTab'),
  supervisedOtp: () => import('./admin/supervised-otp/SupervisedOtpTab'),
  config: () => import('./admin/config/ConfigTab'),
  audit: () => import('./admin/audit/AuditTab'),
  support: () => import('./admin/support/SupportTab')
};

const DashboardTab = lazy(TAB_LOADERS.dashboard);
const UsersTab = lazy(TAB_LOADERS.users);
const BroadcastMessagesTab = lazy(TAB_LOADERS.broadcastMessages);
const ModerationTab = lazy(TAB_LOADERS.moderation);
const ImageGenerationsTab = lazy(TAB_LOADERS.imageGenerations);
const VideoGenerationsAdmin = lazy(TAB_LOADERS.videoGenerations);
const NoaFinanceAdmin = lazy(TAB_LOADERS.noaFinance);
const AiProviderManagement = lazy(TAB_LOADERS.aiRouting);
const VideoPromptProfilesAdmin = lazy(TAB_LOADERS.videoPromptProfiles);
const ErrorsTab = lazy(TAB_LOADERS.errors);
const UserTimelineTab = lazy(TAB_LOADERS.userTimeline);
const SiteSettingsTab = lazy(TAB_LOADERS.siteSettings);
const SupervisedOtpTab = lazy(TAB_LOADERS.supervisedOtp);
const ConfigTab = lazy(TAB_LOADERS.config);
const AuditTab = lazy(TAB_LOADERS.audit);
const SupportTab = lazy(TAB_LOADERS.support);

type IdentityState = 'loading' | 'ready' | 'failed';
type Props = { initialIdentity?: AdminIdentity | null };

const SIDEBAR_COLLAPSED_KEY = 'danoa:admin-sidebar-collapsed';
const ALL_TABS = Object.keys(TAB_LABELS) as AdminTab[];
const isAdminTab = (value: string | null): value is AdminTab => ALL_TABS.includes(value as AdminTab);
// What the panel shows before the admin's role is known.
const DEFAULT_ROLE: AdminRole = 'admin';

const readSidebarCollapsed = () => {
  try {
    return window.sessionStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
};

export default function AdminPanel({ initialIdentity = null }: Props) {
  // The admin area is always dark and never changes the saved user preference.
  useForcedDarkMode();
  const route = useAdminRoute();
  const [adminIdentity, setAdminIdentity] = useState<AdminIdentity | null>(initialIdentity);
  const [identityState, setIdentityState] = useState<IdentityState>(initialIdentity ? 'ready' : 'loading');
  const [selectedReportUserIds, setSelectedReportUserIds] = useState<string[]>([]);
  const [navOpen, setNavOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(readSidebarCollapsed);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState('');
  const [paletteIndex, setPaletteIndex] = useState(0);
  const titleRef = useRef<HTMLHeadingElement | null>(null);
  const menuButtonRef = useRef<HTMLButtonElement | null>(null);
  const searchTriggerRef = useRef<HTMLButtonElement | null>(null);
  const paletteInputRef = useRef<HTMLInputElement | null>(null);
  const sidebarRef = useRef<HTMLElement | null>(null);
  const hasNavigated = useRef(false);

  useEffect(() => {
    if (initialIdentity) return undefined;
    let mounted = true;
    fetchAdminIdentity()
      .then((identity) => {
        if (!mounted) return;
        setAdminIdentity(identity);
        setIdentityState('ready');
      })
      .catch(() => {
        if (mounted) setIdentityState('failed');
      });
    return () => {
      mounted = false;
    };
  }, [initialIdentity]);

  const role = ((adminIdentity?.role || '').toLowerCase() in ROLE_ALLOWED_TABS
    ? (adminIdentity?.role || '').toLowerCase()
    : DEFAULT_ROLE) as AdminRole;
  const allowedTabs = ROLE_ALLOWED_TABS[role];
  const identityKnown = identityState !== 'loading';

  const requestedTab: AdminTab = isAdminTab(route.tab) ? route.tab : 'dashboard';
  // Access is only enforced once the role is known; before that a deep link to
  // a page the default role cannot see would be wrongly redirected.
  const tab: AdminTab = identityKnown && !allowedTabs.includes(requestedTab)
    ? allowedTabs[0] || 'dashboard'
    : requestedTab;
  const canRenderPage = identityKnown;

  useEffect(() => {
    if (identityKnown && route.tab && tab !== route.tab) navigateAdmin({ tab }, 'replace');
  }, [identityKnown, route.tab, tab]);

  const groups = useMemo(() => TAB_GROUPS
    .map((group) => ({ ...group, items: group.items.filter((item) => allowedTabs.includes(item)) }))
    .filter((group) => group.items.length > 0), [allowedTabs]);
  const activeGroup = groups.find((group) => group.items.includes(tab)) || TAB_GROUPS.find((group) => group.items.includes(tab));

  const groupLabelByTab = useMemo(() => {
    const map = new Map<AdminTab, string>();
    groups.forEach((group) => {
      group.items.forEach((item) => map.set(item, group.label));
    });
    return map;
  }, [groups]);

  const paletteMatches = useMemo(() => {
    const term = normalizePersianSearch(paletteQuery);
    const items = allowedTabs;
    if (!term) return items;
    return items.filter((item) => {
      const haystack = normalizePersianSearch(`${TAB_LABELS[item]} ${TAB_DESCRIPTIONS[item]} ${groupLabelByTab.get(item) || ''}`);
      return haystack.includes(term);
    });
  }, [allowedTabs, groupLabelByTab, paletteQuery]);

  useEffect(() => {
    setPaletteIndex(0);
  }, [paletteQuery, paletteOpen]);

  useEffect(() => {
    document.title = `${TAB_LABELS[tab]} · مدیریت دانوآ`;
  }, [tab]);

  // After the admin moves to another page, put focus on its title so keyboard
  // and screen-reader users start at the top of the new content.
  useEffect(() => {
    if (!hasNavigated.current) {
      hasNavigated.current = true;
      return;
    }
    titleRef.current?.focus();
  }, [tab]);

  const closeNav = useCallback((restoreFocus = true) => {
    setNavOpen(false);
    if (restoreFocus && sidebarRef.current?.contains(document.activeElement)) menuButtonRef.current?.focus({ preventScroll: true });
  }, []);

  const closePalette = useCallback((restoreFocus = true) => {
    setPaletteOpen(false);
    setPaletteQuery('');
    if (restoreFocus) searchTriggerRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    if (!navOpen) return undefined;
    // preventScroll: the drawer is still sliding in, and a normal focus() would
    // scroll the page sideways to reveal it.
    sidebarRef.current?.querySelector<HTMLElement>('[aria-current="page"]')?.focus({ preventScroll: true });
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeNav();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [navOpen, closeNav]);

  useEffect(() => {
    const onGlobalKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setNavOpen(false);
        setPaletteOpen((open) => !open);
      }
    };
    document.addEventListener('keydown', onGlobalKeyDown);
    return () => document.removeEventListener('keydown', onGlobalKeyDown);
  }, []);

  useEffect(() => {
    if (!paletteOpen) return undefined;
    paletteInputRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closePalette();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [paletteOpen, closePalette]);

  const toggleSidebarCollapsed = () => {
    setSidebarCollapsed((current) => {
      const next = !current;
      try {
        window.sessionStorage.setItem(SIDEBAR_COLLAPSED_KEY, next ? '1' : '0');
      } catch {
        /* ignore */
      }
      return next;
    });
  };

  const prefetchTab = useCallback((next: AdminTab) => {
    void TAB_LOADERS[next]?.();
  }, []);

  const goTo = (event: MouseEvent<HTMLAnchorElement>, next: AdminTab) => {
    // Let the browser handle "open in new tab" and similar gestures.
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigateAdmin({ tab: next });
    setNavOpen(false);
  };

  const openUserTimeline = (userId: string) => navigateAdmin({ tab: 'userTimeline', user: userId });
  const navigate = (next: AdminTab) => navigateAdmin({ tab: next });

  const jumpTo = (next: AdminTab) => {
    navigateAdmin({ tab: next });
    closePalette(false);
    setNavOpen(false);
  };

  const renderPage = () => {
    switch (tab) {
      case 'dashboard': return <DashboardTab onNavigate={navigate} />;
      case 'users':
        return (
          <UsersTab
            adminIdentity={adminIdentity}
            selectedReportUserIds={selectedReportUserIds}
            onSelectedReportUserIdsChange={setSelectedReportUserIds}
            onOpenTimeline={openUserTimeline}
          />
        );
      case 'broadcastMessages': return <BroadcastMessagesTab />;
      case 'moderation': return <ModerationTab adminIdentity={adminIdentity} />;
      case 'imageGenerations': return <ImageGenerationsTab />;
      case 'videoGenerations': return <VideoGenerationsAdmin />;
      case 'noaFinance': return <NoaFinanceAdmin />;
      case 'aiRouting': return <AiProviderManagement />;
      case 'videoPromptProfiles': return <VideoPromptProfilesAdmin />;
      case 'errors': return <ErrorsTab onOpenUser={openUserTimeline} />;
      case 'userTimeline':
        return (
          <UserTimelineTab
            initialUserId={route.tab === 'userTimeline' ? route.user : null}
            onConsumedInitialUser={() => navigateAdmin({ user: null }, 'replace')}
          />
        );
      case 'siteSettings': return <SiteSettingsTab adminIdentity={adminIdentity} />;
      case 'supervisedOtp': return <SupervisedOtpTab adminIdentity={adminIdentity} />;
      case 'config': return <ConfigTab adminIdentity={adminIdentity} />;
      case 'audit':
        return (
          <AuditTab
            selectedReportUserIds={selectedReportUserIds}
            onClearSelectedReportUsers={() => setSelectedReportUserIds([])}
          />
        );
      case 'support': return <SupportTab adminIdentity={adminIdentity} />;
      default: return null;
    }
  };

  const username = adminIdentity?.username || '';

  return (
    <div className={`admin-panel${sidebarCollapsed ? ' admin-panel--collapsed' : ''}`} dir="rtl">
      <a className="admin-skip-link" href="#admin-main-content">پرش به محتوای اصلی</a>

      {navOpen ? <div className="admin-backdrop" onClick={() => closeNav(false)} aria-hidden="true" /> : null}

      <aside id="admin-sidebar" ref={sidebarRef} className={`admin-sidebar${navOpen ? ' is-open' : ''}`} aria-label="ناوبری پنل مدیریت">
        <div className="admin-sidebar__brand">
          <span className="admin-sidebar__mark" aria-hidden="true">
            <img src={PUBLIC_ASSETS.danoaMark} alt="" width={24} height={24} />
          </span>
          <span className="admin-sidebar__name">
            <strong>دانوآ</strong>
            <small>مدیریت</small>
          </span>
          <button
            type="button"
            className="admin-sidebar__collapse"
            onClick={toggleSidebarCollapsed}
            aria-label={sidebarCollapsed ? 'گسترش نوار کناری' : 'جمع کردن نوار کناری'}
            title={sidebarCollapsed ? 'گسترش نوار کناری' : 'جمع کردن نوار کناری'}
          >
            <Icon name={sidebarCollapsed ? 'sidebar-open' : 'sidebar'} size={17} aria-hidden="true" />
          </button>
          <button type="button" className="admin-sidebar__close" onClick={() => closeNav()} aria-label="بستن منو">
            <Icon name="x-close" size={18} aria-hidden="true" />
          </button>
        </div>

        <nav className="admin-nav" aria-label="بخش‌های مدیریتی" aria-busy={!identityKnown}>
          {identityKnown ? groups.map((group) => (
            <div className="admin-nav__group" key={group.id}>
              <p className="admin-nav__label" id={`admin-nav-${group.id}`}>{group.label}</p>
              <ul className="admin-nav__list" aria-labelledby={`admin-nav-${group.id}`}>
                {group.items.map((item) => {
                  const active = tab === item;
                  return (
                    <li key={item}>
                      <a
                        href={buildAdminUrl({ tab: item })}
                        className={`admin-nav__link${active ? ' is-active' : ''}`}
                        aria-current={active ? 'page' : undefined}
                        title={sidebarCollapsed ? TAB_LABELS[item] : undefined}
                        onMouseEnter={() => prefetchTab(item)}
                        onFocus={() => prefetchTab(item)}
                        onClick={(event) => goTo(event, item)}
                      >
                        <Icon name={TAB_ICONS[item]} size={18} aria-hidden="true" />
                        <span>{TAB_LABELS[item]}</span>
                      </a>
                    </li>
                  );
                })}
              </ul>
            </div>
          )) : (
            <div className="admin-nav__skeleton" aria-hidden="true"><i /><i /><i /><i /><i /><i /><i /></div>
          )}
        </nav>

        {adminIdentity ? (
          <div className="admin-sidebar__user">
            <span className="admin-sidebar__avatar" aria-hidden="true">{(username || '؟').slice(0, 1).toUpperCase()}</span>
            <span className="admin-sidebar__user-text">
              <strong dir="ltr">{username}</strong>
              <small>{ROLE_LABELS[role]}</small>
            </span>
          </div>
        ) : null}
      </aside>

      <div className="admin-main">
        <header className="admin-topbar">
          <button
            type="button"
            ref={menuButtonRef}
            className="admin-topbar__menu"
            aria-controls="admin-sidebar"
            aria-expanded={navOpen}
            aria-label="باز کردن منو"
            onClick={() => setNavOpen(true)}
          >
            <Icon name="menu-two-line" size={20} aria-hidden="true" />
          </button>

          <div className="admin-topbar__heading">
            {activeGroup ? <p className="admin-topbar__crumb">{activeGroup.label}</p> : null}
            <h1 id="admin-page-title" ref={titleRef} tabIndex={-1}>{TAB_LABELS[tab]}</h1>
            <p className="admin-topbar__desc">{TAB_DESCRIPTIONS[tab]}</p>
          </div>

          <button
            type="button"
            ref={searchTriggerRef}
            className="admin-topbar__search"
            aria-label="جستجوی سریع بخش‌ها"
            title="جستجوی سریع بخش‌ها (Ctrl+K)"
            onClick={() => setPaletteOpen(true)}
          >
            <Icon name="search" size={16} aria-hidden="true" />
            <span className="admin-topbar__search-label" aria-hidden="true">جستجوی سریع…</span>
            <kbd className="admin-topbar__kbd" dir="ltr" aria-hidden="true">Ctrl K</kbd>
          </button>
        </header>

        <main className="admin-content" id="admin-main-content" aria-labelledby="admin-page-title" aria-busy={!canRenderPage}>
          {canRenderPage ? (
            <SectionBoundary key={tab} label={TAB_LABELS[tab]}>
              <Suspense
                fallback={
                  <div className="admin-content__skeleton" role="status" aria-label="در حال بارگذاری بخش…">
                    <div />
                    <div />
                    <div />
                  </div>
                }
              >
                {renderPage()}
              </Suspense>
            </SectionBoundary>
          ) : (
            <div className="admin-content__loading" role="status">در حال بررسی دسترسی…</div>
          )}
        </main>
      </div>

      {paletteOpen ? (
        <div
          className="admin-palette-backdrop"
          onClick={(event) => {
            if (event.target === event.currentTarget) closePalette();
          }}
        >
          <div className="admin-palette" role="dialog" aria-modal="true" aria-label="جستجوی سریع بخش‌های مدیریت">
            <div className="admin-palette__search">
              <Icon name="search" size={18} aria-hidden="true" />
              <input
                ref={paletteInputRef}
                type="search"
                value={paletteQuery}
                onChange={(event) => setPaletteQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'ArrowDown') {
                    event.preventDefault();
                    setPaletteIndex((idx) => (paletteMatches.length ? (idx + 1) % paletteMatches.length : 0));
                  } else if (event.key === 'ArrowUp') {
                    event.preventDefault();
                    setPaletteIndex((idx) => (paletteMatches.length ? (idx - 1 + paletteMatches.length) % paletteMatches.length : 0));
                  } else if (event.key === 'Enter' && paletteMatches[paletteIndex]) {
                    event.preventDefault();
                    jumpTo(paletteMatches[paletteIndex]);
                  }
                }}
                placeholder="نام بخش یا ابزار مدیریتی را بنویسید…"
                aria-label="جستجوی بخش مدیریتی"
              />
              <button type="button" className="admin-palette__close" onClick={() => closePalette()} aria-label="بستن جستجوی سریع">
                <Icon name="x-close" size={16} aria-hidden="true" />
              </button>
            </div>
            <ul className="admin-palette__list" role="listbox" aria-label="بخش‌های یافت‌شده">
              {paletteMatches.length > 0 ? paletteMatches.map((item, index) => {
                const highlighted = index === paletteIndex;
                return (
                  <li key={item} role="option" aria-selected={highlighted}>
                    <button
                      type="button"
                      className={`admin-palette__item${highlighted ? ' is-highlighted' : ''}${tab === item ? ' is-current' : ''}`}
                      onMouseEnter={() => {
                        setPaletteIndex(index);
                        prefetchTab(item);
                      }}
                      onClick={() => jumpTo(item)}
                    >
                      <span className="admin-palette__icon" aria-hidden="true"><Icon name={TAB_ICONS[item]} size={18} /></span>
                      <span className="admin-palette__copy">
                        <strong>{TAB_LABELS[item]}</strong>
                        <small>{TAB_DESCRIPTIONS[item]}</small>
                      </span>
                      <span className="admin-palette__group">{groupLabelByTab.get(item) || ''}</span>
                    </button>
                  </li>
                );
              }) : (
                <li className="admin-palette__empty">بخشی با این عبارت پیدا نشد.</li>
              )}
            </ul>
            <div className="admin-palette__footer" aria-hidden="true">
              <span>↑↓ انتخاب</span>
              <span>Enter باز کردن</span>
              <span>Esc بستن</span>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
