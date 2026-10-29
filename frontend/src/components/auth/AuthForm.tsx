import React, { useEffect, useRef } from 'react';
import { Button, TextField, InlineMessage } from '../../design-system/components';
import { filterLocalizedDigits, normalizeLocalizedDigits, sanitizePhoneTyping } from '../../utils/chatMessages';
import { AuthMode, LandingStep } from '../../types/chat.types';
import { PUBLIC_ASSETS } from '../../config/publicAssets';
import Icon from '../Icon';
import './AuthForm.css';

type VerificationNoticeVariant = 'error' | 'success' | 'warning' | 'info';

interface AuthFormProps {
  includeLanding?: boolean;
  authMode: AuthMode;
  landingStep: LandingStep;
  registrationStep: number;
  authTransition: 'back' | 'forward';
  isCheckingPhone: boolean;
  isSendingVerification: boolean;
  isVerifyingCode: boolean;
  isCompletingProfile?: boolean;
  verificationRetrySeconds: number;
  ageMin?: number;
  vianaEnabled: boolean;
  vianaRedirecting: boolean;
  vianaNotice?: string;
  hasSavedAccount: boolean;
  phone: string;
  verificationCode: string;
  verificationNotice?: string;
  verificationNoticeVariant?: VerificationNoticeVariant;
  name: string;
  age: string;
  errors: Record<string, string | undefined>;
  onPhoneChange: (phone: string) => void;
  onVerificationCodeChange: (code: string) => void;
  onNameChange: (name: string) => void;
  onAgeChange: (age: string) => void;
  onRegisterStepOne: (event: React.FormEvent) => void;
  onVerifyCode: (event: React.FormEvent) => void;
  onResendVerification: () => void;
  onCompleteProfile: (event: React.FormEvent) => void;
  onBackToLanding: () => void;
  onBackToStep1: () => void;
  onBackToStep2: () => void;
  onStartViana: () => void;
}

const authNoticeMessage = (notice?: string): { text: string; variant: 'info' | 'warning' | 'error' } | null => {
  if (!notice) return null;
  if (notice === 'viana_success') {
    return { text: 'ورود با Viana با موفقیت انجام شد.', variant: 'info' };
  }
  if (notice === 'viana_cancelled') {
    return { text: 'ورود با Viana توسط کاربر لغو شد.', variant: 'warning' };
  }
  if (notice === 'viana_error' || notice === 'viana_failed') {
    return { text: 'ورود با Viana انجام نشد. لطفاً با شماره موبایل وارد شو.', variant: 'error' };
  }
  return { text: notice, variant: 'warning' };
};

/** Room for "+98 912 345 6789"; the value is normalized to 09XXXXXXXXX while typing. */
const PHONE_INPUT_MAX_CHARS = 17;
/** Must match generateOtp in backend/src/modules/sms/sms.service.js. */
const OTP_LENGTH = 5;
/** The last age chip stands for "this age or older". */
const AGE_OPTIONS_MAX = 14;

const PHONE_STEP_SUBTITLE = 'شماره موبایل‌تان را وارد کنید. اگر حساب داشته باشید وارد می‌شوید، وگرنه حساب تازه‌ای ساخته می‌شود.';

const toPersianDigits = (value: number | string) => String(value).replace(/\d/g, (digit) => '۰۱۲۳۴۵۶۷۸۹'[Number(digit)]);

export const AuthForm: React.FC<AuthFormProps> = ({
  includeLanding = true,
  authMode,
  landingStep,
  registrationStep,
  authTransition,
  isCheckingPhone,
  isSendingVerification,
  isVerifyingCode,
  isCompletingProfile = false,
  verificationRetrySeconds,
  ageMin = 8,
  vianaEnabled,
  vianaRedirecting,
  vianaNotice,
  hasSavedAccount,
  phone,
  verificationCode,
  verificationNotice,
  verificationNoticeVariant = 'info',
  name,
  age,
  errors,
  onPhoneChange,
  onVerificationCodeChange,
  onNameChange,
  onAgeChange,
  onRegisterStepOne,
  onVerifyCode,
  onResendVerification,
  onCompleteProfile,
  onBackToLanding,
  onBackToStep1,
  onBackToStep2,
  onStartViana
}) => {
  const verificationCodeInputRef = useRef<HTMLInputElement>(null);
  const authCardClass = `register-card auth-card ${authTransition === 'back' ? 'slide-back' : 'slide-forward'}`;
  const authActionText = isCheckingPhone
    ? 'در حال بررسی شماره...'
    : isSendingVerification
      ? 'در حال ارسال کد...'
      : verificationRetrySeconds > 0
        ? `تلاش دوباره تا ${toPersianDigits(verificationRetrySeconds)} ثانیه`
        : 'دریافت کد تأیید';
  const notice = authNoticeMessage(vianaNotice);
  const isSignup = authMode === 'signup';
  const totalAuthSteps = isSignup ? 3 : 2;
  // The phone step is shared: the server decides from the number whether this is a login or a signup.
  const authCopy = isSignup
    ? {
        codeTitle: 'تأیید شماره موبایل',
        codeSubtitle: 'کد پیامک‌شده را وارد کنید تا حساب تازه‌تان ساخته شود.',
        codeAction: 'تأیید و ادامه'
      }
    : {
        codeTitle: 'کد ورود',
        codeSubtitle: 'کد پیامک‌شده را وارد کنید تا وارد حسابتان شوید.',
        codeAction: 'تأیید و ورود'
      };
  const ageOptions = Array.from({ length: Math.max(0, AGE_OPTIONS_MAX - ageMin + 1) }, (_, index) => ageMin + index);

  useEffect(() => {
    if (registrationStep !== 2) return;
    const frame = window.requestAnimationFrame(() => verificationCodeInputRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [registrationStep]);

  // Android Chrome can read the code straight from the SMS once its last line is "@danoa.ir #12345".
  useEffect(() => {
    if (registrationStep !== 2 || typeof window === 'undefined' || !('OTPCredential' in window)) return;
    const controller = new AbortController();
    navigator.credentials
      .get({ otp: { transport: ['sms'] }, signal: controller.signal } as CredentialRequestOptions)
      .then((credential) => {
        const code = (credential as (Credential & { code?: string }) | null)?.code;
        if (code) onVerificationCodeChange(code);
      })
      .catch(() => {
        // Aborted, denied or unsupported: the user simply types the code.
      });
    return () => controller.abort();
    // onVerificationCodeChange is a fresh closure on every render; the request must live for the whole step.
  }, [registrationStep]);

  // Submit as soon as a full code is in, but never resubmit the same code after it was rejected.
  const autoSubmittedCodeRef = useRef('');
  const normalizedCode = normalizeLocalizedDigits(verificationCode).replace(/\D/g, '');
  useEffect(() => {
    if (registrationStep !== 2 || isVerifyingCode || normalizedCode.length !== OTP_LENGTH) return;
    if (autoSubmittedCodeRef.current === normalizedCode) return;
    autoSubmittedCodeRef.current = normalizedCode;
    verificationCodeInputRef.current?.form?.requestSubmit();
  }, [registrationStep, isVerifyingCode, normalizedCode]);

  const maskPhone = (value: string) => {
    const normalized = normalizeLocalizedDigits(value).replace(/\D/g, '');
    if (normalized.length < 8) return value || '09XXXXXXXXX';
    return `${normalized.slice(0, 4)} *** ${normalized.slice(-4)}`;
  };

  const progressLabel = (step: number) => `مرحله ${toPersianDigits(step)} از ${toPersianDigits(totalAuthSteps)}`;

  const renderVianaAction = () => (
    <div className="viana-auth-section">
      {vianaEnabled ? (
        <>
          <div className="auth-divider" aria-hidden="true">
            <span />
            <b>یا</b>
            <span />
          </div>
          <Button
            type="button"
            variant="secondary"
            className="viana-signin-button"
            loading={vianaRedirecting}
            disabled={vianaRedirecting || isSendingVerification || isCheckingPhone || isVerifyingCode}
            onClick={onStartViana}
          >
            ورود با حساب Viana
          </Button>
        </>
      ) : null}
      {notice ? <InlineMessage text={notice.text} variant={notice.variant} className="viana-auth-notice" /> : null}
    </div>
  );

  return (
    <>
      {includeLanding && landingStep === 'landing' ? (
        <form
          className={`${authCardClass} auth-card--entry`}
          onSubmit={onRegisterStepOne}
          data-clarity-mask="true"
          aria-busy={isCheckingPhone || isSendingVerification}
        >
          <div className="auth-brand">
            <span className="auth-logo-mark" aria-hidden="true"><img src={PUBLIC_ASSETS.brandMark} alt="" /></span>
            <div>
              <p className="auth-eyebrow">دانوآ</p>
              <h1>ورود یا ساخت حساب</h1>
            </div>
          </div>
          <p className="subtitle">{PHONE_STEP_SUBTITLE}</p>

          <TextField
            label="شماره موبایل"
            value={phone}
            onChange={(event: React.ChangeEvent<HTMLInputElement>) => onPhoneChange(sanitizePhoneTyping(event.target.value))}
            placeholder="۰۹۱۲ ۳۴۵ ۶۷۸۹"
            type="tel"
            inputMode="numeric"
            enterKeyHint="next"
            dir="ltr"
            maxLength={PHONE_INPUT_MAX_CHARS}
            autoComplete="tel"
            helperText="کد تأیید به همین شماره ارسال می‌شود."
            errorText={errors.phone}
          />

          <Button
            type="submit"
            className="start-btn auth-primary-action"
            disabled={isSendingVerification || isCheckingPhone || verificationRetrySeconds > 0}
          >
            {authActionText}
          </Button>
          {renderVianaAction()}

          <p className="helper onboarding-help" role="note">
            {hasSavedAccount
              ? 'در این مرورگر یک حساب ذخیره شده است؛ برای بازیابی گفتگوها همان شماره را وارد کن.'
              : 'با ورود به حساب، گفتگوها و ابزارهای دانوآ در دسترس قرار می‌گیرند.'}
          </p>
        </form>
      ) : registrationStep === 1 ? (
        <form
          className={authCardClass}
          onSubmit={onRegisterStepOne}
          data-clarity-mask="true"
          aria-busy={isCheckingPhone || isSendingVerification}
        >
          {includeLanding ? (
            <button
              type="button"
              className="auth-back-btn"
              onClick={onBackToLanding}
            >
              <Icon name="chevron-right" size={18} aria-hidden="true" />
              <span>بازگشت</span>
            </button>
          ) : null}
          <h1>ورود یا ساخت حساب</h1>
          <p className="subtitle">{PHONE_STEP_SUBTITLE}</p>

          <TextField
            label="شماره موبایل"
            value={phone}
            onChange={(event: React.ChangeEvent<HTMLInputElement>) => onPhoneChange(sanitizePhoneTyping(event.target.value))}
            placeholder="۰۹۱۲ ۳۴۵ ۶۷۸۹"
            type="tel"
            inputMode="numeric"
            enterKeyHint="next"
            dir="ltr"
            maxLength={PHONE_INPUT_MAX_CHARS}
            autoComplete="tel"
            helperText="کد تأیید به همین شماره پیامک می‌شود."
            errorText={errors.phone}
          />

          <Button
            type="submit"
            className="start-btn"
            disabled={isSendingVerification || isCheckingPhone || verificationRetrySeconds > 0}
          >
            {authActionText}
          </Button>
          {renderVianaAction()}
        </form>
      ) : registrationStep === 2 ? (
        <form className={authCardClass} onSubmit={onVerifyCode} data-clarity-mask="true" aria-busy={isVerifyingCode || isSendingVerification}>
          <button
            type="button"
            className="auth-back-btn"
            onClick={onBackToStep1}
          >
            <Icon name="chevron-right" size={18} aria-hidden="true" />
            <span>بازگشت</span>
          </button>
          <div className="auth-step-row" aria-label={progressLabel(2)}>
            <span>۲</span>
            <p>{progressLabel(2)}</p>
          </div>
          <h1>{authCopy.codeTitle}</h1>
          <p className="subtitle">{authCopy.codeSubtitle}</p>
          {verificationNotice ? <InlineMessage text={verificationNotice} variant={verificationNoticeVariant} /> : null}
          <div className="auth-phone-badge">
            <span>ارسال به</span>
            <bdi dir="ltr">{maskPhone(phone)}</bdi>
          </div>

          <TextField
            ref={verificationCodeInputRef}
            label="کد تایید"
            value={verificationCode}
            onChange={(event: React.ChangeEvent<HTMLInputElement>) => onVerificationCodeChange(filterLocalizedDigits(event.target.value))}
            className="auth-otp-input"
            placeholder="•••••"
            type="tel"
            inputMode="numeric"
            enterKeyHint="done"
            dir="ltr"
            maxLength={6}
            autoComplete="one-time-code"
            helperText={`کد ${toPersianDigits(OTP_LENGTH)} رقمی را وارد کنید؛ بعد از کامل شدن، خودکار بررسی می‌شود.`}
            errorText={errors.code}
          />

          <div className="auth-resend-row" aria-live="polite">
            <span>کد را دریافت نکردید؟</span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="auth-resend-button"
              disabled={isSendingVerification || verificationRetrySeconds > 0}
              onClick={onResendVerification}
            >
              {isSendingVerification
                ? 'در حال ارسال...'
                : verificationRetrySeconds > 0
                  ? `ارسال دوباره تا ${toPersianDigits(verificationRetrySeconds)} ثانیه`
                  : 'ارسال دوباره'}
            </Button>
          </div>

          <div className="ds-auth-actions">
            <Button type="submit" className="start-btn" disabled={isVerifyingCode} loading={isVerifyingCode}>
              {authCopy.codeAction}
            </Button>
            <Button type="button" variant="secondary" className="auth-secondary-action" onClick={onBackToStep1}>
              ویرایش شماره
            </Button>
          </div>
        </form>
      ) : (
        <form className={authCardClass} onSubmit={onCompleteProfile} data-clarity-mask="true">
          <button
            type="button"
            className="auth-back-btn"
            onClick={onBackToStep2}
          >
            <Icon name="chevron-right" size={18} aria-hidden="true" />
            <span>بازگشت</span>
          </button>
          <div className="auth-step-row" aria-label={progressLabel(3)}>
            <span>۳</span>
            <p>{progressLabel(3)}</p>
          </div>
          <h1>ساخت حساب</h1>
          <p className="subtitle">آخرین قدم: اسم و سن فرزندتان را بنویسید تا جواب‌ها متناسب با سن او باشد.</p>
          <div className="auth-phone-badge">
            <span>شماره تأییدشده</span>
            <bdi dir="ltr">{maskPhone(phone)}</bdi>
          </div>

          <TextField
            label="اسم کودک"
            value={name}
            onChange={(event: React.ChangeEvent<HTMLInputElement>) => onNameChange(event.target.value)}
            placeholder="مثلاً: علی"
            type="text"
            autoComplete="off"
            errorText={errors.name}
          />

          <fieldset className="auth-age-field" aria-describedby={errors.age ? 'auth-age-error' : undefined}>
            <legend>سن کودک</legend>
            <div className="auth-age-options" role="radiogroup" aria-label="سن کودک">
              {ageOptions.map((option) => {
                const selected = normalizeLocalizedDigits(age) === String(option);
                return (
                  <button
                    key={option}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    className={`auth-age-option${selected ? ' is-selected' : ''}`}
                    onClick={() => onAgeChange(String(option))}
                  >
                    {option === AGE_OPTIONS_MAX ? `${toPersianDigits(option)}+` : toPersianDigits(option)}
                  </button>
                );
              })}
            </div>
            {errors.age ? <p id="auth-age-error" className="ds-field__error" role="alert">{errors.age}</p> : null}
          </fieldset>

          <Button type="submit" className="start-btn" disabled={isCompletingProfile} loading={isCompletingProfile}>
            ساخت حساب و ورود
          </Button>
        </form>
      )}
    </>
  );
};
