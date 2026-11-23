import {
  CATEGORY_LABELS, PRIORITY_LABELS, STATUS_LABELS,
  type TicketCategory, type TicketPriority, type TicketStatus
} from './supportAdmin.model';
import { initials } from './supportAdmin.utils';

export function StatusBadge({ status }: { status: TicketStatus }) {
  return <span className={`st-badge st-badge--status st-status-${status}`}>{STATUS_LABELS[status] || status}</span>;
}

export function PriorityBadge({ priority, quiet = false }: { priority: TicketPriority; quiet?: boolean }) {
  if (quiet && priority === 'normal') return null;
  return (
    <span className={`st-badge st-badge--priority st-priority-${priority}`}>
      <span className="st-visually-hidden">اولویت: </span>{PRIORITY_LABELS[priority] || priority}
    </span>
  );
}

export function CategoryChip({ category }: { category: TicketCategory }) {
  return <span className="st-chip">{CATEGORY_LABELS[category] || category}</span>;
}

export function AssigneeAvatar({ username, me }: { username: string | null; me?: string }) {
  if (!username) {
    return <span className="st-avatar st-avatar--empty" title="بدون مسئول" aria-label="بدون مسئول">—</span>;
  }
  const label = username === me ? `مسئول: شما (${username})` : `مسئول: ${username}`;
  return (
    <span className={`st-avatar${username === me ? ' is-me' : ''}`} title={label} aria-label={label} dir="ltr">
      {initials(username)}
    </span>
  );
}

export function SkeletonLines({ count = 6, label = 'در حال بارگذاری…' }: { count?: number; label?: string }) {
  return (
    <div className="st-skeleton" role="status" aria-live="polite">
      <span className="st-visually-hidden">{label}</span>
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="st-skeleton__row" aria-hidden="true">
          <span className="st-skeleton__bar st-skeleton__bar--short" />
          <span className="st-skeleton__bar" />
          <span className="st-skeleton__bar st-skeleton__bar--mid" />
        </div>
      ))}
    </div>
  );
}
