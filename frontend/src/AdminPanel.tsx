import { MouseEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './styles.css';
import Icon from './components/Icon';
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

import DashboardTab from './admin/dashboard/DashboardTab';
import UsersTab from './admin/users/UsersTab';
import BroadcastMessagesTab from './admin/broadcast-messages/BroadcastMessagesTab';
import ModerationTab from './admin/moderation/ModerationTab';
import ImageGenerationsTab from './admin/images/ImageGenerationsTab';
import VideoGenerationsAdmin from './admin/video-generations/VideoGenerationsAdmin';
import NoaFinanceAdmin from './admin/noa/NoaFinanceAdmin';
import AiProviderManagement from './admin/ai-routing/AiProviderManagement';
import VideoPromptProfilesAdmin from './admin/video-prompt-profiles/VideoPromptProfilesAdmin';
import ErrorsTab from './admin/errors/ErrorsTab';
import UserTimelineTab from './admin/user-timeline/UserTimelineTab';
import SiteSettingsTab from './admin/settings/SiteSettingsTab';
import SupervisedOtpTab from './admin/supervised-otp/SupervisedOtpTab';
import ConfigTab from './admin/config/ConfigTab';
import AuditTab from './admin/audit/AuditTab';
import SupportTab from './admin/support/SupportTab';
import './admin/admin-shell.css';
import './admin/AdminPanel.css';

type IdentityState = 'loading' | 'ready' | 'failed';

const ALL_TABS = Object.keys(TAB_LABELS) as AdminTab[];
const isAdminTab = (value: string | null): value is AdminTab => ALL_TABS.includes(value as AdminTab);
// What the panel shows before the admin's role is known.
const DEFAULT_ROLE: AdminRole = 'admin';

export default function AdminPanel() {
  // The admin area is always dark and never changes the saved user preference.
  useForcedDarkMode();
  const route = useAdminRoute();
  const [adminIdentity, setAdminIdentity] = useState<AdminIdentity | null>(null);
  const [identityState, setIdentityState] = useState<IdentityState>('loading');
  const [selectedReportUserIds, setSelectedReportUserIds] = useState<string[]>([]);
  const [navOpen, setNavOpen] = useState(false);
  const titleRef = useRef<HTMLHeadingElement | null>(null);
  const menuButtonRef = useRef<HTMLButtonElement | null>(null);
  const sidebarRef = useRef<HTMLElement | null>(null);
  const hasNavigated = useRef(false);

  useEffect(() => {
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
  }, []);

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

  const goTo = (event: MouseEvent<HTMLAnchorElement>, next: AdminTab) => {
    // Let the browser handle "open in new tab" and similar gestures.
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigateAdmin({ tab: next });
    setNavOpen(false);
  };

  const openUserTimeline = (userId: string) => navigateAdmin({ tab: 'userTimeline', user: userId });
  const navigate = (next: AdminTab) => navigateAdmin({ tab: next });

  const renderPage = () => {
    switch (tab) {
      case 'dashboard': return <DashboardTab onNavigate={navigate} />;
      case 'users':
        return (
          <UsersTab
            adminIdentity={adminIdentity}
            selectedReportUserIds={selectedReportUserIds}
            onSelectedReportUserIdsChange={setSelectedReportUserIds}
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
    <div className="admin-panel" dir="rtl">
      <a className="admin-skip-link" href="#admin-main-content">پرش به محتوای اصلی</a>

      {navOpen ? <div className="admin-backdrop" onClick={() => closeNav(false)} aria-hidden="true" /> : null}

      <aside id="admin-sidebar" ref={sidebarRef} className={`admin-sidebar${navOpen ? ' is-open' : ''}`} aria-label="ناوبری پنل مدیریت">
        <div className="admin-sidebar__brand">
          <span className="admin-sidebar__mark" aria-hidden="true"><Icon name="shield" size={20} /></span>
          <span className="admin-sidebar__name">
            <strong>دانوآ</strong>
            <small>مدیریت</small>
          </span>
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
        </header>

        <main className="admin-content" id="admin-main-content" aria-labelledby="admin-page-title" aria-busy={!canRenderPage}>
          {canRenderPage ? (
            <SectionBoundary key={tab} label={TAB_LABELS[tab]}>{renderPage()}</SectionBoundary>
          ) : (
            <div className="admin-content__loading" role="status">در حال بررسی دسترسی…</div>
          )}
        </main>
      </div>
    </div>
  );
}
