import { ChangeEvent, FormEvent, lazy, startTransition, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import './styles.css';
import './ChatExperience.css';
import './PageExperience.css';
import './theme/colorMode.css';
import './theme/chatTheme.css';
import './ChatShell.css';
import './components/chat/ChatSidebar.css';
import './components/chat/ChatScrollControls.css';
import './ChatWorkspace.css';
import { randomUuid } from './utils/randomId';
import { ChatMessage, Conversation, UserProfile, ImageStudioHandoff } from './types';
import { stageImageStudioDraft, clearImageStudioHandoff } from './services/imageStudioHandoff';
import { PUBLIC_ASSETS } from './config/publicAssets';
import { getImageGenerationStatusForConversation } from './services/imageGeneration';
import { Button, Dialog, useNotification } from './design-system/components';
import Icon from './components/Icon';
import InsufficientBalanceDialog from './components/InsufficientBalanceDialog';
import ProfileForm from './components/ProfileForm';
import ProfilePage from './profile/ProfilePage';
import StarterIdeasDialog from './components/chat/StarterIdeasDialog';
import { getColorModePreference, persistColorMode, subscribeColorMode } from './theme/colorMode';
import { getTextSize, persistTextSize, subscribeTextSize } from './theme/textSize';
import './theme/textSize.css';
import NoaPage from './noa/NoaPage';
import { fetchPendingNoaNotifications } from './noa/noa.service';
import { useNoaWallet } from './noa/useNoaWallet';
import { useWebSearch } from './services/useWebSearch';
import type { WebSearchLevel } from './services/webSearch';
import { findAsk } from './utils/danoaAsk';
import type { InsufficientBalanceDetails } from './noa/insufficientBalance';
import {
  authNoticeMessage,
  clearSessionCsrfToken,
  loadDanoaSession,
  loadVianaConfig,
  setSessionCsrfToken,
  type AuthNotice,
  type DanoaSessionResponse
} from './auth/danoaSession';
import type {
  RecordingAction,
  LandingStep,
  AppView,
  AuthMode,
  AuthFamilyPayload,
  VerifyCodeResult,
  PhoneStatusResult,
  ApiError,
  ChatRequestError,
  ChatStreamPayload,
  AttachmentStatus,
  ImageAttachment,
  DocumentAttachment,
  ImagePreviewState
} from './types/chat.types';
import {
  wait,
  safeFetch,
  createDefaultPersonality,
  normalizePersonality,
  updatePersonalityFromMessage,
  postChatStream,
  postChatFeedback,
  fetchChatFollowups
} from './services/chatStream';
import { buildImageDownloadName } from './components/chat/MessageImage';
import {
  archiveUnownedProfile,
  cachedProfileBelongsTo,
  loadProfile,
  loadScopedPersonality,
  PROFILE_KEY,
  resolveAuthenticatedProfile,
  saveScopedPersonality,
  type AppProfile
} from './appSession';
import {
  activeConversationKeyFor,
  conversationsKeyFor,
  draftKeyFor,
  getActiveStorageUser,
  setActiveStorageUser,
  storedProfileUserId
} from './accountScope';
import {
  authHeadersFor,
  captureAuthSnapshot,
  isAuthSnapshotCurrent,
  isStaleAccountError,
  resumeAccountActivity,
  StaleAccountError,
  suspendAccountActivity,
  tokenSubject,
  writeProfileIfSameAccount,
  type AuthSnapshot
} from './authTransition';
import { ChatSidebar } from './components/chat/ChatSidebar';
import { ChatMessageItem, ChatReplyIdentity } from './components/chat/ChatMessageItem';
import { ChatWaiting } from './components/chat/ChatWaiting';
import { AskPanel } from './components/chat/AskPanel';
import { useChatScrollAnchor } from './components/chat/useChatScrollAnchor';
import { ChatInputBar } from './components/chat/ChatInputBar';
import { ChatWelcome } from './components/chat/ChatWelcome';
import { saveCharacterScenarioHandoff } from './character-maker/characterScenarioHandoff';
import BroadcastMessageLayer from './components/BroadcastMessageLayer';
import { AuthForm } from './components/auth/AuthForm';
import { AuthAside } from './components/auth/AuthAside';
import NotFound from './NotFound';
import RouteLoader from './components/RouteLoader';
import { PrepareImageError, prepareImageForUpload } from './utils/prepareImageForUpload';
import { uploadChatImage } from './services/chatImageUpload';
import { deleteChatDocument, deleteChatDocuments, uploadChatDocument } from './services/chatDocumentUpload';
import { matchesPersianQuery } from './utils/persianSearch';
import {
  THEME_KEY,
  SIDEBAR_COLLAPSED_KEY,
  DEFAULT_TITLE,
  CONVERSATION_UUID_PATTERN,
  getInitialSidebarState,
  isDesktopChatLayout,
  parseApiError,
  buildRequestErrorMessage,
  createApiError,
  normalizeLocalizedDigits,
  normalizePhoneInput,
  parseAgeInput,
  filterLocalizedDigits,
  formatConversationDate,
  getConversationPreview,
  getMessageTaskId,
  dedupeChatMessages,
  normalizeConversationFromServer,
  generateMessageId,
  generateUniqueId,
  getDefaultThemeByAge
} from './utils/chatMessages';

const ImageStudio = lazy(() => import('./ImageStudio'));
const StudioPage = lazy(() => import('./studio/StudioPage'));
const AnimationMakerPage = lazy(() => import('./animation-maker/AnimationMakerPage'));
const StoryMakerPage = lazy(() => import('./story-maker/StoryMakerPage'));
const CharacterMakerPage = lazy(() => import('./character-maker/CharacterMakerPage'));
const StoryboardMakerPage = lazy(() => import('./storyboard-maker/StoryboardMakerPage'));
const VideoGenerationPage = lazy(() => import('./video-generation/VideoGenerationPage'));
const DirectSceneVideoPage = lazy(() => import('./direct-scene-video/DirectSceneVideoPage'));
const SupportCenter = lazy(() => import('./support/SupportCenter'));
const PersonalizationSettings = lazy(() => import('./personalization/PersonalizationSettings'));

const StudioRouteFallback = () => <RouteLoader label="در حال آماده‌سازی استودیو…" />;

const PROFILES_KEY = 'chat_profiles';
const IMAGE_PROMPT_EXAMPLES = [
  'یک ربات مهربان در حال کمک به کودک برای حل تمرین، سبک کارتونی نرم',
  'یک شهر آینده‌نگر رنگی در غروب، پرجزئیات و شاد',
  'پوستر کودکانه درباره مراقبت از زمین، رنگ‌های روشن و فضای امیدبخش'
];
const IMAGE_PROMPT_MAX_LENGTH = 700;
const joinSpeechText = (head: string, tail: string) => {
  const left = head.trim();
  const right = tail.trim();
  return left && right ? `${left} ${right}` : left || right;
};
const BOT_AVATAR_FALLBACK_URL = PUBLIC_ASSETS.danoaMark;
const LAST_STUDIO_CHAT_PATH_KEY = 'danoa:studio-return-chat-path';
// Drafts belong to the verified account: with nobody verified the key is '' and nothing is read or written.
const getChatDraftKey = (conversationId: string) => draftKeyFor(getActiveStorageUser(), conversationId);

// The account's local conversation cache and active-conversation pointer (never the unowned legacy keys).
const removeLocalConversationCache = () => {
  const userId = getActiveStorageUser();
  if (!userId) return;
  localStorage.removeItem(conversationsKeyFor(userId));
  localStorage.removeItem(activeConversationKeyFor(userId));
};
const removeLocalActiveConversation = () => {
  const userId = getActiveStorageUser();
  if (userId) localStorage.removeItem(activeConversationKeyFor(userId));
};
const writeLocalActiveConversation = (conversationId: string) => {
  const userId = getActiveStorageUser();
  if (userId && conversationId) localStorage.setItem(activeConversationKeyFor(userId), conversationId);
};

const readSessionValue = (key: string) => {
  if (!key) return '';
  try {
    return sessionStorage.getItem(key) || '';
  } catch {
    return '';
  }
};

const writeSessionValue = (key: string, value: string) => {
  if (!key) return;
  try {
    if (value) sessionStorage.setItem(key, value);
    else sessionStorage.removeItem(key);
  } catch {
    // Session storage is an optional convenience; the chat must work without it.
  }
};

// Logged-out visitors of /support are sent to the landing page; remember where to return after login (10 min).
const POST_LOGIN_PATH_KEY = 'danoa:post-login-path';
const isSafePostLoginPath = (path: string) => path === '/support';
const rememberPostLoginPath = (path: string) => {
  if (isSafePostLoginPath(path) && path.startsWith('/') && !path.startsWith('//')) writeSessionValue(POST_LOGIN_PATH_KEY, JSON.stringify({ path, at: Date.now() }));
};
const takePostLoginPath = () => {
  const raw = readSessionValue(POST_LOGIN_PATH_KEY);
  writeSessionValue(POST_LOGIN_PATH_KEY, '');
  try {
    const value = JSON.parse(raw) as { path?: unknown; at?: unknown };
    return typeof value.path === 'string' && isSafePostLoginPath(value.path) && typeof value.at === 'number' && Date.now() - value.at < 600000 ? value.path : '';
  } catch {
    return '';
  }
};

const removeLegacyLocalDevelopmentCredentials = () => {
  if (!import.meta.env.DEV) return;
  try {
    const rawProfile = localStorage.getItem(PROFILE_KEY);
    if (!rawProfile) return;
    const savedProfile = JSON.parse(rawProfile) as Partial<AppProfile>;
    if (savedProfile.phone !== '09000000001') return;
    localStorage.removeItem(PROFILE_KEY);
    localStorage.removeItem('chat_auth_token');
  } catch {
    // Invalid persisted auth data is handled by the normal session bootstrap.
  }
};

const isKnownAppPath = (pathname: string) => (
  pathname === '/' ||
  pathname === '/chat' ||
  /^\/c\/[^/]+$/.test(pathname) ||
  pathname === '/studio' ||
  pathname === '/studio/animation' ||
  pathname === '/studio/story' ||
  /^\/studio\/story\/[^/]+$/.test(pathname) ||
  pathname === '/studio/characters' ||
  pathname === '/studio/storyboard' ||
  pathname === '/studio/image' ||
  pathname === '/studio/video' ||
  pathname === '/studio/direct-video' ||
  pathname === '/images' ||
  pathname === '/generate' ||
  pathname === '/photos' ||
  pathname === '/profile' ||
  pathname === '/settings' ||
  pathname === '/noa' ||
  pathname === '/support'
);

const getAppViewFromPath = (pathname: string): AppView => {
  if (pathname === '/' || pathname === '/chat' || /^\/c\/[^/]+$/.test(pathname)) return 'chat';
  if (pathname === '/studio') return 'studio';
  if (pathname === '/studio/animation') return 'animation';
  if (pathname === '/studio/story' || /^\/studio\/story\/[^/]+$/.test(pathname)) return 'story';
  if (pathname === '/studio/characters') return 'characters';
  if (pathname === '/studio/storyboard') return 'storyboard';
  if (pathname === '/studio/image' || pathname === '/images' || pathname === '/generate' || pathname === '/photos') return 'images';
  if (pathname === '/studio/video') return 'video';
  if (pathname === '/studio/direct-video') return 'direct-video';
  if (pathname === '/profile' || pathname === '/settings') return 'profile';
  if (pathname === '/noa') return 'noa';
  if (pathname === '/support') return 'support';
  return 'chat';
};
const getConversationIdFromPath = (pathname: string) => {
  const match = pathname.match(/^\/c\/([^/]+)$/);
  return match ? decodeURIComponent(match[1]) : '';
};
const PERSIAN_PHONE_REGEX = /^09[0-9]{9}$/;

const createSmoothStreamAnimator = (onChange: (text: string) => void) => {
  let rendered = '';
  let pending = '';
  let timer: number | null = null;
  let finishing = false;
  let resolveFinish: (() => void) | null = null;
  const tick = () => {
    if (!pending) {
      if (finishing && resolveFinish) {
        const resolve = resolveFinish;
        resolveFinish = null;
        resolve();
      }
      if (!finishing && timer !== null) {
        window.clearInterval(timer);
        timer = null;
      }
      return;
    }
    // Once the reply is complete, whatever is left appears within about half a second.
    const amount = Math.min(pending.length, finishing ? Math.max(24, Math.ceil(pending.length / 8)) : Math.max(1, Math.ceil(pending.length / 10)));
    rendered += pending.slice(0, amount);
    pending = pending.slice(amount);
    onChange(rendered);
  };
  const ensureTimer = () => {
    if (timer === null) timer = window.setInterval(tick, 24);
  };
  return {
    push: (text: string) => {
      pending += text;
      ensureTimer();
    },
    finish: () => {
      finishing = true;
      ensureTimer();
      return new Promise<void>((resolve) => {
        resolveFinish = () => {
          if (timer !== null) window.clearInterval(timer);
          timer = null;
          resolve();
        };
        tick();
      });
    },
    cancel: () => {
      if (timer !== null) window.clearInterval(timer);
      timer = null;
      pending = '';
      return rendered;
    }
  };
};

const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_ATTACHMENT_COUNT = 5;
const PUBLIC_SETTINGS_DEFAULTS = {
  'upload.image.max_size_mb': 5,
  'upload.image.max_files': 5,
  'upload.image.allowed_types': ['image/jpeg', 'image/png', 'image/webp'],
  'auth.validation.age_min': 8,
  'auth.validation.age_max': 18
};
type PublicSettings = typeof PUBLIC_SETTINGS_DEFAULTS & Record<string, any>;

type VerificationDeliveryResult = { deliveryStatus?: 'sent' | 'uncertain'; recommendedMode?: AuthMode };

const sendVerificationCode = async (phone: string, mode: AuthMode): Promise<VerificationDeliveryResult> => {
  const response = await safeFetch('/api/send-verification-code', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ phone, mode })
  });

  if (!response.ok) {
    const payload = await parseApiError(response);
    const fallback =
      response.status === 429
        ? 'درخواست‌های زیادی ثبت شده است. کمی صبر کن و دوباره تلاش کن.'
        : response.status >= 500
          ? 'سرویس پیامک موقتاً در دسترس نیست. کمی بعد دوباره تلاش کن.'
          : 'ارسال کد تایید انجام نشد.';
    throw createApiError(
      payload.error?.trim() || payload.message?.trim() || fallback,
      payload.redirectTo ?? null,
      response.status,
      payload.retryAfterSeconds ?? payload.retryAfter
    );
  }

  const payload = await response.json().catch(() => ({}));
  return {
    deliveryStatus: payload?.deliveryStatus === 'uncertain' ? 'uncertain' : 'sent',
    recommendedMode: payload?.recommendedMode === 'login' || payload?.recommendedMode === 'signup' ? payload.recommendedMode : undefined
  };
};
const getStoryWorkspaceIdFromPath = (pathname: string) => {
  const match = pathname.match(/^\/studio\/story\/([^/]+)$/);
  return match ? decodeURIComponent(match[1]) : '';
};

const verifyCode = async (phone: string, code: string, mode: AuthMode): Promise<VerifyCodeResult> => {
  const normalizedCode = String(code || '')
    .trim()
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 1776))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 1632));

  const response = await safeFetch('/api/verify-code', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ phone, code: normalizedCode, mode })
  });

  if (!response.ok) {
    const payload = await parseApiError(response);
    const fallback = await buildRequestErrorMessage(response);
    throw createApiError(payload.error?.trim() || fallback || 'تایید کد انجام نشد.', payload.redirectTo ?? null);
  }

  return (await response.json()) as VerifyCodeResult;
};

const checkPhoneStatus = async (phone: string, mode: AuthMode): Promise<PhoneStatusResult> => {
  const response = await safeFetch('/api/auth/phone-status', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ phone, mode })
  });

  if (!response.ok) {
    const payload = await parseApiError(response);
    const fallback = await buildRequestErrorMessage(response);
    throw createApiError(payload.error?.trim() || fallback || 'بررسی شماره انجام نشد.', payload.redirectTo ?? null);
  }

  return (await response.json()) as PhoneStatusResult;
};

const registerProfile = async (profile: {
  name: string;
  age: number | string;
  phone: string;
  id?: number | string;
  mode: AuthMode;
  signupToken?: string;
}): Promise<{ userId: string; profile: { name: string; age: number; phone: string }; token?: string } & AuthFamilyPayload> => {
  const response = await safeFetch('/api/register-profile', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(profile)
  });

  if (!response.ok) {
    const payload = await parseApiError(response);
    const fallback = await buildRequestErrorMessage(response);
    throw createApiError(payload.error?.trim() || fallback || 'ثبت پروفایل انجام نشد.', payload.redirectTo ?? null);
  }

  return (await response.json()) as { userId: string; profile: { name: string; age: number; phone: string }; token?: string } & AuthFamilyPayload;
};

// Account-scoped requests are built from ONE auth snapshot (account + token read together) and name the account
// they were built for; the server refuses a request whose intended account is not the authenticated one.
const loadRemoteConversations = async (profile: UserProfile & { id?: string | number }, snapshot: AuthSnapshot) => {
  const response = await safeFetch('/api/conversations/load', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeadersFor(snapshot) },
    credentials: 'include',
    body: JSON.stringify({ profile, expectedAccountId: snapshot.userId })
  });
  if (!response.ok) {
    throw new Error('بارگذاری گفتگوها انجام نشد.');
  }
  return (await response.json()) as {
    success: boolean;
    userId: string;
    items: Array<{
      conversation_id: string;
      title?: string | null;
      pinned?: boolean;
      created_at?: string;
      updated_at?: string;
      messages?: ChatMessage[];
    }>;
  };
};

const syncRemoteConversations = async (
  profile: UserProfile & { id?: string | number },
  conversations: Conversation[],
  snapshot: AuthSnapshot
) => {
  try {
    // The conversations belong to snapshot.userId. The credentials come from the same snapshot, nothing is
    // re-read from storage, and the request is refused if the account changed in the meantime.
    if (!isAuthSnapshotCurrent(snapshot)) return;
    const response = await safeFetch('/api/conversations/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeadersFor(snapshot) },
      credentials: 'include',
      body: JSON.stringify({ profile, items: conversations, expectedAccountId: snapshot.userId })
    });
    if (!response.ok) {
      console.warn('[conversations] Sync failed:', response.status);
    }
  } catch (error) {
    console.error('[conversations] Sync error:', error);
  }
};

const updateRemoteConversationTitle = async (conversationId: string, title: string) => {
  const response = await safeFetch(`/api/conversations/${encodeURIComponent(conversationId)}/title`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      ...(localStorage.getItem('chat_auth_token') ? { Authorization: `Bearer ${localStorage.getItem('chat_auth_token')}` } : {})
    },
    credentials: 'include',
    body: JSON.stringify({ title })
  });
  if (!response.ok) {
    const payload = await parseApiError(response);
    throw new Error(payload.error === 'TITLE_REQUIRED' ? 'عنوان نمی‌تواند خالی باشد.' : payload.error === 'TITLE_TOO_LONG' ? 'عنوان حداکثر ۴۰ کاراکتر است.' : 'ذخیره عنوان انجام نشد.');
  }
  return (await response.json()) as { title: string; titleSource: 'manual' };
};

const createRemoteConversation = async (profile: UserProfile & { id?: string | number }, snapshot: AuthSnapshot) => {
  const response = await safeFetch('/api/conversations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeadersFor(snapshot) },
    credentials: 'include',
    body: JSON.stringify({ profile, expectedAccountId: snapshot.userId })
  });
  if (!response.ok) {
    throw new Error('ساخت گفتگوی جدید انجام نشد.');
  }
  const payload = await response.json() as {
    conversationId: string;
    item?: {
      conversation_id: string;
      title?: string | null;
      pinned?: boolean;
      created_at?: string;
      updated_at?: string;
      messages?: ChatMessage[];
    };
  };
  if (payload.item) {
    return normalizeConversationFromServer(payload.item);
  }
  const now = new Date().toISOString();
  return {
    id: payload.conversationId,
    title: DEFAULT_TITLE,
    messages: [],
    pinned: false,
    createdAt: now,
    updatedAt: now
  } as Conversation;
};

const sortConversations = (items: Conversation[]): Conversation[] => {
  return [...items].sort((a, b) => {
    if (a.pinned !== b.pinned) {
      return a.pinned ? -1 : 1;
    }
    return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
  });
};

function ChatApp() {
  // Persisted profile data is only a recovery/personalization hint. The server session
  // is the sole authority that can promote it into authenticated application state.
  const [profile, setProfile] = useState<AppProfile | null>(null);
  // Local storage is partitioned by the verified account id; keep the partition in step with the profile.
  setActiveStorageUser(profile?.id);
  const [landingStep, setLandingStep] = useState<LandingStep>('landing');
  const [currentView, setCurrentView] = useState<AppView>(() =>
    typeof window === 'undefined' ? 'chat' : getAppViewFromPath(window.location.pathname)
  );
  const [isNotFoundPath, setIsNotFoundPath] = useState(() => (
    typeof window !== 'undefined' && !isKnownAppPath(window.location.pathname)
  ));
  const [hasCheckedSession, setHasCheckedSession] = useState(false);
  const [hasCookieSession, setHasCookieSession] = useState(false);

  useEffect(() => {
    if (!hasCheckedSession || currentView === 'chat') return;
    const frame = window.requestAnimationFrame(() => {
      const destination = document.querySelector<HTMLElement>(`.chat-shell.view-${currentView} main`);
      if (!destination) return;
      destination.tabIndex = -1;
      destination.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [currentView, hasCheckedSession]);
  const [vianaEnabled, setVianaEnabled] = useState(false);
  const [vianaRedirecting, setVianaRedirecting] = useState(false);
  const [vianaNotice, setVianaNotice] = useState<AuthNotice | undefined>();
  const [authMode, setAuthMode] = useState<AuthMode>('signup');
  const [authTransition, setAuthTransition] = useState<'forward' | 'back'>('forward');
  const [hasSavedAccount, setHasSavedAccount] = useState(false);

  const [registrationStep, setRegistrationStep] = useState<1 | 2 | 3>(1);
  const [name, setName] = useState('');
  const [age, setAge] = useState('');
  const [phone, setPhone] = useState('');
  const [verificationCode, setVerificationCode] = useState('');
  const [signupToken, setSignupToken] = useState('');
  const [isSendingVerification, setIsSendingVerification] = useState(false);
  const [isVerifyingCode, setIsVerifyingCode] = useState(false);
  const [isCheckingPhone, setIsCheckingPhone] = useState(false);
  const [verificationRetrySeconds, setVerificationRetrySeconds] = useState(0);
  const [verificationNotice, setVerificationNotice] = useState('');
  const [verificationNoticeVariant, setVerificationNoticeVariant] = useState<'error' | 'success' | 'warning' | 'info'>('info');
  const [errors, setErrors] = useState<{ name?: string; age?: string; phone?: string; code?: string }>({});

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string>('');
  const [welcomeRevision, setWelcomeRevision] = useState(0);
  const [, setRouteRefresh] = useState(0);
  const [hasHydratedRemoteConversations, setHasHydratedRemoteConversations] = useState(false);
  // Whose conversations / draft the screen currently holds. Persisting or syncing is allowed only when this
  // equals the authenticated account.
  const [conversationsOwnerId, setConversationsOwnerId] = useState('');
  const [draftOwnerId, setDraftOwnerId] = useState('');
  const [conversationLoadingId, setConversationLoadingId] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(getInitialSidebarState);
  const [starterIdeasOpen, setStarterIdeasOpen] = useState(false);

  const handleToggleSidebar = () => {
    setSidebarOpen((prev) => {
      const next = !prev;
      if (isDesktopChatLayout()) {
        try {
          localStorage.setItem(SIDEBAR_COLLAPSED_KEY, next ? 'false' : 'true');
        } catch {
          // ignore
        }
      }
      return next;
    });
  };
  const [conversationSearchTerm, setConversationSearchTerm] = useState('');
  const [conversationSearchOpen, setConversationSearchOpen] = useState(false);
  const [conversationSearchActiveIndex, setConversationSearchActiveIndex] = useState(-1);
  const conversationSearchInputRef = useRef<HTMLInputElement>(null);
  const conversationSearchToggleRef = useRef<HTMLButtonElement>(null);
  const chatSidebarToggleRef = useRef<HTMLButtonElement>(null);
  const chatShellRef = useRef<HTMLDivElement>(null);

  const closeConversationSearch = () => {
    setConversationSearchOpen(false);
    setConversationSearchTerm('');
    setConversationSearchActiveIndex(-1);
    window.requestAnimationFrame(() => {
      const sidebar = document.getElementById('chat-history-sidebar');
      const trigger = !isDesktopChatLayout() && !sidebar?.classList.contains('open')
        ? chatSidebarToggleRef.current
        : conversationSearchToggleRef.current;
      trigger?.focus();
    });
  };

  useEffect(() => {
    if (!conversationSearchOpen) return;

    const focusFrame = window.requestAnimationFrame(() => conversationSearchInputRef.current?.focus());
    setConversationSearchActiveIndex(-1);
    return () => {
      window.cancelAnimationFrame(focusFrame);
    };
  }, [conversationSearchOpen]);

  const [showProfileModal, setShowProfileModal] = useState(false);
  const [showSettingsAuthModal, setShowSettingsAuthModal] = useState(false);
  const [profileFormName, setProfileFormName] = useState('');
  const [profileFormAge, setProfileFormAge] = useState('');
  const [profileFormErrors, setProfileFormErrors] = useState<{ name?: string; age?: string }>({});
  const colorMode = useSyncExternalStore(subscribeColorMode, getColorModePreference, () => 'system' as const);
  const handleColorModeChange = persistColorMode;
  const textSize = useSyncExternalStore(subscribeTextSize, getTextSize, () => 'normal' as const);
  const [, setTheme] = useState<'energy' | 'calm'>('energy');
  const { notify, confirm } = useNotification();

  useEffect(() => {
    if (verificationRetrySeconds <= 0) return;
    const timer = window.setTimeout(() => {
      setVerificationRetrySeconds((seconds) => Math.max(0, seconds - 1));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [verificationRetrySeconds]);

  const [inputValue, setInputValue] = useState(() => {
    if (typeof window === 'undefined') return '';
    return readSessionValue(getChatDraftKey(getConversationIdFromPath(window.location.pathname)));
  });
  const [isMobileKeyboardOpen, setIsMobileKeyboardOpen] = useState(false);
  const [attachmentMenuOpen, setAttachmentMenuOpen] = useState(false);
  const [attachments, setAttachments] = useState<ImageAttachment[]>([]);
  const [chatCodeMode, setChatCodeMode] = useState(false);
  const [documentAttachments, setDocumentAttachments] = useState<DocumentAttachment[]>([]);
  const pendingImageSelections = useRef(0);
  const pendingFileStarterPromptRef = useRef<string | null>(null);
  const handleComposerInputChange = (nextValue: string) => {
    pendingFileStarterPromptRef.current = null;
    setInputValue(nextValue);
  };
  const [documentUploadState, setDocumentUploadState] = useState<{ messageId: string; statuses: AttachmentStatus[] } | null>(null);
 const [isSending, setIsSending] = useState(false);
 const [isRecording, setIsRecording] = useState(false);
 const [isFinalizingRecording, setIsFinalizingRecording] = useState(false);
 const [showImageGenModal, setShowImageGenModal] = useState(false);
 const [returnToChatAfterAuth, setReturnToChatAfterAuth] = useState(false);
 const [imageGenPrompt, setImageGenPrompt] = useState('');
 const isGeneratingImage = false;
 const [imageGenStatus, setImageGenStatus] = useState<string>('');
 const [imageGenError, setImageGenError] = useState<string>('');
 const [supportIssue, setSupportIssue] = useState<string | null>(null);
  const [imagePreview, setImagePreview] = useState<ImagePreviewState | null>(null);
  const [insufficientBalance, setInsufficientBalance] = useState<InsufficientBalanceDetails | null>(null);
 const [publicSettings, setPublicSettings] = useState<PublicSettings>(PUBLIC_SETTINGS_DEFAULTS);

 const [editingId, setEditingId] = useState<string | null>(null);
  const finishedTitleEditRef = useRef<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [conversationMenu, setConversationMenu] = useState<{
    conversationId: string;
    top: number;
    left: number;
  } | null>(null);

  // Detect stale session: logged in but missing JWT token (from before the token-save fix)
  const hasAuthToken = hasCookieSession || (() => {
    try { return !!localStorage.getItem('chat_auth_token'); } catch { return false; }
  })();
  const noaWallet = useNoaWallet(Boolean(profile?.id && hasAuthToken));
  const webSearch = useWebSearch(Boolean(profile?.id && hasAuthToken));
  const [noaRefreshVersion, setNoaRefreshVersion] = useState(0);
  const noaNotificationUserRef = useRef<string | null>(null);

  const refreshNoaWorkspace = async () => {
    await noaWallet.refresh();
    setNoaRefreshVersion((current) => current + 1);
  };

  useEffect(() => {
    const media = window.matchMedia('(min-width: 1200px)');
    const syncSidebar = (event: MediaQueryListEvent | MediaQueryList) => {
      setSidebarOpen(event.matches && getAppViewFromPath(window.location.pathname) === 'chat');
    };
    media.addEventListener('change', syncSidebar);
    return () => media.removeEventListener('change', syncSidebar);
  }, []);

  useEffect(() => {
    if (!sidebarOpen || isDesktopChatLayout() || currentView !== 'chat') return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const focusFrame = window.requestAnimationFrame(() => {
      document.querySelector<HTMLElement>('#chat-history-sidebar .workspace-sidebar__new-chat')?.focus();
    });
    const handleSidebarKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || document.querySelector('[aria-modal="true"]:not(#chat-history-sidebar)')) return;
      if (event.key === 'Tab') {
        const sidebar = document.getElementById('chat-history-sidebar');
        const controls = Array.from(sidebar?.querySelectorAll<HTMLElement>('button, input, [tabindex="0"]') || [])
          .filter((element) => !element.hasAttribute('disabled') && element.getClientRects().length > 0);
        const first = controls[0];
        const last = controls[controls.length - 1];
        if (!first || !last) return;
        if (!sidebar?.contains(document.activeElement) || (event.shiftKey ? document.activeElement === first : document.activeElement === last)) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        }
      } else if (event.key === 'Escape') {
        if (document.querySelector('#conversation-context-menu')) return;
        event.preventDefault();
        setSidebarOpen(false);
      }
    };
    document.addEventListener('keydown', handleSidebarKeyDown);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      document.removeEventListener('keydown', handleSidebarKeyDown);
      document.body.style.overflow = previousOverflow;
      chatSidebarToggleRef.current?.focus();
    };
  }, [currentView, sidebarOpen]);

  useEffect(() => {
    if (!profile || currentView !== 'chat') return;
    const handleGlobalShortcuts = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      if (!event.shiftKey && key === 'k') {
        event.preventDefault();
        setConversationSearchTerm('');
        setConversationSearchActiveIndex(-1);
        setConversationSearchOpen((open) => !open);
      } else if (!event.shiftKey && key === 'b') {
        event.preventDefault();
        handleToggleSidebar();
      } else if (event.shiftKey && key === 'o') {
        event.preventDefault();
        void handleCreateConversation();
        window.requestAnimationFrame(() => messageInputRef.current?.focus());
      }
    };
    window.addEventListener('keydown', handleGlobalShortcuts);
    return () => window.removeEventListener('keydown', handleGlobalShortcuts);
  }, [profile, currentView]);

  useEffect(() => {
    if (currentView !== 'chat') return;
    const shell = chatShellRef.current;
    if (!shell) return;

    let swipeStart: { id: number; x: number; y: number; action: 'open' | 'close' } | null = null;
    const handleTouchStart = (event: TouchEvent) => {
      swipeStart = null;
      if (!window.matchMedia('(max-width: 767px)').matches || event.touches.length !== 1) return;
      if (document.querySelector('[aria-modal="true"]:not(#chat-history-sidebar)')) return;
      const target = event.target;
      if (!(target instanceof Element) || !shell.contains(target)) return;

      const touch = event.touches[0];
      const action = sidebarOpen
        ? target.closest('#chat-history-sidebar') ? 'close' : null
        : 'open';
      if (!action) return;
      swipeStart = { id: touch.identifier, x: touch.clientX, y: touch.clientY, action };
    };
    const handleTouchEnd = (event: TouchEvent) => {
      if (!swipeStart) return;
      const touch = Array.from(event.changedTouches).find((item) => item.identifier === swipeStart?.id);
      const start = swipeStart;
      swipeStart = null;
      if (!touch) return;
      const horizontal = touch.clientX - start.x;
      const vertical = touch.clientY - start.y;
      if (Math.abs(horizontal) < 56 || Math.abs(horizontal) < Math.abs(vertical) * 1.25) return;
      if (start.action === 'open' && horizontal < 0) setSidebarOpen(true);
      if (start.action === 'close' && horizontal > 0) setSidebarOpen(false);
    };
    const clearSwipe = () => { swipeStart = null; };

    document.addEventListener('touchstart', handleTouchStart, { passive: true });
    document.addEventListener('touchend', handleTouchEnd, { passive: true });
    document.addEventListener('touchcancel', clearSwipe, { passive: true });
    return () => {
      document.removeEventListener('touchstart', handleTouchStart);
      document.removeEventListener('touchend', handleTouchEnd);
      document.removeEventListener('touchcancel', clearSwipe);
    };
  }, [currentView, sidebarOpen]);

  useEffect(() => {
    const userKey = profile?.id ? String(profile.id) : '';
    if (!userKey || !hasAuthToken || noaNotificationUserRef.current === userKey) return;
    noaNotificationUserRef.current = userKey;
    let active = true;
    const deliverNoaNotifications = () => {
      void fetchPendingNoaNotifications()
        .then((items) => {
          if (active) items.forEach((item) => notify.info(item.message, { title: 'مدیریت نوآ' }));
        })
        .catch(() => {
          // Notifications are supplementary; a temporary failure must not block chat.
        });
    };
    deliverNoaNotifications();
    const intervalId = window.setInterval(deliverNoaNotifications, 30000);
    return () => {
      active = false;
      window.clearInterval(intervalId);
      if (noaNotificationUserRef.current === userKey) noaNotificationUserRef.current = '';
    };
  }, [hasAuthToken, profile?.id, notify]);

  const recognitionRef = useRef<SpeechRecognition | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const recordingActionRef = useRef<RecordingAction>('idle');
  const transcriptRef = useRef('');
  const liveTranscriptRef = useRef('');
  const restartTimerRef = useRef<number | null>(null);
  const recoverableErrorCountRef = useRef(0);
  const baseDraftRef = useRef('');
  const keepRecordingRef = useRef(false);
  const sendInFlightRef = useRef(false);
  const activeStreamRef = useRef<{
    controller: AbortController;
    conversationId: string;
    messageId: string;
    animator: ReturnType<typeof createSmoothStreamAnimator>;
    stoppedByUser: boolean;
  } | null>(null);
  const messagesSpacerRef = useRef<HTMLDivElement | null>(null);
  const messagesContainerRef = useRef<HTMLElement | null>(null);
  const inputAreaRef = useRef<HTMLElement | null>(null);
  const messageInputRef = useRef<HTMLTextAreaElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const attachmentBoxRef = useRef<HTMLDivElement | null>(null);
  const conversationMenuRef = useRef<HTMLDivElement | null>(null);
  const conversationMenuTriggerRef = useRef<HTMLButtonElement | null>(null);
  const attachmentUrlsRef = useRef<Set<string>>(new Set());
  const imageTaskPollingRef = useRef<Set<string>>(new Set());
  const preserveDraftDuringSendRef = useRef(false);
  const lastVisualViewportHeightRef = useRef(0);
  const keyboardDismissedWhileFocusedRef = useRef(false);

  useEffect(() => {
    if (currentView !== 'chat' || preserveDraftDuringSendRef.current) {
      return;
    }
    const draftUser = getActiveStorageUser();
    setInputValue(readSessionValue(getChatDraftKey(activeConversationId)));
    setDraftOwnerId(draftUser);
  }, [activeConversationId, currentView, profile?.id]);

  useEffect(() => {
    if (currentView !== 'chat' || (preserveDraftDuringSendRef.current && !inputValue)) {
      return;
    }
    // The text on screen may still be the previous account's for one render: never store it under this one.
    if (!draftOwnerId || draftOwnerId !== getActiveStorageUser()) return;
    writeSessionValue(getChatDraftKey(activeConversationId), inputValue);
  }, [activeConversationId, currentView, inputValue, draftOwnerId]);

  // Fit the chat to the visible touch viewport while keeping the draft mounted
  // as the keyboard opens, closes, or leaves the textarea focused on Android.
  useEffect(() => {
    const mobileQuery = window.matchMedia('(max-width: 1199px), (pointer: coarse)');
    const viewport = window.visualViewport;
    lastVisualViewportHeightRef.current = viewport?.height ?? window.innerHeight;

    const updateKeyboardState = () => {
      const viewportHeight = viewport?.height ?? window.innerHeight;
      const keyboardHeight = viewport
        ? window.innerHeight - viewportHeight - viewport.offsetTop
        : 0;
      const textareaHasFocus = document.activeElement === messageInputRef.current;
      const viewportHasExpanded = viewportHeight - lastVisualViewportHeightRef.current > 80;
      lastVisualViewportHeightRef.current = viewportHeight;
      const shell = chatShellRef.current;
      if (mobileQuery.matches && (!viewport || viewport.scale === 1)) {
        shell?.style.setProperty('--chat-viewport-height', `${viewportHeight}px`);
      } else {
        shell?.style.removeProperty('--chat-viewport-height');
      }

      if (!mobileQuery.matches || !textareaHasFocus) {
        keyboardDismissedWhileFocusedRef.current = false;
        setIsMobileKeyboardOpen(false);
        return;
      }

      if (keyboardHeight > 150) {
        keyboardDismissedWhileFocusedRef.current = false;
      } else if (viewportHasExpanded) {
        // Android can keep the textarea focused after its Back button closes
        // the keyboard. A growing visual viewport is the reliable close cue.
        keyboardDismissedWhileFocusedRef.current = true;
      }

      setIsMobileKeyboardOpen(!keyboardDismissedWhileFocusedRef.current);
    };

    updateKeyboardState();
    mobileQuery.addEventListener('change', updateKeyboardState);
    window.addEventListener('resize', updateKeyboardState);
    viewport?.addEventListener('resize', updateKeyboardState);
    viewport?.addEventListener('scroll', updateKeyboardState);

    return () => {
      mobileQuery.removeEventListener('change', updateKeyboardState);
      window.removeEventListener('resize', updateKeyboardState);
      viewport?.removeEventListener('resize', updateKeyboardState);
      viewport?.removeEventListener('scroll', updateKeyboardState);
    };
  }, []);

  // Resize from the rendered content rather than newline count. This keeps a
  // wrapped mobile message fully visible while preserving a compact single row
  // when the same text fits on desktop.
  useLayoutEffect(() => {
    const textarea = messageInputRef.current;
    if (currentView !== 'chat' || !textarea) return;

    textarea.style.height = 'auto';
    const maxHeight = 132;
    textarea.style.height = `${Math.min(textarea.scrollHeight, maxHeight)}px`;
    textarea.style.overflowY = textarea.scrollHeight > maxHeight ? 'auto' : 'hidden';
    // While dictating, keep the newest words in view.
    if (isRecording) textarea.scrollTop = textarea.scrollHeight;
  }, [currentView, inputValue, isRecording]);

  useEffect(() => {
    let cancelled = false;
    const loadPublicSettings = async () => {
      try {
        const response = await safeFetch('/api/settings/public');
        if (!response.ok) return;
        const payload = await response.json();
        if (cancelled || !payload?.settings || typeof payload.settings !== 'object') return;
        setPublicSettings({
          ...PUBLIC_SETTINGS_DEFAULTS,
          ...payload.settings
        });
      } catch {
        // Keep bundled defaults when settings are unavailable.
      }
    };

    void loadPublicSettings();
    return () => {
      cancelled = true;
    };
  }, []);

  const activeConversation = useMemo(
    () => conversations.find((item) => item.id === activeConversationId) ?? null,
    [conversations, activeConversationId]
  );

  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (!profile) {
      document.title = 'ورود به دانوآ | دانوآ';
      return;
    }
    const viewTitles: Record<AppView, string> = {
      chat: activeConversation?.title && activeConversation.title !== DEFAULT_TITLE
        ? activeConversation.title
        : 'گفتگوی جدید',
      studio: 'استودیو و ابزارها',
      images: 'استودیو تصویر',
      video: 'استودیو ویدیو',
      'direct-video': 'ساخت ویدیو',
      animation: 'استودیو انیمیشن',
      story: 'استودیو داستان',
      characters: 'ساخت شخصیت',
      storyboard: 'استوری‌بورد',
      profile: 'تنظیمات حساب',
      noa: 'کیف پول نوآ',
      support: 'مرکز پشتیبانی'
    };
    document.title = `${viewTitles[currentView] || 'دانوآ'} | دانوآ`;
  }, [profile, currentView, activeConversation?.title]);

  const visibleMessages = useMemo(
    () => dedupeChatMessages(activeConversation?.messages || []),
    [activeConversation?.messages]
  );

  useEffect(() => {
    setStarterIdeasOpen(false);
  }, [activeConversationId]);

  // "New chat" leaves the cursor in the message box. Touch devices are left
  // alone, so their keyboard does not jump up by itself.
  useEffect(() => {
    if (!welcomeRevision) return;
    if (typeof window.matchMedia !== 'function' || !window.matchMedia('(pointer: fine)').matches) return;
    // After the frame, so the button that was clicked no longer keeps focus.
    const frame = window.requestAnimationFrame(() => messageInputRef.current?.focus({ preventScroll: true }));
    return () => window.cancelAnimationFrame(frame);
  }, [welcomeRevision]);

  useEffect(() => {
    if (!imagePreview) {
      return;
    }

    const images = visibleMessages.reduce<string[]>((acc, msg) => {
      if (Array.isArray(msg.images)) {
        msg.images.forEach((img: { url?: string } | undefined) => { if (img?.url) acc.push(img.url); });
      }
      return acc;
    }, []);
    const uniqueImages = [...new Set(images)];

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setImagePreview(null);
        return;
      }
      if (uniqueImages.length < 2) return;
      const currentIndex = uniqueImages.indexOf(imagePreview.src);
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        const nextIndex = currentIndex >= 0 ? (currentIndex - 1 + uniqueImages.length) % uniqueImages.length : 0;
        const src = uniqueImages[nextIndex];
        setImagePreview({ src, alt: 'تصویر', downloadName: buildImageDownloadName(src, nextIndex) });
      }
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        const nextIndex = currentIndex >= 0 ? (currentIndex + 1) % uniqueImages.length : 0;
        const src = uniqueImages[nextIndex];
        setImagePreview({ src, alt: 'تصویر', downloadName: buildImageDownloadName(src, nextIndex) });
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [imagePreview, visibleMessages]);

  const orderedConversations = useMemo(() => sortConversations(conversations), [conversations]);
  const visibleConversations = useMemo(() => {
    return orderedConversations
      .map((conversation, index) => ({ conversation, index }))
      .filter(({ conversation }) =>
        matchesPersianQuery(`${conversation.title || DEFAULT_TITLE} ${getConversationPreview(conversation)}`, conversationSearchTerm)
      );
  }, [conversationSearchTerm, orderedConversations]);
  const sidebarPinnedConversations = useMemo(
    () => visibleConversations.filter(({ conversation }) => conversation.pinned),
    [visibleConversations]
  );
  const sidebarUnpinnedConversations = useMemo(
    () => visibleConversations.filter(({ conversation }) => !conversation.pinned),
    [visibleConversations]
  );
  const { sidebarToday, sidebarYesterday, sidebarLast7Days, sidebarOlder } = useMemo(() => {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const dayMs = 86_400_000;
    const startOfYesterday = startOfToday - dayMs;
    const startOfLast7Days = startOfToday - 7 * dayMs;

    const today: typeof sidebarUnpinnedConversations = [];
    const yesterday: typeof sidebarUnpinnedConversations = [];
    const last7Days: typeof sidebarUnpinnedConversations = [];
    const older: typeof sidebarUnpinnedConversations = [];

    for (const item of sidebarUnpinnedConversations) {
      const time = new Date(item.conversation.updatedAt || item.conversation.createdAt).getTime();
      if (!Number.isFinite(time) || time < startOfLast7Days) older.push(item);
      else if (time >= startOfToday) today.push(item);
      else if (time >= startOfYesterday) yesterday.push(item);
      else last7Days.push(item);
    }

    return {
      sidebarToday: today,
      sidebarYesterday: yesterday,
      sidebarLast7Days: last7Days,
      sidebarOlder: older
    };
  }, [sidebarUnpinnedConversations]);
  const conversationMenuTarget = conversationMenu
    ? conversations.find((conversation) => conversation.id === conversationMenu.conversationId) || null
    : null;

  useEffect(() => {
    if (!activeConversationId) {
      setConversationLoadingId(null);
      return;
    }
    const conversation = conversations.find((c) => c.id === activeConversationId);
    if (conversation) {
      setConversationLoadingId(null);
      return;
    }
    setConversationLoadingId(activeConversationId);
    const timeout = setTimeout(() => setConversationLoadingId(null), 3000);
    return () => clearTimeout(timeout);
  }, [activeConversationId, conversations]);

  const lastAssistantMessageIndex = useMemo(
    () => visibleMessages.map((item) => item.role).lastIndexOf('assistant'),
    [visibleMessages]
  );
  // A question Danoa's last answer ended with, until the child says anything.
  // It is read from the conversation itself, so it is still there after a reload.
  const pendingAsk = useMemo(() => {
    const last = visibleMessages[visibleMessages.length - 1];
    if (!last || last.role !== 'assistant' || (last.streamStatus && last.streamStatus !== 'completed')) return null;
    const questions = findAsk(last.content);
    return questions ? { key: last.id || last.timestamp, questions } : null;
  }, [visibleMessages]);
  // Closed or opened by hand for one question; otherwise it opens by itself.
  const [askChoice, setAskChoice] = useState<{ key: string; open: boolean } | null>(null);

  const uploadMaxFiles = Number.isFinite(Number(publicSettings['upload.image.max_files']))
    ? Number(publicSettings['upload.image.max_files'])
    : MAX_ATTACHMENT_COUNT;
  const uploadMaxSizeMb = Number.isFinite(Number(publicSettings['upload.image.max_size_mb']))
    ? Number(publicSettings['upload.image.max_size_mb'])
    : 5;
  const uploadMaxSizeBytes = uploadMaxSizeMb * 1024 * 1024;
  const allowedImageTypes = useMemo(
    () =>
      new Set(
        Array.isArray(publicSettings['upload.image.allowed_types']) && publicSettings['upload.image.allowed_types'].length > 0
          ? publicSettings['upload.image.allowed_types']
          : Array.from(ALLOWED_IMAGE_TYPES)
      ),
    [publicSettings]
  );
  const imageAccept = useMemo(() => {
    const extensions = Array.from(allowedImageTypes).flatMap((type) => {
      if (type === 'image/jpeg') return ['.jpg', '.jpeg', type];
      if (type === 'image/png') return ['.png', type];
      if (type === 'image/webp') return ['.webp', type];
      return [type];
    });
    return extensions.join(',');
  }, [allowedImageTypes]);
  const ageMin = Number.isFinite(Number(publicSettings['auth.validation.age_min']))
    ? Number(publicSettings['auth.validation.age_min'])
    : 8;
  const renderBotAvatar = () => (
    <span className="bot-avatar" aria-hidden="true">
      <img
        src={BOT_AVATAR_FALLBACK_URL}
        alt="پروفایل ربات"
        loading="lazy"
        decoding="async"
        onError={(event) => {
          const imageElement = event.currentTarget;
          if (imageElement.src.endsWith(BOT_AVATAR_FALLBACK_URL)) return;
          imageElement.src = BOT_AVATAR_FALLBACK_URL;
        }}
      />
    </span>
  );

  const applyTheme = (newTheme: 'energy' | 'calm', persist = true) => {
    const root = document.documentElement;
    root.setAttribute('data-theme', newTheme);
    if (newTheme === 'calm') root.classList.add('theme-calm');
    else root.classList.remove('theme-calm');
    if (persist) {
      localStorage.setItem(THEME_KEY, newTheme);
    }
    setTheme(newTheme);
  };

  const navigateToView = (view: AppView, mode: 'push' | 'replace' = 'push') => {
    const nextPath = view === 'studio'
        ? '/studio'
        : view === 'animation'
          ? '/studio/animation'
        : view === 'story'
          ? '/studio/story'
        : view === 'characters'
          ? '/studio/characters'
        : view === 'storyboard'
          ? '/studio/storyboard'
        : view === 'video'
          ? '/studio/video'
        : view === 'direct-video'
          ? '/studio/direct-video'
          : view === 'images'
            ? '/images'
            : view === 'profile'
              ? '/profile'
                : view === 'noa'
                  ? '/noa'
                  : view === 'support'
                    ? '/support'
                  : '/chat';
    if (typeof window !== 'undefined' && window.location.pathname !== nextPath) {
      if (mode === 'replace') {
        window.history.replaceState({}, '', nextPath);
      } else {
        window.history.pushState({}, '', nextPath);
      }
    }
    startTransition(() => {
      setCurrentView(view);
      setSidebarOpen((current) => view === 'chat' ? (isDesktopChatLayout() || current) : false);
    });
  };

  const navigateToConversation = (conversationId: string, mode: 'push' | 'replace' = 'push') => {
    const nextPath = conversationId ? `/c/${encodeURIComponent(conversationId)}` : '/chat';
    mode === 'replace' ? window.history.replaceState({}, '', nextPath) : window.history.pushState({}, '', nextPath);
    setCurrentView('chat');
    setActiveConversationId(conversationId);
    if (!isDesktopChatLayout()) setSidebarOpen(false);
  };

  const openStudioFromChat = () => {
    const pathname = window.location.pathname;
    const routeConversationId = getConversationIdFromPath(pathname);
    const chatPath = pathname === '/chat' || routeConversationId ? pathname : '/chat';
    const draftConversationId = routeConversationId || activeConversationId;
    writeSessionValue(getChatDraftKey(draftConversationId), inputValue);
    writeSessionValue(LAST_STUDIO_CHAT_PATH_KEY, chatPath);

    const previousState = window.history.state && typeof window.history.state === 'object' ? window.history.state : {};
    window.history.pushState({ ...previousState, danaoStudioReturnPath: chatPath }, '', '/studio');
    startTransition(() => {
      setCurrentView('studio');
      setSidebarOpen(false);
    });
  };

  const openImageStudioFromStudio = () => {
    window.history.pushState({}, '', '/studio/image');
    startTransition(() => {
      setCurrentView('images');
      setSidebarOpen(false);
    });
  };

  const openImageStudioFromChat = (handoff?: ImageStudioHandoff) => {
    try {
      if (handoff) stageImageStudioDraft(handoff);
      else clearImageStudioHandoff();
    } catch {
      notify.warning('انتقال درخواست انجام نشد. ذخیره‌سازی این مرورگر را بررسی کن و دوباره تلاش کن.');
      return;
    }
    const routeId = getConversationIdFromPath(window.location.pathname) || activeConversationId;
    const chatPath = routeId ? `/c/${encodeURIComponent(routeId)}` : '/chat';
    writeSessionValue(getChatDraftKey(routeId), inputValue);
    writeSessionValue(LAST_STUDIO_CHAT_PATH_KEY, chatPath);
    window.history.pushState({ danaoStudioReturnPath: chatPath }, '', '/studio/image');
    startTransition(() => {
      setCurrentView('images');
      setSidebarOpen(false);
    });
  };

  const openVideoStudio = () => {
    window.history.pushState({}, '', '/studio/video');
    startTransition(() => {
      setCurrentView('video');
      setSidebarOpen(false);
    });
  };

  const returnToStudio = () => {
    navigateToView('studio');
  };

  const returnToChatFromStudio = () => {
    const statePath = window.history.state?.danaoStudioReturnPath;
    const isChatPath = (path: unknown): path is string =>
      typeof path === 'string' && (path === '/chat' || /^\/c\/[^/]+$/.test(path));
    const returnPath = isChatPath(statePath) ? statePath : '/chat';

    writeSessionValue(LAST_STUDIO_CHAT_PATH_KEY, '');
    navigateToConversation(getConversationIdFromPath(returnPath), 'replace');
  };

  const handleBackToHome = () => {
    if (currentView === 'chat') {
      setSidebarOpen((open) => !open);
      return;
    }
    const returnPath = currentView === 'noa' ? window.history.state?.danoaNoaReturnPath : null;
    if (returnPath === '/images' || returnPath === '/studio/image' || returnPath === '/studio/video') {
      window.history.pushState({}, '', returnPath);
      startTransition(() => {
        setCurrentView(returnPath === '/studio/video' ? 'video' : 'images');
        setSidebarOpen(false);
      });
      return;
    }
    navigateToView('chat');
  };
  const openDirectSceneVideo = () => {
    window.history.pushState({}, '', '/studio/direct-video');
    startTransition(() => {
      setCurrentView('direct-video');
      setSidebarOpen(false);
    });
  };

  const openAnimationMaker = () => {
    window.history.pushState({}, '', '/studio/animation');
    startTransition(() => {
      setCurrentView('animation');
      setSidebarOpen(false);
    });
  };

  const openStoryMaker = () => {
    window.history.pushState({}, '', '/studio/story');
    startTransition(() => {
      setCurrentView('story');
      setSidebarOpen(false);
    });
  };

  const openCharacterMaker = () => {
    window.history.pushState({}, '', '/studio/characters');
    startTransition(() => {
      setCurrentView('characters');
      setSidebarOpen(false);
    });
  };

  const openStoryboardMaker = () => {
    window.history.pushState({}, '', '/studio/storyboard');
    startTransition(() => {
      setCurrentView('storyboard');
      setSidebarOpen(false);
    });
  };

  const openCharacterMakerFromStory = (scenario: string, title?: string, animation?: { animationProjectId?: string; storyWorkspaceId?: string; scenarioVersion?: string; durationSeconds?: number }) => {
    saveCharacterScenarioHandoff(scenario, title, animation);
    openCharacterMaker();
  };
  const openStoryWorkspace = (workspaceId: string, mode: 'push' | 'replace' = 'push') => {
    const nextPath = workspaceId ? `/studio/story/${encodeURIComponent(workspaceId)}` : '/studio/story';
    mode === 'replace' ? window.history.replaceState({}, '', nextPath) : window.history.pushState({}, '', nextPath);
    startTransition(() => {
      setCurrentView('story');
      setSidebarOpen(false);
      // The view is already "story" when opening an item from its library.
      // Refresh the route owner so the new workspace id reaches StoryMakerPage.
      setRouteRefresh((version) => version + 1);
    });
  };

  const openSupport = () => {
    writeSessionValue('danoa:support-source-path', window.location.pathname);
    if (supportIssue) writeSessionValue('danoa:support-issue-summary', supportIssue);
    setSupportIssue(null);
    navigateToView('support');
  };

  const handleOpenNoaWallet = () => {
    navigateToView('noa');
  };

  const handleOpenNoaWalletFromInsufficientBalance = () => {
    const returnPath = window.location.pathname;
    const previousState = window.history.state && typeof window.history.state === 'object' ? window.history.state : {};
    window.history.pushState({ ...previousState, danaoNoaReturnPath: returnPath }, '', '/noa');
    setInsufficientBalance(null);
    startTransition(() => {
      setCurrentView('noa');
      setSidebarOpen(false);
    });
  };

  const openStarterIdeas = () => {
    setStarterIdeasOpen(true);
  };

  const handleSelectStarterIdea = (prompt: string) => {
    setInputValue(prompt);
    setStarterIdeasOpen(false);
    window.requestAnimationFrame(() => messageInputRef.current?.focus());
  };

  const beginAuthFlow = (mode: AuthMode) => {
    setAuthTransition('forward');
    setAuthMode(mode);
    setRegistrationStep(1);
    setLandingStep(mode);
    setErrors({});
    setVerificationCode('');
    setVerificationNotice('');
    setVerificationNoticeVariant('info');
    setVerificationRetrySeconds(0);
    setSignupToken('');
  };

  const handleOpenSettings = () => {
    navigateToView('profile');
  };

  const releaseMicStream = () => {
    micStreamRef.current?.getTracks().forEach((track) => track.stop());
    micStreamRef.current = null;
  };

  const getSupportedRecordingMimeType = () => {
    if (typeof window === 'undefined' || typeof window.MediaRecorder === 'undefined') {
      return '';
    }

    const candidates = [
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/mp4',
      'audio/aac',
      'audio/wav'
    ];

    return candidates.find((type) => window.MediaRecorder.isTypeSupported(type)) || '';
  };

  const requestMicrophoneAccess = async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('MEDIA_DEVICES_UNSUPPORTED');
    }

    releaseMicStream();
    // Only used to trigger the permission prompt. Holding the stream open
    // competes with SpeechRecognition for the microphone on some devices.
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((track) => track.stop());
    const supportedMimeType = getSupportedRecordingMimeType();
    console.info('[voice-recording] microphone permission granted', {
      supportedMimeType: supportedMimeType || 'speech-recognition-only',
      userAgent: navigator.userAgent
    });
  };

  useEffect(() => {
    let cancelled = false;
    const bootstrap = async () => {
      try {
        const authParam = new URLSearchParams(window.location.search).get('auth');
        const requestedAuthMode: AuthMode | null = authParam === 'login' || authParam === 'signup' ? authParam : null;
        removeLegacyLocalDevelopmentCredentials();
        const rawProfiles = localStorage.getItem(PROFILES_KEY);
        const routeConversationId = getConversationIdFromPath(window.location.pathname);
        const storedAuthToken = localStorage.getItem('chat_auth_token') || '';
        let sessionLookupFailed = false;
        const [serverSession, providerConfig] = await Promise.all([
          loadDanoaSession(storedAuthToken).catch(() => {
            sessionLookupFailed = true;
            return { authenticated: false } as DanoaSessionResponse;
          }),
          loadVianaConfig().catch(() => ({ enabled: false, providerLabel: 'Viana' }))
        ]);
        if (cancelled) return;
        setVianaEnabled(providerConfig.enabled);
        if (serverSession.authNotice) setVianaNotice(serverSession.authNotice);

        const cachedProfile = loadProfile();
        if (cachedProfile) setHasSavedAccount(true);
        if (rawProfiles) {
          const parsedProfiles = JSON.parse(rawProfiles) as AppProfile[];
          if (Array.isArray(parsedProfiles) && parsedProfiles.length > 0) setHasSavedAccount(true);
        }

        const profileData = resolveAuthenticatedProfile(serverSession, cachedProfile);
        const routeView = getAppViewFromPath(window.location.pathname);
        if (profileData) {
          // A cached profile of another account (or with no recorded owner) is not adopted; keep it for review.
          if (cachedProfile && !cachedProfileBelongsTo(cachedProfile, profileData.id as string | number)) archiveUnownedProfile(cachedProfile);
          localStorage.setItem(PROFILE_KEY, JSON.stringify(profileData));
          if (serverSession.provider === 'viana' && serverSession.authMethods?.includes('session')) {
            localStorage.removeItem('chat_auth_token');
            setHasCookieSession(true);
            setSessionCsrfToken(serverSession.csrfToken);
          } else {
            setHasCookieSession(false);
            clearSessionCsrfToken();
          }
        } else {
          setProfile(null);
          setHasCookieSession(false);
          clearSessionCsrfToken();
          // A transient lookup failure is not proof that a bearer credential is invalid.
          if (storedAuthToken && !sessionLookupFailed) localStorage.removeItem('chat_auth_token');
        }

        const savedTheme = localStorage.getItem(THEME_KEY) as 'energy' | 'calm' | null;
        if (savedTheme === 'energy' || savedTheme === 'calm') applyTheme(savedTheme, false);
        else if (profileData) applyTheme(getDefaultThemeByAge(profileData.age), false);
        else applyTheme('energy', false);

        if (profileData) {
          const returnPath = takePostLoginPath();
          // Sign-in (OTP or Viana) lands on '/' or a bare '/chat' via the landing redirect; resume /support from there.
          const landedOnDefault = window.location.pathname === '/' || (routeView === 'chat' && !routeConversationId);
          const resumeView = returnPath && landedOnDefault ? getAppViewFromPath(returnPath) : routeView;
          if (resumeView !== routeView) window.history.replaceState({}, '', returnPath);
          setProfile(profileData);
          setLandingStep('chat');
          setCurrentView(resumeView);
          setSidebarOpen(resumeView === 'chat' && isDesktopChatLayout());
          setHasSavedAccount(true);
        } else if (requestedAuthMode === 'login') {
          setAuthMode('login');
          setRegistrationStep(1);
          setLandingStep('login');
        } else if (requestedAuthMode === 'signup') {
          setAuthMode('signup');
          setRegistrationStep(1);
          setLandingStep('signup');
        } else {
          setLandingStep('landing');
          rememberPostLoginPath(window.location.pathname);
          window.location.replace('/');
          return;
        }

        // Only the verified account's own cache is read. The old unpartitioned cache has no reliable owner:
        // it is neither shown nor synchronised (and it is left in place, not deleted).
        const cacheOwnerId = profileData?.id ? String(profileData.id) : '';
        resumeAccountActivity(cacheOwnerId);
        setConversationsOwnerId(cacheOwnerId);
        const rawConversations = cacheOwnerId ? localStorage.getItem(conversationsKeyFor(cacheOwnerId)) : null;
        if (rawConversations) {
          const parsedConversations = JSON.parse(rawConversations) as Conversation[];
          if (parsedConversations.length > 0) {
            const sorted = sortConversations(
              parsedConversations.map((conversation) => ({
                ...conversation,
                messages: dedupeChatMessages(Array.isArray(conversation.messages) ? conversation.messages : [])
              }))
            );
            setConversations(sorted);
            setActiveConversationId(
              routeConversationId && sorted.some((item) => item.id === routeConversationId) ? routeConversationId : ''
            );
            return;
          }
        }
        setConversations([]);
        setActiveConversationId('');
      } catch {
        setConversations([]);
        setActiveConversationId('');
      } finally {
        if (!cancelled) setHasCheckedSession(true);
      }
    };
    void bootstrap();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!profile || !vianaNotice || vianaNotice === 'success') return;
    const message = authNoticeMessage(vianaNotice);
    if (message) {
      if (message.variant === 'error') notify.error(message.text);
      else notify.info(message.text);
    }
    setVianaNotice(undefined);
  }, [profile, notify, vianaNotice]);

  useEffect(() => {
    const refreshVianaAvailability = () => {
      void loadVianaConfig()
        .then((providerConfig) => setVianaEnabled(providerConfig.enabled))
        .catch(() => setVianaEnabled(false));
    };
    window.addEventListener('focus', refreshVianaAvailability);
    return () => window.removeEventListener('focus', refreshVianaAvailability);
  }, []);

  useEffect(() => {
    const handlePopState = () => {
      const pathname = window.location.pathname;
      if (isKnownAppPath(pathname)) {
        const nextView = getAppViewFromPath(pathname);
        startTransition(() => {
          setIsNotFoundPath(false);
          setCurrentView(nextView);
          setActiveConversationId(getConversationIdFromPath(pathname));
          setSidebarOpen(nextView === 'chat' && isDesktopChatLayout());
        });
        if (hasCheckedSession && !profile && !new URLSearchParams(window.location.search).get('auth')) {
          rememberPostLoginPath(pathname);
          window.location.replace('/');
        }
        return;
      }

      startTransition(() => {
        setIsNotFoundPath(true);
      });
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [hasCheckedSession, profile]);

  // The authenticated account changed (logout then login, or another account in the same tab): nothing the
  // screen holds for the previous account may remain, and the new account starts from its own cache only.
  useEffect(() => {
    const currentId = profile?.id ? String(profile.id) : '';
    if (conversationsOwnerId === currentId) return;
    setConversationsOwnerId(currentId);
    setHasHydratedRemoteConversations(false);
    setActiveConversationId('');
    setInputValue('');
    setAttachments([]);
    setDocumentAttachments([]);
    setDocumentUploadState(null);
    let cached: Conversation[] = [];
    try {
      const raw = currentId ? localStorage.getItem(conversationsKeyFor(currentId)) : null;
      const parsed = raw ? (JSON.parse(raw) as Conversation[]) : [];
      cached = Array.isArray(parsed) ? sortConversations(parsed.map((conversation) => ({
        ...conversation,
        messages: dedupeChatMessages(Array.isArray(conversation.messages) ? conversation.messages : [])
      }))) : [];
    } catch {
      cached = [];
    }
    setConversations(cached);
  }, [profile?.id, conversationsOwnerId]);

  // Another tab signed in as a different account: this tab's screen belongs to the old one. Reload so it is
  // rebuilt from the server session; until then the automatic requests below refuse to run.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== PROFILE_KEY && event.key !== 'chat_auth_token' && event.key !== null) return;
      const shown = profile?.id ? String(profile.id) : '';
      if (!shown) return;
      // Either store naming another account (the token is written before the profile by the other tab, and
      // the two writes are not atomic), or the profile gone, means this screen no longer matches the browser.
      const stored = storedProfileUserId(PROFILE_KEY);
      const subject = tokenSubject(localStorage.getItem('chat_auth_token') || '');
      const profileChanged = (event.key === PROFILE_KEY || event.key === null) && stored !== shown;
      const tokenChanged = Boolean(subject) && subject !== shown;
      if (profileChanged || tokenChanged || (stored && stored !== shown)) {
        suspendAccountActivity();
        window.location.reload();
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [profile?.id]);

  useEffect(() => {
    if (!profile?.id || landingStep !== 'chat' || conversationsOwnerId !== String(profile.id)) {
      return;
    }

    const requestedFor = String(profile.id);
    const loadSnapshot = captureAuthSnapshot();
    if (!loadSnapshot || loadSnapshot.userId !== requestedFor) return;
    let cancelled = false;
    const run = async () => {
      try {
        const payload = await loadRemoteConversations(profile, loadSnapshot);
        // A late answer for an account that is no longer the signed-in one is dropped, and so is an answer
        // that names a different account than the one asked for.
        if (cancelled || !isAuthSnapshotCurrent(loadSnapshot)) return;
        if (payload.userId !== undefined && payload.userId !== null && String(payload.userId) !== requestedFor) return;

        const remote = Array.isArray(payload.items) ? payload.items.map(normalizeConversationFromServer) : [];
        if (remote.length === 0) {
          setHasHydratedRemoteConversations(true);
          return;
        }

        const sorted = sortConversations(remote);
        setConversations(sorted);
        const routeConversationId = getConversationIdFromPath(window.location.pathname);
        setActiveConversationId(routeConversationId && sorted.some((item) => item.id === routeConversationId) ? routeConversationId : '');
        localStorage.setItem(conversationsKeyFor(requestedFor), JSON.stringify(sorted));
        setHasHydratedRemoteConversations(true);
      } catch (error) {
        // Keep local data if remote load fails.
        console.error('[conversations] Remote load failed, keeping local data:', error);
      } finally {
        if (!cancelled && isAuthSnapshotCurrent(loadSnapshot)) setHasHydratedRemoteConversations(true);
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [profile?.id, landingStep, conversationsOwnerId]);

  useEffect(() => {
    if (profile) {
      setLandingStep('chat');
    }
  }, [profile]);

  useEffect(() => {
    if (!profile || (!showProfileModal && currentView !== 'profile')) {
      return;
    }

    let nextProfile = profile;
    if (!profile.id) {
      nextProfile = { ...profile, id: generateUniqueId() };
      setProfile(nextProfile);
      localStorage.setItem(PROFILE_KEY, JSON.stringify(nextProfile));
    }

    setProfileFormName(nextProfile.name);
    setProfileFormAge(String(nextProfile.age));
    setProfileFormErrors({});
  }, [profile, showProfileModal, currentView]);

  useEffect(() => {
    const ownerId = profile?.id ? String(profile.id) : '';
    // Only the verified account's own conversations are written, and only to that account's key.
    if (!ownerId || conversationsOwnerId !== ownerId || getActiveStorageUser() !== ownerId) return;
    // No cache write during an account transition or for an account the browser has since left.
    if (captureAuthSnapshot()?.userId !== ownerId) return;
    if (conversations.length > 0) {
      const normalized = conversations.map((conversation) => ({
        ...conversation,
        messages: dedupeChatMessages(Array.isArray(conversation.messages) ? conversation.messages : [])
      }));
      localStorage.setItem(conversationsKeyFor(ownerId), JSON.stringify(normalized));
    }
  }, [conversations, conversationsOwnerId, profile?.id]);

  useEffect(() => {
    if (!profile?.id || landingStep !== 'chat' || conversations.length === 0 || !hasHydratedRemoteConversations) {
      return;
    }
    const syncOwnerId = String(profile.id);
    if (conversationsOwnerId !== syncOwnerId) return;

    const timeoutId = window.setTimeout(() => {
      // Checked again at send time: this tab's account, and the browser's stored signed-in account
      // (another tab may have switched it), must both still be the one these conversations belong to.
      // The snapshot (account + token) is taken NOW, in one step, and the whole request is built from it.
      const syncSnapshot = captureAuthSnapshot();
      if (!syncSnapshot || syncSnapshot.userId !== syncOwnerId) return;
      void syncRemoteConversations(profile, conversations, syncSnapshot);
    }, 500);

    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [profile, conversations, landingStep, hasHydratedRemoteConversations, conversationsOwnerId]);

  useEffect(() => {
    if (activeConversationId && conversationsOwnerId && conversationsOwnerId === getActiveStorageUser()) {
      writeLocalActiveConversation(activeConversationId);
    }
  }, [activeConversationId, conversationsOwnerId]);

  useEffect(() => {
    if (!attachmentMenuOpen) {
      return;
    }

    const handleOutsideClick = (event: MouseEvent) => {
      if (attachmentBoxRef.current?.contains(event.target as Node)) {
        return;
      }
      setAttachmentMenuOpen(false);
    };

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setAttachmentMenuOpen(false);
      }
    };

    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [attachmentMenuOpen]);

  useEffect(() => {
    if (!conversationMenu) return;

    const focusFrame = window.requestAnimationFrame(() => {
      conversationMenuRef.current?.querySelector<HTMLButtonElement>('[role^="menuitem"]')?.focus();
    });
    const closeMenu = () => setConversationMenu(null);
    const handleOutsidePointer = (event: PointerEvent) => {
      const target = event.target as Node;
      if (
        conversationMenuRef.current?.contains(target) ||
        conversationMenuTriggerRef.current?.contains(target)
      ) {
        return;
      }
      closeMenu();
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      const trigger = conversationMenuTriggerRef.current;
      closeMenu();
      window.setTimeout(() => trigger?.focus(), 0);
    };

    document.addEventListener('pointerdown', handleOutsidePointer);
    document.addEventListener('keydown', handleEscape);
    document.addEventListener('scroll', closeMenu, true);
    window.addEventListener('resize', closeMenu);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      document.removeEventListener('pointerdown', handleOutsidePointer);
      document.removeEventListener('keydown', handleEscape);
      document.removeEventListener('scroll', closeMenu, true);
      window.removeEventListener('resize', closeMenu);
    };
  }, [conversationMenu]);

  useEffect(() => {
    if (sidebarOpen && currentView === 'chat') return;
    setConversationMenu(null);
  }, [currentView, sidebarOpen]);

  const { showJump: showJumpToBottom, unseenReply, scrollToBottom, hasResume, resumeReading } = useChatScrollAnchor(messagesContainerRef, messagesSpacerRef, activeConversationId, visibleMessages, currentView === 'chat', isSending);

  useEffect(() => {
    const SpeechRecognitionApi = window.SpeechRecognition ?? window.webkitSpeechRecognition;
    if (!SpeechRecognitionApi) {
      return;
    }

    const recognition = new SpeechRecognitionApi();
    recognition.lang = 'fa-IR';
    recognition.interimResults = true;
    recognition.continuous = true;

    recognition.onresult = (event: SpeechRecognitionEvent) => {
      recoverableErrorCountRef.current = 0;
      let interim = '';
      for (let i = (event as any).resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        const chunk = result[0].transcript.trim();
        if (!chunk) continue;
        if (result.isFinal) {
          transcriptRef.current = joinSpeechText(transcriptRef.current, chunk);
        } else {
          interim = joinSpeechText(interim, chunk);
        }
      }
      // Mirror the recognised speech into the composer while the user talks.
      // The draft that existed before recording stays in front of the live text.
      const liveText = joinSpeechText(transcriptRef.current, interim);
      liveTranscriptRef.current = liveText;
      setInputValue(joinSpeechText(baseDraftRef.current, liveText));
    };

    const clearRestartTimer = () => {
      if (restartTimerRef.current !== null) {
        window.clearTimeout(restartTimerRef.current);
        restartTimerRef.current = null;
      }
    };

    // Ends the session on an unrecoverable problem. Text that was already
    // recognised is kept in the draft instead of being thrown away.
    const failRecording = (message: string) => {
      clearRestartTimer();
      keepRecordingRef.current = false;
      recordingActionRef.current = (liveTranscriptRef.current || transcriptRef.current).trim() ? 'confirm' : 'cancel';
      try {
        recognition.abort();
      } catch {
        // already stopped
      }
      notify.error(message);
    };

    // Chrome closes continuous sessions after pauses; restart quietly, giving
    // the previous session a moment to release the engine first.
    const scheduleRestart = (attempt = 0) => {
      clearRestartTimer();
      restartTimerRef.current = window.setTimeout(() => {
        restartTimerRef.current = null;
        if (recordingActionRef.current !== 'idle' || !keepRecordingRef.current) return;
        try {
          recognition.start();
        } catch {
          if (attempt < 5) {
            scheduleRestart(attempt + 1);
          } else {
            failRecording('ضبط ادامه پیدا نکرد. متن تا اینجا حفظ شد؛ دوباره ضبط را شروع کن.');
          }
        }
      }, attempt === 0 ? 200 : 300);
    };

    recognition.onerror = (event: SpeechRecognitionErrorEvent) => {
      console.warn('[voice-recording] speech recognition error', {
        error: event.error,
        message: event.message,
        userAgent: navigator.userAgent
      });
      if (recordingActionRef.current !== 'idle') {
        // User already confirmed/cancelled; onend finishes the job.
        return;
      }
      // Silence and engine hand-overs are normal while dictating: onend restarts.
      if (event.error === 'no-speech' || event.error === 'aborted') {
        return;
      }
      if (event.error === 'network') {
        recoverableErrorCountRef.current += 1;
        if (recoverableErrorCountRef.current <= 3) return;
        failRecording('اتصال سرویس تشخیص گفتار برقرار نشد. اینترنتت را بررسی کن و دوباره تلاش کن.');
        return;
      }
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        failRecording('اجازه دسترسی به میکروفن داده نشد. لطفاً دسترسی میکروفن را در مرورگر فعال کن.');
        return;
      }
      if (event.error === 'audio-capture') {
        failRecording('میکروفن پیدا نشد یا در دسترس نیست. اتصال آن را بررسی کن.');
        return;
      }
      failRecording('تشخیص گفتار با مشکل روبه‌رو شد. لطفاً دوباره تلاش کن.');
    };

    recognition.onend = () => {
      if (recordingActionRef.current === 'idle' && keepRecordingRef.current) {
        scheduleRestart();
        return;
      }
      clearRestartTimer();

      const action = recordingActionRef.current;
      // Fall back to the last interim text: some browsers end the session
      // without promoting the final words to isFinal.
      const transcript = (liveTranscriptRef.current || transcriptRef.current).trim();
      const baseDraft = baseDraftRef.current;
      keepRecordingRef.current = false;
      recordingActionRef.current = 'idle';
      setIsRecording(false);
      setIsFinalizingRecording(false);
      releaseMicStream();

      if (action === 'confirm') {
        // Keep the recognised text as a draft so the user can review or edit it
        // before explicitly sending it from the message composer.
        setInputValue(joinSpeechText(baseDraft, transcript));
        window.requestAnimationFrame(() => {
          const textarea = messageInputRef.current;
          if (!textarea) return;
          textarea.focus();
          textarea.setSelectionRange(textarea.value.length, textarea.value.length);
        });
      }

      if (action === 'cancel') {
        setInputValue(baseDraft);
      }
      transcriptRef.current = '';
      liveTranscriptRef.current = '';
      baseDraftRef.current = '';
    };

    recognitionRef.current = recognition;

    return () => {
      keepRecordingRef.current = false;
      clearRestartTimer();
      recognition.stop();
      releaseMicStream();
      recognitionRef.current = null;
    };
  }, [notify]);

  const updateConversation = (conversationId: string, updater: (conversation: Conversation) => Conversation) => {
    setConversations((prev) =>
      prev.map((item) => {
        if (item.id !== conversationId) {
          return item;
        }
        const next = updater(item);
        return {
          ...next,
          messages: dedupeChatMessages(Array.isArray(next.messages) ? next.messages : [])
        };
      })
    );
  };

  const saveManualTitle = async (conversationId: string, value: string) => {
    const title = value.replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!title) {
      notify.warning('عنوان نمی‌تواند خالی باشد.');
      return false;
    }
    if (title.length > 40) {
      notify.warning('عنوان حداکثر ۴۰ کاراکتر است.');
      return false;
    }
    try {
      const result = await updateRemoteConversationTitle(conversationId, title);
      updateConversation(conversationId, (item) => ({ ...item, title: result.title, updatedAt: new Date().toISOString() }));
      return true;
    } catch (error) {
      notify.warning(error instanceof Error ? error.message : 'ذخیره عنوان انجام نشد.');
      return false;
    }
  };

  const focusSidebarConversation = (conversationId: string) => {
    document.getElementById(`sidebar-thread-${conversationId}`)
      ?.querySelector<HTMLButtonElement>('.sidebar-thread__more')?.focus();
  };

  const finishTitleEdit = async (conversationId: string, commit: boolean, restoreFocus = false) => {
    if (finishedTitleEditRef.current === conversationId) return;
    finishedTitleEditRef.current = conversationId;
    setEditingId(null);
    if (commit) await saveManualTitle(conversationId, editingTitle);
    if (restoreFocus) {
      // Saving can move the row into another date group; focus after it mounts.
      window.requestAnimationFrame(() => {
        if (document.activeElement === document.body) focusSidebarConversation(conversationId);
      });
    }
  };

  const refreshConversationTitle = async (conversationId: string) => {
    if (!profile?.id) return;
    const titleSnapshot = captureAuthSnapshot();
    if (!titleSnapshot) return;
    try {
      const payload = await loadRemoteConversations(profile, titleSnapshot);
      if (!isAuthSnapshotCurrent(titleSnapshot)) return;
      const remote = (payload.items || []).find((item) => item.conversation_id === conversationId);
      if (remote?.title?.trim()) {
        updateConversation(conversationId, (item) => ({ ...item, title: remote.title!.trim() }));
      }
    } catch {
      // A later ordinary conversation load will pick up a title that completed after streaming.
    }
  };

  const ensureConversationFromBackend = async (snapshot: AuthSnapshot): Promise<Conversation> => {
    if (activeConversation && CONVERSATION_UUID_PATTERN.test(activeConversation.id)) {
      return activeConversation;
    }
    if (!profile) throw new Error('AUTHENTICATION_REQUIRED');
    try {
      const created = await createRemoteConversation(profile, snapshot);
      // The answer belongs to the account the request was started for. If the account changed meanwhile, the
      // conversation stays with that account on the server; this screen takes nothing from it.
      if (!isAuthSnapshotCurrent(snapshot)) throw new StaleAccountError();
      setConversations((prev) => [created, ...prev.filter((item) => item.id !== created.id)]);
      setActiveConversationId(created.id);
      writeLocalActiveConversation(created.id);
      navigateToConversation(created.id, 'replace');
      return created;
    } catch (error) {
      if (!isStaleAccountError(error)) notify.warning(error instanceof Error ? error.message : 'ساخت گفتگوی جدید انجام نشد.');
      throw error;
    }
  };

  const updateImageTaskMessage = (
    conversationId: string,
    taskId: string,
    patch: Partial<ChatMessage>
  ) => {
    updateConversation(conversationId, (item) => {
      let foundTaskMessage = false;
      const messages = item.messages.map((message) => {
        if (String(message.taskId || '') !== String(taskId)) {
          return message;
        }

        foundTaskMessage = true;
        return {
          ...message,
          ...patch,
          taskId: String(taskId)
        };
      });

      if (
        !foundTaskMessage &&
        (patch.type === 'image_result' || patch.type === 'image_error' || patch.type === 'image_loading')
      ) {
        messages.push({
          id: `image-task-${taskId}`,
          role: 'assistant',
          type: patch.type,
          intent: patch.intent || 'image_generation',
          content: patch.content || (patch.type === 'image_result' ? 'تصویر آماده شد.' : 'در حال ساخت تصویر...'),
          timestamp: new Date().toISOString(),
          taskId: String(taskId),
          status: patch.status,
          images: patch.images
        });
      }

      return {
        ...item,
        messages: dedupeChatMessages(messages),
        updatedAt: new Date().toISOString()
      };
    });
  };

  const pollImageTask = async (conversationId: string, taskId: string, prompt = 'تصویر ساخته شده') => {
    const key = `${conversationId}:${taskId}`;
    if (!taskId || imageTaskPollingRef.current.has(key)) {
      return;
    }
    imageTaskPollingRef.current.add(key);

    const maxPolls = 90;
    try {
      for (let attempt = 0; attempt < maxPolls; attempt += 1) {
        const { status, imageUrl, error } = await getImageGenerationStatusForConversation(taskId, conversationId);

        if (status === 'COMPLETED' && imageUrl) {
          updateImageTaskMessage(conversationId, taskId, {
            type: 'image_result',
            content: 'تصویر آماده شد.',
            status: 'COMPLETED',
            images: [{ url: imageUrl, alt: prompt }]
          });
          notify.success('عکس با موفقیت ساخته شد');
          return;
        }

        if (status === 'ERROR') {
          const errorMessage = error || 'ساخت تصویر انجام نشد. مشکل از سرویس تصویر بود، نه درخواست تو. دوباره امتحان کن.';
          updateImageTaskMessage(conversationId, taskId, {
            type: 'image_error',
            content: errorMessage,
            status: 'ERROR',
            images: undefined
          });
          notify.error(errorMessage);
          setSupportIssue(errorMessage);
          return;
        }

        updateImageTaskMessage(conversationId, taskId, {
          type: 'image_loading',
          content: status === 'QUEUE' || status === 'WAITING' ? 'در صف ساخت تصویر...' : 'در حال ساخت تصویر...',
          status
        });
        await wait(2000);
      }

      updateImageTaskMessage(conversationId, taskId, {
        type: 'image_error',
        content: 'ساخت تصویر بیش از حد طول کشید. دوباره امتحان کن.',
        status: 'ERROR'
      });
      setSupportIssue('ساخت تصویر بیش از حد طول کشید. دوباره امتحان کن.');
    } finally {
      imageTaskPollingRef.current.delete(key);
    }
  };

  useEffect(() => {
    for (const conversation of conversations) {
      conversation.messages.forEach((message, index) => {
        const taskId = getMessageTaskId(message);
        const isPendingImageTask =
          message.role === 'assistant' &&
          Boolean(taskId) &&
          (message.type === 'image_loading' ||
            (message.intent === 'image_generation' && message.status !== 'COMPLETED' && message.status !== 'ERROR') ||
            (message.intent === 'image_edit' && message.status !== 'COMPLETED' && message.status !== 'ERROR'));
        if (!isPendingImageTask) {
          return;
        }
        const prompt =
          [...conversation.messages.slice(0, index)]
            .reverse()
            .find((item) => item.role === 'user' && item.content.trim())?.content || 'تصویر ساخته شده';
        void pollImageTask(conversation.id, taskId, prompt);
      });
    }
  }, [conversations]);

  const saveAuthenticatedProfile = (nextProfile: AppProfile, token?: string) => {
    const normalizedPhone = typeof nextProfile.phone === 'string' ? normalizePhoneInput(nextProfile.phone) : '';
    const shouldReturnToSettings = showSettingsAuthModal && !returnToChatAfterAuth;

    // The account changes before any credential is stored: an automatic request that fires from now on is
    // checked against the new account, not the previous one.
    setActiveStorageUser(nextProfile.id);
    if (token) {
      localStorage.setItem('chat_auth_token', token);
    }

    setHasHydratedRemoteConversations(false);
    setProfile(nextProfile);
    localStorage.setItem(PROFILE_KEY, JSON.stringify(nextProfile));

    const rawProfiles = localStorage.getItem(PROFILES_KEY);
    const parsedProfiles = rawProfiles ? (JSON.parse(rawProfiles) as AppProfile[]) : [];
    const profiles = Array.isArray(parsedProfiles) ? parsedProfiles : [];
    const withoutSamePhone = profiles.filter((item) => {
      const savedPhone = typeof item?.phone === 'string' ? normalizePhoneInput(item.phone) : '';
      return savedPhone !== normalizedPhone;
    });
    localStorage.setItem(PROFILES_KEY, JSON.stringify([...withoutSamePhone, nextProfile]));
    setHasSavedAccount(true);
    setLandingStep('chat');
    if (returnToChatAfterAuth) {
      setShowSettingsAuthModal(false);
      setReturnToChatAfterAuth(false);
      navigateToView('chat', 'replace');
      return;
    }
    if (shouldReturnToSettings) {
      setShowSettingsAuthModal(false);
      setShowProfileModal(false);
      navigateToView('profile', 'replace');
      return;
    }

    // A logged-out visit to /support remembered its path; resume there once signed in.
    navigateToView(takePostLoginPath() === '/support' ? 'support' : 'chat', 'replace');
  };

  const handleRegisterStepOne = async (event: FormEvent) => {
    event.preventDefault();

    const normalizedPhone = normalizePhoneInput(phone);
    const nextErrors: { phone?: string } = {};

    if (!PERSIAN_PHONE_REGEX.test(normalizedPhone)) {
      nextErrors.phone = 'شماره موبایل کامل نیست؛ باید ۱۱ رقم و با ۰۹ شروع شود، مثل ۰۹۱۲۳۴۵۶۷۸۹.';
    }

    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      return;
    }

    setPhone(normalizedPhone);
    setSignupToken('');
    setIsSendingVerification(true);

    try {
      // The send response says whether the number has an account; ask separately only if it did not.
      const delivery = await sendVerificationCode(normalizedPhone, authMode);
      const nextAuthMode = delivery.recommendedMode
        || (await checkPhoneStatus(normalizedPhone, authMode)).recommendedMode
        || authMode;
      setAuthMode(nextAuthMode);
      setLandingStep(nextAuthMode);

      setVerificationCode('');
      setVerificationRetrySeconds(60);
      setVerificationNoticeVariant(delivery.deliveryStatus === 'uncertain' ? 'warning' : 'info');
      setVerificationNotice(
        delivery.deliveryStatus === 'uncertain'
          ? 'ارسال پیامک هنوز از طرف سرویس تأیید نشده است. اگر کد را دریافت کردی همین‌جا واردش کن؛ فعلاً کد دیگری خودکار ارسال نمی‌کنیم.'
          : ''
      );
      setErrors({});
      setRegistrationStep(2);
    } catch (error) {
      const requestError = error as ApiError;
      if (requestError.status === 429) {
        setVerificationRetrySeconds(requestError.retryAfterSeconds || 60);
      }
      setErrors({
        phone:
          error instanceof Error && error.message.trim()
            ? error.message
            : 'ارسال کد تایید با خطا مواجه شد. لطفاً دوباره تلاش کن.'
      });
    } finally {
      setIsCheckingPhone(false);
      setIsSendingVerification(false);
    }
  };

  const handleResendVerification = async () => {
    const normalizedPhone = normalizePhoneInput(phone);
    if (isSendingVerification || verificationRetrySeconds > 0 || !PERSIAN_PHONE_REGEX.test(normalizedPhone)) {
      return;
    }

    setIsSendingVerification(true);
    setVerificationNotice('');
    setVerificationNoticeVariant('info');
    setErrors((current) => ({ ...current, code: undefined }));

    try {
      const delivery = await sendVerificationCode(normalizedPhone, authMode);
      setVerificationCode('');
      setVerificationRetrySeconds(60);
      setVerificationNotice(
        delivery.deliveryStatus === 'uncertain'
          ? 'ارسال پیامک هنوز از طرف سرویس تأیید نشده است. اگر کد را دریافت کردی، همان را وارد کن.'
          : 'کد جدید ارسال شد. صندوق پیامک‌هایت را بررسی کن.'
      );
      setVerificationNoticeVariant(delivery.deliveryStatus === 'uncertain' ? 'warning' : 'success');
    } catch (error) {
      const requestError = error as ApiError;
      if (requestError.status === 429) {
        setVerificationRetrySeconds(requestError.retryAfterSeconds || 60);
      }
      setVerificationNotice(
        error instanceof Error && error.message.trim()
          ? error.message
          : 'ارسال کد جدید انجام نشد. چند لحظه بعد دوباره تلاش کن.'
      );
      setVerificationNoticeVariant('error');
    } finally {
      setIsSendingVerification(false);
    }
  };

  const handleVerifyCode = async (event: FormEvent) => {
    event.preventDefault();

    const normalizedPhone = normalizePhoneInput(phone);
    const trimmedCode = verificationCode.trim();
    const nextErrors: { code?: string } = {};

    const normalizedCode = normalizeLocalizedDigits(trimmedCode).replace(/\D/g, '');

    setVerificationNotice('');
    setVerificationNoticeVariant('info');
    if (!/^[0-9]{4,6}$/.test(normalizedCode)) {
      nextErrors.code = 'کد تأیید باید بین ۴ تا ۶ رقم باشد.';
    }

    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      return;
    }

    setIsVerifyingCode(true);

    try {
      const verificationResult = await verifyCode(normalizedPhone, normalizedCode, authMode);

      if (verificationResult.requiresProfile === false && verificationResult.profile && verificationResult.userId) {
        const normalizedProfile: AppProfile = {
          name: verificationResult.profile.name,
          age: Number(verificationResult.profile.age),
          phone: verificationResult.profile.phone,
          id: verificationResult.userId,
          personality: loadScopedPersonality(verificationResult.userId) || createDefaultPersonality()
        };

        saveAuthenticatedProfile(normalizedProfile, verificationResult.token);
        return;
      }

      setSignupToken(verificationResult.signupToken || '');
      setName('');
      setAge('');
      setErrors({});
      setRegistrationStep(3);
    } catch (error) {
      const redirectTo = error && typeof error === 'object' ? (error as ApiError).redirectTo : null;
      if (redirectTo) {
        setAuthTransition('forward');
        setAuthMode(redirectTo);
        setLandingStep(redirectTo);
        setRegistrationStep(1);
      }
      setErrors({
        code: error instanceof Error && error.message.trim() ? error.message : 'کد نادرست است'
      });
    } finally {
      setIsVerifyingCode(false);
    }
  };

  const handleCompleteProfile = async (event: FormEvent) => {
    event.preventDefault();

    const normalizedPhone = normalizePhoneInput(phone);
    const numericAge = parseAgeInput(age);
    const nextErrors: { name?: string; age?: string } = {};

    if (!name.trim()) {
      nextErrors.name = 'اسم کودک را بنویسید.';
    }

    if (!age || Number.isNaN(numericAge) || numericAge < ageMin) {
      nextErrors.age = 'سن کودک را انتخاب کنید.';
    }

    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      return;
    }

    setIsVerifyingCode(true);
    try {
      const registrationResult = await registerProfile({
        name: name.trim(),
        age: normalizeLocalizedDigits(age.trim()),
        phone: normalizedPhone,
        mode: 'signup',
        signupToken
      });

      saveAuthenticatedProfile(
        {
          name: registrationResult.profile.name,
          age: Number(registrationResult.profile.age),
          phone: registrationResult.profile.phone,
          id: registrationResult.userId,
          personality: loadScopedPersonality(registrationResult.userId) || createDefaultPersonality()
        },
        registrationResult.token
      );
    } catch (error) {
      setErrors({
        name: error instanceof Error && error.message.trim() ? error.message : 'ثبت پروفایل انجام نشد.'
      });
    } finally {
      setIsVerifyingCode(false);
    }
  };

  const executeStreamingChat = async ({
    payload,
    retryPayload
  }: {
    payload: ChatStreamPayload;
    retryPayload: NonNullable<ChatMessage['retryPayload']>;
  }) => {
    const controller = new AbortController();
    const assistantMessageId = `${payload.turnId}-assistant`;
    const patchAssistant = (patch: Partial<ChatMessage>) => {
      updateConversation(retryPayload.conversationId, (item) => ({
        ...item,
        messages: item.messages.map((entry) => entry.id === assistantMessageId ? { ...entry, ...patch } : entry),
        updatedAt: new Date().toISOString()
      }));
    };
    const animator = createSmoothStreamAnimator((text) => patchAssistant({ content: text }));
    // A search runs before the first word; the first word ends that wait.
    let searchWaitOver = !payload.webSearch;
    activeStreamRef.current = {
      controller,
      conversationId: retryPayload.conversationId,
      messageId: assistantMessageId,
      animator,
      stoppedByUser: false
    };

    // The account this stream was started for; the request is built from a fresh snapshot that must name it.
    const streamAccountId = profile?.id ? String(profile.id) : '';
    try {
      return await postChatStream(payload, controller.signal, async (event) => {
        if (event.type === 'meta') {
          updateConversation(retryPayload.conversationId, (item) => {
            const existing = item.messages.some((entry) => entry.id === assistantMessageId);
            const streamMessage: ChatMessage = {
              id: assistantMessageId,
              role: 'assistant',
              type: 'text',
              intent: event.intent || 'chat',
              content: '',
              timestamp: new Date().toISOString(),
              streamStatus: 'streaming',
              streamPhase: payload.webSearch ? 'working' : undefined,
              webSearch: undefined,
              imageStudioRedirect: Boolean(event.imageStudioRedirect),
              turnId: payload.turnId,
              attemptId: payload.attemptId,
              retryPayload,
              feedback: null,
              followups: undefined
            };
            return {
              ...item,
              messages: existing
                ? item.messages.map((entry) => entry.id === assistantMessageId ? { ...entry, ...streamMessage } : entry)
                : [...item.messages, streamMessage],
              updatedAt: new Date().toISOString()
            };
          });
        } else if (event.type === 'status' && event.phase === 'working') {
          if (!searchWaitOver) patchAssistant({ streamPhase: 'working' });
        } else if (event.type === 'delta' && event.delta) {
          if (!searchWaitOver) {
            searchWaitOver = true;
            patchAssistant({ streamPhase: undefined });
          }
          animator.push(event.delta);
        } else if (event.type === 'done') {
          await animator.finish();
          patchAssistant({
            content: event.reply || undefined,
            streamStatus: 'completed',
            streamPhase: undefined,
            ...(event.webSearch ? { webSearch: event.webSearch } : {}),
            attemptId: event.attemptId,
            imageStudioRedirect: Boolean(event.imageStudioRedirect),
            streamError: undefined
          });
          // One bounded refetch covers a title that finished just after the NDJSON stream;
          // it is deliberately not a polling loop.
          window.setTimeout(() => { void refreshConversationTitle(retryPayload.conversationId); }, 3500);
          // Danoa's own question already says what comes next.
          if ((event.intent || 'chat') === 'chat' && !event.imageStudioRedirect && !findAsk(event.reply)) {
            void fetchChatFollowups(payload.turnId).then((followups) => {
              if (followups.length === 0) return;
              updateConversation(retryPayload.conversationId, (item) => ({
                ...item,
                messages: item.messages.map((entry) =>
                  entry.id === assistantMessageId && entry.attemptId === event.attemptId
                    ? { ...entry, followups }
                    : entry
                )
              }));
            });
          }
        } else if (event.type === 'title' && event.title?.trim()) {
          updateConversation(retryPayload.conversationId, (item) => ({ ...item, title: event.title!.trim() }));
        } else if (event.type === 'error') {
          animator.cancel();
          const message = event.message || 'دریافت پاسخ ناموفق بود.';
          patchAssistant({ streamStatus: 'failed', streamPhase: undefined, streamError: message });
          setSupportIssue(message);
        }
      }, { accountId: streamAccountId });
    } catch (error) {
      const active = activeStreamRef.current;
      if ((error instanceof DOMException && error.name === 'AbortError') || controller.signal.aborted) {
        const content = animator.cancel();
        patchAssistant({
          ...(content ? { content } : {}),
          streamPhase: undefined,
          streamStatus: active?.stoppedByUser ? 'cancelled' : 'failed',
          streamError: active?.stoppedByUser ? 'پاسخ با درخواست شما متوقف شد.' : 'ارتباط هنگام دریافت پاسخ قطع شد.'
        });
        if (active?.stoppedByUser) return { kind: 'cancelled' as const };
      } else {
        animator.cancel();
        const message = error instanceof Error ? error.message : 'دریافت پاسخ ناموفق بود.';
        patchAssistant({ streamStatus: 'failed', streamPhase: undefined, streamError: message });
        setSupportIssue(message);
      }
      if (error instanceof Error) (error as Error & { streamHandled?: boolean }).streamHandled = true;
      throw error;
    } finally {
      if (activeStreamRef.current?.controller === controller) activeStreamRef.current = null;
    }
  };

  const handleStopResponse = () => {
    const active = activeStreamRef.current;
    if (!active) return;
    active.stoppedByUser = true;
    active.controller.abort();
  };

  const handleMessageFeedback = (message: ChatMessage, rating: 'up' | 'down' | null) => {
    const conversationId = activeConversationId;
    const turnId = message.turnId || (message.id?.endsWith('-assistant') ? message.id.slice(0, -'-assistant'.length) : '');
    if (!conversationId || !turnId) return;
    const previous = message.feedback ?? null;
    const applyRating = (value: 'up' | 'down' | null) => updateConversation(conversationId, (item) => ({
      ...item,
      messages: item.messages.map((entry) => entry.id === message.id ? { ...entry, feedback: value } : entry)
    }));
    applyRating(rating);
    postChatFeedback(turnId, rating).catch(() => {
      applyRating(previous);
      notify.warning('بازخورد ثبت نشد. دوباره تلاش کن.');
    });
  };

  const handleRetryStreamMessage = async (failedMessage: ChatMessage) => {
    const retryPayload = failedMessage.retryPayload;
    if (!profile || !failedMessage.turnId || !retryPayload || isSending || sendInFlightRef.current) return;
    sendInFlightRef.current = true;
    setIsSending(true);
    const attemptId = `attempt-${randomUuid()}`;
    try {
      await executeStreamingChat({
        payload: {
          ...retryPayload,
          profile,
          personality: normalizePersonality(profile.personality),
          turnId: failedMessage.turnId,
          attemptId
        },
        retryPayload
      });
      // A retry that searched used the switch like any other send.
      if (retryPayload.webSearch) webSearch.consume();
    } catch (error) {
      if (!(error instanceof Error && (error as Error & { streamHandled?: boolean }).streamHandled)) {
        notify.warning(error instanceof Error ? error.message : 'تلاش مجدد ناموفق بود.');
      }
    } finally {
      sendInFlightRef.current = false;
      setIsSending(false);
    }
  };

  const handleSendMessage = async (value?: string, override?: { webSearchLevel?: WebSearchLevel }) => {
    if (!profile || isSending || sendInFlightRef.current) {
      return;
    }

    const content = (value ?? inputValue).trim();
    const attachmentsAtSend = [...attachments];
    const documentsAtSend = [...documentAttachments];
    if (attachmentsAtSend.length && documentsAtSend.length) {
      notify.warning('فایل و تصویر را جداگانه بفرستید.');
      return;
    }
    const sentAttachmentIds = new Set(attachmentsAtSend.map((item) => item.id));
    const sentDocumentIds = new Set(documentsAtSend.map((item) => item.id));
    const hasAttachments = attachmentsAtSend.length > 0 || documentsAtSend.length > 0;
    if (!content && !hasAttachments) {
      return;
    }
    // Everything this send does is built from ONE auth snapshot; if the account changes, the send stops.
    const sendSnapshot = captureAuthSnapshot();
    if (!sendSnapshot) return;
    sendInFlightRef.current = true;
    // Web search applies to a plain text message only; the server prices it.
    // "بیشتر بگرد" asks with a given depth even if search is switched off, when it is on offer.
    const overrideLevel = override?.webSearchLevel;
    const webSearchRequest = overrideLevel && !hasAttachments && webSearch.options.levels.some((item) => item.level === overrideLevel)
      ? { level: overrideLevel }
      : webSearch.requestFor(hasAttachments);
    const codeMode = chatCodeMode && Boolean(content) && attachmentsAtSend.length === 0;

    const effectiveUserText = content || (documentsAtSend.length ? 'این فایل را خلاصه کن.' : 'لطفاً محتوای عکس را توضیح بده.');
    const nextPersonality = updatePersonalityFromMessage(normalizePersonality(profile.personality), effectiveUserText);
    const nextProfile: AppProfile = {
      ...profile,
      personality: nextPersonality
    };
    setProfile(nextProfile);
    writeProfileIfSameAccount(nextProfile, JSON.stringify(nextProfile));
    if (nextProfile.id !== undefined) saveScopedPersonality(nextProfile.id, nextPersonality);

    let currentConversation: Conversation;
    try {
      currentConversation = await ensureConversationFromBackend(sendSnapshot);
    } catch {
      sendInFlightRef.current = false;
      return; // Keep the draft and attachments; never send an unregistered UUID.
    }
    if (!isAuthSnapshotCurrent(sendSnapshot)) {
      sendInFlightRef.current = false;
      return; // The account changed while the conversation was being created: this message is not sent.
    }
    const previewImages = attachmentsAtSend.map((attachment, index) => ({
      url: attachment.previewUrl,
      alt: attachment.file.name || `تصویر ارسال شده ${index + 1}`
    }));
    const userMessage: ChatMessage = {
      id: generateMessageId('user'),
      role: 'user',
      type: 'text',
      content: content || (documentsAtSend.length ? 'این فایل را خلاصه کن.' : 'تصویر ارسال شد'),
      timestamp: new Date().toISOString(),
      images: previewImages.length > 0 ? previewImages : undefined,
      documents: documentsAtSend.length ? documentsAtSend.map((item) => item.document || { documentId: item.id, name: item.file.name, pageCount: 1 }) : undefined
    };

    const updatedMessages = [...currentConversation.messages, userMessage];
    if (documentsAtSend.length && userMessage.id) {
      setDocumentUploadState({ messageId: userMessage.id, statuses: documentsAtSend.map(() => 'pending') });
    }
    updateConversation(currentConversation.id, (item) => ({
      ...item,
      messages: updatedMessages,
      updatedAt: new Date().toISOString()
    }));

    preserveDraftDuringSendRef.current = true;
    let sentSuccessfully = false;
    // A tapped answer or suggestion leaves a half-written draft alone.
    if (value === undefined || value.trim() === inputValue.trim()) setInputValue('');
    if (sentAttachmentIds.size > 0) {
      setAttachments((prev) => prev.filter((item) => !sentAttachmentIds.has(item.id)));
    }
    if (sentDocumentIds.size > 0) {
      setDocumentAttachments((prev) => prev.filter((item) => !sentDocumentIds.has(item.id)));
    }
    setIsSending(true);

    try {
      const uploadedImageIds = attachmentsAtSend
        .filter((item) => item.status === 'uploaded' && typeof item.imageId === 'string' && item.imageId.trim().length > 0)
        .map((item) => String(item.imageId));
      const pendingOrErrorAttachments = attachmentsAtSend.filter((item) => item.status === 'pending' || item.status === 'error');
      if (pendingOrErrorAttachments.length > 0) {
        // Upload one file per request; keep what succeeded so a retry only
        // re-sends the failed photos.
        const results = await Promise.all(
          pendingOrErrorAttachments.map(async (attachment) => {
            try {
              return { attachment, imageId: await uploadChatImage(attachment.file, undefined, sendSnapshot.userId) };
            } catch (uploadError) {
              return {
                attachment,
                error: uploadError instanceof Error && uploadError.message ? uploadError.message : 'آپلود تصویر با خطا مواجه شد.'
              };
            }
          })
        );
        const failed = results.filter((result) => !result.imageId);

        if (failed.length > 0) {
          const restored: ImageAttachment[] = attachmentsAtSend.map((item) => {
            const result = results.find((entry) => entry.attachment.id === item.id);
            if (!result) return item;
            return result.imageId
              ? { ...item, status: 'uploaded' as AttachmentStatus, imageId: result.imageId, error: undefined }
              : { ...item, status: 'error' as AttachmentStatus, error: result.error };
          });
          setAttachments((prev) => [...restored, ...prev.filter((item) => !sentAttachmentIds.has(item.id))]);
          // Nothing was sent: drop the optimistic bubble (its blob: previews
          // would otherwise be synced and break after reload).
          updateConversation(currentConversation.id, (item) => ({
            ...item,
            messages: item.messages.filter((message) => message.id !== userMessage.id),
            updatedAt: new Date().toISOString()
          }));
          notify.error(`آپلود تصویر ناموفق: ${failed[0].error}`);
          setSupportIssue(`آپلود تصویر ناموفق: ${failed[0].error}`);
          return;
        }

        uploadedImageIds.push(...results.map((result) => String(result.imageId)));
      }

      if (uploadedImageIds.length > 0) {
        const messageImages = uploadedImageIds.map((imageId, index) => ({
          url: `/api/uploads/images/${imageId}`,
          alt: `تصویر ارسال شده ${index + 1}`
        }));
        updateConversation(currentConversation.id, (item) => ({
          ...item,
          messages: item.messages.map((message) =>
            message.role === 'user' && message.timestamp === userMessage.timestamp
              ? { ...message, images: messageImages }
              : message
          ),
          updatedAt: new Date().toISOString()
        }));
        attachmentsAtSend.forEach((attachment) => {
          URL.revokeObjectURL(attachment.previewUrl);
          attachmentUrlsRef.current.delete(attachment.previewUrl);
        });
      }

      const uploadedDocuments = [] as Array<{ documentId: string; name: string; pageCount: number }>;
      const uploadedByAttachment = new Map<string, { documentId: string; name: string; pageCount: number }>();
      for (const [index, attachment] of documentsAtSend.entries()) {
        setDocumentUploadState((current) => current && current.messageId === userMessage.id
          ? { ...current, statuses: current.statuses.map((status, position) => position === index ? 'uploading' : status) }
          : current);
        try {
          const document = attachment.document && attachment.conversationId === currentConversation.id
            ? attachment.document
            : await uploadChatDocument(attachment.file, currentConversation.id, sendSnapshot.userId);
          uploadedDocuments.push(document);
          uploadedByAttachment.set(attachment.id, document);
          setDocumentUploadState((current) => current && current.messageId === userMessage.id
            ? { ...current, statuses: current.statuses.map((status, position) => position === index ? 'uploaded' : status) }
            : current);
        } catch (uploadError) {
          const reason = uploadError instanceof Error ? uploadError.message : 'بارگذاری فایل انجام نشد.';
          setDocumentAttachments((prev) => [
            ...documentsAtSend.map((item) => item.id === attachment.id
              ? { ...item, status: 'error' as AttachmentStatus, error: reason }
              : uploadedByAttachment.has(item.id)
                ? { ...item, status: 'uploaded' as AttachmentStatus, document: uploadedByAttachment.get(item.id), conversationId: currentConversation.id, error: undefined }
                : { ...item, status: 'pending' as AttachmentStatus }),
            ...prev.filter((item) => !sentDocumentIds.has(item.id))
          ]);
          updateConversation(currentConversation.id, (item) => ({
            ...item, messages: item.messages.filter((entry) => entry.id !== userMessage.id)
          }));
          setDocumentUploadState((current) => current?.messageId === userMessage.id ? null : current);
          notify.error(reason);
          return;
        }
      }
      setDocumentUploadState((current) => current?.messageId === userMessage.id ? null : current);
      if (!isAuthSnapshotCurrent(sendSnapshot)) return;
      if (uploadedDocuments.length) {
        updateConversation(currentConversation.id, (item) => ({
          ...item,
          messages: item.messages.map((entry) => entry.id === userMessage.id ? { ...entry, documents: uploadedDocuments } : entry)
        }));
      }
      const asksAboutDocument = /\b(?:pdf|document|file|page|attachment)\b|فایل|سند|پی[‌ ]?دی[‌ ]?اف|صفحه|پیوست|متن بالا|همین متن|این متن/i.test(content);
      const documentHistory = asksAboutDocument ? currentConversation.messages : currentConversation.messages.slice(-6);
      const previousDocuments = documentHistory.flatMap((entry) => entry.documents || []);
      const activeDocuments = webSearchRequest || uploadedImageIds.length ? [] : [...previousDocuments, ...uploadedDocuments]
        .filter((document, index, list) => list.findIndex((candidate) => candidate.documentId === document.documentId) === index)
        .slice(-3);

      const turnId = `turn-${randomUuid()}`;
      const attemptId = `attempt-${randomUuid()}`;
      const retryPayload: NonNullable<ChatMessage['retryPayload']> = {
        message: content || (documentsAtSend.length ? 'این فایل را خلاصه کن.' : ''),
        imageIds: uploadedImageIds,
        documentIds: activeDocuments.map((document) => document.documentId),
        attachedDocumentIds: uploadedDocuments.map((document) => document.documentId),
        history: currentConversation.messages.slice(-30).map((item) => ({
          id: item.id,
          role: item.role,
          type: item.type,
          intent: item.intent,
          content: item.content,
          timestamp: item.timestamp,
          taskId: item.taskId,
          status: item.status,
          images: item.images,
          documents: item.documents
        })),
        conversationId: currentConversation.id,
        clientMessageId: userMessage.id || generateMessageId('user'),
        ...(webSearchRequest ? { webSearch: webSearchRequest } : {}),
        ...(codeMode ? { codeMode: true } : {})
      };
      const chatResult = await executeStreamingChat({
        payload: {
          ...retryPayload,
          profile: nextProfile,
          personality: nextPersonality,
          turnId,
          attemptId
        },
        retryPayload
      });
      sentSuccessfully = true;
      if (chatResult.kind === 'cancelled' || chatResult.kind === 'stream') return;
      const { data } = chatResult;
      if (
        data.intent === 'image_generation' ||
        data.intent === 'image_edit'
      ) {
        const imageTaskId = typeof data.taskId === 'string' || typeof data.taskId === 'number' ? String(data.taskId).trim() : '';
        const responseMessages = Array.isArray(data.messages) ? data.messages : [];
        if (responseMessages.length > 0) {
          updateConversation(currentConversation.id, (item) => {
            const optimisticIds = new Set([userMessage.id].filter(Boolean));
            const withoutOptimistic = item.messages.filter((message) => !message.id || !optimisticIds.has(message.id));
            const existingIds = new Set(withoutOptimistic.map((message) => message.id).filter(Boolean));
            const canonicalMessages = responseMessages.filter((message) => !message.id || !existingIds.has(message.id));
            return {
              ...item,
              messages: dedupeChatMessages([...withoutOptimistic, ...canonicalMessages]),
              updatedAt: new Date().toISOString()
            };
          });
        } else {
          const assistantText = data.assistantText || 'باشه، دارم تصویرت رو می‌سازم...';
          const assistantMessage: ChatMessage = {
            id: generateMessageId('assistant-image'),
            role: 'assistant',
            type: data.status === 'ERROR' ? 'image_error' : imageTaskId ? 'image_loading' : 'text',
            intent: data.intent,
            content: assistantText,
            timestamp: new Date().toISOString(),
            status: data.status,
            taskId: imageTaskId || undefined
          };
          updateConversation(currentConversation.id, (item) => ({
            ...item,
            messages: dedupeChatMessages([...item.messages, assistantMessage]),
            updatedAt: new Date().toISOString()
          }));
        }

        if (data.status === 'ERROR') {
          notify.warning(data.assistantText || 'ساخت عکس ناموفق بود');
        } else if (imageTaskId) {
          updateImageTaskMessage(currentConversation.id, imageTaskId, {
            type: 'image_loading',
            intent: data.intent,
            content: data.assistantText || 'درخواست ساخت تصویر ثبت شد. در حال ساخت تصویر...',
            status: data.status || 'QUEUE',
            taskId: imageTaskId
          });
          void pollImageTask(currentConversation.id, imageTaskId, content || 'تصویر ساخته شده');
          notify.success('درخواست ساخت تصویر ثبت شد');
        }
        return;
      }

      if (data.intent === 'image_understanding') {
        const responseMessages = Array.isArray(data.messages) ? data.messages : [];
        if (responseMessages.length > 0) {
          updateConversation(currentConversation.id, (item) => {
            const optimisticIds = new Set([userMessage.id].filter(Boolean));
            const withoutOptimistic = item.messages.filter((message) => !message.id || !optimisticIds.has(message.id));
            const existingIds = new Set(withoutOptimistic.map((message) => message.id).filter(Boolean));
            const canonicalMessages = responseMessages.filter((message) => !message.id || !existingIds.has(message.id));
            return {
              ...item,
              messages: dedupeChatMessages([...withoutOptimistic, ...canonicalMessages]),
              updatedAt: new Date().toISOString()
            };
          });
        } else {
          const replyText = data.reply?.trim() || data.assistantText?.trim() || 'الان نتوانستم تصویر را درست بخوانم. لطفاً دوباره امتحان کن.';
          const botMessage: ChatMessage = {
            id: generateMessageId('assistant-vision'),
            role: 'assistant',
            type: 'text',
            intent: 'image_understanding',
            content: replyText,
            timestamp: new Date().toISOString()
          };
          updateConversation(currentConversation.id, (item) => ({
            ...item,
            messages: [...item.messages, botMessage],
            updatedAt: new Date().toISOString()
          }));
        }
        if (data.status === 'ERROR') {
          notify.warning(data.assistantText || 'خواندن تصویر ناموفق بود');
        }
        return;
      }

      const replyText = data.reply?.trim() || data.assistantText?.trim() || 'الان نتوانستم پاسخ بدهم. لطفاً دوباره امتحان کن.';

      const botMessage: ChatMessage = {
        id: generateMessageId('assistant'),
        role: 'assistant',
        type: 'text',
        content: replyText,
        imageStudioRedirect: Boolean(data.imageStudioRedirect),
        imageStudioHandoff: data.imageStudioHandoff,
        timestamp: new Date().toISOString()
      };

      updateConversation(currentConversation.id, (item) => ({
        ...item,
        messages: [...item.messages, botMessage],
        updatedAt: new Date().toISOString()
      }));
    } catch (error) {
      const requestError = error as ChatRequestError;
      // A refused search (switched off, no longer for sale) is explained in
      // words; the code the server sends is not for the child.
      if (requestError.payload?.error?.startsWith('WEB_SEARCH_')) {
        const refusal = requestError.payload.message || 'الان نمی‌تونم تو اینترنت بگردم.';
        // The switch stays as the user left it; if search really is off now, the
        // refreshed offer hides it.
        void webSearch.refresh();
        notify.warning(refusal);
        updateConversation(currentConversation.id, (item) => ({
          ...item,
          messages: [...item.messages, { role: 'assistant', content: `${refusal} می‌تونی پیامت رو بدون جستجو بفرستی.`, timestamp: new Date().toISOString() }],
          updatedAt: new Date().toISOString()
        }));
        return;
      }
      const isInsufficientBalance =
        requestError.payload?.error === 'NOA_INSUFFICIENT_FUNDS' ||
        requestError.payload?.error === 'NOA_INSUFFICIENT_BALANCE' ||
        (requestError.status === 402 && !requestError.payload?.error);
      if (isInsufficientBalance) {
        const billingMessage: ChatMessage = {
          id: generateMessageId('assistant-billing'),
          role: 'assistant',
          type: 'text',
          content: '',
          timestamp: new Date().toISOString(),
          billingError: {
            kind: 'insufficient_balance',
            actionKey: webSearchRequest ? 'web_search' : requestError.payload?.actionKey,
            balanceNoa: requestError.payload?.balanceNoa,
            requiredNoa: requestError.payload?.requiredNoa,
            shortfallNoa: requestError.payload?.shortfallNoa,
            retryable: Boolean(content && !hasAttachments),
            retryMessage: content || undefined
          }
        };
        updateConversation(currentConversation.id, (item) => {
          return {
            ...item,
            messages: [...item.messages, billingMessage],
            updatedAt: new Date().toISOString()
          };
        });
        setInputValue(content);
        setInsufficientBalance({
          actionKey: webSearchRequest ? 'web_search' : requestError.payload?.actionKey,
          balanceNoa: requestError.payload?.balanceNoa,
          requiredNoa: requestError.payload?.requiredNoa,
          shortfallNoa: requestError.payload?.shortfallNoa
        });
        void noaWallet.refresh();
        return;
      }

      if (error instanceof Error && (error as Error & { streamHandled?: boolean }).streamHandled) {
        notify.warning('پاسخ کامل نشد؛ برای تلاش دوباره روی آیکون کنار پیام بزن.');
        return;
      }

      if (requestError.status === 401 || requestError.payload?.error === 'AUTHENTICATION_REQUIRED') {
        setInputValue(content);
        setReturnToChatAfterAuth(true);
        beginAuthFlow('login');
        setShowSettingsAuthModal(true);
        return;
      }

      const isNetworkError = error instanceof Error && error.message.includes('اتصال به سرور');
      const isTimeoutError = error instanceof Error && error.message.includes('بیش از حد طول کشید');

      const fallbackText =
        error instanceof Error && error.message.trim()
          ? error.message
          : 'یه مشکل کوچولو پیش اومد. چند لحظه دیگه دوباره تلاش می کنیم.';
      const errorMessage: ChatMessage = {
        role: 'assistant',
        content: fallbackText,
        timestamp: new Date().toISOString()
      };

      const toastMessage =
        isNetworkError ? 'خطای شبکه — لطفاً اتصال اینترنت خود را بررسی کنید و دوباره تلاش کنید' :
        isTimeoutError ? 'درخواست بیش از حد طول کشید. لطفاً دوباره تلاش کنید' :
        'خطا در دریافت پاسخ — لطفاً دوباره تلاش کنید';
      if (isNetworkError || isTimeoutError) {
        notify.warning(toastMessage);
      } else {
        notify.error(toastMessage);
      }
      setSupportIssue(toastMessage);

      updateConversation(currentConversation.id, (item) => ({
        ...item,
        messages: [...item.messages, errorMessage],
        updatedAt: new Date().toISOString()
      }));
    } finally {
      setDocumentUploadState((current) => current?.messageId === userMessage.id ? null : current);
      if (sentSuccessfully) {
        webSearch.consume();
        writeSessionValue(getChatDraftKey(''), '');
        writeSessionValue(getChatDraftKey(currentConversation.id), '');
      } else {
        setInputValue((currentValue) => currentValue || content);
      }
      preserveDraftDuringSendRef.current = false;
      sendInFlightRef.current = false;
      setIsSending(false);
      setAttachmentMenuOpen(false);
    }
  };

  const handlePickImageClick = () => {
    setAttachmentMenuOpen(false);
    imageInputRef.current?.click();
  };

  const handlePickCameraClick = () => {
    setAttachmentMenuOpen(false);
    cameraInputRef.current?.click();
  };

  const handlePickFileClick = () => {
    pendingFileStarterPromptRef.current = null;
    setAttachmentMenuOpen(false);
    fileInputRef.current?.click();
  };

  const handleStartFileSummary = () => {
    pendingFileStarterPromptRef.current = 'این فایل را خلاصه کن و نکات مهمش را فهرست کن.';
    setAttachmentMenuOpen(false);
    fileInputRef.current?.click();
  };

  const addChatImages = async (selectedFiles: File[]) => {
    if (selectedFiles.length === 0) {
      return;
    }
    if (documentAttachments.length > 0) {
      notify.warning('فایل و تصویر را جداگانه بفرستید.');
      return;
    }

    pendingImageSelections.current += 1;
    try {
      const next: ImageAttachment[] = [];
      for (const selectedFile of selectedFiles) {
        let file: File;
        try {
          // Large phone photos / HEIC are shrunk and re-encoded instead of rejected.
          file = await prepareImageForUpload(selectedFile, { allowedTypes: allowedImageTypes, maxBytes: uploadMaxSizeBytes });
        } catch (error) {
          const reason = error instanceof PrepareImageError && error.code === 'TOO_LARGE'
            ? `حجم ${selectedFile.name} بیشتر از ${new Intl.NumberFormat('fa-IR').format(uploadMaxSizeMb)} مگابایت است.`
            : `${selectedFile.name}: ${error instanceof Error ? error.message : 'فرمت مجاز نیست.'}`;
          notify.error(reason);
          continue;
        }
        next.push({
          id: `${Date.now()}-${Math.floor(Math.random() * 100000)}`,
          file,
          previewUrl: URL.createObjectURL(file),
          status: 'pending'
        });
      }

      if (next.length === 0) {
        return;
      }

      setAttachments((prev) => {
        const merged = [...prev, ...next];
        if (merged.length > uploadMaxFiles) {
          notify.warning(`حداکثر ${new Intl.NumberFormat('fa-IR').format(uploadMaxFiles)} عکس قابل انتخاب است. فقط ${new Intl.NumberFormat('fa-IR').format(uploadMaxFiles)} مورد اول نگه داشته شد.`);
        }
        const limited = merged.slice(0, uploadMaxFiles);
        const removed = merged.slice(uploadMaxFiles);
        removed.forEach((item) => {
          URL.revokeObjectURL(item.previewUrl);
          attachmentUrlsRef.current.delete(item.previewUrl);
        });
        limited.forEach((item) => attachmentUrlsRef.current.add(item.previewUrl));
        return limited;
      });
    } finally {
      pendingImageSelections.current -= 1;
    }
  };

  const handleImageSelect = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    return addChatImages(files);
  };

  const addChatDocuments = (files: File[]) => {
    if (!files.length) return;
    if (attachments.length > 0 || pendingImageSelections.current > 0) {
      notify.warning('فایل و تصویر را جداگانه بفرستید.');
      return;
    }
    const accepted = files.filter((file) => {
      const extension = file.name.toLowerCase().match(/\.(pdf|txt|md)$/)?.[1];
      const limit = extension === 'pdf' ? 8 * 1024 * 1024 : 1024 * 1024;
      if (!extension || file.size > limit || file.size === 0) {
        notify.warning(`${file.name}: فقط PDF تا ۸ مگابایت و TXT/MD تا ۱ مگابایت پذیرفته می‌شود.`);
        return false;
      }
      return true;
    });
    setDocumentAttachments((previous) => {
      const next = [...previous, ...accepted.map((file) => ({
        id: randomUuid(), file, status: 'pending' as AttachmentStatus
      }))];
      if (next.length > 3) notify.warning('در هر پیام حداکثر ۳ فایل بفرستید.');
      return next.slice(0, 3);
    });
    if (accepted.length > 0 && pendingFileStarterPromptRef.current) {
      const starterPrompt = pendingFileStarterPromptRef.current;
      pendingFileStarterPromptRef.current = null;
      setInputValue((current) => (current.trim() ? current : starterPrompt));
      window.requestAnimationFrame(() => messageInputRef.current?.focus());
    }
  };

  const handleFileSelect = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    addChatDocuments(files);
  };

  const handleDroppedFiles = (files: File[]) => {
    const images = files.filter((file) => file.type.startsWith('image/') || /\.(?:jpe?g|png|webp|heic|heif|avif|gif|bmp|tiff?)$/i.test(file.name));
    if (images.length > 0 && images.length !== files.length) {
      notify.warning('فایل و تصویر را جداگانه بفرستید.');
    } else if (images.length > 0) {
      void addChatImages(images);
    } else {
      addChatDocuments(files);
    }
  };

  const handleRemoveDocument = async (id: string) => {
    const attachment = documentAttachments.find((item) => item.id === id);
    if (attachment?.document && attachment.conversationId) {
      const snapshot = captureAuthSnapshot();
      if (!snapshot) return;
      try {
        await deleteChatDocument(snapshot.userId, attachment.conversationId, attachment.document.documentId);
      } catch (error) {
        notify.error(error instanceof Error ? error.message : 'حذف فایل انجام نشد.');
        return;
      }
      if (!isAuthSnapshotCurrent(snapshot)) return;
    }
    setDocumentAttachments((previous) => previous.filter((item) => item.id !== id));
  };

  const handleRemoveImage = (id: string) => {
    setAttachments((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target) {
        URL.revokeObjectURL(target.previewUrl);
        attachmentUrlsRef.current.delete(target.previewUrl);
      }
      return prev.filter((item) => item.id !== id);
    });
  };

  const handleRetryUpload = async (id: string) => {
    const attachment = attachments.find((item) => item.id === id);
    if (!attachment) return;

    setAttachments((prev) => prev.map((item) => (item.id === id ? { ...item, status: 'uploading' as AttachmentStatus, error: undefined } : item)));

    try {
      const imageId = await uploadChatImage(attachment.file);
      setAttachments((prev) =>
        prev.map((item) =>
          item.id === id ? { ...item, status: 'uploaded' as AttachmentStatus, imageId, error: undefined } : item
        )
      );
    } catch (error) {
      const message = error instanceof Error && error.message ? error.message : 'آپلود تصویر با خطا مواجه شد.';
      setAttachments((prev) =>
        prev.map((item) =>
          item.id === id ? { ...item, status: 'error' as AttachmentStatus, error: message } : item
        )
      );
      notify.error(`آپلود تصویر ناموفق: ${message}`);
      setSupportIssue(`آپلود تصویر ناموفق: ${message}`);
    }
  };

  useEffect(() => {
    return () => {
      attachmentUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
      attachmentUrlsRef.current.clear();
    };
  }, []);

  const handleCreateConversation = async () => {
    pendingFileStarterPromptRef.current = null;
    setWelcomeRevision(revision => revision + 1);
    setActiveConversationId('');
    removeLocalActiveConversation();
    if (!isDesktopChatLayout()) setSidebarOpen(false);
    setInputValue('');
    navigateToConversation('');
  };

  const handleConversationMenuToggle = (
    event: React.MouseEvent<HTMLButtonElement>,
    conversationId: string
  ) => {
    event.stopPropagation();
    if (conversationMenu?.conversationId === conversationId) {
      setConversationMenu(null);
      return;
    }

    const trigger = event.currentTarget;
    const triggerRect = trigger.getBoundingClientRect();
    const menuWidth = 208;
    const menuHeight = 168;
    const viewportPadding = 12;
    const openLeftward = triggerRect.left - menuWidth - 6;
    const left = openLeftward >= viewportPadding
      ? openLeftward
      : Math.min(window.innerWidth - menuWidth - viewportPadding, Math.max(viewportPadding, triggerRect.left));
    const preferredTop = openLeftward >= viewportPadding ? triggerRect.top - 4 : triggerRect.bottom + 4;
    const top = Math.min(
      window.innerHeight - menuHeight - viewportPadding,
      Math.max(viewportPadding, preferredTop)
    );

    conversationMenuTriggerRef.current = trigger;
    setConversationMenu({ conversationId, top, left });
  };

  const handleConversationMenuKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const items = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]')
    );
    if (items.length === 0) return;

    event.preventDefault();
    const currentIndex = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === 'Home') {
      items[0].focus();
      return;
    }
    if (event.key === 'End') {
      items[items.length - 1].focus();
      return;
    }
    const direction = event.key === 'ArrowDown' ? 1 : -1;
    const nextIndex = currentIndex < 0
      ? 0
      : (currentIndex + direction + items.length) % items.length;
    items[nextIndex].focus();
  };

  const handleDeleteConversation = async (conversationId: string) => {
    const target = conversations.find((item) => item.id === conversationId);
    if (!target) {
      return;
    }

    const allowed = await confirm({
      message: `«${target.title}» حذف شود؟`,
      confirmText: 'حذف',
      cancelText: 'انصراف',
      variant: 'danger'
    });
    if (!allowed) {
      return;
    }

    const deleteSnapshot = captureAuthSnapshot();
    if (deleteSnapshot) {
      try {
        await deleteChatDocuments(deleteSnapshot.userId, conversationId);
      } catch (error) {
        notify.error(error instanceof Error ? error.message : 'حذف فایل‌های گفتگو انجام نشد.');
        return;
      }
      if (!isAuthSnapshotCurrent(deleteSnapshot)) return;
    }

    const remaining = conversations.filter((item) => item.id !== conversationId);
    if (remaining.length === 0) {
      setConversations([]);
      setActiveConversationId('');
      removeLocalConversationCache();
      return;
    }

    const sorted = sortConversations(remaining);
    setConversations(sorted);
    if (activeConversationId === conversationId) {
      setActiveConversationId(sorted[0].id);
    }
  };

  const handleDeleteAllConversations = async () => {
    const confirmed = await confirm({
      message: 'همه گفتگوها حذف شوند؟ این عمل قابل بازگشت نیست.',
      confirmText: 'حذف همه',
      cancelText: 'انصراف',
      variant: 'danger'
    });
    if (!confirmed) {
      return;
    }

    const deleteSnapshot = captureAuthSnapshot();
    if (deleteSnapshot) {
      try {
        await deleteChatDocuments(deleteSnapshot.userId);
      } catch (error) {
        notify.error(error instanceof Error ? error.message : 'حذف فایل‌ها انجام نشد.');
        return;
      }
      if (!isAuthSnapshotCurrent(deleteSnapshot)) return;
    }

    setConversations([]);
    setActiveConversationId('');
    setSidebarOpen(false);
    setInputValue('');
    removeLocalConversationCache();
    navigateToView('chat');
  };

  const handleLogout = async () => {
    const confirmed = await confirm({
      message: 'از حساب خارج می شوی؟ همه اطلاعات گفتگو پاک می شود.',
      confirmText: 'خروج',
      cancelText: 'انصراف',
      variant: 'danger'
    });
    if (!confirmed) {
      return;
    }

    try {
      await safeFetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'include',
        headers: {
          ...(localStorage.getItem('chat_auth_token')
            ? { Authorization: `Bearer ${localStorage.getItem('chat_auth_token')}` }
            : {})
        }
      });
    } catch {
      // Local browser cleanup still completes; the server session expires independently.
    }

    // This account's own cache goes with the logout (as before); the unowned legacy keys are left alone.
    removeLocalConversationCache();
    setActiveStorageUser('');
    setConversationsOwnerId('');
    localStorage.removeItem(PROFILE_KEY);
    localStorage.removeItem('chat_auth_token');
    clearSessionCsrfToken();
    setHasCookieSession(false);

    setProfile(null);
    setLandingStep('landing');
    setAuthMode('signup');
    setRegistrationStep(1);
    setName('');
    setAge('');
    setPhone('');
    setVerificationCode('');
    setErrors({});
    setConversations([]);
    setActiveConversationId('');
    setHasHydratedRemoteConversations(false);
    setSidebarOpen(false);
    setInputValue('');
    setIsSending(false);
    setDocumentUploadState(null);
    setIsRecording(false);
    setReturnToChatAfterAuth(false);
    setHasSavedAccount(Boolean(localStorage.getItem(PROFILES_KEY)));
    if (typeof window !== 'undefined') {
      window.history.replaceState({}, '', '/');
      window.location.href = '/';
    }
  };

  const handleStartRecording = async () => {
    if (!recognitionRef.current) {
      console.warn('[voice-recording] speech recognition unsupported', {
        hasMediaDevices: Boolean(navigator.mediaDevices?.getUserMedia),
        hasMediaRecorder: typeof window.MediaRecorder !== 'undefined',
        supportedMimeType: getSupportedRecordingMimeType() || null,
        userAgent: navigator.userAgent
      });
      notify.warning('مرورگر تو از ضبط صدا پشتیبانی نمی کند.');
      return;
    }

    try {
      await requestMicrophoneAccess();
      recordingActionRef.current = 'idle';
      transcriptRef.current = '';
      liveTranscriptRef.current = '';
      recoverableErrorCountRef.current = 0;
      baseDraftRef.current = inputValue.trim();
      keepRecordingRef.current = true;
      setIsRecording(true);
      recognitionRef.current.start();
    } catch (error) {
      console.warn('[voice-recording] start failed', {
        name: error instanceof DOMException ? error.name : error instanceof Error ? error.name : 'unknown',
        message: error instanceof Error ? error.message : String(error),
        supportedMimeType: getSupportedRecordingMimeType() || null,
        userAgent: navigator.userAgent
      });
      keepRecordingRef.current = false;
      releaseMicStream();
      setIsRecording(false);
      const message =
        error instanceof DOMException && (error.name === 'NotAllowedError' || error.name === 'SecurityError')
          ? 'اجازه دسترسی به میکروفن داده نشد. لطفاً دسترسی میکروفن را فعال کن.'
          : error instanceof Error && error.message === 'MEDIA_DEVICES_UNSUPPORTED'
            ? 'مرورگر تو دسترسی مستقیم به میکروفن را پشتیبانی نمی کند.'
            : 'فعلاً نتوانستم ضبط را شروع کنم. دوباره امتحان کن.';
      notify.error(message);
    }
  };

  // A restart may be pending, which means no session is running and onend will
  // not fire again; finish the stop sequence by hand in that window.
  const finishIfBetweenSessions = () => {
    if (restartTimerRef.current === null) return;
    window.clearTimeout(restartTimerRef.current);
    restartTimerRef.current = null;
    recognitionRef.current?.onend?.(new Event('end'));
  };

  const handleConfirmRecording = () => {
    if (!recognitionRef.current || isFinalizingRecording) {
      return;
    }
    recordingActionRef.current = 'confirm';
    keepRecordingRef.current = false;
    // The recogniser may still be converting the last words; show a busy state
    // until onend fires, with a fallback so the composer can never hang.
    setIsFinalizingRecording(true);
    finishIfBetweenSessions();
    recognitionRef.current.stop();
    window.setTimeout(() => {
      if (recordingActionRef.current === 'confirm') recognitionRef.current?.abort();
    }, 6000);
  };

  const handleCancelRecording = () => {
   if (!recognitionRef.current || isFinalizingRecording) {
     return;
   }
   recordingActionRef.current = 'cancel';
   keepRecordingRef.current = false;
   finishIfBetweenSessions();
   recognitionRef.current.stop();
   releaseMicStream();
 };

 const handleCloseImageGenerator = () => {
   setShowImageGenModal(false);
   setImageGenError('');
   setImageGenStatus('');
 };

 const handleGenerateImageSubmit = async () => {
   const prompt = imageGenPrompt.trim();
   if (prompt.length < 8) {
     setImageGenError('توضیح تصویر را کمی کامل‌تر بنویس.');
     return;
   }
   openImageStudioFromChat({
     version: 1, prompt, mode: 'generate', referenceImageUrls: [], technical: false,
     sourceConversationId: activeConversationId || '', sourceMessageId: ''
   });
   setShowImageGenModal(false);
 };

 const handleSaveProfileSettings = () => {
    if (!profile) {
      return;
    }

    const nextErrors: { name?: string; age?: string } = {};
    const numericAge = parseAgeInput(profileFormAge);

    if (!profileFormName.trim()) {
      nextErrors.name = 'نام نمی‌تواند خالی باشد.';
    }

    if (!profileFormAge || Number.isNaN(numericAge) || numericAge < ageMin) {
      nextErrors.age = `سن باید حداقل ${ageMin} سال باشد.`;
    }

    setProfileFormErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      return;
    }

    const nextProfile: AppProfile = {
      ...profile,
      name: profileFormName.trim(),
      age: numericAge,
      id: profile.id ?? generateUniqueId()
    };

    setProfile(nextProfile);
    localStorage.setItem(PROFILE_KEY, JSON.stringify(nextProfile));
    const savedTheme = localStorage.getItem(THEME_KEY);
    if (!savedTheme) {
      const newDefaultTheme = getDefaultThemeByAge(nextProfile.age);
      applyTheme(newDefaultTheme, false);
    }
    setShowProfileModal(false);
  };

  const renderAuthForm = ({ includeLanding = true }: { includeLanding?: boolean } = {}) => (
    <AuthForm
      includeLanding={includeLanding}
      authMode={authMode}
      landingStep={landingStep}
      registrationStep={registrationStep}
      authTransition={authTransition}
      isCheckingPhone={isCheckingPhone}
      isSendingVerification={isSendingVerification}
      isVerifyingCode={isVerifyingCode}
      isCompletingProfile={isVerifyingCode && registrationStep === 3}
      verificationRetrySeconds={verificationRetrySeconds}
      ageMin={ageMin}
      vianaEnabled={vianaEnabled}
      vianaRedirecting={vianaRedirecting}
      vianaNotice={vianaNotice}
      hasSavedAccount={hasSavedAccount}
      phone={phone}
      verificationCode={verificationCode}
      verificationNotice={verificationNotice}
      verificationNoticeVariant={verificationNoticeVariant}
      name={name}
      age={age}
      errors={errors}
      onPhoneChange={(val) => {
        setPhone(val);
        setVerificationRetrySeconds(0);
        setVerificationNotice('');
        setVerificationNoticeVariant('info');
        setErrors((current) => ({ ...current, phone: undefined }));
      }}
      onVerificationCodeChange={(val) => {
        setVerificationCode(val);
        setErrors((current) => ({ ...current, code: undefined }));
      }}
      onNameChange={(val) => setName(val)}
      onAgeChange={(val) => setAge(val)}
      onRegisterStepOne={handleRegisterStepOne}
      onVerifyCode={handleVerifyCode}
      onResendVerification={handleResendVerification}
      onCompleteProfile={handleCompleteProfile}
      onBackToLanding={() => {
        setAuthTransition('back');
        setLandingStep('landing');
        setErrors({});
        setSignupToken('');
        setVerificationRetrySeconds(0);
        setVerificationNoticeVariant('info');
        setVerificationNotice('');
        window.location.assign('/');
      }}
      onBackToStep1={() => {
        setRegistrationStep(1);
        setVerificationCode('');
        setVerificationRetrySeconds(0);
        setVerificationNotice('');
        setVerificationNoticeVariant('info');
        setErrors({});
      }}
      onBackToStep2={() => {
        setRegistrationStep(2);
        setErrors({});
      }}
      onStartViana={() => {
        setVianaRedirecting(true);
        setVianaNotice(undefined);
        window.location.assign('/api/auth/viana/start');
      }}
    />
  );

  const getConversationDisplayTitle = (conversation: Conversation) => {
    const rawTitle = conversation.title?.trim();
    if (rawTitle && rawTitle !== DEFAULT_TITLE) return rawTitle;
    if (conversation.messages.length > 0) {
      const preview = getConversationPreview(conversation)?.trim();
      if (preview) return preview;
    }
    return 'گفتگوی بدون عنوان';
  };

  const renderSidebarConversation = ({ conversation }: { conversation: Conversation; index: number }) => {
    const isActive = conversation.id === activeConversationId;
    const isEditing = editingId === conversation.id;
    const title = getConversationDisplayTitle(conversation);
    const updatedLabel = formatConversationDate(conversation.updatedAt || conversation.createdAt);

    return (
      <li id={`sidebar-thread-${conversation.id}`} className={`sidebar-thread ${isActive ? 'is-active' : ''}`} key={conversation.id}>
        {isEditing ? (
          <form className="sidebar-thread__rename" onSubmit={(event) => { event.preventDefault(); void finishTitleEdit(conversation.id, true, true); }}>
            <input
              autoFocus
              value={editingTitle}
              maxLength={40}
              dir="auto"
              aria-label="عنوان گفتگو"
              onBlur={() => { void finishTitleEdit(conversation.id, true); }}
              onChange={(event) => setEditingTitle(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.preventDefault();
                  void finishTitleEdit(conversation.id, false);
                  window.requestAnimationFrame(() => focusSidebarConversation(conversation.id));
                }
              }}
            />
          </form>
        ) : (
          <button
            type="button"
            className="sidebar-thread__select"
            onClick={() => {
              setActiveConversationId(conversation.id);
              navigateToConversation(conversation.id);
            }}
            aria-label={`باز کردن گفتگو: ${title}`}
            aria-current={isActive ? 'page' : undefined}
            title={updatedLabel ? `${title} — ${updatedLabel}` : title}
          >
            <span className="sidebar-thread__title" dir="auto">{title}</span>
            {conversation.pinned ? (
              <span className="sidebar-thread__pin" title="سنجاق‌شده" aria-label="سنجاق‌شده">
                <Icon name="pin" size={16} aria-hidden="true" />
              </span>
            ) : null}
          </button>
        )}
        <button
          type="button"
          className={`sidebar-thread__more ${conversationMenu?.conversationId === conversation.id ? 'is-open' : ''}`}
          aria-label={`گزینه‌های گفتگو: ${title}`}
          aria-haspopup="menu"
          aria-expanded={conversationMenu?.conversationId === conversation.id}
          aria-controls={conversationMenu?.conversationId === conversation.id ? 'conversation-context-menu' : undefined}
          title="گزینه‌های گفتگو"
          onClick={(event) => handleConversationMenuToggle(event, conversation.id)}
        >
          <Icon name="more-horizontal" size={18} aria-hidden="true" />
        </button>
      </li>
    );
  };

  const askBlocked = isSending || isRecording || attachments.length > 0 || documentAttachments.length > 0;
  const askChosenByHand = askChoice && askChoice.key === pendingAsk?.key ? askChoice.open : null;
  // Never takes the message box away from a child who is already writing in it.
  const askOpen = Boolean(pendingAsk) && !askBlocked && (askChosenByHand ?? !inputValue.trim());
  // The panel is taller than the message box: keep the words before the question in view.
  useEffect(() => {
    if (!askOpen) return undefined;
    const frame = window.requestAnimationFrame(() => {
      const area = messagesContainerRef.current;
      const replies = area?.querySelectorAll<HTMLElement>('.message-row.assistant .chat-reply__content');
      const reply = replies?.[replies.length - 1];
      if (!area || !reply) return;
      const hidden = reply.getBoundingClientRect().bottom + 40 - area.getBoundingClientRect().bottom;
      if (hidden > 0) area.scrollTop += hidden;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [askOpen, pendingAsk?.key]);

  if (isNotFoundPath) {
    return <NotFound />;
  }

  if (!hasCheckedSession) {
    return null;
  }

  if (!profile) {
    return (
      <div className="app-shell auth-shell auth-shell--brand">
        <div className="auth-stage">
          <AuthAside />
          {renderAuthForm()}
        </div>
      </div>
    );
  }

  const shouldShowSendAction = inputValue.trim().length > 0 || attachments.length > 0 || documentAttachments.length > 0;
  const canSendMessage = !isRecording && !isSending && shouldShowSendAction;
  const isEmptyConversation = currentView === 'chat' && !conversationLoadingId && !isSending && visibleMessages.length === 0;
  const welcomeReady = Boolean(profile?.id) && conversationsOwnerId === String(profile?.id) &&
    (conversations.length > 0 || hasHydratedRemoteConversations);
  const isFirstChatVisit = welcomeReady && conversations.length === 0;
  const imagePromptLength = imageGenPrompt.trim().length;
  const canSubmitImagePrompt = imagePromptLength > 0 && !isGeneratingImage;
  const currentPathname = window.location.pathname;
  const mobileConversationTitle = activeConversation?.title || (conversationLoadingId ? 'در حال بارگذاری گفتگو…' : 'گفتگوی جدید');
  const desktopHeaderTitle = activeConversation?.title && activeConversation.title !== DEFAULT_TITLE
    ? activeConversation.title
    : conversationLoadingId
      ? 'در حال بارگذاری گفتگو…'
      : 'گفتگوی جدید';

  return (
    <div ref={chatShellRef} className={`app-shell chat-shell chat-workspace view-${currentView} ${sidebarOpen ? 'sidebar-open' : 'sidebar-closed'} ${isMobileKeyboardOpen ? 'is-keyboard-open' : ''} ${shouldShowSendAction || isRecording ? 'has-draft' : ''}`}>
      {currentView !== 'chat' ? (
        <>
          <div className="bg-blob blob-pink" />
          <div className="bg-blob blob-orange" />
          <div className="bg-blob blob-yellow" />
          <div className="bg-blob blob-purple" />
        </>
      ) : null}
      {currentView === 'chat' ? <a className="app-skip-link" href="#chat-composer-input">رفتن به کادر پیام</a> : null}
      {currentView === 'chat' && conversationSearchOpen ? (() => {
        const searchQuery = conversationSearchTerm.trim();
        const searchModalResults = searchQuery
          ? visibleConversations
          : orderedConversations.slice(0, 7).map((conversation, index) => ({ conversation, index }));
        const handleSearchResultClick = (conversationId: string) => {
          setActiveConversationId(conversationId);
          closeConversationSearch();
          navigateToConversation(conversationId);
        };
        const handleSearchKeyDown = (event: React.KeyboardEvent) => {
          if (event.key === 'Tab') {
            const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button, input'))
              .filter((element) => !element.hasAttribute('disabled') && element.getClientRects().length > 0);
            const first = controls[0];
            const last = controls[controls.length - 1];
            if (first && last && (event.shiftKey ? document.activeElement === first : document.activeElement === last)) {
              event.preventDefault();
              (event.shiftKey ? last : first).focus();
            }
          } else if (event.key === 'ArrowDown') {
            event.preventDefault();
            setConversationSearchActiveIndex((prev) =>
              searchModalResults.length ? Math.min(prev + 1, searchModalResults.length - 1) : -1
            );
          } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            setConversationSearchActiveIndex((prev) => Math.max(prev - 1, -1));
            if (conversationSearchActiveIndex <= 0) {
              conversationSearchInputRef.current?.focus();
            }
          } else if (event.key === 'Enter' && conversationSearchActiveIndex >= 0) {
            const target = searchModalResults[conversationSearchActiveIndex];
            if (target) handleSearchResultClick(target.conversation.id);
          } else if (event.key === 'Escape') {
            event.preventDefault();
            closeConversationSearch();
          }
        };
        return (
        <div
          className="conversation-search-modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target !== event.currentTarget) return;
            closeConversationSearch();
          }}
        >
          <section
            id="conversation-search-modal"
            className="conversation-search-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="conversation-search-modal-title"
            onMouseDown={(event) => event.stopPropagation()}
            onKeyDown={handleSearchKeyDown}
          >
            <div className="conversation-search-modal__header">
              <h2 id="conversation-search-modal-title">جستجوی گفتگوها</h2>
              <button
                type="button"
                className="conversation-search-modal__close"
                onClick={closeConversationSearch}
                aria-label="بستن جستجوی گفتگوها"
                title="بستن"
              >
                <Icon name="x-close" size={20} aria-hidden="true" />
              </button>
            </div>

            <div className="conversation-search-modal__field" role="search">
              <Icon name="search" size={20} aria-hidden="true" />
              <input
                ref={conversationSearchInputRef}
                type="search"
                dir="rtl"
                value={conversationSearchTerm}
                onChange={(event) => {
                  setConversationSearchTerm(event.target.value);
                  setConversationSearchActiveIndex(-1);
                }}
                placeholder="جستجوی گفتگوها…"
                aria-label="جستجو در گفتگوها"
                autoComplete="off"
              />
              {conversationSearchTerm ? (
                <button
                  type="button"
                  className="conversation-search-modal__clear"
                  onClick={() => {
                    setConversationSearchTerm('');
                    setConversationSearchActiveIndex(-1);
                    conversationSearchInputRef.current?.focus();
                  }}
                  aria-label="پاک کردن جستجو"
                  title="پاک کردن"
                >
                  <Icon name="x-close" size={16} aria-hidden="true" />
                </button>
              ) : null}
            </div>

            <div className="conversation-search-modal__results" aria-live="polite">
              <div className="conversation-search-modal__results-heading">
                <span>{searchQuery ? 'نتایج جستجو' : 'گفتگوهای اخیر'}</span>
                <span>{new Intl.NumberFormat('fa-IR').format(searchModalResults.length)}</span>
              </div>

              {searchModalResults.length > 0 ? (
                <div className="conversation-search-modal__result-list">
                  {searchModalResults.map(({ conversation }, listIndex) => (
                    <button
                      key={conversation.id}
                      type="button"
                      className={`conversation-search-modal__result${conversationSearchActiveIndex === listIndex ? ' is-active' : ''}`}
                      onClick={() => handleSearchResultClick(conversation.id)}
                      tabIndex={0}
                    >
                      <span className="conversation-search-modal__result-icon" aria-hidden="true">
                        <Icon name="chat-bubble" size={20} />
                      </span>
                      <span className="conversation-search-modal__result-copy">
                        <strong>{getConversationDisplayTitle(conversation)}</strong>
                        <small>{conversation.messages.length > 0 ? getConversationPreview(conversation) : 'بدون پیام'}</small>
                      </span>
                      <time dateTime={conversation.updatedAt}>{formatConversationDate(conversation.updatedAt)}</time>
                    </button>
                  ))}
                </div>
              ) : searchQuery ? (
                <div className="conversation-search-modal__empty">
                  <span className="conversation-search-modal__empty-icon" aria-hidden="true">
                    <Icon name="search" size={22} />
                  </span>
                  <strong>گفتگویی پیدا نشد</strong>
                  <span>عبارت دیگری را امتحان کن.</span>
                </div>
              ) : (
                <div className="conversation-search-modal__empty">
                  <span className="conversation-search-modal__empty-icon" aria-hidden="true">
                    <Icon name="chat-bubble" size={22} />
                  </span>
                  <strong>هنوز گفتگویی نداری</strong>
                  <span>اولین گفتگو را شروع کن.</span>
                </div>
              )}
            </div>
          </section>
        </div>
        );
      })() : null}

      {imagePreview ? (
        <div className="image-lightbox" role="dialog" aria-modal="true" aria-label="پیش‌نمایش تصویر" onClick={() => setImagePreview(null)}>
          <div className="image-lightbox-panel" onClick={(event) => event.stopPropagation()}>
            <div className="image-lightbox-toolbar">
              <a className="image-lightbox-action" href={imagePreview.src} download={imagePreview.downloadName}>
                دانلود
              </a>
              <a className="image-lightbox-icon" href={imagePreview.src} target="_blank" rel="noreferrer" aria-label="باز کردن در تب جدید" title="باز کردن">
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M14 4h6v6" />
                  <path d="M10 14 20 4" />
                  <path d="M20 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h4" />
                </svg>
              </a>
              <button className="image-lightbox-icon" type="button" onClick={() => setImagePreview(null)} aria-label="بستن" title="بستن">
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M18 6 6 18" />
                  <path d="m6 6 12 12" />
                </svg>
              </button>
            </div>
            <img src={imagePreview.src} alt={imagePreview.alt} />
          </div>
        </div>
      ) : null}

      <div className={`chat-card ${isEmptyConversation ? 'chat-card--empty' : ''} ${currentView === 'support' ? 'chat-card--support' : ''}`}>
        {profile?.id && currentView !== 'support' && supportIssue ? (
          <button
            type="button"
            className="support-launcher"
            onClick={openSupport}
            aria-label="گزارش مشکل اخیر برای پشتیبانی"
            title="گزارش این مشکل"
          >
            <Icon name="alert-triangle" size={19} aria-hidden="true" />
            <span className="support-launcher__indicator" aria-hidden="true" />
          </button>
        ) : null}
        {/* Warning banner for users logged in without a JWT token (pre-fix session) */}
        {!hasAuthToken && (
          <div className="auth-token-warning" style={{
            background: '#fff3cd',
            color: '#856404',
            padding: '8px 16px',
            fontSize: '13px',
            textAlign: 'center',
            borderBottom: '1px solid #ffc107',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '8px',
            flexShrink: 0
          }}>
            <Icon name="info-circle" size="1.1em" aria-hidden="true" />
            <span>توکن احراز هویت شما ذخیره نشده. برای استفاده از ساخت عکس، لطفاً یک‌بار خارج و دوباره وارد شوید.</span>
            <button
              type="button"
              onClick={handleLogout}
              style={{
                background: '#ffc107',
                border: 'none',
                borderRadius: '4px',
                padding: '4px 12px',
                cursor: 'pointer',
                fontSize: '12px',
                fontWeight: 'bold',
                color: '#856404',
                whiteSpace: 'nowrap'
              }}
            >
              خروج و ورود مجدد
            </button>
          </div>
        )}
        {currentView === 'chat' ? (
          <>
            <h1 className="visually-hidden">گفتگو با دستیار هوش مصنوعی دانوآ</h1>
            <header className="chat-desktop-header" aria-label="نوار بالای گفتگو">
              <div className="chat-desktop-header__title">
                {!isEmptyConversation ? <strong dir="auto" title={desktopHeaderTitle}>{desktopHeaderTitle}</strong> : null}
              </div>
            </header>
            <header className="chat-mobile-header" aria-label="گفتگوی جاری">
              <button
                ref={chatSidebarToggleRef}
                type="button"
                className="chat-sidebar-launcher"
                onClick={() => setSidebarOpen(true)}
                aria-label="باز کردن پنل گفتگوها"
                title="باز کردن پنل گفتگوها"
                aria-expanded={sidebarOpen}
                aria-controls="chat-history-sidebar"
                aria-haspopup="dialog"
              >
                <Icon name="menu-two-line" size={20} aria-hidden="true" />
              </button>
              <div className="chat-mobile-header__title">
                <span>دانوآ / گفتگو</span>
                <strong dir="auto" title={mobileConversationTitle}>
                  {mobileConversationTitle}
                </strong>
              </div>
              {!isEmptyConversation ? (
                <button
                  type="button"
                  className="chat-mobile-header__new"
                  onClick={() => void handleCreateConversation()}
                  aria-label="گفتگوی جدید"
                  title="گفتگوی جدید"
                >
                  <Icon name="new-chat" size={20} aria-hidden="true" />
                </button>
              ) : null}
            </header>
          </>
        ) : null}

        {currentView === 'chat' ? (
          <ChatSidebar
            sidebarOpen={sidebarOpen}
            isDesktopLayout={isDesktopChatLayout()}
            onToggleSidebar={handleToggleSidebar}
            onCreateConversation={() => void handleCreateConversation()}
            visibleConversations={visibleConversations}
            orderedConversations={orderedConversations}
            pinnedConversations={sidebarPinnedConversations}
            todayConversations={sidebarToday}
            yesterdayConversations={sidebarYesterday}
            last7DaysConversations={sidebarLast7Days}
            olderConversations={sidebarOlder}
            isNewChatActive={!activeConversationId && currentView === 'chat'}
            hasHydratedRemoteConversations={hasHydratedRemoteConversations}
            profile={profile}
            onOpenStudio={openStudioFromChat}
            onOpenNoaWallet={handleOpenNoaWallet}
            onOpenSupport={openSupport}
            onOpenSettings={handleOpenSettings}
            noaBalance={noaWallet.wallet?.availableBalance}
            conversationSearchOpen={conversationSearchOpen}
            conversationSearchTerm={conversationSearchTerm}
            onOpenSearch={() => {
              setConversationSearchTerm('');
              setConversationSearchActiveIndex(-1);
              setConversationSearchOpen(true);
            }}
            conversationSearchToggleRef={conversationSearchToggleRef}
            renderSidebarConversation={renderSidebarConversation}
          >
        {conversationMenu && conversationMenuTarget ? (
          <div
            id="conversation-context-menu"
            ref={conversationMenuRef}
            className="conversation-context-menu"
            role="menu"
            aria-label={`مدیریت گفتگو: ${conversationMenuTarget.title || DEFAULT_TITLE}`}
            style={{ top: conversationMenu.top, left: conversationMenu.left }}
            onClick={(event) => event.stopPropagation()}
            onKeyDown={handleConversationMenuKeyDown}
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                setConversationMenu(null);
              }
            }}
          >
            <button
              type="button"
              role="menuitemcheckbox"
              aria-checked={conversationMenuTarget.pinned}
              className={conversationMenuTarget.pinned ? 'is-active' : ''}
              onClick={() => {
                const targetId = conversationMenuTarget.id;
                setConversationMenu(null);
                updateConversation(targetId, (item) => ({
                  ...item,
                  pinned: !item.pinned,
                  updatedAt: new Date().toISOString()
                }));
                window.requestAnimationFrame(() => focusSidebarConversation(targetId));
              }}
            >
              <span className="conversation-context-menu__icon" aria-hidden="true">
                <Icon name="pin" size={18} />
              </span>
              <span>{conversationMenuTarget.pinned ? 'برداشتن سنجاق' : 'سنجاق کردن گفتگو'}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const target = conversationMenuTarget;
                setConversationMenu(null);
                finishedTitleEditRef.current = null;
                setEditingId(target.id);
                setEditingTitle(target.title || DEFAULT_TITLE);
              }}
            >
              <span className="conversation-context-menu__icon" aria-hidden="true">
                <Icon name="edit" size={18} />
              </span>
              <span>تغییر نام گفتگو</span>
            </button>
            <span className="conversation-context-menu__separator" role="separator" />
            <button
              type="button"
              role="menuitem"
              className="is-danger"
              onClick={() => {
                const targetId = conversationMenuTarget.id;
                setConversationMenu(null);
                void handleDeleteConversation(targetId);
              }}
            >
              <span className="conversation-context-menu__icon" aria-hidden="true">
                <Icon name="delete" size={18} />
              </span>
              <span>حذف گفتگو</span>
            </button>
          </div>
        ) : null}
          </ChatSidebar>
        ) : null}
        <Suspense fallback={<StudioRouteFallback />}>
          {currentView === 'support' ? <SupportCenter onBackToChat={() => navigateToView('chat')} /> : null}
          {currentView === 'studio' ? <StudioPage onBackToHome={() => navigateToView('chat')} onOpenAnimation={openAnimationMaker} onOpenStory={openStoryMaker} onOpenCharacters={openCharacterMaker} onOpenStoryboard={openStoryboardMaker} onOpenImage={openImageStudioFromStudio} onOpenVideo={openVideoStudio} onOpenDirectVideo={openDirectSceneVideo} walletBalance={noaWallet.wallet?.availableBalance ?? null} onOpenWallet={handleOpenNoaWallet} onOpenStoryWorkspace={openStoryWorkspace} childName={profile?.name} /> : null}
          {currentView === 'animation' ? <AnimationMakerPage onBack={returnToStudio} onOpenCharacterMaker={openCharacterMakerFromStory} /> : null}
          {currentView === 'story' ? <StoryMakerPage onBack={returnToStudio} workspaceId={getStoryWorkspaceIdFromPath(currentPathname)} onOpenWorkspace={openStoryWorkspace} onOpenCharacterMaker={openCharacterMakerFromStory} /> : null}
          {currentView === 'characters' ? <CharacterMakerPage onBack={returnToStudio} onOpenStoryboard={openStoryboardMaker} /> : null}
          {currentView === 'storyboard' ? <StoryboardMakerPage onBack={returnToStudio} onOpenDirectVideo={openDirectSceneVideo} /> : null}
          {currentView === 'images' ? <ImageStudio key={profile?.id ? String(profile.id) : 'anonymous'} onBack={window.history.state?.danaoStudioReturnPath ? returnToChatFromStudio : currentPathname === '/studio/image' ? returnToStudio : returnToChatFromStudio} backLabel={window.history.state?.danaoStudioReturnPath ? 'بازگشت به گفتگو' : currentPathname === '/studio/image' ? 'بازگشت به استودیو' : 'بازگشت به چت'} walletBalance={noaWallet.wallet?.availableBalance ?? null} onOpenWallet={handleOpenNoaWallet} onInsufficientBalance={setInsufficientBalance} /> : null}
          {currentView === 'video' ? <VideoGenerationPage onBack={returnToStudio} onInsufficientBalance={setInsufficientBalance} /> : null}
          {currentView === 'direct-video' ? <DirectSceneVideoPage onBack={returnToStudio} /> : null}
        </Suspense>
        {false ? (
          <main className="generate-page">
            <header className="generate-page-header">
              <button
                className="generate-page-back"
                type="button"
                onClick={handleBackToHome}
                aria-label="بازگشت به گفتگوها"
                title="بازگشت"
              >
                <svg className="chat-header-icon" viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M15 18 9 12l6-6" />
                </svg>
              </button>
              <div>
                <span>ابزار خلاقیت</span>
                <h1>ساخت تصویر</h1>
              </div>
            </header>

            <section className="generate-page-card">
              <div className="image-gen-hero" aria-hidden="true">
                <span className="image-gen-glow" />
                <span className="image-gen-orb">
                  <span className="image-gen-wand" aria-hidden="true">
                    <Icon name="sparkle" size={32} />
                  </span>
                </span>
                <Icon name="sparkle" size={12} className="image-gen-star image-gen-star--one" aria-hidden="true" />
                <Icon name="sparkle" size={9} className="image-gen-star image-gen-star--two" aria-hidden="true" />
                <Icon name="sparkle" size={8} className="image-gen-star image-gen-star--three" aria-hidden="true" />
              </div>

              <div className="image-gen-copy">
                <h2>چی می‌خوای بسازی؟</h2>
                <p>سوژه، سبک، رنگ و حس تصویر را کوتاه و روشن بنویس.</p>
              </div>

              <div className="image-gen-examples" aria-label="نمونه پرامپت‌ها">
                {IMAGE_PROMPT_EXAMPLES.map((example) => (
                  <button
                    key={example}
                    type="button"
                    onClick={() => {
                      setImageGenPrompt(example);
                      setImageGenError('');
                    }}
                    disabled={isGeneratingImage}
                  >
                    {example}
                  </button>
                ))}
              </div>

              <label className="image-gen-field">
                <textarea
                  dir="rtl"
                  value={imageGenPrompt}
                  onChange={(event) => {
                    setImageGenPrompt(event.target.value.slice(0, IMAGE_PROMPT_MAX_LENGTH));
                    setImageGenError('');
                  }}
                  onKeyDown={(event) => {
                    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
                      event.preventDefault();
                      void handleGenerateImageSubmit();
                    }
                  }}
                  placeholder="مثلاً: یک گربه فضایی بامزه، سبک سه‌بعدی، رنگ‌های شاد، نور نرم"
                  disabled={isGeneratingImage}
                  aria-label="توضیح تصویر"
                  maxLength={IMAGE_PROMPT_MAX_LENGTH}
                />
              </label>

              <div className="image-gen-meta">
                <span>{imagePromptLength}/{IMAGE_PROMPT_MAX_LENGTH}</span>
                <span>Ctrl + Enter برای ساخت</span>
              </div>

              {imageGenStatus ? <div className="image-gen-status">{imageGenStatus}</div> : null}
              {imageGenError ? <div className="image-gen-error">{imageGenError}</div> : null}

              <Button
                type="button"
                className="image-gen-submit generate-page-submit"
                onClick={handleGenerateImageSubmit}
                disabled={!canSubmitImagePrompt}
              >
                <span>{isGeneratingImage ? 'در حال ساخت...' : 'ساخت تصویر'}</span>
                <Icon name="sparkle" size="1.1em" aria-hidden="true" />
              </Button>
            </section>
          </main>
        ) : null}
        {currentView === 'profile' ? (
          <ProfilePage
            profile={profile}
            signedIn={Boolean(hasAuthToken && profile.id)}
            profileFormName={profileFormName}
            profileFormAge={profileFormAge}
            profileFormErrors={profileFormErrors}
            onNameChange={(event) => setProfileFormName(event.target.value)}
            onAgeChange={(event) => setProfileFormAge(filterLocalizedDigits(event.target.value))}
            onSave={handleSaveProfileSettings}
            onSaved={() => notify.success('تغییرات با موفقیت ذخیره شد')}
            onDeleteAll={handleDeleteAllConversations}
            onLogout={handleLogout}
            colorMode={colorMode}
            onColorModeChange={handleColorModeChange}
            textSize={textSize}
            onTextSizeChange={persistTextSize}
            walletBalance={noaWallet.wallet?.availableBalance ?? null}
            walletLoading={noaWallet.loading}
            onOpenWallet={handleOpenNoaWallet}
            onOpenStudio={() => navigateToView('studio')}
            onBack={handleBackToHome}
            conversationCount={conversations.length}
            personalization={hasAuthToken && profile.id ? <Suspense fallback={null}><PersonalizationSettings /></Suspense> : null}
            notifications={<BroadcastMessageLayer userId={profile.id} enabled={Boolean(hasAuthToken && profile.id)} placement="profile" />}
          />
        ) : null}
        {currentView === 'noa' ? (
          <NoaPage
            wallet={noaWallet.wallet}
            walletLoading={noaWallet.loading}
            walletError={noaWallet.error}
            onRefreshWallet={noaWallet.refresh}
            onRefreshAll={() => void refreshNoaWorkspace()}
            refreshVersion={noaRefreshVersion}
            onBack={handleBackToHome}
          />
        ) : null}
        <InsufficientBalanceDialog
          open={Boolean(insufficientBalance)}
          billingError={insufficientBalance}
          onClose={() => setInsufficientBalance(null)}
          onOpenWallet={handleOpenNoaWalletFromInsufficientBalance}
          dailyFree={noaWallet.wallet?.dailyFree ?? null}
        />
        <StarterIdeasDialog
          open={starterIdeasOpen}
          onClose={() => setStarterIdeasOpen(false)}
          onSelectIdea={handleSelectStarterIdea}
        />
        {currentView === 'chat' && sidebarOpen && !isDesktopChatLayout() ? (
          <button
            className="sidebar-hitbox"
            type="button"
            aria-label="بستن تاریخچه گفتگوها"
            tabIndex={-1}
            onClick={() => setSidebarOpen(false)}
          />
        ) : null}

        {showProfileModal ? (
          <Dialog open={showProfileModal} title="تنظیمات پروفایل" onClose={() => setShowProfileModal(false)} showFooter={false}>
            <div className="profile-modal">
              <ProfileForm
                profile={profile}
                profileFormName={profileFormName}
                profileFormAge={profileFormAge}
                profileFormErrors={profileFormErrors}
                onNameChange={(event) => setProfileFormName(event.target.value)}
                onAgeChange={(event) => setProfileFormAge(filterLocalizedDigits(event.target.value))}
                onSave={() => { handleSaveProfileSettings(); notify.success('تغییرات ذخیره شد'); }}
                onDeleteAll={handleDeleteAllConversations}
                onLogout={handleLogout}
                colorMode={colorMode}
                onColorModeChange={handleColorModeChange}
                  textSize={textSize}
                  onTextSizeChange={persistTextSize}
              />

              <div className="modal-buttons">
                <Button type="button" variant="danger" onClick={() => setShowProfileModal(false)}>
                  انصراف
                </Button>
              </div>
            </div>
          </Dialog>
        ) : null}
        {showSettingsAuthModal ? (
          <Dialog
            open={showSettingsAuthModal}
            title="ورود / ثبت‌نام"
            onClose={() => {
              setShowSettingsAuthModal(false);
              setReturnToChatAfterAuth(false);
              setErrors({});
              setVerificationCode('');
              setSignupToken('');
            }}
            showFooter={false}
          >
            {renderAuthForm({ includeLanding: false })}
          </Dialog>
        ) : null}

       {showImageGenModal ? (
         <Dialog open={showImageGenModal} title="ساخت تصویر" onClose={handleCloseImageGenerator} showFooter={false}>
           <div className="image-gen-modal">
             <div className="image-gen-hero" aria-hidden="true">
               <span className="image-gen-glow" />
               <span className="image-gen-orb">
                 <span className="image-gen-wand" aria-hidden="true">
                    <Icon name="sparkle" size={32} />
                  </span>
               </span>
               <Icon name="sparkle" size={12} className="image-gen-star image-gen-star--one" aria-hidden="true" />
               <Icon name="sparkle" size={9} className="image-gen-star image-gen-star--two" aria-hidden="true" />
               <Icon name="sparkle" size={8} className="image-gen-star image-gen-star--three" aria-hidden="true" />
             </div>

             <div className="image-gen-copy">
               <h2>چی می‌خوای بسازی؟</h2>
               <p>سوژه، سبک، رنگ و حس تصویر را کوتاه و روشن بنویس.</p>
             </div>

             <div className="image-gen-examples" aria-label="نمونه پرامپت‌ها">
               {IMAGE_PROMPT_EXAMPLES.map((example) => (
                 <button
                   key={example}
                   type="button"
                   onClick={() => {
                     setImageGenPrompt(example);
                     setImageGenError('');
                   }}
                   disabled={isGeneratingImage}
                 >
                   {example}
                 </button>
               ))}
             </div>

             <label className="image-gen-field">
               <textarea
                 dir="rtl"
                 value={imageGenPrompt}
                 onChange={(event) => {
                   setImageGenPrompt(event.target.value.slice(0, IMAGE_PROMPT_MAX_LENGTH));
                   setImageGenError('');
                 }}
                 onKeyDown={(event) => {
                   if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
                     event.preventDefault();
                     void handleGenerateImageSubmit();
                   }
                 }}
                 placeholder="مثلاً: یک گربه فضایی بامزه، سبک سه‌بعدی، رنگ‌های شاد، نور نرم"
                 disabled={isGeneratingImage}
                 aria-label="توضیح تصویر"
                 maxLength={IMAGE_PROMPT_MAX_LENGTH}
               />
             </label>

             <div className="image-gen-meta">
               <span>{imagePromptLength}/{IMAGE_PROMPT_MAX_LENGTH}</span>
               <span>Ctrl + Enter برای ساخت</span>
             </div>

             {imageGenStatus ? <div className="image-gen-status">{imageGenStatus}</div> : null}
             {imageGenError ? <div className="image-gen-error">{imageGenError}</div> : null}

             <Button
               type="button"
               className="image-gen-submit"
               onClick={handleGenerateImageSubmit}
               disabled={!canSubmitImagePrompt}
             >
               <span>{isGeneratingImage ? 'در حال ساخت...' : 'بساز'}</span>
               <Icon name="sparkle" size="1.1em" aria-hidden="true" />
             </Button>
           </div>
         </Dialog>
       ) : null}

        {currentView === 'chat' ? (
        <main id="chat-messages" className="messages-area" ref={messagesContainerRef} tabIndex={-1} aria-live="polite" aria-busy={isSending}>
          {visibleMessages.length ? (
            visibleMessages.map((message, index) => (
              <ChatMessageItem
                key={`${message.timestamp}-${index}`}
                message={message}
                index={index}
                isLastAssistant={message.role === 'assistant' && index === lastAssistantMessageIndex}
                isSending={isSending}
                documentUploadStatuses={documentUploadState && message.id === documentUploadState.messageId ? documentUploadState.statuses : undefined}
                renderBotAvatar={renderBotAvatar}
                onRetryStreamMessage={(msg) => void handleRetryStreamMessage(msg)}
                onFeedback={handleMessageFeedback}
                onOpenStudio={openImageStudioFromChat}
                onOpenNoaWallet={handleOpenNoaWallet}
                onSendMessage={(val) => void handleSendMessage(val)}
                onSearchDeeper={webSearch.options.levels.some((item) => item.level === 'high') ? (msg) => {
                  const asked = visibleMessages.slice(0, visibleMessages.indexOf(msg)).reverse().find((item) => item.role === 'user')?.content?.trim();
                  if (asked) void handleSendMessage(asked, { webSearchLevel: 'high' });
                } : undefined}
                onOpenImagePreview={setImagePreview}
                question={message.role === 'assistant' ? visibleMessages.slice(0, index).reverse().find((item) => item.role === 'user')?.content : undefined}
                askState={pendingAsk && index === visibleMessages.length - 1 ? {
                  isOpen: askOpen,
                  onOpen: askBlocked ? undefined : () => setAskChoice({ key: pendingAsk.key, open: true })
                } : undefined}
              />
            ))
          ) : conversationLoadingId ? (
            <div className="empty-state chat-empty-state" role="status" aria-label="در حال بارگذاری گفتگو">
              <div className="conversation-loading-spinner" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="32" height="32" fill="none" stroke="#630ed4" strokeWidth="2">
                  <path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83" />
                </svg>
              </div>
              <strong>در حال بارگذاری گفتگو...</strong>
            </div>
          ) : welcomeReady ? (
            <ChatWelcome
              key={welcomeRevision}
              name={profile?.name}
              isFirstVisit={isFirstChatVisit}
            />
          ) : null}

          {isSending && !visibleMessages.some((message) => message.streamStatus === 'streaming') ? (
            <div className="message-row chatgpt-message-row assistant">
              <div className="bubble markdown-body chatgpt-assistant-body">
                <ChatReplyIdentity avatar={renderBotAvatar()} isWaiting />
                <div className="chat-reply__content" dir="rtl">
                  <ChatWaiting />
                </div>
              </div>
            </div>
          ) : null}
          <div ref={messagesSpacerRef} className="messages-scroll-spacer" aria-hidden="true" />
          <div className="chat-jump-bottom-anchor" aria-live="off">
            {showJumpToBottom ? (
              <button type="button" className={`chat-jump-bottom ${isSending ? 'is-busy' : ''} ${unseenReply ? 'has-new' : ''}`} onClick={(event) => { const usedKeyboard = event.currentTarget.matches(':focus-visible'); scrollToBottom(); if (usedKeyboard) messagesContainerRef.current?.focus({ preventScroll: true }); }} aria-label={unseenReply ? 'جواب تازه؛ رفتن به آخر گفتگو' : isSending ? 'آخرین پیام (دانوآ داره می‌نویسه)' : 'آخرین پیام'} title="رفتن به آخر گفتگو">
                <span className="chat-jump-bottom__dots" aria-hidden="true"><i /><i /><i /></span>
                <Icon className="chat-jump-bottom__arrow" name="arrow-down" size={18} aria-hidden="true" />
                <span className="chat-jump-bottom__label">{unseenReply ? 'جواب تازه' : 'آخرین پیام'}</span>
              </button>
            ) : hasResume ? (
              <button type="button" className="chat-resume-reading" onClick={resumeReading}>
                <Icon name="arrow-up" size={14} aria-hidden="true" />
                <span>ادامه از جای قبلی</span>
              </button>
            ) : null}
          </div>
        </main>
       ) : null}

        {currentView === 'chat' ? (
          <ChatInputBar
            attachments={attachments}
            documentAttachments={documentAttachments}
            isMobileKeyboardOpen={isMobileKeyboardOpen}
            onRemoveDocument={handleRemoveDocument}
            onRetryUpload={handleRetryUpload}
            onRemoveAttachment={handleRemoveImage}
            isRecording={isRecording}
            isSending={isSending}
            shouldShowSendAction={shouldShowSendAction}
            canSendMessage={canSendMessage}
            inputValue={inputValue}
            codeMode={chatCodeMode && attachments.length === 0}
            onToggleCodeMode={() => setChatCodeMode((enabled) => !enabled)}
            onInputChange={handleComposerInputChange}
            onSendMessage={() => void handleSendMessage()}
            onStopResponse={handleStopResponse}
            onStartRecording={handleStartRecording}
            onConfirmRecording={handleConfirmRecording}
            onCancelRecording={handleCancelRecording}
            isFinalizingRecording={isFinalizingRecording}
            attachmentMenuOpen={attachmentMenuOpen}
            onAttachmentMenuOpenChange={setAttachmentMenuOpen}
            onPickImage={handlePickImageClick}
            onPickCamera={handlePickCameraClick}
            onPickFile={handlePickFileClick}
            onStartFileSummary={handleStartFileSummary}
            cameraInputRef={cameraInputRef}
            imageInputRef={imageInputRef}
            fileInputRef={fileInputRef}
            imageAccept={imageAccept}
            onImageSelect={handleImageSelect}
            onFileSelect={handleFileSelect}
            onDropFiles={handleDroppedFiles}
            messageInputRef={messageInputRef}
            attachmentBoxRef={attachmentBoxRef}
            inputAreaRef={inputAreaRef}
            setIsMobileKeyboardOpen={setIsMobileKeyboardOpen}
            keyboardDismissedWhileFocusedRef={keyboardDismissedWhileFocusedRef}
            showStarterTools={isEmptyConversation && welcomeReady && !isRecording}
            onOpenStarterIdeas={openStarterIdeas}
            starterIdeasOpen={starterIdeasOpen}
            askPanel={askOpen && pendingAsk ? (
              <AskPanel
                key={pendingAsk.key}
                questions={pendingAsk.questions}
                onAnswer={(answer) => void handleSendMessage(answer)}
                onClose={() => {
                  setAskChoice({ key: pendingAsk.key, open: false });
                  window.requestAnimationFrame(() => messageInputRef.current?.focus());
                }}
                onTyping={(typing) => {
                  if (!typing) setIsMobileKeyboardOpen(false);
                  else if (window.matchMedia('(max-width: 1199px), (pointer: coarse)').matches) setIsMobileKeyboardOpen(true);
                }}
              />
            ) : null}
            webSearch={webSearch.available ? {
              on: webSearch.on && attachments.length === 0 && documentAttachments.length === 0,
              onToggle: webSearch.setOn,
              onBlockedClick: (reason: string) => notify.info(reason),
              disabledReason: attachments.length > 0 || documentAttachments.length > 0
                ? 'وقتی فایل یا عکس همراه پیامته، نمی‌تونم تو اینترنت بگردم.'
                : isSending
                  ? 'تا پایان پاسخ صبر کن.'
                  : undefined
            } : undefined}
          />
        ) : null}
      </div>
    </div>
  );
};

export default ChatApp;
