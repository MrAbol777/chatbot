import React, { useEffect, useRef } from 'react';
import Icon from '../Icon';
import {
  WEB_SEARCH_LEVEL_COPY,
  type WebSearchLevel,
  type WebSearchOption
} from '../../services/webSearch';
import './SearchDepthPicker.css';

// Where each level sits in the sea, shown next to its name.
const ZONES: Record<WebSearchLevel, string> = {
  low: 'روی موج',
  medium: 'زیر آب',
  high: 'ته دریا'
};

const DRAG_THRESHOLD = 6;
const DIVE_MS = 520;

export interface SearchDepthPickerProps {
  id: string;
  levels: WebSearchOption[];
  value: WebSearchLevel | null;
  itemRefs: React.MutableRefObject<Array<HTMLButtonElement | null>>;
  onSelect: (level: WebSearchLevel) => void;
  /** The choice is made; the menu can close. */
  onCommit: () => void;
  onKeyDown: (event: React.KeyboardEvent<HTMLDivElement>) => void;
}

/** "How deep should I search?" as a dive: tap a layer, or drag the diver down. */
export const SearchDepthPicker: React.FC<SearchDepthPickerProps> = ({
  id,
  levels,
  value,
  itemRefs,
  onSelect,
  onCommit,
  onKeyDown
}) => {
  const seaRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ startY: number; dragging: boolean } | null>(null);
  const closeTimerRef = useRef<number>();
  const index = Math.max(0, levels.findIndex((item) => item.level === value));

  useEffect(() => () => window.clearTimeout(closeTimerRef.current), []);

  // Let the dive play before closing; close at once when motion is unwanted.
  const commit = () => {
    window.clearTimeout(closeTimerRef.current);
    const animate = window.matchMedia?.('(prefers-reduced-motion: no-preference)')?.matches;
    if (animate) closeTimerRef.current = window.setTimeout(onCommit, DIVE_MS);
    else onCommit();
  };

  const selectAt = (clientY: number) => {
    const rect = seaRef.current?.getBoundingClientRect();
    if (!rect || !rect.height) return;
    const row = Math.floor(((clientY - rect.top) / rect.height) * levels.length);
    const next = levels[Math.min(levels.length - 1, Math.max(0, row))];
    if (next && next.level !== value) onSelect(next.level);
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || event.buttons === 0) return;
    if (!drag.dragging) {
      if (Math.abs(event.clientY - drag.startY) < DRAG_THRESHOLD) return;
      // Captured only once it is a drag, so a plain tap still clicks its layer.
      drag.dragging = true;
      event.currentTarget.setPointerCapture?.(event.pointerId);
    }
    selectAt(event.clientY);
  };

  const handlePointerUp = () => {
    const dragged = dragRef.current?.dragging;
    dragRef.current = null;
    if (dragged) commit();
  };

  return (
    <div
      id={id}
      className="chat-composer__level-popover depth-picker"
      role="menu"
      aria-label="عمق جستجوی وب"
      onKeyDown={onKeyDown}
    >
      <div className="depth-picker__head">
        <strong>چقدر عمیق بگردم؟</strong>
        <small>غواص را بکش پایین</small>
      </div>
      <div
        ref={seaRef}
        className="depth-picker__sea"
        style={{ '--depth-index': index, '--depth-count': levels.length } as React.CSSProperties}
        onPointerDown={(event) => { dragRef.current = { startY: event.clientY, dragging: false }; }}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={() => { dragRef.current = null; }}
      >
        <span className="depth-picker__wave" aria-hidden="true" />
        <span className="depth-picker__rail" aria-hidden="true" />
        <span className="depth-picker__diver" aria-hidden="true">
          <i /><i />
          <b><Icon name="globe" size={17} /></b>
          <em /><em /><em />
        </span>
        {levels.map((item, position) => {
          const copy = WEB_SEARCH_LEVEL_COPY[item.level];
          const selected = item.level === value;
          return (
            <button
              key={item.level}
              ref={(node) => { itemRefs.current[position] = node; }}
              type="button"
              role="menuitemradio"
              aria-checked={selected}
              className={`depth-picker__layer depth-picker__layer--${item.level} ${selected ? 'is-selected' : ''}`}
              tabIndex={-1}
              onClick={() => {
                onSelect(item.level);
                commit();
              }}
            >
              <span className="depth-picker__copy">
                <strong>{copy.label}</strong>
                <small>{copy.hint}</small>
              </span>
              <span className="depth-picker__zone" aria-hidden="true">{ZONES[item.level]}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
};

export default SearchDepthPicker;
