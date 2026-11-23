import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import NoaFinanceAdmin from '../admin/noa/NoaFinanceAdmin';
import { ToastProvider } from '../design-system/components';

const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json' }
});

const dailyFreeConfig = (overrides: Record<string, unknown> = {}) => ({
  dailyFree: { value: '0.600000', version: 1, updatedAt: null, updatedByAdminId: null },
  globalCap: { value: '600.000000', version: 1, updatedAt: null, updatedByAdminId: null },
  globalUsedTodayNoa: '12.000000',
  maxNoa: '100000.000000',
  resetsAt: null,
  ...overrides
});

describe('NoaFinanceAdmin user wallet management', () => {
  beforeEach(() => {
    // The active view lives in the URL; every test starts on the default view.
    window.history.replaceState(null, '', '/');
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith('/api/admin/noa/cost-pricing')) return response({});
      if (url === '/api/admin/noa/pricing') return response({ items: [] });
      if (url === '/api/admin/noa/config') return response({ tomanPerNoa: '10000', version: '1' });
      if (url === '/api/admin/noa/daily-free') {
        if (init?.method === 'PATCH') {
          return response(dailyFreeConfig({
            dailyFree: { value: '1.200000', version: 2, updatedAt: null, updatedByAdminId: 'admin' }
          }));
        }
        return response(dailyFreeConfig());
      }
      if (url === '/api/admin/noa/bank-account') {
        if (init?.method === 'PATCH') {
          return response({
            bankTransferAccount: {
              cardNumber: '6037991234567890',
              cardHolderName: 'نام مالک',
              version: '1',
              updatedAt: null
            }
          });
        }
        return response({ bankTransferAccount: null });
      }
      if (url.startsWith('/api/admin/noa/receipts?')) return response({ items: [] });
      if (url.startsWith('/api/admin/users?')) {
        return response({ items: [{ user_id: 'user-1', name: 'کاربر اول', phone: '09120000000' }] });
      }
      if (url === '/api/admin/noa/users/user-1/wallet') {
        return response({ user: { userId: 'user-1', name: 'کاربر اول', phone: '09120000000' }, wallet: { availableNoa: '25', reservedNoa: '0', totalNoa: '25' } });
      }
      if (url === '/api/admin/noa/wallet-adjustments') {
        return response({
          transactionId: 'tx-1',
          deltaNoa: '-300',
          amountNoa: '300',
          replayed: false,
          wallet: { availableNoa: '300', reservedNoa: '0', totalNoa: '300' }
        }, 201);
      }
      throw new Error(`Unexpected request: ${url}`);
    }));
  });

  it('shows balance then submits a selected user adjustment', async () => {
    const user = userEvent.setup();
    render(<ToastProvider><NoaFinanceAdmin /></ToastProvider>);

    await user.click(await screen.findByRole('tab', { name: 'کیف پول کاربران' }));
    await screen.findByRole('heading', { name: 'مدیریت نوآ کاربران' });
    await user.type(screen.getByLabelText('کاربر مقصد'), 'کار');
    await screen.findByRole('option', { name: /کاربر اول/ });
    await user.click(screen.getByRole('option', { name: /کاربر اول/ }));
    await screen.findByText('۲۵ نوآ');
    await user.click(screen.getByRole('button', { name: 'کاهش' }));
    await user.type(screen.getByLabelText('مقدار نوآ'), '300');
    await user.type(screen.getByLabelText(/دلیل داخلی/), 'اصلاح خطای ثبت');
    await user.type(screen.getByLabelText(/یادداشت برای کاربر/), 'یادداشت آزمایشی');
    await user.click(screen.getByRole('button', { name: 'ثبت تغییر موجودی' }));

    const approveBtn = await screen.findByRole('button', { name: 'کسر موجودی' });
    await user.click(approveBtn);
    expect(document.querySelector('.ds-confirm')).not.toBeInTheDocument();

    await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url) === '/api/admin/noa/wallet-adjustments')).toBe(true));
    expect(screen.getByText(/با موفقیت کسر شد/)).toBeInTheDocument();
  });

  it('saves the daily free allowance with optimistic-lock versions and accepts zero', async () => {
    const user = userEvent.setup();
    render(<ToastProvider><NoaFinanceAdmin /></ToastProvider>);

    await user.click(await screen.findByRole('tab', { name: 'تنظیمات' }));
    await screen.findByRole('heading', { name: 'سهمیه رایگان روزانه' });
    const daily = screen.getByLabelText(/سهمیه رایگان هر کاربر در روز/);
    const cap = screen.getByLabelText(/سقف کل مصرف رایگان/);
    expect(daily).toHaveValue('0.600000');
    expect(cap).toHaveValue('600.000000');

    await user.clear(daily);
    await user.type(daily, '۱٫۲');
    await user.clear(cap);
    await user.type(cap, '0');
    await user.click(screen.getByRole('button', { name: 'ذخیره سهمیه' }));

    await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([url, init]) => (
      String(url) === '/api/admin/noa/daily-free' && init?.method === 'PATCH'
    ))).toBe(true));
    const call = vi.mocked(fetch).mock.calls.find(([url, init]) => (
      String(url) === '/api/admin/noa/daily-free' && init?.method === 'PATCH'
    ));
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({
      dailyFreeNoa: '1.2',
      globalCapNoa: '0',
      expectedVersion: '1',
      expectedGlobalCapVersion: '1'
    });
    expect(await screen.findByText(/سهمیه رایگان روزانه ذخیره شد/)).toBeInTheDocument();
  });

  it('saves the destination card and owner name through the admin API', async () => {
    const user = userEvent.setup();
    render(<ToastProvider><NoaFinanceAdmin /></ToastProvider>);

    await user.click(await screen.findByRole('tab', { name: 'تنظیمات' }));
    await screen.findByRole('heading', { name: 'کارت مقصد واریز بانکی' });
    await user.type(screen.getByLabelText('شماره کارت'), '۶۰۳۷۹۹۱۲۳۴۵۶۷۸۹۰');
    await user.type(screen.getByLabelText('به نام'), 'نام مالک');
    await user.click(screen.getByRole('button', { name: 'ذخیره کارت' }));

    await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([url, init]) => (
      String(url) === '/api/admin/noa/bank-account' && init?.method === 'PATCH'
    ))).toBe(true));
    const call = vi.mocked(fetch).mock.calls.find(([url, init]) => (
      String(url) === '/api/admin/noa/bank-account' && init?.method === 'PATCH'
    ));
    expect(call).toBeDefined();
    expect(JSON.parse(String(call?.[1]?.body))).toMatchObject({
      cardNumber: '6037991234567890',
      cardHolderName: 'نام مالک',
      expectedVersion: null
    });
    expect(screen.getByText('کارت مقصد واریز بانکی ذخیره شد.')).toBeInTheDocument();
  });

  it('shows and saves the separate image-to-image price through the existing pricing form', async () => {
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith('/api/admin/noa/cost-pricing')) return response({});
      if (url === '/api/admin/noa/pricing') return response({ items: [{ actionKey: 'image_to_image', unit: 'image', unitPrice: '2.500000', isActive: true, version: '4', updatedAt: null }] });
      if (url === '/api/admin/noa/config') return response({ tomanPerNoa: '10000', version: '1' });
      if (url === '/api/admin/noa/daily-free') return response(dailyFreeConfig());
      if (url === '/api/admin/noa/bank-account') return response({ bankTransferAccount: null });
      if (url.startsWith('/api/admin/noa/receipts?')) return response({ items: [] });
      if (url === '/api/admin/noa/pricing/image_to_image' && init?.method === 'PATCH') return response({ actionKey: 'image_to_image', unit: 'image', unitPrice: '3.250000', isActive: true, version: '5', updatedAt: null });
      throw new Error(`Unexpected request: ${url}`);
    });
    const user = userEvent.setup();
    render(<ToastProvider><NoaFinanceAdmin /></ToastProvider>);
    await user.click(await screen.findByRole('tab', { name: 'قیمت عملیات' }));
    await screen.findByText('ویرایش تصویر با مرجع');
    const price = screen.getByLabelText('هزینه (نوآ)');
    await user.clear(price);
    await user.type(price, '3.25');
    await user.click(screen.getByRole('button', { name: 'ذخیره' }));
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([url, init]) => String(url) === '/api/admin/noa/pricing/image_to_image' && init?.method === 'PATCH')).toBe(true));
    const call = vi.mocked(fetch).mock.calls.find(([url, init]) => String(url) === '/api/admin/noa/pricing/image_to_image' && init?.method === 'PATCH');
    expect(JSON.parse(String(call?.[1]?.body))).toMatchObject({ unitPrice: '3.25', isActive: true, expectedVersion: '4' });
  });
});
