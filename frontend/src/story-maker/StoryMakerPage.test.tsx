import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../design-system/components';
import StoryMakerPage from './StoryMakerPage';

const api = vi.hoisted(() => ({
  list: vi.fn(), get: vi.fn(), create: vi.fn(), update: vi.fn(), brief: vi.fn(), clarify: vi.fn(), preview: vi.fn(), generate: vi.fn()
}));
vi.mock('./storyMaker.api', () => ({
  listStoryWorkspaces: api.list, getStoryWorkspace: api.get, createStoryWorkspace: api.create, updateStoryWorkspace: api.update,
  prepareStoryBrief: api.brief, clarifyStoryBrief: api.clarify, prepareStoryPreview: api.preview, generateStoryScenario: api.generate,
  reviseStoryScenario: vi.fn(), validateStoryScenario: vi.fn()
}));

const renderPage = () => render(<ToastProvider><StoryMakerPage onBack={vi.fn()} /></ToastProvider>);

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  api.list.mockResolvedValue([]);
  api.create.mockImplementation(async (workspace) => ({ ...workspace, id: 'workspace-1', createdAt: '2026-12-10T10:00:00Z', updatedAt: '2026-12-10T10:00:00Z' }));
  api.update.mockImplementation(async (id, workspace) => ({ ...workspace, id, createdAt: '2026-12-10T10:00:00Z', updatedAt: '2026-12-10T10:00:00Z' }));
});

describe('StoryMakerPage', () => {
  it('starts with the idea composer and only continues with an idea', async () => {
    const user = userEvent.setup();
    renderPage();
    expect(screen.getByRole('heading', { name: 'داستانت درباره‌ی چیه؟' })).toBeInTheDocument();
    const submit = screen.getByRole('button', { name: 'بریم سراغ سؤال‌ها' });
    expect(submit).toBeDisabled();
    await user.type(screen.getByRole('textbox', { name: 'داستان من درباره‌ی…' }), 'یه گربه که دنبال ستاره می‌گرده');
    expect(submit).toBeEnabled();
    expect(api.brief).not.toHaveBeenCalled();
  });

  it('fills the idea from the story idea builder without starting the questions', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole('button', { name: 'ایده بده' }));
    const dialog = screen.getByRole('dialog', { name: 'ایده‌ساز' });
    await user.click(within(dialog).getByRole('button', { name: 'یه ربات مهربون' }));
    await user.click(within(dialog).getByRole('button', { name: 'روی ماه' }));
    await user.click(within(dialog).getByRole('button', { name: 'دوستش رو گم کرده' }));
    await user.click(within(dialog).getByRole('button', { name: 'با یه پری کوچولو راه می‌افته' }));
    await user.click(within(dialog).getByRole('button', { name: 'همینو بنویس' }));
    expect(screen.getByRole('textbox', { name: 'داستان من درباره‌ی…' })).toHaveValue('یه ربات مهربون روی ماه که دوستش رو گم کرده و با یه پری کوچولو راه می‌افته');
    expect(api.brief).not.toHaveBeenCalled();
  });

  it('asks the first story question as choices after the idea is sent', async () => {
    const user = userEvent.setup();
    api.brief.mockResolvedValue({ status: 'needs_clarification', summary: '', resolvedDetails: [], assumptions: [], questions: [
      { id: 'age', question: 'داستان برای چند سالشه؟', hint: '', options: ['۳ تا ۶ سال', '۷ تا ۱۰ سال'] },
      { id: 'mood', question: 'حال‌وهوای داستان چطور باشه؟', hint: '', options: ['شاد', 'ماجراجویانه'] }
    ] });
    renderPage();
    await user.type(screen.getByRole('textbox', { name: 'داستان من درباره‌ی…' }), 'یه گربه که دنبال ستاره می‌گرده');
    await user.click(screen.getByRole('button', { name: 'بریم سراغ سؤال‌ها' }));
    const dialog = await screen.findByRole('dialog', { name: 'داستان برای چند سالشه؟' });
    expect(within(dialog).getByRole('radio', { name: '۳ تا ۶ سال' })).toBeInTheDocument();
    await user.click(within(dialog).getByRole('radio', { name: '۷ تا ۱۰ سال' }));
    expect(await screen.findByRole('dialog', { name: 'حال‌وهوای داستان چطور باشه؟' })).toBeInTheDocument();
    expect(api.brief).toHaveBeenCalledOnce();
  });

  it('shows a friendly empty library on the "my stories" tab', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole('tab', { name: 'داستان‌های من' }));
    expect(screen.getByRole('heading', { name: 'داستان‌های من' })).toBeInTheDocument();
    expect(screen.getByText('کتاب داستانت هنوز خالیه')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'ساخت داستان تازه' }));
    expect(screen.getByRole('heading', { name: 'داستانت درباره‌ی چیه؟' })).toBeInTheDocument();
  });
});
