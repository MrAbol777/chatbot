import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import NoaCostPricingAdmin from '../admin/noa/NoaCostPricingAdmin';

const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json' }
});

const overview = (mode = 'shadow') => ({
  policy: {
    markupPercent: '25.0000', chatPricingMode: mode, fallbackModelKey: 'gemini-2.5-flash',
    rateMinToman: '150000.00', rateMaxToman: '600000.00', maxRateJumpPercent: '10.0000',
    rateStaleAfterMinutes: 1440, manualRateLocked: false, version: 3
  },
  currentRate: { rateId: '7', tomanPerUsd: '271200.00', source: 'arzdigital', status: 'accepted', observedAt: '2026-10-29T10:00:00Z', ageMinutes: 5, stale: false },
  noaPerUsd: '339.000000',
  tomanPerNoa: '1000.000000',
  recentRates: [
    { rateId: '8', tomanPerUsd: '320000.00', source: 'arzdigital', status: 'pending_review', reason: 'jump_exceeds_limit', observedAt: '2026-10-29T10:15:00Z' }
  ],
  modelCosts: [{ modelKey: 'gemini-2.5-flash', inputUsdPerMillion: '0.300000', outputUsdPerMillion: '2.500000', isActive: true, note: null, version: 1 }],
  actionCosts: [{ actionKey: 'image_generation', usdUnitCost: null, autoPrice: false, note: null, version: 1 }],
  alerts: [{ code: 'RATE_PENDING_REVIEW', rateIds: ['8'] }]
});

describe('NoaCostPricingAdmin', () => {
  let calls: Array<{ url: string; method: string; body: unknown }>;

  beforeEach(() => {
    calls = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method || 'GET';
      calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : null });
      if (url === '/api/admin/noa/cost-pricing') return response(overview());
      if (url.startsWith('/api/admin/noa/cost-pricing/margin-report')) {
        return response({ days: 7, since: '', rows: [{ actionKey: 'text_chat', pricingMode: 'unit', reservations: 12, chargedNoa: '14.4', freeNoa: '2', uncollectedNoa: '0', shadowTokenNoa: '8.7', shadowSamples: 12 }] });
      }
      if (url === '/api/admin/noa/cost-pricing/policy') return response(overview('token').policy);
      if (url.endsWith('/review')) return response({ rateId: '8', tomanPerUsd: '320000.00', status: 'accepted' });
      return response({});
    }));
  });

  it('shows the live rate, the Noa per dollar and a held rate awaiting review', async () => {
    render(<NoaCostPricingAdmin part="rate" />);
    expect(await screen.findByText('۳۳۹')).toBeTruthy();
    expect(screen.getByText('یک تغییر بزرگ نرخ دلار منتظر تأیید شماست.')).toBeTruthy();
    expect(screen.getByRole('radio', { name: /آزمایشی \(سایه\)/ })).toHaveProperty('checked', true);

    await userEvent.click(screen.getByRole('button', { name: 'پذیرش' }));
    await waitFor(() => expect(calls.some((call) => call.url === '/api/admin/noa/cost-pricing/usd-rates/8/review')).toBe(true));
    expect(calls.find((call) => call.url.endsWith('/review'))?.body).toEqual({ decision: 'accept' });
  });

  it('shows the 7-day report only in the report view', async () => {
    render(<NoaCostPricingAdmin part="report" />);
    expect(await screen.findByText(/۱۲ نمونه/)).toBeTruthy();
    expect(screen.queryByRole('radio')).toBeNull();
    expect(calls.some((call) => call.url.startsWith('/api/admin/noa/cost-pricing/margin-report'))).toBe(true);
  });

  it('does not fetch the report for the other views', async () => {
    render(<NoaCostPricingAdmin part="models" />);
    expect(await screen.findByText('gemini-2.5-flash')).toBeTruthy();
    expect(calls.some((call) => call.url.includes('margin-report'))).toBe(false);
    expect(screen.queryByText(/گزارش ۷ روز/)).toBeNull();
  });

  it('switches chat to token pricing with the current policy version', async () => {
    render(<NoaCostPricingAdmin part="rate" />);
    await userEvent.click(await screen.findByRole('radio', { name: /توکنی \(زنده\)/ }));
    await userEvent.click(screen.getByRole('button', { name: 'ذخیرهٔ سیاست' }));
    await waitFor(() => expect(calls.some((call) => call.url === '/api/admin/noa/cost-pricing/policy')).toBe(true));
    const saved = calls.find((call) => call.url === '/api/admin/noa/cost-pricing/policy')?.body as Record<string, unknown>;
    expect(saved.chatPricingMode).toBe('token');
    expect(saved.markupPercent).toBe('25.0000');
    expect(saved.expectedVersion).toBe('3');
    expect(await screen.findByText('سیاست قیمت‌گذاری ذخیره شد.')).toBeTruthy();
  });
});
