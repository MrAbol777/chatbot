import React, { useEffect, useId, useRef, useState } from 'react';
import Icon from '../Icon';
import {
  WEB_SEARCH_LEVEL_COPY,
  type WebSearchLevel,
  type WebSearchOptions
} from '../../services/webSearch';

export interface WebSearchControlProps {
  options: WebSearchOptions;
  /** The level that will be used, or null when nothing is on offer. */
  level: WebSearchLevel | null;
  on: boolean;
  onToggle: (next: boolean) => void;
  onSelectLevel: (level: WebSearchLevel) => void;
  /** Why search cannot be used for the current draft. */
  disabledReason?: string;
  /** Explain the unavailable state when the user tries to activate it. */
  onBlockedClick?: (reason: string) => void;
}

export const WebSearchControl: React.FC<WebSearchControlProps & { onRequestClose?: () => void }> = ({
  options,
  level,
  on,
  onToggle,
  onSelectLevel,
  disabledReason,
  onBlockedClick,
  onRequestClose
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const levelButtonRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const menuId = useId();
  const hintId = useId();
  const disabled = Boolean(disabledReason);
  const current = options.levels.find((item) => item.level === level) || null;

  const closeMenu = (returnFocus: boolean) => {
    setMenuOpen(false);
    if (returnFocus) levelButtonRef.current?.focus();
  };

  useEffect(() => {
    if (disabled || !on) setMenuOpen(false);
  }, [disabled, on]);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [menuOpen]);

  useEffect(() => {
    if (!menuOpen) return;
    const selected = Math.max(0, options.levels.findIndex((item) => item.level === level));
    itemRefs.current[selected]?.focus();
  }, [menuOpen, options.levels, level]);

  if (!current) return null;

  const moveFocus = (from: number, step: number) => {
    const count = options.levels.length;
    itemRefs.current[(from + step + count) % count]?.focus();
  };

  const handleMenuKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!['Escape', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.stopPropagation();
    const index = itemRefs.current.findIndex((node) => node === document.activeElement);
    if (event.key === 'Escape') {
      event.preventDefault();
      closeMenu(true);
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      moveFocus(index, 1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      moveFocus(index, -1);
    } else if (event.key === 'Home') {
      event.preventDefault();
      itemRefs.current[0]?.focus();
    } else if (event.key === 'End') {
      event.preventDefault();
      itemRefs.current[options.levels.length - 1]?.focus();
    }
  };

  const pick = (next: WebSearchLevel) => {
    onSelectLevel(next);
    closeMenu(true);
  };

  return (
    <div ref={rootRef} className="attachment-popup__section" role="group" aria-label="جستجو در وب">
      <button
        type="button"
        role="menuitemcheckbox"
        className="attachment-popup__mode"
        tabIndex={-1}
        aria-checked={on}
        aria-disabled={disabled || undefined}
        aria-describedby={disabled ? hintId : undefined}
        onClick={() => {
          if (disabled) {
            if (disabledReason) onBlockedClick?.(disabledReason);
            return;
          }
          onToggle(!on);
          if (on) onRequestClose?.();
        }}
        title={disabled ? disabledReason : 'جستجو در اینترنت برای پیام بعدی'}
      >
        <span className="attachment-popup__icon" aria-hidden="true"><Icon name="globe" size={18} /></span>
        <span className="attachment-popup__copy"><strong>جستجوی عمیق</strong></span>
        <span className="attachment-popup__mode-state" aria-hidden="true">
          {on ? <Icon name="check" size={16} /> : null}
        </span>
      </button>
      {on ? (
        <button
          ref={levelButtonRef}
          type="button"
          role="menuitem"
          className="attachment-popup__search-level"
          tabIndex={-1}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          aria-controls={menuOpen ? menuId : undefined}
          aria-label={`سطح جستجو: ${current.label}`}
          disabled={disabled}
          onClick={() => setMenuOpen((open) => !open)}
        >
          <span>سطح جستجو</span>
          <span className="attachment-popup__level-value">
            {current.label}
            <Icon name="chevron-down" size={12} aria-hidden="true" />
          </span>
        </button>
      ) : null}
      {disabled ? <span id={hintId} className="visually-hidden">{disabledReason}</span> : null}
      {menuOpen ? (
        <div
          id={menuId}
          className="attachment-popup__search-levels"
          role="menu"
          aria-label="سطح جستجوی عمیق"
          onKeyDown={handleMenuKeyDown}
        >
          {options.levels.map((item, index) => {
            const copy = WEB_SEARCH_LEVEL_COPY[item.level];
            const selected = item.level === level;
            return (
              <button
                key={item.level}
                ref={(node) => { itemRefs.current[index] = node; }}
                type="button"
                role="menuitemradio"
                tabIndex={-1}
                aria-checked={selected}
                onClick={() => pick(item.level)}
              >
                <span className="attachment-popup__copy">
                  <strong>{copy.label}</strong>
                  <small>{copy.hint}</small>
                </span>
                {selected ? <Icon name="check" size={16} aria-hidden="true" /> : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
};

export default WebSearchControl;
