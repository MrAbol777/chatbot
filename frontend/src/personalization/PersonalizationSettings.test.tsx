import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PersonalizationState } from './personalization.service';

const api = vi.hoisted(() => ({
  getPersonalization: vi.fn(),
  savePersonalization: vi.fn(),
  addPersonalizationMemory: vi.fn(),
  deletePersonalizationMemory: vi.fn(),
  saveAutoSummary: vi.fn(),
  deleteAutoSummary: vi.fn(),
  restoreAutoSummary: vi.fn(),
  forgetEverythingLearned: vi.fn()
}));

vi.mock('./personalization.service', async (importOriginal) => ({ ...(await importOriginal<typeof import('./personalization.service')>()), ...api }));

import PersonalizationSettings from './PersonalizationSettings';
import { PersonalizationError } from './personalization.service';

const baseState = (overrides: Partial<PersonalizationState> = {}): PersonalizationState => ({
  enabled: true,
  policy: { freeText: true, memory: true, autoUpdate: true, minAge: 13 },
  settings: {
    nickname: 'سارا', grade: 7, interests: ['حیوانات'], responseLevel: 'normal', persona: 'friendly',
    aboutText: '', autoUpdateEnabled: true, memoryEnabled: true
  },
  autoSummary: { text: 'علاقه‌مند به فضا', updatedAt: '2026-11-05T01:00:00.000Z', canRestore: true },
  memories: [{ id: 'm1', content: 'عاشق نجوم هستم', createdAt: '2026-11-05T01:00:00.000Z' }],
  options: {
    personas: [
      { id: 'friendly', label: 'دوست بازیگوش', description: 'شاد' },
      { id: 'patient_teacher', label: 'معلم صبور', description: 'آرام' },
      { id: 'curious_coach', label: 'مربی کنجکاو', description: 'سؤال‌پرس' }
    ],
    levels: [{ id: 'simple', label: 'ساده' }, { id: 'normal', label: 'معمولی' }, { id: 'deep', label: 'عمیق' }],
    interests: ['حیوانات', 'فضا و ستاره‌ها', 'ورزش'],
    limits: { nickname: 24, about: 300, summary: 300, memoryItem: 120, memoryCount: 20, interestCount: 6 }
  },
  ...overrides
});

describe('PersonalizationSettings', () => {
  beforeEach(() => Object.values(api).forEach((mock) => mock.mockReset()));

  it('shows presets only, with an explanation, for restricted (under-13) users', async () => {
    api.getPersonalization.mockResolvedValue(baseState({
      policy: { freeText: false, memory: false, autoUpdate: false, minAge: 13 },
      settings: { ...baseState().settings, autoUpdateEnabled: false, memoryEnabled: false },
      memories: []
    }));
    render(<PersonalizationSettings />);
    expect(await screen.findByText('لحن دانوآ')).toBeTruthy();
    expect(screen.queryByLabelText(/چیزی که دوست داری دانوآ درباره‌ات/)).toBeNull();
    expect(screen.queryByRole('switch')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /یادگیری/ }));
    expect(screen.getByText(/برای کاربران ۱۳ سال به بالا فعال می‌شود/)).toBeTruthy();
    expect(screen.queryByRole('switch')).toBeNull();
  });

  it('saves chosen preferences including opt-in switches for eligible users', async () => {
    api.getPersonalization.mockResolvedValue(baseState());
    api.savePersonalization.mockResolvedValue(baseState());
    render(<PersonalizationSettings />);
    fireEvent.click(await screen.findByLabelText(/معلم صبور/));
    fireEvent.click(screen.getByRole('button', { name: /علاقه‌ها/ }));
    fireEvent.click(screen.getByRole('button', { name: 'ورزش' }));
    fireEvent.click(screen.getByRole('button', { name: 'ذخیره شخصی‌سازی' }));
    await waitFor(() => expect(api.savePersonalization).toHaveBeenCalledTimes(1));
    const payload = api.savePersonalization.mock.calls[0][0];
    expect(payload).toMatchObject({ persona: 'patient_teacher', memoryEnabled: true, autoUpdateEnabled: true });
    expect(payload.interests).toEqual(['حیوانات', 'ورزش']);
    expect(await screen.findByText(/شخصی‌سازی ذخیره شد/)).toBeTruthy();
  });

  it('shows the Persian server message when personal data is rejected', async () => {
    api.getPersonalization.mockResolvedValue(baseState());
    api.savePersonalization.mockRejectedValue(new PersonalizationError('لطفاً شماره تلفن ننویس.', 400, 'PERSONAL_DATA_NOT_ALLOWED'));
    render(<PersonalizationSettings />);
    fireEvent.click(await screen.findByRole('button', { name: 'ذخیره شخصی‌سازی' }));
    expect(await screen.findByText('لطفاً شماره تلفن ننویس.')).toBeTruthy();
  });

  it('lets the user delete a memory and restore or clear the nightly summary', async () => {
    api.getPersonalization.mockResolvedValue(baseState());
    api.deletePersonalizationMemory.mockResolvedValue({ memories: [] });
    api.restoreAutoSummary.mockResolvedValue(baseState({ autoSummary: { text: 'نسخه قبلی', updatedAt: null, canRestore: false } }));
    render(<PersonalizationSettings />);
    fireEvent.click(await screen.findByRole('button', { name: /پاک کردن خاطره: عاشق نجوم هستم/ }));
    await waitFor(() => expect(api.deletePersonalizationMemory).toHaveBeenCalledWith('m1'));
    expect(await screen.findByText('هنوز چیزی اضافه نکرده‌ای.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'بازگرداندن نسخه قبلی' }));
    await waitFor(() => expect(api.restoreAutoSummary).toHaveBeenCalled());
    expect((screen.getByLabelText('خلاصه (قابل ویرایش)') as HTMLTextAreaElement).value).toBe('نسخه قبلی');
  });

  it('requires a second click before forgetting everything learned', async () => {
    api.getPersonalization.mockResolvedValue(baseState());
    api.forgetEverythingLearned.mockResolvedValue(baseState({ memories: [], autoSummary: { text: '', updatedAt: null, canRestore: false } }));
    render(<PersonalizationSettings />);
    const button = await screen.findByRole('button', { name: /فراموش کردن همه/ });
    fireEvent.click(button);
    expect(api.forgetEverythingLearned).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /بله، همه را پاک کن/ }));
    await waitFor(() => expect(api.forgetEverythingLearned).toHaveBeenCalledTimes(1));
  });

  it('updates the live preview when tone, level and nickname change', async () => {
    api.getPersonalization.mockResolvedValue(baseState());
    render(<PersonalizationSettings />);
    const preview = await screen.findByLabelText('دانوآ اینطوری جواب می‌دهد');
    expect(preview.textContent).toContain('سارا،');
    expect(preview.textContent).toContain('سؤال خیلی خوبی بود');
    fireEvent.click(screen.getByLabelText(/مربی کنجکاو/));
    expect(preview.textContent).toContain('حدس بزن');
    fireEvent.click(screen.getByRole('button', { name: /طول جواب/ }));
    fireEvent.click(screen.getByLabelText('عمیق'));
    expect(preview.textContent).toContain('پراکندگی ریلی');
  });

  it('walks through the steps and shows the switches on the learning step', async () => {
    api.getPersonalization.mockResolvedValue(baseState());
    render(<PersonalizationSettings />);
    expect(await screen.findByText('دانوآ چطوری باهات حرف بزنه؟')).toBeTruthy();
    expect(screen.queryByRole('switch')).toBeNull();
    for (let index = 0; index < 4; index += 1) fireEvent.click(screen.getByRole('button', { name: /بعدی/ }));
    expect(screen.getAllByRole('switch')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: /بعدی/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'ذخیره شخصی‌سازی' })).toBeTruthy();
  });

  it('renders nothing sensitive when the admin switch is off', async () => {
    api.getPersonalization.mockResolvedValue(baseState({ enabled: false }));
    render(<PersonalizationSettings />);
    expect(await screen.findByText('شخصی‌سازی فعلاً غیرفعال است.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'ذخیره شخصی‌سازی' })).toBeNull();
  });
});
