import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import Icon from '../Icon';
import {
  WEB_SEARCH_LEVEL_COPY,
  type WebSearchLevel,
  type WebSearchOptions
} from '../../services/webSearch';
import './WebSearch.css';

export interface WebSearchControlProps {
  options: WebSearchOptions;
  /** The level that will be used, or null when nothing is on offer. */
  level: WebSearchLevel | null;
  on: boolean;
  onToggle: (next: boolean) => void;
  onSelectLevel: (level: WebSearchLevel) => void;
  /** Why the switch cannot be used right now; shown as its hint. */
  disabledReason?: string;
  /** A tap on the switch while it is unusable: tell the user why (touch has no tooltip). */
  onBlockedClick?: (reason: string) => void;
}

/**
 * "جستجوی عمیق": a label with a sliding switch, like the settings switches on a
 * phone. When it is on, a small chip beside it shows the level and opens a menu
 * to change it. Nothing here shows a price: the answer is billed by its tokens.
 */
export const WebSearchControl: React.FC<WebSearchControlProps> = ({
  options,
  level,
  on,
  onToggle,
  onSelectLevel,
  disabledReason,
  onBlockedClick
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const chipRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const menuId = useId();
  const hintId = useId();
  const disabled = Boolean(disabledReason);
  const current = options.levels.find((item) => item.level === level) || null;

  const closeMenu = useCallback((returnFocus: boolean) => {
    setMenuOpen(false);
    if (returnFocus) chipRef.current?.focus();
  }, []);

  // A switch that turns off or becomes unusable must not leave a menu open.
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
    } else if (event.key === 'Tab') {
      setMenuOpen(false);
    }
  };

  const pick = (next: WebSearchLevel) => {
    onSelectLevel(next);
    closeMenu(true);
  };

  return (
    <div
      ref={rootRef}
      className={`web-search ${on ? 'is-on' : ''} ${disabled ? 'is-disabled' : ''}`}
    >
      {/* aria-disabled, not disabled: it stays focusable and a tap can explain itself. */}
      <button
        type="button"
        role="switch"
        className="web-search__switch"
        aria-checked={on}
        aria-disabled={disabled || undefined}
        aria-describedby={disabled ? hintId : undefined}
        onClick={() => {
          if (disabled) {
            if (disabledReason) onBlockedClick?.(disabledReason);
            return;
          }
          onToggle(!on);
        }}
        title={disabled ? disabledReason : 'جستجو در اینترنت برای پیام بعدی'}
      >
        <span className="web-search__label">جستجوی عمیق</span>
        <span className="web-search__track" aria-hidden="true">
          <span className="web-search__thumb" />
        </span>
      </button>
      {on ? (
        <button
          ref={chipRef}
          type="button"
          className="web-search__chip"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          aria-controls={menuOpen ? menuId : undefined}
          aria-label={`سطح جستجو: ${current.label}`}
          disabled={disabled}
          onClick={() => setMenuOpen((open) => !open)}
        >
          <span>{current.label}</span>
          <Icon name="chevron-down" size={12} aria-hidden="true" />
        </button>
      ) : null}
      {disabled ? <span id={hintId} className="visually-hidden">{disabledReason}</span> : null}
      {menuOpen ? (
        <div
          id={menuId}
          className="web-search__menu"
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
                aria-checked={selected}
                className={`web-search__item ${selected ? 'is-selected' : ''}`}
                onClick={() => pick(item.level)}
              >
                <span className="web-search__item-copy">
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
