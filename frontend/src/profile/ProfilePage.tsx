import { useEffect, useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import { Button } from '../design-system/components';
import Icon, { type IconName } from '../components/Icon';
import ProfileForm, { CARD_COLORS } from '../components/ProfileForm';
import { formatNoaShort } from '../noa/decimal';
import { listGalleryImages } from '../services/imageGeneration';
import { videoGenerationService } from '../video-generation/video-generation.service';
import { listStoryWorkspaces } from '../story-maker/storyMaker.api';
import type { UserProfile } from '../types';
import type { ColorModePreference } from '../theme/colorMode';
import type { TextSize } from '../theme/textSize';
import ProfileHub, { ProfilePanel } from './ProfileHub';
import './ProfilePage.css';

type Props = {
  profile: UserProfile & { id?: number | string; phone?: string };
  signedIn: boolean;
  profileFormName: string;
  profileFormAge: string;
  profileFormErrors: { name?: string; age?: string };
  onNameChange: (event: ChangeEvent<HTMLInputElement>) => void;
  onAgeChange: (event: ChangeEvent<HTMLInputElement>) => void;
  /** Validates and saves; on success the profile changes and `onSaved` is called. */
  onSave: () => void;
  onSaved?: () => void;
  onDeleteAll: () => void;
  onLogout: () => void;
  colorMode: ColorModePreference;
  onColorModeChange: (mode: ColorModePreference) => void;
  textSize: TextSize;
  onTextSizeChange: (size: TextSize) => void;
  walletBalance?: string | null;
  walletLoading?: boolean;
  onOpenWallet: () => void;
  onOpenStudio: () => void;
  onBack: () => void;
  conversationCount: number;
  /** Rendered by the app so lazy-loading and the notification center stay where they are. */
  personalization?: ReactNode;
  notifications?: ReactNode;
};

type Stat = { key: string; label: string; icon: IconName; value: string };
const fa = new Intl.NumberFormat('fa-IR');
const toLatinDigits = (value: string) => value.replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))).replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));

export default function ProfilePage(props: Props) {
  const { profile, profileFormName, profileFormAge, profileFormErrors } = props;
  const [made, setMade] = useState<{ images: string; videos: string; stories: string }>({ images: '…', videos: '…', stories: '…' });
  const pendingSaveRef = useRef(false);
  // The card colour is a small, device-only choice (the server has no field for it).
  const colorKey = `danoa:profile-card-color:${profile.id ?? 'guest'}`;
  const [cardColor, setCardColor] = useState<string>(() => {
    try { const saved = localStorage.getItem(colorKey); return saved && (CARD_COLORS as readonly string[]).includes(saved) ? saved : CARD_COLORS[0]; } catch { return CARD_COLORS[0]; }
  });
  const chooseCardColor = (color: string) => { setCardColor(color); try { localStorage.setItem(colorKey, color); } catch { /* optional */ } };

  // What the child has made, for the overview. Each count is optional ("—" when it fails).
  useEffect(() => {
    if (!props.signedIn) { setMade({ images: '—', videos: '—', stories: '—' }); return undefined; }
    let active = true;
    void Promise.allSettled([listGalleryImages(0), videoGenerationService.listVideoGenerations(), listStoryWorkspaces()]).then(([images, videos, stories]) => {
      if (!active) return;
      setMade({
        images: images.status === 'fulfilled' ? `${fa.format(images.value.items.filter((item) => item.status === 'COMPLETED').length)}${images.value.nextCursor !== null ? '+' : ''}` : '—',
        videos: videos.status === 'fulfilled' ? fa.format(videos.value.items.filter((item) => item.status === 'succeeded').length) : '—',
        stories: stories.status === 'fulfilled' ? fa.format(stories.value.length) : '—'
      });
    });
    return () => { active = false; };
  }, [props.signedIn]);

  // Saving validates in the app: a valid save replaces the profile, an invalid one only sets errors.
  useEffect(() => {
    if (!pendingSaveRef.current) return;
    pendingSaveRef.current = false;
    if (!profileFormErrors.name && !profileFormErrors.age) props.onSaved?.();
    // Runs after the save's state updates land.
  }, [profile, profileFormErrors]);

  const save = () => { pendingSaveRef.current = true; props.onSave(); };
  const formAge = Number(toLatinDigits(profileFormAge.trim()));
  const dirty = profileFormName.trim() !== String(profile.name || '').trim() || (profileFormAge.trim() !== '' && formAge !== Number(profile.age));

  const balanceLabel = props.walletLoading && !props.walletBalance ? '…' : props.walletBalance ? `${formatNoaShort(props.walletBalance)} نوآ` : undefined;
  const stats: Stat[] = [
    { key: 'chats', label: 'گفتگو', icon: 'chat-bubble', value: fa.format(props.conversationCount) },
    { key: 'images', label: 'تصویر', icon: 'studio-image', value: made.images },
    { key: 'videos', label: 'ویدیو', icon: 'studio-video', value: made.videos },
    { key: 'stories', label: 'داستان', icon: 'book', value: made.stories }
  ];

  return (
    <main className="profile-studio" dir="rtl">
      <div className="profile-studio__shell">
        <header className="profile-studio__topbar">
          <Button
            type="button"
            variant="ghost"
            className="profile-studio__back"
            onClick={props.onBack}
            aria-label="بازگشت به گفتگوها"
            title="بازگشت"
            startIcon={<Icon name="chevron-right" size={18} />}
          >
            <span className="profile-studio__back-label">بازگشت</span>
          </Button>
          <h1>پروفایل من</h1>
          <div className="profile-studio__topbar-end">{props.notifications}</div>
        </header>

        <ProfileHub name={profileFormName || profile.name} age={profile.age} phone={profile.phone} balanceLabel={balanceLabel} onOpenWallet={props.onOpenWallet} avatarColor={cardColor} heroHiddenOn={['account']}>
          <ProfilePanel id="overview" label="نمای کلی" order={0} icon={<Icon name="grid" size={18} />}>
            <div className="profile-studio__panel-body">
              <section aria-labelledby="profile-made-title">
                <h3 id="profile-made-title" className="profile-studio__section-title">تا حالا ساختی</h3>
                <ul className="profile-studio__stats">
                  {stats.map((stat) => <li key={stat.key} data-stat={stat.key} className={stat.value === '۰' || stat.value === '0' ? 'is-zero' : 'is-nonzero'}>
                    <span className="profile-studio__stat-icon" aria-hidden="true"><Icon name={stat.icon} size={20} /></span>
                    <strong><bdi dir="ltr">{stat.value}</bdi></strong>
                    <span>{stat.label}</span>
                  </li>)}
                </ul>
              </section>
              <section aria-labelledby="profile-shortcuts-title">
                <h3 id="profile-shortcuts-title" className="profile-studio__section-title">میان‌بر</h3>
                <div className="profile-studio__shortcuts">
                  <button type="button" className="profile-studio__shortcut profile-studio__shortcut--wallet" onClick={props.onOpenWallet}>
                    <span className="profile-studio__shortcut-icon" aria-hidden="true"><Icon name="wallet" size={22} /></span>
                    <span className="profile-studio__shortcut-copy"><strong>افزایش نوآ</strong><small>موجودی و خرید نوآ</small></span>
                    <Icon name="chevron-left" size={18} className="profile-studio__shortcut-arrow" aria-hidden="true" />
                  </button>
                  <button type="button" className="profile-studio__shortcut profile-studio__shortcut--studio" onClick={props.onOpenStudio}>
                    <span className="profile-studio__shortcut-icon" aria-hidden="true"><Icon name="sparkle" size={22} /></span>
                    <span className="profile-studio__shortcut-copy"><strong>استودیو</strong><small>تصویر، ویدیو و داستان بساز</small></span>
                    <Icon name="chevron-left" size={18} className="profile-studio__shortcut-arrow" aria-hidden="true" />
                  </button>
                </div>
              </section>
            </div>
          </ProfilePanel>

          <ProfilePanel id="account" label="حساب" order={1} icon={<Icon name="user" size={18} />}>
            <ProfileForm
              profile={profile}
              profileFormName={profileFormName}
              profileFormAge={profileFormAge}
              profileFormErrors={profileFormErrors}
              onNameChange={props.onNameChange}
              onAgeChange={props.onAgeChange}
              onSave={save}
              onDeleteAll={props.onDeleteAll}
              onLogout={props.onLogout}
              colorMode={props.colorMode}
              onColorModeChange={props.onColorModeChange}
              textSize={props.textSize}
              onTextSizeChange={props.onTextSizeChange}
              showAccountActions={false}
              dirty={dirty}
              cardColor={cardColor}
              onCardColorChange={chooseCardColor}
            />
          </ProfilePanel>

          {props.personalization ? (
            <ProfilePanel id="personalization" label="شخصی‌سازی" order={2} icon={<Icon name="sparkles" size={18} />}>
              {props.personalization}
            </ProfilePanel>
          ) : null}

          <ProfilePanel id="privacy" label="حریم خصوصی" order={3} icon={<Icon name="shield" size={18} />}>
            <div className="profile-studio__panel-body">
              {profile.id ? (
                <section className="profile-studio__action-card">
                  <span className="profile-studio__action-icon" aria-hidden="true"><Icon name="login" size={20} /></span>
                  <div className="profile-studio__action-copy"><strong>خروج از حساب</strong><p>روی این دستگاه از حسابت خارج می‌شی.</p></div>
                  <button type="button" className="profile-studio__btn profile-studio__btn--secondary" onClick={props.onLogout}>خروج از حساب کاربری</button>
                </section>
              ) : null}
              <section className="profile-studio__action-card is-danger">
                <span className="profile-studio__action-icon" aria-hidden="true"><Icon name="delete" size={20} /></span>
                <div className="profile-studio__action-copy"><strong>پاک کردن همه‌ی گفتگوها</strong><p>همه‌ی گفتگوهات برای همیشه پاک می‌شن و برنمی‌گردن. قبلش یه بار ازت می‌پرسیم.</p></div>
                <button type="button" className="profile-studio__btn profile-studio__btn--danger" onClick={props.onDeleteAll}>پاک کردن تاریخچه گفتگوها</button>
              </section>
            </div>
          </ProfilePanel>
        </ProfileHub>
      </div>
    </main>
  );
}
