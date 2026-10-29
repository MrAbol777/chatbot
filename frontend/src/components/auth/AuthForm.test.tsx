import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AuthForm } from './AuthForm';

const defaultProps = {
  includeLanding: false,
  authMode: 'signup' as const,
  landingStep: 'signup' as const,
  registrationStep: 1,
  authTransition: 'forward' as const,
  isCheckingPhone: false,
  isSendingVerification: false,
  isVerifyingCode: false,
  isCompletingProfile: false,
  verificationRetrySeconds: 0,
  vianaEnabled: false,
  vianaRedirecting: false,
  hasSavedAccount: false,
  phone: '09123456789',
  verificationCode: '',
  name: '',
  age: '',
  errors: {},
  onPhoneChange: vi.fn(),
  onVerificationCodeChange: vi.fn(),
  onNameChange: vi.fn(),
  onAgeChange: vi.fn(),
  onRegisterStepOne: vi.fn(),
  onVerifyCode: vi.fn(),
  onResendVerification: vi.fn(),
  onCompleteProfile: vi.fn(),
  onBackToLanding: vi.fn(),
  onBackToStep1: vi.fn(),
  onBackToStep2: vi.fn(),
  onStartViana: vi.fn()
};

describe('AuthForm mode-specific flow', () => {
  it('shares the phone step, then shows signup copy and truthful progress', () => {
    const { rerender } = render(<AuthForm {...defaultProps} />);

    expect(screen.getByRole('heading', { name: 'ورود یا ساخت حساب' })).toBeInTheDocument();
    expect(screen.queryByText(/مرحله/)).not.toBeInTheDocument();

    rerender(<AuthForm {...defaultProps} registrationStep={2} />);
    expect(screen.getByRole('heading', { name: 'تأیید شماره موبایل' })).toBeInTheDocument();
    expect(screen.getByLabelText('مرحله ۲ از ۳')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'تأیید و ادامه' })).toBeInTheDocument();

    rerender(<AuthForm {...defaultProps} registrationStep={3} />);
    expect(screen.getByRole('heading', { name: 'ساخت حساب' })).toBeInTheDocument();
    expect(screen.getByLabelText('مرحله ۳ از ۳')).toBeInTheDocument();
  });

  it('shares the phone step, then shows login copy and truthful progress', () => {
    const loginProps = { ...defaultProps, authMode: 'login' as const, landingStep: 'login' as const };
    const { rerender } = render(<AuthForm {...loginProps} />);

    expect(screen.getByRole('heading', { name: 'ورود یا ساخت حساب' })).toBeInTheDocument();
    expect(screen.queryByText(/مرحله/)).not.toBeInTheDocument();

    rerender(<AuthForm {...loginProps} registrationStep={2} />);
    expect(screen.getByRole('heading', { name: 'کد ورود' })).toBeInTheDocument();
    expect(screen.getByLabelText('مرحله ۲ از ۲')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'تأیید و ورود' })).toBeInTheDocument();
  });

  it('updates visible copy and progress when the resolved auth mode changes', () => {
    const { rerender } = render(<AuthForm {...defaultProps} registrationStep={2} />);
    expect(screen.getByLabelText('مرحله ۲ از ۳')).toBeInTheDocument();

    rerender(<AuthForm {...defaultProps} authMode="login" landingStep="login" registrationStep={2} />);
    expect(screen.getByRole('heading', { name: 'کد ورود' })).toBeInTheDocument();
    expect(screen.getByLabelText('مرحله ۲ از ۲')).toBeInTheDocument();
  });

  it('keeps the neutral entry copy before a mode-specific flow begins', () => {
    render(<AuthForm {...defaultProps} includeLanding landingStep="landing" />);

    expect(screen.getByRole('heading', { name: 'ورود یا ساخت حساب' })).toBeInTheDocument();
    expect(screen.queryByText(/مرحله/)).not.toBeInTheDocument();
  });

  it('normalizes an autofilled international number', () => {
    const onPhoneChange = vi.fn();
    render(<AuthForm {...defaultProps} phone="" onPhoneChange={onPhoneChange} />);

    fireEvent.change(screen.getByPlaceholderText('۰۹۱۲ ۳۴۵ ۶۷۸۹'), { target: { value: '+98 912 345 6789' } });
    expect(onPhoneChange).toHaveBeenLastCalledWith('09123456789');
  });

  it('submits the code automatically once all digits are in, only once per code', () => {
    const onVerifyCode = vi.fn((event: React.FormEvent) => event.preventDefault());
    const { rerender } = render(<AuthForm {...defaultProps} registrationStep={2} verificationCode="1234" onVerifyCode={onVerifyCode} />);
    expect(onVerifyCode).not.toHaveBeenCalled();

    rerender(<AuthForm {...defaultProps} registrationStep={2} verificationCode="12345" onVerifyCode={onVerifyCode} />);
    expect(onVerifyCode).toHaveBeenCalledTimes(1);

    rerender(<AuthForm {...defaultProps} registrationStep={2} verificationCode="12345" errors={{ code: 'کد نادرست است' }} onVerifyCode={onVerifyCode} />);
    expect(onVerifyCode).toHaveBeenCalledTimes(1);
  });

  it('picks the child age from options and keeps name autofill off', () => {
    const onAgeChange = vi.fn();
    render(<AuthForm {...defaultProps} registrationStep={3} ageMin={7} age="9" onAgeChange={onAgeChange} />);

    expect(screen.getByLabelText('اسم کودک')).toHaveAttribute('autocomplete', 'off');
    expect(screen.getByRole('radio', { name: '۹' })).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(screen.getByRole('radio', { name: '۱۴+' }));
    expect(onAgeChange).toHaveBeenCalledWith('14');
  });
});
