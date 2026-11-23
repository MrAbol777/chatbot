import { useId, useState } from 'react';
import { Button, TextField } from '../design-system/components';
import type { UserProfile } from '../types';
import type { ColorModePreference } from '../theme/colorMode';
import { TEXT_SIZE_OPTIONS, type TextSize } from '../theme/textSize';

type ProfileFormProps = {
  profile: UserProfile & { id?: number | string; phone?: string };
  profileFormName: string;
  profileFormAge: string;
  profileFormErrors: { name?: string; age?: string };
  /** The appearance switch is shown only when a caller supplies a change handler. */
  colorMode?: ColorModePreference;
  onColorModeChange?: (mode: ColorModePreference) => void;
  textSize?: TextSize;
  onTextSizeChange?: (size: TextSize) => void;
  onNameChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
  onAgeChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
  onSave: () => void;
  onDeleteAll: () => void;
  onLogout: () => void;
  showAccountActions?: boolean;
};

function ProfileForm({
  profile,
  profileFormName,
  profileFormAge,
  profileFormErrors,
  colorMode = 'system',
  onColorModeChange,
  textSize = 'normal',
  onTextSizeChange,
  onNameChange,
  onAgeChange,
  onSave,
  onDeleteAll,
  onLogout,
  showAccountActions = true
}: ProfileFormProps) {
  const [copiedId, setCopiedId] = useState(false);
  const appearanceName = useId();
  const initials = String(profileFormName || profile.name || 'ک').trim().charAt(0) || 'ک';
  const userId = String(profile.id ?? '');

  const handleCopyId = async () => {
    if (!userId) return;
    try {
      await navigator.clipboard.writeText(userId);
      setCopiedId(true);
      setTimeout(() => setCopiedId(false), 2000);
    } catch {
      // Fallback
    }
  };

  return (
    <div className="profile-form" data-clarity-mask="true">
      <div className="profile-form-heading">
        <div className="profile-form-avatar" aria-hidden="true">
          <span className="profile-form-avatar-ring" />
          {initials}
        </div>
        <div>
          <h2>اطلاعات حساب کاربری</h2>
          <p>مشخصات فردی خود را مدیریت و به‌روزرسانی کنید.</p>
        </div>
      </div>

      <div className="profile-form-fields">
        <TextField
          label="نام و نام خانوادگی"
          type="text"
          autoComplete="name"
          placeholder="نام خود را وارد کنید"
          value={profileFormName}
          onChange={onNameChange}
          errorText={profileFormErrors.name}
        />
        <TextField
          label="سن (سال)"
          type="text"
          inputMode="numeric"
          pattern="[0-9۰-۹٠-٩]*"
          placeholder="مثلاً ۱۲"
          value={profileFormAge}
          onChange={(event) => onAgeChange(event)}
          errorText={profileFormErrors.age}
        />
        <TextField
          label="شماره همراه"
          type="tel"
          autoComplete="tel"
          value={profile.phone || '-'}
          readOnly
          helperText="شماره همراه حساب در زمان ورود ثبت شده است."
        />
      </div>

      {onColorModeChange ? (
        <fieldset className="profile-form-appearance">
          <legend className="profile-form-appearance__label">ظاهر برنامه</legend>
          <div className="profile-form-appearance__options">
            {([['system', 'مطابق دستگاه'], ['light', 'روشن'], ['dark', 'تیره']] as const).map(([mode, label]) => (
              <label
                key={mode}
                className={`profile-form-appearance__option${colorMode === mode ? ' is-selected' : ''}`}
              >
                <input
                  className="visually-hidden"
                  type="radio"
                  name={appearanceName}
                  value={mode}
                  checked={colorMode === mode}
                  onChange={() => onColorModeChange(mode)}
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}

      {onTextSizeChange ? (
        <fieldset className="profile-form-appearance">
          <legend className="profile-form-appearance__label">اندازه نوشته‌ها در گفتگو</legend>
          <div className="profile-form-appearance__options">
            {TEXT_SIZE_OPTIONS.map(([size, label]) => (
              <label
                key={size}
                className={`profile-form-appearance__option${textSize === size ? ' is-selected' : ''}`}
              >
                <input
                  className="visually-hidden"
                  type="radio"
                  name={`${appearanceName}-text-size`}
                  value={size}
                  checked={textSize === size}
                  onChange={() => onTextSizeChange(size)}
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}

      {userId ? (
        <div className="profile-form-id">
          <div className="profile-form-id__info">
            <span>شناسه کاربری:</span>
            <code>{userId}</code>
          </div>
          <button
            type="button"
            className="profile-form-id__copy-btn"
            onClick={handleCopyId}
            title="کپی شناسه کاربری"
            aria-label="کپی شناسه کاربری"
          >
            {copiedId ? (
              <>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="16" height="16" aria-hidden="true">
                  <path d="M20 6 9 17l-5-5" />
                </svg>
                <span>کپی شد</span>
              </>
            ) : (
              <>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="16" height="16" aria-hidden="true">
                  <rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
                  <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
                </svg>
                <span>کپی</span>
              </>
            )}
          </button>
        </div>
      ) : null}

      <div className="profile-form-actions">
        <Button type="button" className="profile-form-save" onClick={onSave}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="18" height="18" aria-hidden="true">
            <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" />
            <polyline points="17 21 17 13 7 13 7 21" />
            <polyline points="7 3 7 8 15 8" />
          </svg>
          <span>ذخیره تغییرات</span>
        </Button>
      </div>

      {showAccountActions ? (
        <>
          <div className="profile-form-divider" />
          <div className="profile-form-danger">
            <Button type="button" variant="danger" size="sm" onClick={onDeleteAll}>
              حذف همه گفتگوها
            </Button>
            <Button type="button" variant="danger" size="sm" onClick={onLogout}>
              خروج از حساب
            </Button>
          </div>
        </>
      ) : null}
    </div>
  );
}

export default ProfileForm;
