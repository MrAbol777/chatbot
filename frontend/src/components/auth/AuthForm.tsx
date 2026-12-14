import React, { useEffect, useRef } from 'react';
import { Button, TextField, InlineMessage } from '../../design-system/components';
import { filterLocalizedDigits, normalizeLocalizedDigits, sanitizePhoneTyping } from '../../utils/chatMessages';
import { AuthMode, LandingStep } from '../../types/chat.types';
import Icon from '../Icon';
import { AuthBuddy, BuddyMood } from './AuthBuddy';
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
/** Only used to animate Danoa's eyes along the number; validation stays in App. */
const PHONE_DIGITS = 11;
const LOOKS_LIKE_MOBILE = /^09\d{9}$/;

const PHONE_STEP_SUBTITLE = 'اگر حساب نداشته باشید، همین‌جا ساخته می‌شود.';

const toPersianDigits = (value: number | string) => String(value).replace(/\d/g, (digit) => '۰۱۲۳۴۵۶۷۸۹'[Number(digit)]);

const STEP_NAMES = ['شماره', 'کد', 'اسم'];

/** Keeps a long name from pushing Danoa's speech bubble onto a third line. */
const shortName = (value: string) => (value.length > 14 ? `${value.slice(0, 13)}…` : value);

const ageWords = (value: string) =>
  Number(value) >= AGE_OPTIONS_MAX ? `${toPersianDigits(AGE_OPTIONS_MAX)} سال به بالا` : `${toPersianDigits(value)} ساله`;

function PageSteps({ current, total }: { current: number; total: number }) {
  return (
    <ol className="auth-steps" aria-label={`مرحله ${toPersianDigits(current)} از ${toPersianDigits(total)}`}>
      {STEP_NAMES.slice(0, total).map((label, index) => {
        const state = index + 1 < current ? 'is-done' : index + 1 === current ? 'is-current' : '';
        return (
          <li key={label} className={`auth-steps__item ${state}`} aria-current={index + 1 === current ? 'step' : undefined}>
            <span className="auth-steps__dot" aria-hidden="true">{index + 1 < current ? '✓' : toPersianDigits(index + 1)}</span>
            <span className="auth-steps__label">{label}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** A small clock face that empties while the resend button waits. */
function RetryRing({ seconds, total }: { seconds: number; total: number }) {
  const circumference = 2 * Math.PI * 9;
  const left = total > 0 ? Math.min(1, seconds / total) : 0;
  return (
    <svg className="auth-retry-ring" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false">
      <circle cx="12" cy="12" r="9" />
      <circle
        className="auth-retry-ring__left"
        cx="12"
        cy="12"
        r="9"
        strokeDasharray={circumference}
        strokeDashoffset={circumference * (1 - left)}
      />
    </svg>
  );
}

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

  // The resend ring needs the length of the current wait, which only the first tick tells us.
  const retryTotalRef = useRef(0);
  if (verificationRetrySeconds <= 0) retryTotalRef.current = 0;
  else if (verificationRetrySeconds > retryTotalRef.current) retryTotalRef.current = verificationRetrySeconds;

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
    return toPersianDigits(`${normalized.slice(0, 4)} *** ${normalized.slice(-4)}`);
  };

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

  const isEntry = includeLanding && landingStep === 'landing';
  const childName = name.trim();
  const childAge = normalizeLocalizedDigits(age);
  const phoneDigits = normalizeLocalizedDigits(phone).replace(/\D/g, '');
  const step = isEntry ? 1 : registrationStep;

  // What Danoa feels and says. Decorative only: every fact it mentions is also in the form itself.
  const buddy = ((): { mood: BuddyMood; line: string; lookX?: number; lookY?: number; plane?: 'depart' | 'arrive'; burstKey?: string } => {
    if (step === 1) {
      if (errors.phone) return { mood: 'worry', line: 'اِ! این شماره یه جوریه. یه نگاه دیگه بندازیم؟' };
      if (isCheckingPhone || isSendingVerification) return { mood: 'think', line: 'دارم کد رو برات می‌فرستم', lookX: -1, lookY: -1, plane: 'depart' };
      if (vianaRedirecting) return { mood: 'think', line: 'دارم می‌برمت پیش Viana', lookY: -1 };
      if (!phoneDigits) return { mood: 'idle', line: 'سلام! من دانوآم. شماره‌ات رو بنویس، یه کد برات می‌فرستم.' };
      const progress = Math.min(phoneDigits.length, PHONE_DIGITS) / PHONE_DIGITS;
      if (LOOKS_LIKE_MOBILE.test(phoneDigits)) {
        return verificationRetrySeconds > 0
          ? { mood: 'wait', line: `یه نفس عمیق... ${toPersianDigits(verificationRetrySeconds)} ثانیه دیگه.`, lookY: -1 }
          : { mood: 'happy', line: 'آفرین، کامل شد! حالا «دریافت کد تأیید» رو بزن.' };
      }
      const left = PHONE_DIGITS - phoneDigits.length;
      return {
        mood: 'look',
        line: left > 0 ? `دارم می‌خونم... ${toPersianDigits(left)} رقم دیگه.` : 'هوم، دارم می‌خونمش...',
        lookX: progress * 2 - 1,
        lookY: 1
      };
    }
    if (step === 2) {
      if (errors.code || verificationNoticeVariant === 'error') return { mood: 'worry', line: 'هوم... این یکی جور درنیومد. دوباره امتحان کنیم؟' };
      if (isVerifyingCode) return { mood: 'think', line: 'دارم کد رو نگاه می‌کنم', lookY: -1 };
      if (isSendingVerification) return { mood: 'think', line: 'یه کد تازه تو راهه', lookY: -1, plane: 'depart' };
      if (normalizedCode.length >= OTP_LENGTH) return { mood: 'happy', line: 'همه‌ش اومد!' };
      if (normalizedCode.length > 0) {
        return {
          mood: 'look',
          line: `${toPersianDigits(OTP_LENGTH - normalizedCode.length)} تای دیگه!`,
          lookX: (normalizedCode.length / OTP_LENGTH) * 2 - 1,
          lookY: 1
        };
      }
      return verificationRetrySeconds > 0
        ? { mood: 'wait', line: 'پیامکت تو راهه! چشمم به آسمونه...', lookX: 1, lookY: -1, plane: 'arrive' }
        : { mood: 'idle', line: 'پیامک نرسید؟ می‌تونم دوباره بفرستم.' };
    }
    if (errors.name || errors.age) return { mood: 'worry', line: 'یه چیزی جا افتاده. پایین نوشتمش.' };
    if (isCompletingProfile) return { mood: 'think', line: 'دارم دفترِ «چرا»ها رو آماده می‌کنم', lookY: -1 };
    if (childName && childAge) {
      return {
        mood: 'love',
        line: `سلام ${shortName(childName)}! ${ageWords(childAge)}؟ کلی «چرا» داریم با هم!`,
        burstKey: `${childAge}`
      };
    }
    if (childName) return { mood: 'happy', line: `سلام ${shortName(childName)}! خوشحالم می‌بینمت. چند سالته؟`, lookY: 1 };
    if (childAge) return { mood: 'look', line: `${ageWords(childAge)}! اسمش چیه؟`, lookY: 1 };
    return { mood: 'idle', line: 'اسم بچه‌تون چیه؟ می‌خوام بهش سلام کنم!' };
  })();

  const renderBuddy = () => <AuthBuddy {...buddy} />;

  const renderBack = (onClick: () => void) => (
    <button type="button" className="auth-back-btn" onClick={onClick}>
      <Icon name="chevron-right" size={18} aria-hidden="true" />
      <span>بازگشت</span>
    </button>
  );

  const codeRowState = errors.code
    ? ' is-error'
    : isVerifyingCode
      ? ' is-checking'
      : normalizedCode.length >= OTP_LENGTH
        ? ' is-complete'
        : '';

  return (
    <>
      {isEntry || registrationStep === 1 ? (
        <form
          className={`${authCardClass} auth-card--phone${isEntry ? ' auth-card--entry' : ''}`}
          onSubmit={onRegisterStepOne}
          data-clarity-mask="true"
          aria-busy={isCheckingPhone || isSendingVerification}
        >
          {renderBuddy()}
          {includeLanding && !isEntry ? <div className="auth-toprow">{renderBack(onBackToLanding)}</div> : null}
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
            className="start-btn auth-primary-action"
            disabled={isSendingVerification || isCheckingPhone || verificationRetrySeconds > 0}
          >
            {authActionText}
          </Button>
          {renderVianaAction()}

          {isEntry && hasSavedAccount ? (
            <p className="helper onboarding-help" role="note">
              در این مرورگر یک حساب ذخیره شده است؛ برای بازیابی گفتگوها همان شماره را وارد کن.
            </p>
          ) : null}
        </form>
      ) : registrationStep === 2 ? (
        <form className={`${authCardClass} auth-card--code`} onSubmit={onVerifyCode} data-clarity-mask="true" aria-busy={isVerifyingCode || isSendingVerification}>
          {renderBuddy()}
          <div className="auth-toprow">
            {renderBack(onBackToStep1)}
            <PageSteps current={2} total={totalAuthSteps} />
          </div>
          <h1>{authCopy.codeTitle}</h1>
          <p className="subtitle">{authCopy.codeSubtitle}</p>
          {verificationNotice ? <InlineMessage text={verificationNotice} variant={verificationNoticeVariant} /> : null}
          <p className="auth-sent-to">
            <span>ارسال به</span>
            <bdi dir="ltr">{maskPhone(phone)}</bdi>
            <button type="button" onClick={onBackToStep1}>ویرایش شماره</button>
          </p>

          <div className="auth-otp">
            <label htmlFor="auth-otp-code">کد تأیید</label>
            <div className={`auth-otp__row${codeRowState}`} dir="ltr">
              {Array.from({ length: OTP_LENGTH }, (_, index) => (
                <span
                  key={index}
                  aria-hidden="true"
                  style={{ '--i': index } as React.CSSProperties}
                  className={`auth-otp__box${index < normalizedCode.length ? ' is-filled' : ''}${index === Math.min(normalizedCode.length, OTP_LENGTH - 1) ? ' is-next' : ''}`}
                >
                  {index < normalizedCode.length ? toPersianDigits(normalizedCode[index]) : ''}
                </span>
              ))}
              <input
                id="auth-otp-code"
                ref={verificationCodeInputRef}
                value={verificationCode}
                onChange={(event) => onVerificationCodeChange(filterLocalizedDigits(event.target.value))}
                type="tel"
                inputMode="numeric"
                enterKeyHint="done"
                maxLength={6}
                autoComplete="one-time-code"
                aria-invalid={Boolean(errors.code)}
                aria-describedby="auth-otp-note"
              />
            </div>
            <p id="auth-otp-note" className={errors.code ? 'auth-otp__error' : 'auth-otp__help'} role={errors.code ? 'alert' : undefined}>
              {errors.code || `کد ${toPersianDigits(OTP_LENGTH)} رقمی؛ کامل که شد خودش بررسی می‌شود.`}
            </p>
          </div>

          <Button type="submit" className="start-btn" disabled={isVerifyingCode} loading={isVerifyingCode}>
            {authCopy.codeAction}
          </Button>

          <div className="auth-resend-row" aria-live="polite">
            <span>کد را دریافت نکردید؟</span>
            <span className="auth-resend-action">
              {verificationRetrySeconds > 0 ? <RetryRing seconds={verificationRetrySeconds} total={retryTotalRef.current} /> : null}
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
            </span>
          </div>
        </form>
      ) : (
        <form className={`${authCardClass} auth-card--profile`} onSubmit={onCompleteProfile} data-clarity-mask="true">
          {renderBuddy()}
          <div className="auth-toprow">
            {renderBack(onBackToStep2)}
            <PageSteps current={3} total={totalAuthSteps} />
          </div>
          <h1>ساخت حساب</h1>
          <p className="subtitle">آخرین قدم: دانوآ جواب‌ها را اندازه‌ی سن فرزندتان می‌گوید.</p>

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
                const selected = childAge === String(option);
                return (
                  <button
                    key={option}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    className={`auth-age-option${selected ? ' is-selected' : ''}`}
                    onClick={() => onAgeChange(String(option))}
                  >
                    <bdi dir="ltr">{option === AGE_OPTIONS_MAX ? `${toPersianDigits(option)}+` : toPersianDigits(option)}</bdi>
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
