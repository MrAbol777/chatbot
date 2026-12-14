import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon, { type IconName } from './Icon';
import './NotificationCenter.css';

export interface NotificationCenterItem {
  id: string;
  title: string;
  message: string;
  imageUrl?: string | null;
  actionUrl?: string | null;
  actionLabel?: string | null;
  priority: 'low' | 'normal' | 'high';
  createdAt?: string | null;
  publishedAt?: string | null;
  unread: boolean;
}

interface Props {
  items: NotificationCenterItem[];
  /** The first list has not arrived yet. */
  loading: boolean;
  className?: string;
  onRead: (items: NotificationCenterItem[]) => void;
  onAction: (item: NotificationCenterItem) => void;
}

const PHONE = '(max-width: 700px)';
const isPhone = () => typeof window.matchMedia === 'function' && window.matchMedia(PHONE).matches;

const faNumber = (value: number) => value.toLocaleString('fa-IR');

/** "همین الان", "۵ دقیقه پیش", "دیروز", then a plain date. */
export function whenFa(value: string | null | undefined, now = Date.now()): string {
  const time = value ? new Date(value).getTime() : NaN;
  if (!Number.isFinite(time)) return '';
  const minutes = Math.floor((now - time) / 60_000);
  if (minutes < 1) return 'همین الان';
  if (minutes < 60) return `${faNumber(minutes)} دقیقه پیش`;
  if (minutes < 24 * 60) return `${faNumber(Math.floor(minutes / 60))} ساعت پیش`;
  const days = Math.floor(minutes / (24 * 60));
  if (days === 1) return 'دیروز';
  if (days < 7) return `${faNumber(days)} روز پیش`;
  return new Date(time).toLocaleDateString('fa-IR', { day: 'numeric', month: 'long' });
}

const iconOf = (item: NotificationCenterItem): IconName => {
  if (item.priority === 'high') return 'star';
  if (item.actionUrl) return 'rocket';
  return 'bell';
};

/** An empty box is still a place to play: the bell rings when tapped. */
function EmptyNews() {
  const [rings, setRings] = useState(0);
  return (
    <div className="news__empty">
      <button type="button" className="news__big-bell" aria-label="زنگ رو بزن" onClick={() => setRings((count) => count + 1)}>
        <span key={rings} className={rings ? 'is-ringing' : ''}>
          <Icon name="bell" size={34} aria-hidden="true" />
          {rings ? <><i /><i /><i /><i /></> : null}
        </span>
      </button>
      <strong>{rings >= 3 ? 'چه زنگ قشنگی می‌زنی!' : 'فعلاً خبری نیست'}</strong>
      <p>هر وقت خبر تازه‌ای باشه، همین‌جا بهت می‌گم.</p>
    </div>
  );
}

export default function NotificationCenter({ items, loading, className = '', onRead, onAction }: Props) {
  const [open, setOpen] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const bellRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const unread = items.filter((item) => item.unread);

  const close = (returnFocus = true) => {
    setOpen(false);
    if (returnFocus) bellRef.current?.focus({ preventScroll: true });
  };

  useEffect(() => {
    if (!open) return undefined;
    panelRef.current?.focus({ preventScroll: true });
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!panelRef.current?.contains(target) && !bellRef.current?.contains(target)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      bellRef.current?.focus({ preventScroll: true });
    };
    const onResize = () => setSheet(isPhone());
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onResize);
    };
  }, [open]);

  const panel = open ? (
    <div
      ref={panelRef}
      className={`news ${sheet ? 'news--sheet' : ''}`}
      role="dialog"
      aria-labelledby={titleId}
      tabIndex={-1}
      dir="rtl"
    >
      <span className="news__grabber" aria-hidden="true" />
      <header className="news__head">
        <h2 id={titleId}>خبرها</h2>
        {unread.length ? <span className="news__count">{faNumber(unread.length)} تازه</span> : null}
        {unread.length > 1 ? (
          <button type="button" className="news__read-all" onClick={() => onRead(unread)}>همه رو دیدم</button>
        ) : null}
        <button type="button" className="news__close" onClick={() => close()} aria-label="بستن خبرها">
          <Icon name="x-close" size={18} aria-hidden="true" />
        </button>
      </header>
      {items.length ? (
        <ul className="news__list">
          {items.map((item, index) => {
            const expanded = expandedId === item.id;
            const when = whenFa(item.publishedAt || item.createdAt);
            return (
              <li key={item.id} className={`news__item ${item.unread ? 'is-unread' : ''}`} style={{ ['--i' as string]: Math.min(index, 6) }}>
                <button
                  type="button"
                  className="news__open"
                  aria-expanded={expanded}
                  onClick={() => {
                    setExpandedId(expanded ? null : item.id);
                    if (item.unread) onRead([item]);
                  }}
                >
                  <span className={`news__icon news__icon--${item.priority}`} aria-hidden="true"><Icon name={iconOf(item)} size={18} /></span>
                  <span className="news__copy">
                    <span className="news__title">
                      <strong>{item.title || 'خبر تازه'}</strong>
                      {item.unread ? <span className="visually-hidden">(نخونده)</span> : null}
                    </span>
                    <span className={`news__message ${expanded ? 'is-open' : ''}`}>{item.message}</span>
                    {when ? <small>{when}</small> : null}
                  </span>
                </button>
                {expanded && item.imageUrl ? <img className="news__image" src={item.imageUrl} alt="" loading="lazy" /> : null}
                {item.actionUrl ? (
                  <button type="button" className="news__action" onClick={() => onAction(item)}>
                    {item.actionLabel || 'ببینم چیه'}
                    <Icon name="chevron-left" size={14} aria-hidden="true" />
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : loading ? (
        <div className="news__loading" role="status"><span className="visually-hidden">دارم خبرها رو میارم…</span><i /><i /><i /></div>
      ) : <EmptyNews />}
    </div>
  ) : null;

  return (
    <div className={`broadcast-user-center ${className}`.trim()}>
      <button
        ref={bellRef}
        type="button"
        className={`broadcast-user-bell ${unread.length ? 'has-unread' : ''} ${open ? 'is-open' : ''}`}
        onClick={() => {
          if (open) { close(); return; }
          setSheet(isPhone());
          setOpen(true);
        }}
        aria-label={`خبرها${unread.length ? `، ${faNumber(unread.length)} خبر نخونده` : ''}`}
        aria-haspopup="dialog"
        aria-expanded={open}
      >
        <Icon name="bell" size={21} aria-hidden="true" />
        {unread.length ? <span>{unread.length > 9 ? '۹+' : faNumber(unread.length)}</span> : null}
      </button>
      {panel && sheet ? createPortal(<div className="news__backdrop">{panel}</div>, document.body) : panel}
    </div>
  );
}
