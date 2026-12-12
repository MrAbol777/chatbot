import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ProfilePage from './ProfilePage';

const api = vi.hoisted(() => ({ images: vi.fn(), videos: vi.fn(), stories: vi.fn() }));
vi.mock('../services/imageGeneration', () => ({ listGalleryImages: api.images }));
vi.mock('../video-generation/video-generation.service', () => ({ videoGenerationService: { listVideoGenerations: api.videos } }));
vi.mock('../story-maker/storyMaker.api', () => ({ listStoryWorkspaces: api.stories }));

const baseProfile = { id: 'user-1', name: 'سارا', age: 11, phone: '09123456789' };

/** Mirrors the app: save validates, sets errors, and replaces the profile on success. */
function Harness({ onSaved = vi.fn(), onLogout = vi.fn(), onDeleteAll = vi.fn() }: { onSaved?: () => void; onLogout?: () => void; onDeleteAll?: () => void }) {
  const [profile, setProfile] = useState(baseProfile);
  const [name, setName] = useState(profile.name);
  const [age, setAge] = useState(String(profile.age));
  const [errors, setErrors] = useState<{ name?: string; age?: string }>({});
  const save = () => {
    const next = name.trim() ? {} : { name: 'نام نمی‌تواند خالی باشد.' };
    setErrors(next);
    if (!next.name) setProfile({ ...profile, name: name.trim(), age: Number(age) });
  };
  return <ProfilePage profile={profile} signedIn profileFormName={name} profileFormAge={age} profileFormErrors={errors}
    onNameChange={(event) => setName(event.target.value)} onAgeChange={(event) => setAge(event.target.value)} onSave={save} onSaved={onSaved}
    onDeleteAll={onDeleteAll} onLogout={onLogout} colorMode="light" onColorModeChange={vi.fn()} textSize="normal" onTextSizeChange={vi.fn()}
    walletBalance="7866666599.205474" onOpenWallet={vi.fn()} onOpenStudio={vi.fn()} onBack={vi.fn()} conversationCount={18} />;
}

beforeEach(() => {
  window.location.hash = '';
  vi.clearAllMocks();
  api.images.mockResolvedValue({ items: [{ status: 'COMPLETED' }, { status: 'ERROR' }, { status: 'COMPLETED' }], nextCursor: 24 });
  api.videos.mockResolvedValue({ items: [{ status: 'succeeded' }, { status: 'failed' }] });
  api.stories.mockResolvedValue([{ id: 'a' }, { id: 'b' }, { id: 'c' }]);
});

describe('ProfilePage', () => {
  it('shows the balance once, in short form, and what the child has made', async () => {
    render(<Harness />);
    expect(screen.getByRole('button', { name: /موجودی نوآ/ })).toHaveTextContent('۷٫۹ میلیارد نوآ');
    expect(screen.getAllByText(/میلیارد/)).toHaveLength(1);
    expect(await screen.findByText('۲+')).toBeInTheDocument();
    expect(screen.getByText('۱۸')).toBeInTheDocument();
    expect(screen.getByText('۳')).toBeInTheDocument();
    expect(screen.queryByText(/سن ثبت/)).not.toBeInTheDocument();
  });

  it('keeps save off until something changes and confirms only a valid save', async () => {
    const user = userEvent.setup(); const onSaved = vi.fn();
    render(<Harness onSaved={onSaved} />);
    await user.click(screen.getByRole('tab', { name: 'حساب' }));
    const save = screen.getByRole('button', { name: 'ذخیره تغییرات' });
    expect(save).toBeDisabled();
    expect(screen.getByText('09123456789')).toBeInTheDocument();
    expect(screen.queryByDisplayValue('09123456789')).not.toBeInTheDocument();

    const nameField = screen.getByDisplayValue('سارا');
    await user.clear(nameField);
    await user.click(save);
    expect(onSaved).not.toHaveBeenCalled();

    await user.type(nameField, 'مریم');
    await user.click(save);
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    expect(save).toBeDisabled();
  });

  it('separates logging out from deleting the chat history', async () => {
    const user = userEvent.setup(); const onLogout = vi.fn(); const onDeleteAll = vi.fn();
    render(<Harness onLogout={onLogout} onDeleteAll={onDeleteAll} />);
    await user.click(screen.getByRole('tab', { name: 'حریم خصوصی' }));
    await user.click(screen.getByRole('button', { name: 'خروج از حساب کاربری' }));
    expect(onLogout).toHaveBeenCalledOnce();
    expect(onDeleteAll).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'پاک کردن تاریخچه گفتگوها' }));
    expect(onDeleteAll).toHaveBeenCalledOnce();
  });
});
