// Admin ticketing model: types, labels and filter presets for the support tab.

export type TicketStatus = 'open' | 'in_progress' | 'waiting_user' | 'resolved' | 'closed';
export type TicketPriority = 'normal' | 'high' | 'urgent';
export type TicketCategory = 'technical' | 'account' | 'billing' | 'suggestion' | 'other';
export type MessageKind = 'user' | 'reply' | 'note' | 'event' | 'system';
export type TicketSort = 'activity' | 'created' | 'priority' | 'unanswered';
export type ReplyNextStatus = 'waiting_user' | 'resolved' | 'keep';
export type BulkAction = 'assign_me' | 'status' | 'priority' | 'assign';

export interface AdminTicketSummary {
  id: string;
  code: string;
  userId: string;
  userName: string | null;
  userPhone: string | null;
  userAge: number | null;
  subject: string;
  category: TicketCategory;
  priority: TicketPriority;
  status: TicketStatus;
  assignedAdminUsername: string | null;
  lastMessageAt: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  resolvedAt: string | null;
  awaitingSince: string | null;
  lastAdminReplyAt: string | null;
  unanswered: boolean;
  overdue: boolean;
  canRevealPhone?: boolean;
}

export interface AdminTicketMessage {
  id: string;
  authorType: 'user' | 'admin' | 'system';
  authorId: string | null;
  authorName: string;
  body: string;
  isInternal: boolean;
  createdAt: string | null;
  kind: MessageKind;
}

export interface TicketContext {
  sourcePath?: string;
  pageUrl?: string;
  userAgent?: string;
  viewport?: string;
}

export interface UserTicketLink {
  id: string;
  code: string;
  subject: string;
  status: TicketStatus;
  createdAt: string | null;
  lastMessageAt: string | null;
}

export interface AdminTicketDetail extends AdminTicketSummary {
  context: TicketContext | null;
  messages: AdminTicketMessage[];
  userTickets: UserTicketLink[];
  userTicketCount: number;
}

export interface TicketListResult {
  items: AdminTicketSummary[];
  total: number;
  page: number;
  pageSize: number;
}

export interface SupportStats {
  byStatus: Record<TicketStatus, number>;
  active: number;
  unanswered: number;
  overdue: number;
  mine: number;
  unassigned: number;
  firstResponse: { averageSeconds: number | null; sample: number; windowDays: number };
  slaHours: number;
  generatedAt: string;
}

export interface ReplyTemplate {
  id: string;
  title: string;
  body: string;
  category: TicketCategory | null;
  createdBy: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface AssignableAdmin {
  username: string;
  role: string;
}

export interface TicketFilters {
  statuses: TicketStatus[];
  category: TicketCategory | '';
  priority: TicketPriority | '';
  /** '' = everyone, 'me', 'unassigned' or an admin username. */
  assignee: string;
  q: string;
  from: string;
  to: string;
  overdue: boolean;
  unanswered: boolean;
  sort: TicketSort;
  page: number;
}

export interface TicketFieldChanges {
  status?: TicketStatus;
  priority?: TicketPriority;
  category?: TicketCategory;
  assignee?: string | null;
  assignToMe?: true;
}

export const STATUS_ORDER: TicketStatus[] = ['open', 'in_progress', 'waiting_user', 'resolved', 'closed'];
export const ACTIVE_STATUSES: TicketStatus[] = ['open', 'in_progress', 'waiting_user'];
export const PRIORITY_ORDER: TicketPriority[] = ['urgent', 'high', 'normal'];
export const CATEGORY_ORDER: TicketCategory[] = ['technical', 'account', 'billing', 'suggestion', 'other'];

export const STATUS_LABELS: Record<TicketStatus, string> = {
  open: 'باز',
  in_progress: 'در حال بررسی',
  waiting_user: 'منتظر کاربر',
  resolved: 'حل‌شده',
  closed: 'بسته‌شده'
};

export const PRIORITY_LABELS: Record<TicketPriority, string> = {
  normal: 'عادی',
  high: 'بالا',
  urgent: 'فوری'
};

export const CATEGORY_LABELS: Record<TicketCategory, string> = {
  technical: 'خطای فنی',
  account: 'حساب کاربری',
  billing: 'اعتبار و پرداخت',
  suggestion: 'پیشنهاد',
  other: 'موضوع دیگر'
};

export const SORT_LABELS: Record<TicketSort, string> = {
  activity: 'آخرین فعالیت',
  created: 'تاریخ ایجاد',
  priority: 'اولویت',
  unanswered: 'قدیمی‌ترین بی‌پاسخ'
};

export const MESSAGE_KIND_LABELS: Record<MessageKind, string> = {
  user: 'پیام کاربر',
  reply: 'پاسخ عمومی',
  note: 'یادداشت داخلی',
  event: 'رویداد سیستمی',
  system: 'پیام سیستمی'
};

export const MAX_MESSAGE_LENGTH = 10000;
export const PAGE_SIZE = 25;
export const POLL_INTERVAL_MS = 15000;
export const SEARCH_DEBOUNCE_MS = 350;

export type PresetId = 'active' | 'unanswered' | 'mine' | 'overdue' | 'resolved';

export const DEFAULT_FILTERS: TicketFilters = {
  statuses: [...ACTIVE_STATUSES],
  category: '',
  priority: '',
  assignee: '',
  q: '',
  from: '',
  to: '',
  overdue: false,
  unanswered: false,
  sort: 'activity',
  page: 1
};

const base = (overrides: Partial<TicketFilters>): TicketFilters => ({ ...DEFAULT_FILTERS, statuses: [], ...overrides });

export const PRESETS: Array<{ id: PresetId; label: string; filters: TicketFilters }> = [
  { id: 'active', label: 'همه فعال', filters: base({ statuses: [...ACTIVE_STATUSES] }) },
  { id: 'unanswered', label: 'بدون پاسخ', filters: base({ unanswered: true, sort: 'unanswered' }) },
  { id: 'mine', label: 'تیکت‌های من', filters: base({ statuses: [...ACTIVE_STATUSES], assignee: 'me' }) },
  { id: 'overdue', label: 'معوق', filters: base({ overdue: true, sort: 'unanswered' }) },
  { id: 'resolved', label: 'حل‌شده', filters: base({ statuses: ['resolved'] }) }
];
