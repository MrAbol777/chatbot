import { useId, useState, type ChangeEvent, type CSSProperties } from 'react';
import { Button } from '../design-system/components';
import Icon from './Icon';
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
  onNameChange: (event: ChangeEvent<HTMLInputElement>) => void;
  onAgeChange: (event: ChangeEvent<HTMLInputElement>) => void;
  onSave: () => void;
  onDeleteAll: () => void;
  onLogout: () => void;
  showAccountActions?: boolean;
  /** Whether the name or age differ from the saved profile; the save button waits for a change. */
  dirty?: boolean;
  /** The colour of the child's card; the picker shows only with a change handler. */
  cardColor?: string;
  onCardColorChange?: (color: string) => void;
};

export const CARD_COLORS = ['#7c5cd6', '#1d9e75', '#d85a30', '#d4537e', '#378add', '#c08a00'] as const;
const COLOR_MODES = [['system', 'مطابق دستگاه'], ['light', 'روشن'], ['dark', 'تیره']] as const;
const SAMPLE_SIZE: Record<TextSize, string> = { small: '.875rem', normal: '1rem', large: '1.1875rem' };
const AGE_MIN = 3;
const AGE_MAX = 99;
const fa = new Intl.NumberFormat('fa-IR');
const toLatin = (value: string) => value.replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))).replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));

/** Small pictures of the three appearance choices. */
function ModePicture({ mode }: { mode: ColorModePreference }) {
  if (mode === 'light') return <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>;
  if (mode === 'dark') return <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" /></svg>;
  return <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M8 20h8m-4-4v4" /></svg>;
}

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
  showAccountActions = true,
  dirty = true,
  cardColor = CARD_COLORS[0],
  onCardColorChange
}: ProfileFormProps) {
  const [copiedId, setCopiedId] = useState(false);
  const appearanceName = useId();
  const userId = String(profile.id ?? '');
  const shownName = profileFormName.trim() || profile.name || '';
  const ageNumber = Number(toLatin(profileFormAge.trim()));
  const ageValid = Number.isFinite(ageNumber) && ageNumber > 0;
  // The age buttons reuse the field's change handler with the new value.
  const stepAge = (delta: number) => {
    const next = Math.max(AGE_MIN, Math.min(AGE_MAX, (ageValid ? ageNumber : AGE_MIN) + delta));
    onAgeChange({ target: { value: String(next) } } as ChangeEvent<HTMLInputElement>);
  };

  const handleCopyId = async () => {
    if (!userId) return;
    try {
      await navigator.clipboard.writeText(userId);
      setCopiedId(true);
      setTimeout(() => setCopiedId(false), 2000);
    } catch {
      // Clipboard can be blocked; the id stays visible to copy by hand.
    }
  };

  return (
    <div className="profile-account" data-clarity-mask="true">
      <div className="profile-card" style={{ '--card-color': cardColor } as CSSProperties} aria-label="کارت من" role="group">
        <span className="profile-card__avatar" aria-hidden="true">{shownName.charAt(0) || 'ک'}</span>
        <div className="profile-card__identity">
          <label className="profile-card__name">
            <span className="visually-hidden">نام و نام خانوادگی</span>
            <input type="text" autoComplete="name" value={profileFormName} onChange={onNameChange} placeholder="اسمت رو بنویس" aria-invalid={Boolean(profileFormErrors.name)} aria-describedby={profileFormErrors.name ? `${appearanceName}-name-error` : undefined} />
            <Icon name="edit" size={16} className="profile-card__pen" aria-hidden="true" />
          </label>
          <div className="profile-card__age">
            <button type="button" onClick={() => stepAge(-1)} aria-label="یک سال کمتر"><Icon name="minus" size={16} aria-hidden="true" /></button>
            <label>
              <span className="visually-hidden">سن (سال)</span>
              <input type="text" inputMode="numeric" pattern="[0-9۰-۹٠-٩]*" value={profileFormAge} onChange={(event) => onAgeChange(event)} placeholder="۱۲" aria-invalid={Boolean(profileFormErrors.age)} aria-describedby={profileFormErrors.age ? `${appearanceName}-age-error` : undefined} />
            </label>
            <span aria-hidden="true">ساله</span>
            <button type="button" onClick={() => stepAge(1)} aria-label="یک سال بیشتر"><Icon name="plus" size={16} aria-hidden="true" /></button>
          </div>
        </div>
        <p className="profile-card__hello" style={{ fontSize: SAMPLE_SIZE[textSize] }}>سلام{shownName ? <> <bdi>{shownName.split(/\s+/)[0]}</bdi></> : null}! من دانوآ هستم.</p>
        {onCardColorChange ? (
          <div className="profile-card__colors" role="radiogroup" aria-label="رنگ کارت">
            {CARD_COLORS.map((color, index) => (
              <button key={color} type="button" role="radio" aria-checked={cardColor === color} aria-label={`رنگ ${fa.format(index + 1)}`} style={{ background: color }} onClick={() => onCardColorChange(color)} />
            ))}
          </div>
        ) : null}
      </div>
      {profileFormErrors.name ? <p id={`${appearanceName}-name-error`} className="profile-account__error" role="alert">{profileFormErrors.name}</p> : null}
      {profileFormErrors.age ? <p id={`${appearanceName}-age-error`} className="profile-account__error" role="alert">{profileFormErrors.age}</p> : null}

      <section className="profile-account__section" aria-labelledby={`${appearanceName}-info`}>
        <h3 id={`${appearanceName}-info`} className="visually-hidden">اطلاعات تو</h3>
        <div className="profile-account__locked">
          <span className="profile-account__locked-icon" aria-hidden="true"><Icon name="shield" size={18} /></span>
          <div>
            <small>شماره همراه</small>
            <strong><bdi dir="ltr">{profile.phone || '—'}</bdi></strong>
          </div>
          <span className="profile-account__locked-note">با همین شماره وارد می‌شی و عوض نمی‌شه.</span>
        </div>
      </section>

      {onColorModeChange || onTextSizeChange ? (
        <section className="profile-account__section" aria-labelledby={`${appearanceName}-look`}>
          <h3 id={`${appearanceName}-look`}>ظاهر</h3>
          {onColorModeChange ? (
            <fieldset className="profile-account__choice">
              <legend>ظاهر برنامه</legend>
              <div className="profile-account__tiles">
                {COLOR_MODES.map(([mode, label]) => (
                  <label key={mode} className={`profile-account__tile profile-account__tile--${mode}${colorMode === mode ? ' is-selected' : ''}`}>
                    <input className="visually-hidden" type="radio" name={appearanceName} value={mode} checked={colorMode === mode} onChange={() => onColorModeChange(mode)} />
                    <span className="profile-account__tile-picture" aria-hidden="true"><ModePicture mode={mode} /></span>
                    <span>{label}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          ) : null}
          {onTextSizeChange ? (
            <fieldset className="profile-account__choice">
              <legend>اندازه نوشته‌ها در گفتگو</legend>
              <div className="profile-account__tiles">
                {TEXT_SIZE_OPTIONS.map(([size, label]) => (
                  <label key={size} className={`profile-account__tile${textSize === size ? ' is-selected' : ''}`}>
                    <input className="visually-hidden" type="radio" name={`${appearanceName}-text-size`} value={size} checked={textSize === size} onChange={() => onTextSizeChange(size)} />
                    <span className="profile-account__tile-picture profile-account__tile-letter" aria-hidden="true" style={{ fontSize: size === 'small' ? '.9375rem' : size === 'large' ? '1.5rem' : '1.1875rem' }}>آ</span>
                    <span>{label}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          ) : null}
        </section>
      ) : null}

      {userId ? (
        <details className="profile-account__id">
          <summary>شناسه‌ی حساب (برای پشتیبانی)</summary>
          <div className="profile-account__id-row">
            <code>{userId}</code>
            <button type="button" onClick={handleCopyId} title="کپی شناسه کاربری" aria-label="کپی شناسه کاربری">
              <Icon name={copiedId ? 'check' : 'copy'} size={16} aria-hidden="true" />
              <span>{copiedId ? 'کپی شد' : 'کپی'}</span>
            </button>
          </div>
        </details>
      ) : null}

      <div className="profile-account__savebar">
        <span className="profile-account__savebar-hint">{dirty ? 'تغییرهات هنوز ذخیره نشده.' : 'همه‌چیز ذخیره شده.'}</span>
        <Button type="button" className="profile-account__save" onClick={onSave} disabled={!dirty}>
          <Icon name="check" size={18} aria-hidden="true" />
          <span>ذخیره تغییرات</span>
        </Button>
      </div>

      {showAccountActions ? (
        <div className="profile-account__danger">
          <Button type="button" variant="danger" size="sm" onClick={onDeleteAll}>حذف همه گفتگوها</Button>
          <Button type="button" variant="danger" size="sm" onClick={onLogout}>خروج از حساب</Button>
        </div>
      ) : null}
    </div>
  );
}

export default ProfileForm;
