import {
  Children, isValidElement, KeyboardEvent, ReactElement, ReactNode, useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties
} from 'react';
import Icon from '../components/Icon';
import './ProfileHub.css';

type PanelProps = { id: string; label: string; order?: number; icon?: ReactNode; children: ReactNode };

/** Declarative panel; ProfileHub reads these props and renders the active one. */
export function ProfilePanel(_props: PanelProps): null {
  return null;
}

type HubProps = {
  name: string;
  age?: number | null;
  phone?: string;
  balanceLabel?: string;
  onOpenWallet?: () => void;
  /** Colour the child picked for their card; tints the avatar. */
  avatarColor?: string;
  /** Panels that show the account themselves, so the top card is not repeated. */
  heroHiddenOn?: readonly string[];
  children: ReactNode;
};

const faNumber = new Intl.NumberFormat('fa-IR');
const maskPhone = (phone = '') => (phone.length >= 7 ? `${phone.slice(0, 4)}•••••${phone.slice(-2)}` : '');

const readHash = () => {
  try {
    return window.location.hash.replace(/^#/, '');
  } catch {
    return '';
  }
};

function ProfileHub({ name, age, phone, balanceLabel, onOpenWallet, avatarColor, heroHiddenOn = [], children }: HubProps) {
  const baseId = useId();
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const panels = useMemo(() => Children.toArray(children)
    .filter((child): child is ReactElement<PanelProps> => isValidElement(child) && typeof (child.props as PanelProps).id === 'string')
    .map((child) => child.props)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0)), [children]);

  const resolve = useCallback((candidate: string) => (panels.some((panel) => panel.id === candidate) ? candidate : panels[0]?.id ?? ''), [panels]);
  const [activeId, setActiveId] = useState(() => resolve(readHash()));

  useEffect(() => {
    const onHashChange = () => setActiveId(resolve(readHash()));
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [resolve]);

  const select = (id: string, focus = false) => {
    setActiveId(id);
    try {
      window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}#${id}`);
    } catch {
      /* hash is only a deep-link convenience */
    }
    if (focus) tabRefs.current[id]?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = panels.findIndex((panel) => panel.id === activeId);
    if (index < 0) return;
    const rtl = getComputedStyle(event.currentTarget).direction === 'rtl';
    const forwardKey = rtl ? 'ArrowLeft' : 'ArrowRight';
    const backKey = rtl ? 'ArrowRight' : 'ArrowLeft';
    let next = index;
    if (event.key === 'ArrowDown' || event.key === forwardKey) next = (index + 1) % panels.length;
    else if (event.key === 'ArrowUp' || event.key === backKey) next = (index - 1 + panels.length) % panels.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = panels.length - 1;
    else return;
    event.preventDefault();
    select(panels[next].id, true);
  };

  const active = panels.find((panel) => panel.id === activeId) ?? panels[0];
  const initial = (name.trim().charAt(0) || 'ک');
  const masked = maskPhone(phone);

  return (
    <div className="profile-hub">
      <section
        className="profile-hub__hero"
        aria-label="خلاصه حساب"
        hidden={Boolean(active && heroHiddenOn.includes(active.id))}
        style={avatarColor ? ({ '--hero-accent': avatarColor } as CSSProperties) : undefined}
      >
        <div className={`profile-hub__avatar${avatarColor ? ' has-color' : ''}`} aria-hidden="true" style={avatarColor ? { background: avatarColor } : undefined}>{initial}</div>
        <div className="profile-hub__identity">
          <h2>{name || 'کاربر دانوآ'}</h2>
          <ul className="profile-hub__meta">
            {age ? <li>{faNumber.format(age)} ساله</li> : null}
            {masked ? <li><bdi dir="ltr">{masked}</bdi></li> : null}
          </ul>
        </div>
        {balanceLabel ? (
          <button type="button" className="profile-hub__balance" onClick={onOpenWallet} disabled={!onOpenWallet} title="کیف پول نوآ">
            <span className="profile-hub__balance-icon" aria-hidden="true">
              <Icon name="wallet" size={18} />
            </span>
            <span className="profile-hub__balance-copy">
              <span className="profile-hub__balance-label">موجودی نوآ</span>
              <strong>{balanceLabel}</strong>
            </span>
          </button>
        ) : null}
      </section>

      <div className="profile-hub__body">
        <div className="profile-hub__tabs" role="tablist" aria-label="بخش‌های پروفایل" aria-orientation="vertical" onKeyDown={onKeyDown}>
          {panels.map((panel) => (
            <button
              key={panel.id}
              ref={(node) => { tabRefs.current[panel.id] = node; }}
              id={`${baseId}-tab-${panel.id}`}
              type="button"
              role="tab"
              aria-selected={panel.id === active?.id}
              aria-controls={`${baseId}-panel-${panel.id}`}
              tabIndex={panel.id === active?.id ? 0 : -1}
              className={`profile-hub__tab${panel.id === active?.id ? ' is-active' : ''}`}
              onClick={() => select(panel.id)}
            >
              {panel.icon ? <span className="profile-hub__tab-icon" aria-hidden="true">{panel.icon}</span> : null}
              <span>{panel.label}</span>
            </button>
          ))}
        </div>

        {active ? (
          <div
            key={active.id}
            id={`${baseId}-panel-${active.id}`}
            role="tabpanel"
            aria-labelledby={`${baseId}-tab-${active.id}`}
            tabIndex={0}
            className="profile-hub__panel"
          >
            {active.children}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export default ProfileHub;
