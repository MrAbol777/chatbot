import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import type { ColorModePreference } from '../theme/colorMode';
import ProfileForm from './ProfileForm';

describe('ProfileForm', () => {
  const defaultProps = {
    profile: { id: 123, name: 'علی', age: 12, phone: '09123456789' },
    profileFormName: 'علی',
    profileFormAge: '۱۲',
    profileFormErrors: {},
    onNameChange: vi.fn(),
    onAgeChange: vi.fn(),
    onSave: vi.fn(),
    onDeleteAll: vi.fn(),
    onLogout: vi.fn(),
    showAccountActions: true
  };

  it('hides appearance settings when no change handler is supplied', () => {
    render(<ProfileForm {...defaultProps} />);
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
    expect(screen.queryByText('تم سایت')).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'ظاهر برنامه' })).not.toBeInTheDocument();
  });

  it('keeps form fields and handlers working', () => {
    const onNameChange = vi.fn();
    const onAgeChange = vi.fn();
    const onSave = vi.fn();
    render(<ProfileForm {...defaultProps} profileFormName="سارا" profileFormAge="۲۵" onNameChange={onNameChange} onAgeChange={onAgeChange} onSave={onSave} />);

    fireEvent.change(screen.getByDisplayValue('سارا'), { target: { value: 'مریم' } });
    fireEvent.change(screen.getByDisplayValue('۲۵'), { target: { value: '۲۶' } });
    fireEvent.click(screen.getByRole('button', { name: 'ذخیره تغییرات' }));

    expect(onNameChange).toHaveBeenCalledTimes(1);
    expect(onAgeChange).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledTimes(1);
  });
  it('offers an appearance switch only when a change handler is supplied', () => {
    const onColorModeChange = vi.fn();
    render(<ProfileForm {...defaultProps} colorMode="light" onColorModeChange={onColorModeChange} />);

    const group = screen.getByRole('group', { name: 'ظاهر برنامه' });
    expect(group).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'روشن' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'تیره' })).not.toBeChecked();
    expect(screen.getByRole('radio', { name: 'مطابق دستگاه' })).not.toBeChecked();

    fireEvent.click(screen.getByRole('radio', { name: 'تیره' }));
    expect(onColorModeChange).toHaveBeenCalledWith('dark');
  });

  it('selects system by default and lets the user change the preference with arrow keys', async () => {
    const user = userEvent.setup();
    function AppearanceForm() {
      const [mode, setMode] = useState<ColorModePreference>('system');
      return <ProfileForm {...defaultProps} colorMode={mode} onColorModeChange={setMode} />;
    }
    render(<AppearanceForm />);

    const system = screen.getByRole('radio', { name: 'مطابق دستگاه' });
    expect(system).toBeChecked();
    system.focus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('radio', { name: 'روشن' })).toBeChecked();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('radio', { name: 'تیره' })).toBeChecked();
  });

  it('steps the age with buttons and shows it on the live card', () => {
    const onAgeChange = vi.fn();
    render(<ProfileForm {...defaultProps} profileFormAge="۱۲" onAgeChange={onAgeChange} />);
    expect(screen.getByRole('group', { name: 'کارت من' })).toHaveTextContent('ساله');
    expect(screen.getByLabelText('سن (سال)')).toHaveValue('۱۲');
    fireEvent.click(screen.getByRole('button', { name: 'یک سال بیشتر' }));
    expect(onAgeChange.mock.calls[0][0].target.value).toBe('13');
    fireEvent.click(screen.getByRole('button', { name: 'یک سال کمتر' }));
    expect(onAgeChange.mock.calls[1][0].target.value).toBe('11');
  });

  it('offers card colours only when a change handler is supplied', () => {
    const onCardColorChange = vi.fn();
    const { rerender } = render(<ProfileForm {...defaultProps} />);
    expect(screen.queryByRole('radiogroup', { name: 'رنگ کارت' })).not.toBeInTheDocument();
    rerender(<ProfileForm {...defaultProps} cardColor="#7c5cd6" onCardColorChange={onCardColorChange} />);
    fireEvent.click(screen.getByRole('radio', { name: 'رنگ ۲' }));
    expect(onCardColorChange).toHaveBeenCalledWith('#1d9e75');
  });
});
