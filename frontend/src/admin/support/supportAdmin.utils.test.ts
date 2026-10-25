import { describe, expect, it } from 'vitest';
import { DEFAULT_FILTERS, PRESETS } from './supportAdmin.model';
import {
  applyTemplateVariables, countAdvancedFilters, detectPreset, filtersToApiQuery, filtersToSearch, formatDateTime,
  formatDuration, formatRelative, initials, isTypingTarget, parseFiltersFromSearch, parseUserAgent, toFaDigits
} from './supportAdmin.utils';

const NOW = new Date('2026-10-25T12:00:00.000Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();

describe('supportAdmin utils', () => {
  it('formats Persian digits, relative times and durations', () => {
    expect(toFaDigits('SUP-12')).toBe('SUP-۱۲');
    expect(formatRelative(ago(20 * 1000), NOW)).toBe('همین الان');
    expect(formatRelative(ago(5 * 60 * 1000), NOW)).toBe('۵ دقیقه پیش');
    expect(formatRelative(ago(3 * 3600 * 1000), NOW)).toBe('۳ ساعت پیش');
    expect(formatRelative(ago(30 * 3600 * 1000), NOW)).toBe('دیروز');
    expect(formatRelative(ago(4 * 86400 * 1000), NOW)).toBe('۴ روز پیش');
    expect(formatDuration(5400)).toBe('۱ ساعت و ۳۰ دقیقه');
    expect(formatDuration(null)).toBe('—');
    expect(formatDuration(30)).toBe('کمتر از ۱ دقیقه');
    expect(formatDuration(90000)).toBe('۱ روز و ۱ ساعت');
  });

  it('formats dates in fa-IR without Latin digits or commas', () => {
    const text = formatDateTime('2026-10-25T08:30:00.000Z');
    expect(text).not.toMatch(/[0-9,]/);
    expect(text).toContain('،');
    expect(formatDateTime(null)).toBe('—');
  });

  it('parses common user agents', () => {
    expect(parseUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36'))
      .toEqual({ browser: 'Chrome 129', os: 'Windows 10/11', device: 'دسکتاپ' });
    expect(parseUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1'))
      .toEqual({ browser: 'Safari 17', os: 'iOS 17', device: 'موبایل' });
    expect(parseUserAgent('Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/128.0 Mobile Safari/537.36 Edg/128.0')?.browser).toBe('Edge 128');
    expect(parseUserAgent('')).toBeNull();
  });

  it('substitutes template variables', () => {
    expect(applyTemplateVariables('سلام {{userName}}، درخواست {{ code }}', { code: 'SUP-1', userName: 'علی' })).toBe('سلام علی، درخواست SUP-1');
    expect(applyTemplateVariables('سلام {{userName}}', { code: 'x', userName: null })).toBe('سلام کاربر گرامی');
  });

  it('round-trips filters through the URL and whitelists unknown values', () => {
    const filters = { ...DEFAULT_FILTERS, statuses: ['resolved' as const], category: 'billing' as const, assignee: 'me', q: 'پرداخت', overdue: true, sort: 'priority' as const, page: 3 };
    const search = filtersToSearch(filters, '11111111-1111-4111-8111-111111111111');
    const parsed = parseFiltersFromSearch(search);
    expect(parsed.filters).toEqual(filters);
    expect(parsed.ticketId).toBe('11111111-1111-4111-8111-111111111111');
    const junk = parseFiltersFromSearch('?tab=support&status=open,evil&category=x&assignee=a%20b&sort=drop&page=-1&from=yesterday&ticket=../x');
    expect(junk.filters.statuses).toEqual(['open']);
    expect(junk.filters.category).toBe('');
    expect(junk.filters.assignee).toBe('');
    expect(junk.filters.sort).toBe('activity');
    expect(junk.filters.page).toBe(1);
    expect(junk.filters.from).toBe('');
    expect(junk.ticketId).toBe('');
    expect(parseFiltersFromSearch('?status=resolved').filters).toEqual(DEFAULT_FILTERS);
    expect(filtersToSearch(DEFAULT_FILTERS)).toBe('?tab=support');
  });

  it('builds the API query and detects presets', () => {
    const query = filtersToApiQuery({ ...DEFAULT_FILTERS, unanswered: true }, 25);
    expect(query.get('status')).toBe('open,in_progress,waiting_user');
    expect(query.get('unanswered')).toBe('1');
    expect(query.get('pageSize')).toBe('25');
    for (const preset of PRESETS) expect(detectPreset({ ...preset.filters, q: 'x', sort: 'created' })).toBe(preset.id);
    expect(detectPreset({ ...DEFAULT_FILTERS, category: 'billing' })).toBeNull();
    expect(countAdvancedFilters(DEFAULT_FILTERS)).toBe(0);
    expect(countAdvancedFilters({ ...DEFAULT_FILTERS, category: 'billing', from: '2026-01-01', to: '2026-02-01' })).toBe(2);
  });

  it('recognises typing targets and initials', () => {
    const input = document.createElement('input');
    const checkbox = document.createElement('input'); checkbox.type = 'checkbox';
    const button = document.createElement('button');
    expect(isTypingTarget(input)).toBe(true);
    expect(isTypingTarget(document.createElement('textarea'))).toBe(true);
    expect(isTypingTarget(document.createElement('select'))).toBe(true);
    expect(isTypingTarget(checkbox)).toBe(false);
    expect(isTypingTarget(button)).toBe(false);
    expect(initials('mina.k')).toBe('MK');
    expect(initials('root')).toBe('RO');
    expect(initials(null)).toBe('—');
  });
});
