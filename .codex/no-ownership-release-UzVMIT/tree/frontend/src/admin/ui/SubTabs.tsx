import { KeyboardEvent, ReactNode, useRef } from 'react';

export type SubTabItem<T extends string = string> = {
  id: T;
  label: string;
  // A small count or marker next to the label, for example pending items.
  badge?: string | number | null;
  tone?: 'default' | 'attention';
};

type SubTabsProps<T extends string> = {
  label: string;
  tabs: ReadonlyArray<SubTabItem<T>>;
  value: T;
  onChange: (value: T) => void;
  idPrefix: string;
  // Extra controls aligned to the far end, such as a refresh button.
  actions?: ReactNode;
};

export const subTabId = (idPrefix: string, id: string) => `${idPrefix}-tab-${id}`;
export const subPanelId = (idPrefix: string, id: string) => `${idPrefix}-panel-${id}`;

// Accessible tab list (WAI-ARIA tabs pattern) with automatic activation.
// Arrow keys follow the visual direction, which is reversed in RTL.
export default function SubTabs<T extends string>({ label, tabs, value, onChange, idPrefix, actions }: SubTabsProps<T>) {
  const listRef = useRef<HTMLDivElement | null>(null);

  const focusAndSelect = (index: number) => {
    const next = tabs[(index + tabs.length) % tabs.length];
    onChange(next.id);
    window.requestAnimationFrame(() => {
      listRef.current?.querySelector<HTMLElement>(`[data-tab-id="${next.id}"]`)?.focus();
    });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = tabs.findIndex((tab) => tab.id === value);
    const rtl = getComputedStyle(event.currentTarget).direction === 'rtl'
      || event.currentTarget.closest('[dir="rtl"]') !== null;
    const forward = rtl ? 'ArrowLeft' : 'ArrowRight';
    const backward = rtl ? 'ArrowRight' : 'ArrowLeft';
    if (event.key === forward) focusAndSelect(index + 1);
    else if (event.key === backward) focusAndSelect(index - 1);
    else if (event.key === 'Home') focusAndSelect(0);
    else if (event.key === 'End') focusAndSelect(tabs.length - 1);
    else return;
    event.preventDefault();
  };

  return (
    <div className="admin-subtabs">
      <div className="admin-subtabs__list" role="tablist" aria-label={label} ref={listRef} onKeyDown={onKeyDown}>
        {tabs.map((tab) => {
          const selected = tab.id === value;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              id={subTabId(idPrefix, tab.id)}
              data-tab-id={tab.id}
              aria-selected={selected}
              aria-controls={subPanelId(idPrefix, tab.id)}
              tabIndex={selected ? 0 : -1}
              className={`admin-subtabs__tab${selected ? ' is-selected' : ''}`}
              onClick={() => onChange(tab.id)}
            >
              <span>{tab.label}</span>
              {tab.badge !== undefined && tab.badge !== null && tab.badge !== '' && tab.badge !== 0 ? (
                <span className={`admin-subtabs__badge${tab.tone === 'attention' ? ' is-attention' : ''}`}>{tab.badge}</span>
              ) : null}
            </button>
          );
        })}
      </div>
      {actions ? <div className="admin-subtabs__actions">{actions}</div> : null}
    </div>
  );
}

type SubPanelProps = {
  idPrefix: string;
  id: string;
  active: boolean;
  children: ReactNode;
};

// Renders only the active panel, so hidden views neither fetch nor cost layout.
export function SubPanel({ idPrefix, id, active, children }: SubPanelProps) {
  if (!active) return null;
  return (
    <div
      className="admin-subpanel"
      role="tabpanel"
      id={subPanelId(idPrefix, id)}
      aria-labelledby={subTabId(idPrefix, id)}
      tabIndex={0}
    >
      {children}
    </div>
  );
}
