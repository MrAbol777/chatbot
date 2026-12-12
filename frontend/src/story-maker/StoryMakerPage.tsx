import { FormEvent, KeyboardEvent, type ButtonHTMLAttributes, type ReactNode, useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Button, Dialog, useNotification } from '../design-system/components';
import IdeaBuilderDialog, { type IdeaPart } from '../studio/IdeaBuilderDialog';
import { PUBLIC_ASSETS } from '../config/publicAssets';
import Icon from '../components/Icon';
import { clarifyStoryBrief, createStoryWorkspace, generateStoryScenario, getStoryWorkspace, listStoryWorkspaces, prepareStoryBrief, prepareStoryPreview, updateStoryWorkspace } from './storyMaker.api';
import StoryEditorDialog from './StoryEditorDialog';
import StoryWormGame from './StoryWormGame';
import type { StoryAddedCharacter, StoryBrief, StoryContext, StoryDraft, StoryPlanPreview, StoryScenario, StoryVersion, StoryWorkspace, StoryWorkspaceStatus } from './storyMaker.types';
import './StoryMakerPage.css';

type Props = { onBack: () => void; workspaceId?: string; onOpenWorkspace?: (id: string, mode?: 'push' | 'replace') => void; onOpenCharacterMaker?: (scenario: string, title?: string) => void };
type StoryTab = 'create' | 'history';
type StoryFlow = 'idea' | 'preview';
type WaitingMode = 'preview' | 'optimization';
type OptimizationPhase = 'checking' | 'updating' | 'complete';
type StoryHistoryItem = { id: string; title: string; idea: string; scenario: string; scenes: number; createdAt: string; story?: StoryScenario; versions?: StoryVersion[]; workspaceId?: string };
type StoryPendingItem = { id: string; draft: StoryDraft; brief: StoryBrief; briefAnswers: Record<string, string>; plan: StoryPlanPreview; characterNames: string[]; characterDetails?: StoryAddedCharacter[]; createdAt: string; updatedAt: string };
type CharacterEditorItem = StoryAddedCharacter & { isNew: boolean };
const STORY_HISTORY_STORAGE_KEY = 'danoa-story-history-v1';
const STORY_PENDING_STORAGE_KEY = 'danoa-story-pending-v1';
const STORY_STUDIO_SEED_KEY = 'danoa:story-studio-seed';
const initialDraft: StoryDraft = { idea: '', heroName: '', companionName: '', mood: 'adventure', place: 'forest', customPlace: '', length: 'medium', customSceneCount: '', ending: 'happy', customEnding: '' };

function consumeStoryStudioSeed(): string {
  try {
    const seed = window.sessionStorage.getItem(STORY_STUDIO_SEED_KEY) || '';
    if (seed) window.sessionStorage.removeItem(STORY_STUDIO_SEED_KEY);
    return seed;
  } catch {
    return '';
  }
}
const storyDetailLabels: Record<string, string> = { age: 'گروه سنی', format: 'قالب داستان', duration: 'مدت داستان', location: 'محل رخداد', mood: 'حال‌وهوای داستان' };
const durationPresetOptions = [5, 10, 15] as const;

function discardLegacyFollowUpQuestions(source: StoryBrief | null | undefined): StoryBrief | null {
  if (!source) return null;
  const baseQuestions = source.questions.slice(0, 5);
  const validFollowUps = source.questions.slice(5).filter((question) => question.options.length >= 2).slice(0, 2);
  return { ...source, questions: [...baseQuestions, ...validFollowUps] };
}

// Idea builder pieces for a story: who + where + what goes wrong + who helps.
const storyIdeaParts: readonly IdeaPart[] = [
  { key: 'hero', joiner: '', question: 'قهرمان قصه کیه؟', options: ['یه خرگوش کوچولو', 'یه دختر کنجکاو', 'یه پسر شجاع', 'یه ربات مهربون', 'یه اژدهای خجالتی', 'یه گربه‌ی فضانورد', 'یه درخت سخنگو'] },
  { key: 'place', joiner: ' ', question: 'کجا زندگی می‌کنه؟', options: ['توی یه جنگل جادویی', 'کنار دریا', 'توی یه شهر آبنباتی', 'روی ماه', 'توی یه مدرسه‌ی عجیب', 'بالای ابرها'] },
  { key: 'problem', joiner: ' که ', question: 'چه مشکلی براش پیش میاد؟', options: ['کلید خونه‌ش رو گم کرده', 'دوستش رو گم کرده', 'رنگین‌کمان رو یکی دزدیده', 'بال‌هاش دیگه پرواز نمی‌کنن', 'یه نقشه‌ی گنج پیدا کرده', 'تولد دوستش یادش رفته'] },
  { key: 'helper', joiner: ' و ', question: 'چطوری حلش می‌کنه؟', options: ['با دوست صمیمیش دنبال راه‌حل می‌گرده', 'با یه پری کوچولو راه می‌افته', 'با کمک خانواده‌ش حلش می‌کنه', 'تنهایی و با شجاعت دنبالش می‌ره', 'با یه ربات باهوش همراه می‌شه'] }
];

function OptionCheck() {
  return <span className="story-studio__option-check" aria-hidden="true"><Icon name="check" size={14} /></span>;
}

type StudioButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> & { variant?: 'primary' | 'secondary' | 'ghost'; loading?: boolean; icon?: ReactNode; children: ReactNode };

/** Flat studio button (same look as the image and video studios). */
function StudioButton({ variant = 'primary', loading = false, icon, children, className = '', type = 'button', disabled, ...rest }: StudioButtonProps) {
  return <button type={type} className={`story-studio__btn story-studio__btn--${variant} ${className}`.trim()} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>
    {loading ? <Icon name="spinner" size={18} className="story-studio__spin" aria-hidden="true" /> : icon}
    <span>{children}</span>
  </button>;
}

type StoryProcessingStage = 0 | 1 | 2;

const storyProcessingSteps = ['ایده', 'جزئیات', 'داستان'] as const;

function StoryProcessingCard({ stage, headline, support, onCancel }: { stage: StoryProcessingStage; headline: string; support: string; onCancel: () => void }) {
  return (
    <div className="story-studio__processing" role="status" aria-live="polite" aria-busy="true">
      <span className="story-studio__processing-icon" aria-hidden="true"><Icon name="spinner" size={30} className="story-studio__spin" /></span>
      <div className="story-studio__processing-copy">
        <strong>{headline}</strong>
        <p>{support}</p>
      </div>
      <ol className="story-studio__processing-steps" aria-label="مراحل آماده‌سازی داستان">
        {storyProcessingSteps.map((label, index) => (
          <li key={label} className={index === stage ? 'is-current' : index < stage ? 'is-complete' : ''} aria-current={index === stage ? 'step' : undefined}>
            <span aria-hidden="true">{index < stage ? <Icon name="check" size={13} /> : (index + 1).toLocaleString('fa-IR')}</span>
            <small>{label}</small>
          </li>
        ))}
      </ol>
      <StudioButton variant="secondary" onClick={onCancel}>برگشت</StudioButton>
    </div>
  );
}

function getStoryTitle(scenario: string, heroName: string) {
  const heading = scenario.match(/^#\s+(.+)$/m)?.[1]?.trim();
  return heading || (heroName ? `ماجرای ${heroName}` : 'داستان تازه‌ی من');
}

function formatStoryDate(value: string) {
  return new Intl.DateTimeFormat('fa-IR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(new Date(value));
}

function clampDuration(value: number) {
  return Math.max(2, Math.min(60, Math.round(value)));
}

function getDurationSeconds(value: string) {
  const normalized = value.replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)));
  const seconds = Number(normalized.match(/\d+/)?.[0]);
  return Number.isFinite(seconds) ? clampDuration(seconds) : 10;
}

function getSceneCountForDuration(seconds: number) {
  if (seconds <= 8) return 2;
  if (seconds <= 15) return 3;
  if (seconds <= 30) return 4;
  if (seconds <= 45) return 6;
  return 8;
}

function readStoryHistory(): StoryHistoryItem[] {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(STORY_HISTORY_STORAGE_KEY) || '[]');
    return Array.isArray(parsed) ? parsed.filter((item): item is StoryHistoryItem => Boolean(item && typeof item === 'object' && typeof item.id === 'string' && typeof item.title === 'string' && typeof item.idea === 'string' && typeof item.scenario === 'string' && typeof item.scenes === 'number' && typeof item.createdAt === 'string')).slice(0, 24) : [];
  } catch { return []; }
}

function readPendingStories(): StoryPendingItem[] {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(STORY_PENDING_STORAGE_KEY) || '[]');
    return Array.isArray(parsed) ? parsed.filter((item): item is StoryPendingItem => Boolean(item && typeof item === 'object' && typeof item.id === 'string' && typeof item.createdAt === 'string' && typeof item.updatedAt === 'string' && item.draft && typeof item.draft === 'object' && item.brief && typeof item.brief === 'object' && item.plan && typeof item.plan === 'object' && item.briefAnswers && typeof item.briefAnswers === 'object' && Array.isArray(item.characterNames))).slice(0, 24) : [];
  } catch { return []; }
}

export default function StoryMakerPage({ onBack, workspaceId: routeWorkspaceId = '', onOpenWorkspace, onOpenCharacterMaker }: Props) {
  const [draft, setDraft] = useState<StoryDraft>(() => {
    if (routeWorkspaceId) return initialDraft;
    const seed = consumeStoryStudioSeed();
    return seed ? { ...initialDraft, idea: seed } : initialDraft;
  });
  const [activeTab, setActiveTab] = useState<StoryTab>('create');
  const [flow, setFlow] = useState<StoryFlow>('idea');
  const [storyHistory, setStoryHistory] = useState<StoryHistoryItem[]>(readStoryHistory);
  const [pendingStories, setPendingStories] = useState<StoryPendingItem[]>(readPendingStories);
  const [activePendingId, setActivePendingId] = useState<string | null>(null);
  const [, setActiveWorkspaceId] = useState(routeWorkspaceId || null);
  const activeWorkspaceIdRef = useRef<string | null>(routeWorkspaceId || null);
  const [remoteWorkspaces, setRemoteWorkspaces] = useState<StoryWorkspace[]>([]);
  const [, setWorkspaceLoading] = useState(Boolean(routeWorkspaceId));
  const [ideaTouched, setIdeaTouched] = useState(false);
  const [brief, setBrief] = useState<StoryBrief | null>(null);
  const [briefAnswers, setBriefAnswers] = useState<Record<string, string>>({});
  const [briefQuestionIndex, setBriefQuestionIndex] = useState(0);
  const [briefDialogOpen, setBriefDialogOpen] = useState(false);
  const [waitingDialogOpen, setWaitingDialogOpen] = useState(false);
  const [waitingMode, setWaitingMode] = useState<WaitingMode>('preview');
  const briefRequestRef = useRef<AbortController | null>(null);
  const waitingRequestRef = useRef<AbortController | null>(null);
  const optimizationRequestRef = useRef<AbortController | null>(null);
  const optimizationCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [optimizationDialogOpen, setOptimizationDialogOpen] = useState(false);
  const [optimizationPhase, setOptimizationPhase] = useState<OptimizationPhase>('checking');
  const [isOptimizingIdea, setIsOptimizingIdea] = useState(false);
  const [improvementDialogOpen, setImprovementDialogOpen] = useState(false);
  const [improvementFeedback, setImprovementFeedback] = useState('');
  const [improvementError, setImprovementError] = useState('');
  const [briefError, setBriefError] = useState('');
  const [briefValidationError, setBriefValidationError] = useState('');
  const [isPreparingBrief, setIsPreparingBrief] = useState(false);
  const [customAnswerOpen, setCustomAnswerOpen] = useState(false);
  const [customAnswer, setCustomAnswer] = useState('');
  const [durationSeconds, setDurationSeconds] = useState(10);
  const [editingQuestionId, setEditingQuestionId] = useState<string | null>(null);
  const [answerPickerOpen, setAnswerPickerOpen] = useState(false);
  const [plan, setPlan] = useState<StoryPlanPreview | null>(null);
  const [planUpdateMessage, setPlanUpdateMessage] = useState('');
  const [isPreparingPlan, setIsPreparingPlan] = useState(false);
  const [characterNames, setCharacterNames] = useState<string[]>([]);
  const [characterDetails, setCharacterDetails] = useState<StoryAddedCharacter[]>([]);
  const [characterEditorOpen, setCharacterEditorOpen] = useState(false);
  const [characterNameDraft, setCharacterNameDraft] = useState<CharacterEditorItem[]>([]);
  const [characterError, setCharacterError] = useState('');
  const [scenario, setScenario] = useState('');
  const [scenarioStory, setScenarioStory] = useState<StoryScenario | null>(null);
  const [activeStoryId, setActiveStoryId] = useState<string | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [scenarioError, setScenarioError] = useState('');
  const [scenarioDialogOpen, setScenarioDialogOpen] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [ideasOpen, setIdeasOpen] = useState(false);
  const scenarioRequestRef = useRef<AbortController | null>(null);
  const ideaInputRef = useRef<HTMLTextAreaElement>(null);
  const { notify } = useNotification();
  const ideaError = ideaTouched && !draft.idea.trim() ? 'اول ایده‌ی داستان را بنویس.' : '';
  const activeBriefQuestion = brief?.questions[briefQuestionIndex] || null;
  const isDurationQuestion = activeBriefQuestion?.id === 'duration';
  const selectedDuration = briefAnswers.duration ? getDurationSeconds(briefAnswers.duration) : null;
  const selectedDurationPreset = selectedDuration && durationPresetOptions.includes(selectedDuration as (typeof durationPresetOptions)[number]) ? selectedDuration : null;
  const customDurationSelected = Boolean(selectedDuration && !selectedDurationPreset);
  const allowsCustomBriefAnswer = activeBriefQuestion?.id !== 'format';
  const isImprovementQuestion = isOptimizingIdea && Boolean(activeBriefQuestion) && briefQuestionIndex >= 5;
  const improvementQuestionCount = isOptimizingIdea ? Math.max(0, (brief?.questions.length || 0) - 5) : 0;
  const improvementQuestionNumber = isImprovementQuestion ? briefQuestionIndex - 4 : 0;
  const briefDialogTitle = isPreparingBrief
    ? 'در حال آماده‌سازی ایده'
    : briefError
      ? 'یک مشکل کوچولو پیش آمد'
      : brief && activeBriefQuestion && !briefError
        ? activeBriefQuestion.question
        : editingQuestionId
          ? 'ویرایش یک انتخاب'
          : isOptimizingIdea
            ? 'برای بهتر شدن داستان'
            : 'سؤال داستان';
  const briefProgress = brief && activeBriefQuestion && !briefError ? (
    <div className="story-studio__brief-progress" role="progressbar" aria-valuemin={1} aria-valuemax={isImprovementQuestion ? improvementQuestionCount : brief.questions.length} aria-valuenow={isImprovementQuestion ? improvementQuestionNumber : briefQuestionIndex + 1} aria-valuetext={isImprovementQuestion ? `مرحله ${improvementQuestionNumber} از ${improvementQuestionCount}` : `مرحله ${briefQuestionIndex + 1} از ${brief.questions.length}`}>
      <div aria-hidden="true">{(isImprovementQuestion ? brief.questions.slice(5) : brief.questions).map((question, index) => <i key={question.id} className={isImprovementQuestion ? (index < improvementQuestionNumber ? 'is-active' : '') : index <= briefQuestionIndex ? 'is-active' : ''} />)}</div>
    </div>
  ) : null;

  useEffect(() => {
    if (routeWorkspaceId || activeTab !== 'create' || flow !== 'idea') return;
    const frame = window.requestAnimationFrame(() => ideaInputRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [activeTab, flow, routeWorkspaceId]);

  useEffect(() => {
    try { window.localStorage.setItem(STORY_HISTORY_STORAGE_KEY, JSON.stringify(storyHistory.slice(0, 24))); } catch { /* Generation works without storage. */ }
  }, [storyHistory]);

  useEffect(() => {
    try { window.localStorage.setItem(STORY_PENDING_STORAGE_KEY, JSON.stringify(pendingStories.slice(0, 24))); } catch { /* Preview works without storage. */ }
  }, [pendingStories]);

  useEffect(() => () => {
    if (optimizationCloseTimerRef.current) clearTimeout(optimizationCloseTimerRef.current);
  }, []);

  useEffect(() => {
    if (isDurationQuestion) setDurationSeconds(getDurationSeconds(briefAnswers.duration || ''));
  }, [briefAnswers.duration, isDurationQuestion]);

  useEffect(() => {
    if (!brief || brief.questions.length <= 5) return;
    const sanitized = discardLegacyFollowUpQuestions(brief);
    if (!sanitized || sanitized.questions.length === brief.questions.length) return;
    setBrief(sanitized);
    setBriefQuestionIndex((index) => Math.min(index, Math.max(0, sanitized.questions.length - 1)));
    setIsOptimizingIdea(false);
    setBriefDialogOpen(false);
  }, [brief]);

  useEffect(() => {
    let active = true;
    void listStoryWorkspaces().then((items) => { if (active) setRemoteWorkspaces(items); }).catch(() => { /* Local history remains a fallback. */ });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!routeWorkspaceId) { setActiveWorkspaceId(null); activeWorkspaceIdRef.current = null; setWorkspaceLoading(false); return; }
    let active = true;
    setWorkspaceLoading(true);
    void getStoryWorkspace(routeWorkspaceId).then((workspace) => {
      if (!active) return;
      setActiveWorkspaceId(workspace.id);
      activeWorkspaceIdRef.current = workspace.id;
      setDraft(workspace.draft || initialDraft);
      setBrief(discardLegacyFollowUpQuestions(workspace.brief));
      setBriefAnswers(workspace.briefAnswers || {});
      setPlan(workspace.plan || null);
      setCharacterNames(workspace.characterNames || []);
      setCharacterDetails(workspace.characterDetails || []);
      setScenario(workspace.scenario || '');
      setScenarioStory(workspace.story || null);
      setFlow(workspace.plan ? 'preview' : 'idea');
      setActiveTab('create');
      setScenarioDialogOpen(Boolean(workspace.status === 'completed' && workspace.scenario));
      if (workspace.status === 'completed' && workspace.scenario) {
        setStoryHistory((items) => items.map((item) => item.workspaceId || item.scenario !== workspace.scenario ? item : { ...item, workspaceId: workspace.id }));
      }
      setWorkspaceLoading(false);
    }).catch(() => { if (active) setWorkspaceLoading(false); });
    return () => { active = false; };
  }, [routeWorkspaceId]);

  const persistWorkspace = async (status: StoryWorkspaceStatus, patch: Partial<StoryWorkspace> = {}) => {
    const next = {
      title: patch.title || plan?.title || draft.idea.trim().slice(0, 70) || 'داستان تازه‌ی من',
      idea: patch.idea ?? draft.idea.trim(), status,
      draft: patch.draft || draft, brief: patch.brief ?? brief, briefAnswers: patch.briefAnswers || briefAnswers,
      plan: patch.plan ?? plan, characterNames: patch.characterNames || characterNames,
      characterDetails: patch.characterDetails || characterDetails, scenario: patch.scenario ?? scenario,
      story: patch.story ?? scenarioStory, versions: patch.versions || []
    };
    const workspace = activeWorkspaceIdRef.current
      ? await updateStoryWorkspace(activeWorkspaceIdRef.current, next)
      : await createStoryWorkspace(next);
    if (!activeWorkspaceIdRef.current) { setActiveWorkspaceId(workspace.id); activeWorkspaceIdRef.current = workspace.id; onOpenWorkspace?.(workspace.id, 'replace'); }
    setRemoteWorkspaces((items) => [workspace, ...items.filter((item) => item.id !== workspace.id)]);
    return workspace;
  };

  const makeContext = (answers = briefAnswers, names = characterNames, details = characterDetails, sourceBrief = brief): StoryContext | undefined => {
    if (!sourceBrief) return undefined;
    return {
      summary: sourceBrief.summary,
      resolvedDetails: sourceBrief.resolvedDetails,
      assumptions: sourceBrief.assumptions,
      answers: Object.fromEntries(sourceBrief.questions.map((question) => [storyDetailLabels[question.id] || question.question, answers[question.id] || 'به انتخاب دانوآ'])),
      characterNames: names,
      characterDetails: details
    };
  };

  const savePendingStory = (nextPlan: StoryPlanPreview, answers: Record<string, string>, names: string[], details: StoryAddedCharacter[], sourceBrief: StoryBrief, sourceDraft: StoryDraft) => {
    const id = activePendingId || `pending-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const now = new Date().toISOString();
    setPendingStories((items) => {
      const existing = items.find((item) => item.id === id);
      const nextItem: StoryPendingItem = { id, draft: sourceDraft, brief: sourceBrief, briefAnswers: answers, plan: nextPlan, characterNames: names, characterDetails: details, createdAt: existing?.createdAt || now, updatedAt: now };
      return [nextItem, ...items.filter((item) => item.id !== id)].slice(0, 24);
    });
    setActivePendingId(id);
  };

  const preparePlan = async (answers = briefAnswers, names = characterNames, details = characterDetails, sourceBrief = brief, options: { controller?: AbortController; showWaiting?: boolean } = {}) => {
    const { controller = new AbortController(), showWaiting = true } = options;
    const context = makeContext(answers, names, details, sourceBrief);
    if (!context || !sourceBrief) return false;
    const firstMissingAnswer = sourceBrief?.questions.findIndex((question) => !answers[question.id]?.trim()) ?? -1;
    if (firstMissingAnswer >= 0) {
      setBriefQuestionIndex(firstMissingAnswer);
      setBriefValidationError('برای ساخت طرح اولیه، این انتخاب را هم ثبت کن.');
      setBriefDialogOpen(true);
      return false;
    }
    setIsPreparingPlan(true);
    void persistWorkspace('generating', { brief: sourceBrief, briefAnswers: answers, characterNames: names, characterDetails: details });
    if (showWaiting) {
      setWaitingMode('preview');
      setWaitingDialogOpen(true);
      waitingRequestRef.current = controller;
    }
    setBriefError('');
    setBriefValidationError('');
    try {
      const nextPlan = await prepareStoryPreview({ ...draft, idea: draft.idea.trim() }, context, controller.signal);
      if (controller.signal.aborted) return;
      const nextCharacterNames = names.length ? names : nextPlan.characters.map((character) => character.name);
      setPlan(nextPlan);
      setCharacterNames(nextCharacterNames);
      void persistWorkspace('preview', { title: nextPlan.title, plan: nextPlan, brief: sourceBrief, briefAnswers: answers, characterNames: nextCharacterNames, characterDetails: details });
      savePendingStory(nextPlan, answers, nextCharacterNames, details, sourceBrief, { ...draft, idea: draft.idea.trim() });
      setFlow('preview');
      return true;
    } catch (error) {
      if (controller.signal.aborted) return false;
      setBriefError(error instanceof Error ? error.message : 'نتوانستم طرح اولیه را آماده کنم.');
      setBriefDialogOpen(true);
      return false;
    } finally {
      if (showWaiting && waitingRequestRef.current === controller) {
        waitingRequestRef.current = null;
        setWaitingDialogOpen(false);
      }
      setIsPreparingPlan(false);
    }
  };

  const closeOptimizationDialog = () => {
    if (optimizationCloseTimerRef.current) clearTimeout(optimizationCloseTimerRef.current);
    optimizationCloseTimerRef.current = null;
    optimizationRequestRef.current?.abort();
    optimizationRequestRef.current = null;
    setOptimizationDialogOpen(false);
  };

  const showOptimizationComplete = () => {
    if (optimizationCloseTimerRef.current) clearTimeout(optimizationCloseTimerRef.current);
    optimizationRequestRef.current = null;
    setOptimizationPhase('complete');
    setOptimizationDialogOpen(true);
    optimizationCloseTimerRef.current = setTimeout(() => {
      optimizationCloseTimerRef.current = null;
      setOptimizationDialogOpen(false);
    }, 2800);
  };

  const finishStoryOptimization = async (answers = briefAnswers, sourceBrief = brief, controller: AbortController) => {
    if (!sourceBrief) return false;
    setOptimizationPhase('updating');
    setOptimizationDialogOpen(true);
    const didUpdatePlan = await preparePlan(answers, characterNames, characterDetails, sourceBrief, { controller, showWaiting: false });
    if (didUpdatePlan && !controller.signal.aborted) {
      setPlanUpdateMessage('بازخوردت اعمال شد؛ داستان کلی، شخصیت‌ها و مسیر قصه بر اساس خواسته‌ات به‌روزرسانی شدند.');
      notify.success('داستانت به‌روزرسانی شد.');
      showOptimizationComplete();
    } else if (!controller.signal.aborted) {
      setOptimizationDialogOpen(false);
    }
    return didUpdatePlan;
  };

  const startIdeaOptimization = async (feedback: string) => {
    const context = makeContext();
    const normalizedFeedback = feedback.trim();
    if (!brief || !context || !normalizedFeedback) return;
    setIsOptimizingIdea(false);
    if (optimizationCloseTimerRef.current) clearTimeout(optimizationCloseTimerRef.current);
    optimizationCloseTimerRef.current = null;
    setOptimizationPhase('checking');
    setOptimizationDialogOpen(true);
    setPlanUpdateMessage('');
    setIsPreparingBrief(true);
    setBriefError('');
    setBriefValidationError('');
    setBriefDialogOpen(false);
    const controller = new AbortController();
    optimizationRequestRef.current = controller;
    try {
      const followUp = await clarifyStoryBrief({ ...draft, idea: draft.idea.trim() }, context, normalizedFeedback, controller.signal);
      if (controller.signal.aborted) return;
      const nextBrief: StoryBrief = {
        ...brief,
        summary: followUp.summary,
        resolvedDetails: followUp.resolvedDetails,
        assumptions: followUp.assumptions,
        questions: followUp.status === 'needs_clarification'
          ? [...brief.questions, ...followUp.questions.map((question, index) => ({ ...question, id: `${question.id}-${brief.questions.length + index + 1}` }))]
          : brief.questions
      };
      setBrief(nextBrief);
      if (followUp.status === 'needs_clarification' && followUp.questions.length) {
        if (optimizationRequestRef.current === controller) optimizationRequestRef.current = null;
        setOptimizationDialogOpen(false);
        setBriefQuestionIndex(brief.questions.length);
        setCustomAnswer('');
        setCustomAnswerOpen(false);
        setIsOptimizingIdea(true);
        setBriefDialogOpen(true);
      } else {
        await finishStoryOptimization(briefAnswers, nextBrief, controller);
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      setBriefError(error instanceof Error ? error.message : 'نتوانستم جزئیات لازم داستان را بررسی کنم.');
      setOptimizationDialogOpen(false);
      setBriefDialogOpen(true);
    } finally {
      setIsPreparingBrief(false);
      if (optimizationRequestRef.current === controller) optimizationRequestRef.current = null;
    }
  };

  const submitStoryImprovement = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const feedback = improvementFeedback.trim();
    if (!feedback) {
      setImprovementError('بگو کدام بخش داستان را دوست نداشتی یا می‌خواهی تغییر کند.');
      return;
    }
    setImprovementError('');
    setImprovementDialogOpen(false);
    void startIdeaOptimization(feedback);
  };

  const cancelWaiting = () => {
    waitingRequestRef.current?.abort();
    waitingRequestRef.current = null;
    setIsPreparingPlan(false);
    setIsPreparingBrief(false);
    setWaitingDialogOpen(false);
  };

  const runScenarioGeneration = async () => {
    const context = makeContext();
    if (!context) return;
    const duration = getDurationSeconds(briefAnswers.duration || '');
    const storyDraft = {
      ...draft,
      idea: draft.idea.trim(),
      length: 'custom' as const,
      customSceneCount: String(getSceneCountForDuration(duration))
    };
    setScenarioDialogOpen(true);
    setScenarioError('');
    setScenario('');
    setIsGenerating(true);
    void persistWorkspace('generating');
    const controller = new AbortController();
    scenarioRequestRef.current = controller;
    try {
      const result = await generateStoryScenario(storyDraft, context, controller.signal);
      setScenario(result.scenario);
      setScenarioStory(result.story);
      const storyId = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const initialVersion: StoryVersion = { id: `${storyId}-v1`, createdAt: new Date().toISOString(), label: 'نسخه‌ی اول', scenario: result.scenario, story: result.story };
      setActiveStoryId(storyId);
      let completedWorkspaceId: string | undefined;
      try {
        const workspace = await persistWorkspace('completed', { title: result.story.title || plan?.title || 'داستان من', scenario: result.scenario, story: result.story, versions: [initialVersion] });
        completedWorkspaceId = workspace.id;
      } catch {
        // Keep a local entry when the cloud workspace cannot be saved.
      }
      setStoryHistory((items) => [{ id: storyId, workspaceId: completedWorkspaceId, title: getStoryTitle(result.scenario, characterNames[0] || ''), idea: storyDraft.idea, scenario: result.scenario, scenes: result.scenes, createdAt: initialVersion.createdAt, story: result.story, versions: [initialVersion] }, ...items].slice(0, 24));
      if (activePendingId) {
        setPendingStories((items) => items.filter((item) => item.id !== activePendingId));
        setActivePendingId(null);
      }
    } catch (error) {
      if (controller.signal.aborted) { void persistWorkspace('preview'); return; }
      setScenarioError(error instanceof Error ? error.message : 'سناریو ساخته نشد. لطفاً دوباره امتحان کن.');
    } finally { if (scenarioRequestRef.current === controller) scenarioRequestRef.current = null; setIsGenerating(false); }
  };

  const closeScenarioDialog = () => {
    if (isGenerating) {
      scenarioRequestRef.current?.abort();
      scenarioRequestRef.current = null;
      void persistWorkspace('preview');
    }
    setScenarioDialogOpen(false);
  };

  const cancelBrief = () => {
    briefRequestRef.current?.abort();
    briefRequestRef.current = null;
    setIsPreparingBrief(false);
    setBriefDialogOpen(false);
    setBriefError('');
    setBriefValidationError('');
  };

  const startBrief = async () => {
    briefRequestRef.current?.abort();
    const controller = new AbortController();
    briefRequestRef.current = controller;
    setBriefDialogOpen(true);
    setBriefError('');
    setBriefValidationError('');
    setBrief(null);
    setBriefAnswers({});
    setBriefQuestionIndex(0);
    setEditingQuestionId(null);
    setCustomAnswerOpen(false);
    setCustomAnswer('');
    setIsPreparingBrief(true);
    try { await persistWorkspace('briefing', { draft: { ...draft, idea: draft.idea.trim() }, brief: null, briefAnswers: {}, plan: null }); } catch { /* The guided flow can still continue while the connection recovers. */ }
    if (controller.signal.aborted) return;
    try {
      const nextBrief = await prepareStoryBrief({ ...draft, idea: draft.idea.trim() }, controller.signal);
      if (controller.signal.aborted) return;
      setBrief(nextBrief);
      void persistWorkspace('briefing', { brief: nextBrief, briefAnswers: {}, plan: null });
      if (nextBrief.status === 'ready' || nextBrief.questions.length === 0) {
        setBriefDialogOpen(false);
        void preparePlan({}, characterNames, characterDetails, nextBrief);
      } else {
        setBriefDialogOpen(true);
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      setBriefError(error instanceof Error ? error.message : 'نتوانستم ایده را بررسی کنم.');
    } finally {
      if (briefRequestRef.current === controller) {
        briefRequestRef.current = null;
        setIsPreparingBrief(false);
      }
    }
  };

  const applyAnswer = (answer: string) => {
    if (!brief || !activeBriefQuestion || !answer.trim()) return;
    const nextAnswers = { ...briefAnswers, [activeBriefQuestion.id]: answer.trim() };
    setBriefAnswers(nextAnswers);
    void persistWorkspace('briefing', { briefAnswers: nextAnswers });
    setBriefValidationError('');
    setCustomAnswerOpen(false);
    setCustomAnswer('');
    if (editingQuestionId) {
      setEditingQuestionId(null);
      setBriefDialogOpen(false);
      void preparePlan(nextAnswers);
      return;
    }
    if (briefQuestionIndex === brief.questions.length - 1) {
      const wasOptimizingIdea = isOptimizingIdea;
      setBriefDialogOpen(false);
      setIsOptimizingIdea(false);
      if (wasOptimizingIdea) {
        const controller = new AbortController();
        optimizationRequestRef.current = controller;
        void finishStoryOptimization(nextAnswers, brief, controller);
      }
      else void preparePlan(nextAnswers);
      return;
    }
    setBriefQuestionIndex((index) => index + 1);
  };

  const startAnswerEdit = (questionId: string) => {
    const index = brief?.questions.findIndex((question) => question.id === questionId) ?? -1;
    if (index < 0) return;
    setAnswerPickerOpen(false);
    setBriefQuestionIndex(index);
    setEditingQuestionId(questionId);
    setCustomAnswerOpen(false);
    setCustomAnswer('');
    setBriefDialogOpen(true);
  };

  const openCharacterEditor = () => {
    const savedDetails = new Map(characterDetails.map((character) => [character.name, character]));
    const names = characterNames.length ? characterNames : plan?.characters.map((character) => character.name) || [];
    setCharacterNameDraft(names.map((name) => ({ name, role: savedDetails.get(name)?.role || '', purpose: savedDetails.get(name)?.purpose || '', isNew: savedDetails.has(name) })));
    setCharacterError('');
    setCharacterEditorOpen(true);
  };

  const saveCharacterNames = () => {
    const characters = characterNameDraft.map((character) => ({ ...character, name: character.name.trim(), role: character.role.trim(), purpose: character.purpose.trim() })).filter((character) => character.name).filter((character, index, items) => items.findIndex((item) => item.name === character.name) === index).slice(0, 8);
    const names = characters.map((character) => character.name);
    if (!names.length) { setCharacterError('حداقل یک شخصیت برای داستان نگه دار.'); return; }
    if (characters.some((character) => character.isNew && (!character.role || !character.purpose))) { setCharacterError('برای شخصیت تازه، نقش او و دلیل حضورش در داستان را هم بنویس.'); return; }
    const details = characters.filter((character) => character.isNew).map(({ name, role, purpose }) => ({ name, role, purpose }));
    setCharacterNames(names);
    setCharacterDetails(details);
    setCharacterEditorOpen(false);
    void preparePlan(briefAnswers, names, details);
  };

  const prepareScenario = (event: FormEvent) => {
    event.preventDefault();
    setIdeaTouched(true);
    if (draft.idea.trim()) void startBrief();
  };

  const copyScenario = async () => {
    try { await navigator.clipboard.writeText(scenario); notify.success('سناریو کپی شد!'); } catch { notify.error('کپی نشد؛ دوباره امتحان کن.'); }
  };

  const handleTabKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    const next = event.key === 'Home' || event.key === 'ArrowRight' ? 'create' : event.key === 'End' || event.key === 'ArrowLeft' ? 'history' : null;
    if (!next) return;
    event.preventDefault();
    setActiveTab(next);
    window.requestAnimationFrame(() => document.getElementById(`story-${next}-tab`)?.focus());
  };

  const openHistoryStory = (item: StoryHistoryItem) => {
    setScenarioError(''); setIsGenerating(false); setScenario(item.scenario); setScenarioStory(item.story || null); setActiveStoryId(item.id); setScenarioDialogOpen(true);
  };

  const startCharacterDesign = () => {
    if (!scenario.trim()) return;
    onOpenCharacterMaker?.(scenario, scenarioStory?.title || plan?.title || 'سناریوی من');
  };

  const resumePendingStory = (item: StoryPendingItem) => {
    setDraft(item.draft);
    setBrief(discardLegacyFollowUpQuestions(item.brief));
    setBriefAnswers(item.briefAnswers);
    setBriefQuestionIndex(0);
    setPlan(item.plan);
    setCharacterNames(item.characterNames);
    setCharacterDetails(item.characterDetails || []);
    setActivePendingId(item.id);
    setBriefDialogOpen(false);
    setAnswerPickerOpen(false);
    setCharacterEditorOpen(false);
    setBriefError('');
    setPlanUpdateMessage('');
    setActiveTab('create');
    setFlow('preview');
    window.requestAnimationFrame(() => document.getElementById('story-create-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  };

  const saveEditedStory = ({ story, scenario: nextScenario, label }: { story: StoryScenario; scenario: string; label: string }) => {
    if (!activeStoryId) return;
    const version: StoryVersion = { id: `${activeStoryId}-${Date.now()}`, createdAt: new Date().toISOString(), label, scenario: nextScenario, story };
    setScenario(nextScenario); setScenarioStory(story);
    setStoryHistory((items) => items.map((item) => item.id === activeStoryId ? { ...item, title: story.title || item.title, scenario: nextScenario, story, versions: [...(item.versions || []), version].slice(-12) } : item));
    void persistWorkspace('completed', { title: story.title || plan?.title || 'داستان من', scenario: nextScenario, story, versions: [...activeVersions, version].slice(-12) });
    notify.success('نسخه‌ی تازه‌ی سناریو ذخیره شد.');
  };

  const restoreStoryVersion = (version: StoryVersion) => {
    if (!activeStoryId) return;
    setScenario(version.scenario); setScenarioStory(version.story);
    setStoryHistory((items) => items.map((item) => item.id === activeStoryId ? { ...item, title: version.story.title || item.title, scenario: version.scenario, story: version.story } : item));
    notify.success('این نسخه دوباره فعال شد.');
  };

  const activeVersions = storyHistory.find((item) => item.id === activeStoryId)?.versions || [];
  const remotePendingWorkspaces = remoteWorkspaces.filter((item) => item.status !== 'completed');
  const remoteCompletedWorkspaces = remoteWorkspaces.filter((item) => item.status === 'completed');
  const remoteCompletedIds = new Set(remoteCompletedWorkspaces.map((item) => item.id));
  const legacyHistory = storyHistory.filter((item) => !item.workspaceId || !remoteCompletedIds.has(item.workspaceId));
  const savedStoryCount = pendingStories.length + remotePendingWorkspaces.length + remoteCompletedWorkspaces.length + legacyHistory.length;

  return (
    <main className="story-studio" dir="rtl" id="main-content">
      <div className="story-studio__shell">
        <header className="story-studio__topbar">
          <Button type="button" variant="ghost" iconOnly className="story-studio__back" onClick={onBack} aria-label="بازگشت به استودیو" title="بازگشت به استودیو" startIcon={<Icon name="chevron-right" size={20} />} />
          <div className="story-studio__tabs" role="tablist" aria-label="بخش‌های داستان‌نویسی">
            <button id="story-create-tab" type="button" role="tab" aria-selected={activeTab === 'create'} aria-controls="story-create-panel" tabIndex={activeTab === 'create' ? 0 : -1} onClick={() => setActiveTab('create')} onKeyDown={handleTabKey}><Icon name="story" size={16} aria-hidden="true" />ساخت داستان</button>
            <button id="story-history-tab" type="button" role="tab" aria-selected={activeTab === 'history'} aria-controls="story-history-panel" tabIndex={activeTab === 'history' ? 0 : -1} onClick={() => setActiveTab('history')} onKeyDown={handleTabKey}><Icon name="book" size={16} aria-hidden="true" />داستان‌های من{savedStoryCount ? <span className="story-studio__tab-count" aria-hidden="true">{savedStoryCount.toLocaleString('fa-IR')}</span> : null}</button>
          </div>
          <span className="story-studio__topbar-spacer" aria-hidden="true" />
        </header>

        {activeTab === 'create' ? <div className="story-studio__panel" id="story-create-panel" role="tabpanel" aria-labelledby="story-create-tab">
          {flow === 'idea' ? <section className="story-studio__create-wrap" aria-labelledby="story-maker-title">
            <div className="story-studio__hero">
              <h1 id="story-maker-title"><img src={PUBLIC_ASSETS.danoaMark} width={36} height={36} alt="" />داستانت درباره‌ی چیه؟</h1>
              <p>یه ایده‌ی کوتاه بنویس؛ بقیه‌ش رو با چند سؤال ساده با هم می‌سازیم.</p>
            </div>
            <form className="story-studio__create" onSubmit={prepareScenario} noValidate>
              <div className="story-studio__composer">
                <label className="story-studio__sr-only" htmlFor="story-idea">داستان من درباره‌ی…</label>
                <textarea ref={ideaInputRef} id="story-idea" dir="rtl" autoFocus={!routeWorkspaceId} value={draft.idea} onChange={(event) => setDraft((current) => ({ ...current, idea: event.target.value.slice(0, 240) }))} onKeyDown={(event) => { if (event.ctrlKey && event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }} onBlur={() => setIdeaTouched(true)} aria-keyshortcuts="Control+Enter" aria-invalid={Boolean(ideaError)} aria-describedby={ideaError ? 'story-idea-error' : undefined} placeholder="مثلاً: یه گربه‌ی فضایی که دنبال سیاره‌ی بستنی‌ها می‌گرده" maxLength={240} rows={3} />
                <div className="story-studio__composer-bar">
                  <button type="button" className="story-studio__idea-btn" onClick={() => setIdeasOpen(true)} disabled={isPreparingBrief} aria-haspopup="dialog" aria-label="ایده بده" title="ایده بده"><Icon name="lightbulb" size={20} aria-hidden="true" /></button>
                  {draft.idea.length >= 192 ? <small className="story-studio__counter" aria-live="polite">{draft.idea.length.toLocaleString('fa-IR')}/۲۴۰</small> : null}
                  <button type="submit" className="story-studio__submit" disabled={isPreparingBrief || !draft.idea.trim()}>
                    <Icon name={isPreparingBrief ? 'spinner' : 'sparkle'} size={18} className={isPreparingBrief ? 'story-studio__spin' : undefined} aria-hidden="true" />
                    <span>{isPreparingBrief ? 'داریم آماده می‌شیم…' : 'بریم سراغ سؤال‌ها'}</span>
                  </button>
                </div>
              </div>
              {ideaError ? <p id="story-idea-error" className="story-studio__hint is-error" role="alert">{ideaError}</p> : null}
            </form>
            <ol className="story-studio__journey" aria-label="مراحل ساخت داستان">
              <li className="is-current"><span aria-hidden="true">۱</span>ایده</li>
              <li><span aria-hidden="true">۲</span>چند سؤال ساده</li>
              <li><span aria-hidden="true">۳</span>طرح و سناریو</li>
            </ol>
          </section> : <section className="story-studio__plan-wrap" aria-labelledby="story-plan-title">
            {isPreparingPlan ? <div className="story-studio__plan-loading" role="status" aria-live="polite">
              <span className="story-studio__processing-icon" aria-hidden="true"><Icon name="spinner" size={30} className="story-studio__spin" /></span>
              <strong>داریم طرح اولیه‌ی قصه رو می‌چینیم…</strong>
              <span>شخصیت‌ها، دنیای داستان و مسیر کلی رو با انتخاب‌هات هماهنگ می‌کنیم.</span>
              <div className="story-studio__progress" role="progressbar" aria-label="در حال آماده‌سازی طرح اولیه" aria-valuetext="در حال آماده‌سازی طرح اولیه"><i /></div>
            </div> : plan ? <>
              {planUpdateMessage ? <div className="story-studio__notice is-success" role="status" aria-live="polite"><span className="story-studio__notice-icon" aria-hidden="true"><Icon name="check" size={18} /></span><div className="story-studio__notice-copy"><strong>داستانت به‌روز شد</strong><p>{planUpdateMessage}</p></div><button type="button" className="story-studio__icon-btn" onClick={() => setPlanUpdateMessage('')} aria-label="بستن پیام به‌روزرسانی"><Icon name="x-close" size={16} aria-hidden="true" /></button></div> : null}
              <article className="story-studio__plan" aria-labelledby="story-plan-title">
                <div className="story-studio__plan-summary">
                  <span className="story-studio__eyebrow"><Icon name="sparkle" size={15} aria-hidden="true" />طرح اولیه</span>
                  <h1 id="story-plan-title">{plan.title}</h1>
                  <p>{plan.overview}</p>
                  <small className="story-studio__plan-note"><Icon name="info-circle" size={15} aria-hidden="true" />این فقط نقشه‌ی راهه؛ صحنه‌ها و دیالوگ‌ها بعد از تأیید تو ساخته می‌شن.</small>
                </div>

                <section className="story-studio__plan-section" aria-labelledby="story-path-title">
                  <div className="story-studio__plan-head">
                    <h2 id="story-path-title"><span aria-hidden="true"><Icon name="story" size={17} /></span>مسیر قصه</h2>
                    <StudioButton variant="ghost" icon={<Icon name="sparkle" size={16} aria-hidden="true" />} onClick={() => { setImprovementError(''); setImprovementDialogOpen(true); }}>بهترش کن</StudioButton>
                  </div>
                  <ol className="story-studio__path">
                    <li><span className="story-studio__path-badge">شروع</span><p>{plan.storyPath.beginning}</p></li>
                    <li><span className="story-studio__path-badge">چالش</span><p>{plan.storyPath.challenge}</p></li>
                    <li><span className="story-studio__path-badge">اوج</span><p>{plan.storyPath.climax}</p></li>
                    <li><span className="story-studio__path-badge">پایان</span><p>{plan.storyPath.resolution}</p></li>
                  </ol>
                </section>

                <section className="story-studio__plan-section" aria-labelledby="story-characters-title">
                  <div className="story-studio__plan-head">
                    <h2 id="story-characters-title"><span aria-hidden="true"><Icon name="companion" size={17} /></span>شخصیت‌ها</h2>
                    <StudioButton variant="ghost" icon={<Icon name="edit" size={16} aria-hidden="true" />} onClick={openCharacterEditor}>ویرایش</StudioButton>
                  </div>
                  <div className="story-studio__characters">
                    {plan.characters.map((character) => (
                      <div key={`${character.name}-${character.role}`} className="story-studio__character">
                        <span className="story-studio__avatar" aria-hidden="true">{character.name.trim().charAt(0) || '؟'}</span>
                        <div><strong>{character.name}</strong><small>{character.role}</small><p>{character.description}</p></div>
                      </div>
                    ))}
                  </div>
                </section>

                <section className="story-studio__plan-section" aria-labelledby="story-world-title">
                  <div className="story-studio__plan-head">
                    <h2 id="story-world-title"><span aria-hidden="true"><Icon name="star" size={17} /></span>دنیای داستان</h2>
                    <StudioButton variant="ghost" icon={<Icon name="edit" size={16} aria-hidden="true" />} onClick={() => setAnswerPickerOpen(true)}>ویرایش جزئیات</StudioButton>
                  </div>
                  <p className="story-studio__world">{plan.world}</p>
                  <dl className="story-studio__facts">
                    <div><dt>قالب</dt><dd>{plan.format}</dd></div>
                    <div><dt>مدت</dt><dd>{plan.duration}</dd></div>
                    <div><dt>لحن</dt><dd>{plan.tone}</dd></div>
                  </dl>
                </section>

                <footer className="story-studio__plan-footer">
                  <StudioButton className="story-studio__btn--hero" loading={isGenerating} icon={<Icon name="sparkle" size={18} aria-hidden="true" />} onClick={() => void runScenarioGeneration()}>اوکیه، سناریو رو بساز</StudioButton>
                </footer>
              </article>
            </> : null}
          </section>}
        </div> : <section className="story-studio__history" id="story-history-panel" role="tabpanel" aria-labelledby="story-history-tab">
          <div className="story-studio__history-head">
            <div className="story-studio__history-title"><h1>داستان‌های من</h1>{savedStoryCount ? <span className="story-studio__count">{savedStoryCount.toLocaleString('fa-IR')} داستان</span> : null}</div>
          </div>
          {pendingStories.length ? <section className="story-studio__history-section" aria-labelledby="pending-stories-title">
            <h2 id="pending-stories-title"><Icon name="sparkle" size={15} aria-hidden="true" />طرح‌های نیمه‌کاره</h2>
            <div className="story-studio__history-grid">{pendingStories.map((item) => <button key={item.id} type="button" className="story-studio__story-card is-pending" onClick={() => resumePendingStory(item)} aria-label={`ادامه‌ی طرح ${item.plan.title}`}>
              <span className="story-studio__story-icon" aria-hidden="true"><Icon name="sparkle" size={20} /></span>
              <span className="story-studio__story-body"><strong>{item.plan.title}</strong><span className="story-studio__story-idea">{item.draft.idea}</span><span className="story-studio__story-meta">طرح آماده‌ست · {formatStoryDate(item.updatedAt)}</span></span>
              <span className="story-studio__story-action">ادامه<Icon name="chevron-left" size={16} aria-hidden="true" /></span>
            </button>)}</div>
          </section> : null}
          {remotePendingWorkspaces.length ? <section className="story-studio__history-section" aria-labelledby="cloud-stories-title">
            <h2 id="cloud-stories-title"><Icon name="clock" size={15} aria-hidden="true" />در حال ساخت</h2>
            <div className="story-studio__history-grid">{remotePendingWorkspaces.map((item) => <button key={item.id} type="button" className="story-studio__story-card is-pending" onClick={() => onOpenWorkspace?.(item.id)} aria-label={`ادامه‌ی طرح ${item.title}`}>
              <span className="story-studio__story-icon" aria-hidden="true"><Icon name="sparkle" size={20} /></span>
              <span className="story-studio__story-body"><strong>{item.title}</strong><span className="story-studio__story-idea">{item.idea}</span><span className="story-studio__story-meta">{item.status === 'preview' ? 'منتظر تأیید تو' : 'در حال تکمیل'} · {formatStoryDate(item.updatedAt)}</span></span>
              <span className="story-studio__story-action">ادامه<Icon name="chevron-left" size={16} aria-hidden="true" /></span>
            </button>)}</div>
          </section> : null}
          {remoteCompletedWorkspaces.length || legacyHistory.length ? <section className="story-studio__history-section" aria-labelledby="finished-stories-title">
            <h2 id="finished-stories-title"><Icon name="book" size={15} aria-hidden="true" />داستان‌های کامل</h2>
            <div className="story-studio__history-grid">
              {remoteCompletedWorkspaces.map((item) => <button key={item.id} type="button" className="story-studio__story-card" onClick={() => onOpenWorkspace?.(item.id)} aria-label={`باز کردن سناریوی ${item.title}`}>
                <span className="story-studio__story-icon" aria-hidden="true"><Icon name="story" size={20} /></span>
                <span className="story-studio__story-body"><strong>{item.title}</strong><span className="story-studio__story-idea">{item.idea}</span><span className="story-studio__story-meta">سناریوی نهایی · {formatStoryDate(item.updatedAt)}</span></span>
                <span className="story-studio__story-action">باز کن<Icon name="chevron-left" size={16} aria-hidden="true" /></span>
              </button>)}
              {legacyHistory.map((item) => <button key={item.id} type="button" className="story-studio__story-card" onClick={() => openHistoryStory(item)} aria-label={`باز کردن ${item.title}`}>
                <span className="story-studio__story-icon" aria-hidden="true"><Icon name="story" size={20} /></span>
                <span className="story-studio__story-body"><strong>{item.title}</strong><span className="story-studio__story-idea">{item.idea}</span><span className="story-studio__story-meta">{item.scenes.toLocaleString('fa-IR')} صحنه · {formatStoryDate(item.createdAt)}</span></span>
                <span className="story-studio__story-action">باز کن<Icon name="chevron-left" size={16} aria-hidden="true" /></span>
              </button>)}
            </div>
          </section> : null}
          {!savedStoryCount ? <div className="story-studio__empty">
            <span className="story-studio__empty-icon" aria-hidden="true"><Icon name="book" size={28} /></span>
            <strong>کتاب داستانت هنوز خالیه</strong>
            <p>اولین داستانت رو بساز؛ بعد همیشه همین‌جا پیداش می‌کنی.</p>
            <StudioButton icon={<Icon name="sparkle" size={18} aria-hidden="true" />} onClick={() => { setActiveTab('create'); setFlow('idea'); }}>ساخت داستان تازه</StudioButton>
          </div> : null}
        </section>}
      </div>

      <IdeaBuilderDialog open={ideasOpen} title="ایده‌ساز" mode={{ kind: 'builder', parts: storyIdeaParts }} randomizeOnOpen={!draft.idea.trim()} onClose={() => setIdeasOpen(false)} onUse={(idea) => { setDraft((current) => ({ ...current, idea: idea.slice(0, 240) })); setIdeaTouched(false); setIdeasOpen(false); window.requestAnimationFrame(() => ideaInputRef.current?.focus()); }} />

      <Dialog open={improvementDialogOpen} title="داستان رو بهترش کن" onClose={() => setImprovementDialogOpen(false)} showFooter={false} panelClassName="story-studio-dialog">
        <form className="story-studio__dialog-body" onSubmit={submitStoryImprovement} noValidate>
          <p className="story-studio__dialog-lead">چی رو توی داستان دوست نداشتی؟ هر تغییری توی ذهنته بنویس.</p>
          <div className="story-studio__field">
            <textarea value={improvementFeedback} onChange={(event) => { setImprovementFeedback(event.target.value.slice(0, 800)); setImprovementError(''); }} placeholder="مثلاً: قهرمانش رو دوست نداشتم، چالشش بیشتر باشه یا پایانش شادتر بشه." autoFocus maxLength={800} rows={4} aria-label="چی رو می‌خوای عوض کنی؟" aria-invalid={Boolean(improvementError)} aria-describedby={improvementError ? 'story-improvement-error' : undefined} />
            {improvementFeedback.length >= 640 ? <small className="story-studio__counter">{improvementFeedback.length.toLocaleString('fa-IR')}/۸۰۰</small> : null}
          </div>
          {improvementError ? <p id="story-improvement-error" className="story-studio__hint is-error" role="alert">{improvementError}</p> : null}
          <div className="story-studio__dialog-actions"><StudioButton variant="secondary" onClick={() => setImprovementDialogOpen(false)}>انصراف</StudioButton><StudioButton type="submit" loading={isPreparingBrief} icon={<Icon name="sparkle" size={18} aria-hidden="true" />}>بهترش کن</StudioButton></div>
        </form>
      </Dialog>

      <Dialog open={briefDialogOpen} title={briefDialogTitle} headerContent={briefProgress} onClose={isPreparingBrief ? cancelBrief : () => setBriefDialogOpen(false)} showFooter={false} panelClassName="story-studio-dialog story-studio-dialog--brief">
        {isPreparingBrief ? <StoryProcessingCard stage={0} headline="داستانت داره آماده می‌شه" support="یه لحظه کوچولو…" onCancel={cancelBrief} /> : null}
        {briefError ? <div className="story-studio__dialog-body"><div className="story-studio__notice is-error" role="alert"><span className="story-studio__notice-icon" aria-hidden="true"><Icon name="alert-triangle" size={18} /></span><p className="story-studio__notice-copy">{briefError}</p></div><div className="story-studio__dialog-actions"><StudioButton variant="secondary" onClick={() => setBriefDialogOpen(false)}>بستن</StudioButton><StudioButton icon={<Icon name="retry" size={18} aria-hidden="true" />} onClick={() => void startBrief()}>دوباره امتحان کن</StudioButton></div></div> : null}
        {brief && activeBriefQuestion && !briefError ? (
          <div className="story-studio__dialog-body">
            <section key={activeBriefQuestion.id} className="story-studio__question" aria-label={activeBriefQuestion.question} aria-live="polite">
              {isDurationQuestion ? (
                <>
                  <div className="story-studio__choices story-studio__choices--duration" role="radiogroup" aria-label="انتخاب مدت داستان">
                    {durationPresetOptions.map((seconds) => <button key={seconds} type="button" role="radio" aria-checked={selectedDurationPreset === seconds} onClick={() => applyAnswer(`${new Intl.NumberFormat('fa-IR').format(seconds)} ثانیه`)}><strong>{new Intl.NumberFormat('fa-IR').format(seconds)}</strong><span>ثانیه</span></button>)}
                    <button type="button" role="radio" aria-checked={customAnswerOpen || customDurationSelected} onClick={() => { setCustomAnswerOpen(true); setDurationSeconds(selectedDuration || 10); }}><strong><Icon name="edit" size={18} aria-hidden="true" /></strong><span>خودم می‌نویسم</span></button>
                  </div>
                  {customAnswerOpen ? <form className="story-studio__inline-form" onSubmit={(event) => { event.preventDefault(); applyAnswer(`${new Intl.NumberFormat('fa-IR').format(durationSeconds)} ثانیه`); }}><label htmlFor="story-duration-number">مدت به ثانیه</label><input id="story-duration-number" type="number" min="2" max="60" inputMode="numeric" value={durationSeconds} onChange={(event) => setDurationSeconds(clampDuration(Number(event.target.value)))} autoFocus /><StudioButton type="submit">ثبت</StudioButton></form> : null}
                </>
              ) : (
                <>
                  <div className="story-studio__choices" role="radiogroup" aria-label={activeBriefQuestion.question}>{activeBriefQuestion.options.map((option) => <button key={option} type="button" role="radio" aria-checked={briefAnswers[activeBriefQuestion.id] === option} onClick={() => applyAnswer(option)}>{option}{briefAnswers[activeBriefQuestion.id] === option ? <OptionCheck /> : null}</button>)}{allowsCustomBriefAnswer ? <button type="button" className="story-studio__choice-custom" aria-pressed={customAnswerOpen} onClick={() => { setCustomAnswerOpen(true); setCustomAnswer(briefAnswers[activeBriefQuestion.id] || ''); }}><Icon name="edit" size={15} aria-hidden="true" />خودم می‌نویسم</button> : null}</div>
                  {allowsCustomBriefAnswer && customAnswerOpen ? <form className="story-studio__inline-form" onSubmit={(event) => { event.preventDefault(); applyAnswer(customAnswer); }}><input value={customAnswer} onChange={(event) => setCustomAnswer(event.target.value.slice(0, 100))} placeholder="جواب خودت رو بنویس" aria-label="جواب خودت" autoFocus maxLength={100} /><StudioButton type="submit">ثبت</StudioButton></form> : null}
                </>
              )}
              {briefValidationError ? <p className="story-studio__hint is-error" role="alert">{briefValidationError}</p> : null}
            </section>
            <div className="story-studio__dialog-actions story-studio__dialog-actions--split">
              {!editingQuestionId && briefQuestionIndex && !isImprovementQuestion ? <StudioButton variant="secondary" icon={<Icon name="chevron-right" size={16} aria-hidden="true" />} onClick={() => setBriefQuestionIndex((index) => Math.max(0, index - 1))}>سؤال قبلی</StudioButton> : <StudioButton variant="secondary" onClick={() => setBriefDialogOpen(false)}>فعلاً بعداً</StudioButton>}
              <span className="story-studio__dialog-hint">{isImprovementQuestion ? 'یکی رو انتخاب کن یا جواب خودت رو بنویس.' : isDurationQuestion ? 'یه زمان انتخاب کن یا خودت بنویس.' : 'یکی رو انتخاب کن تا بریم بعدی.'}</span>
            </div>
          </div>
        ) : null}
      </Dialog>

      <Dialog open={waitingDialogOpen} title="در حال آماده‌سازی" onClose={cancelWaiting} closeLabel="برگشت" showFooter={false} panelClassName="story-studio-dialog story-studio-dialog--compact">
        <StoryProcessingCard
          stage={waitingMode === 'preview' ? 1 : 2}
          headline={waitingMode === 'preview' ? 'داستانت داره شکل می‌گیره' : 'تقریباً آماده‌ست!'}
          support={waitingMode === 'preview' ? 'داریم جزئیاتش رو کنار هم می‌چینیم…' : 'تغییرها رو با قصه‌ات هماهنگ می‌کنیم…'}
          onCancel={cancelWaiting}
        />
      </Dialog>

      <Dialog open={optimizationDialogOpen} title={optimizationPhase === 'complete' ? 'داستانت بهتر شد' : optimizationPhase === 'updating' ? 'داریم تغییرها رو اعمال می‌کنیم' : 'داریم داستانت رو بررسی می‌کنیم'} onClose={closeOptimizationDialog} closeLabel="انصراف از بهینه‌سازی" showFooter={false} panelClassName="story-studio-dialog story-studio-dialog--compact">
        {optimizationPhase === 'complete' ? <div className="story-studio__processing" role="status" aria-live="polite">
          <span className="story-studio__processing-icon is-success" aria-hidden="true"><Icon name="check" size={30} /></span>
          <div className="story-studio__processing-copy"><strong>اوکی شد!</strong><p>تغییرها اعمال شد و طرح داستانت به‌روزه.</p></div>
          <StudioButton variant="secondary" onClick={closeOptimizationDialog}>بستن</StudioButton>
        </div> : <div className="story-studio__processing" role="status" aria-live="polite">
          <span className="story-studio__processing-icon" aria-hidden="true"><Icon name="spinner" size={30} className="story-studio__spin" /></span>
          <div className="story-studio__processing-copy"><strong>{optimizationPhase === 'checking' ? 'داریم خواسته‌ات رو بررسی می‌کنیم' : 'داریم خواسته‌ات رو توی طرح می‌ذاریم'}</strong><p>{optimizationPhase === 'checking' ? 'اگه لازم باشه، حداکثر دو سؤال کوتاه می‌پرسیم.' : 'شخصیت‌ها، دنیا و مسیر قصه رو با خواسته‌ات هماهنگ می‌کنیم.'}</p></div>
          <div className="story-studio__progress" aria-hidden="true"><i /></div>
        </div>}
      </Dialog>

      <Dialog open={answerPickerOpen} title="کدوم جزئیات رو عوض کنیم؟" onClose={() => setAnswerPickerOpen(false)} showFooter={false} panelClassName="story-studio-dialog">
        <div className="story-studio__answer-list">{brief?.questions.map((question, index) => <button key={question.id} type="button" onClick={() => startAnswerEdit(question.id)}><span className="story-studio__answer-number" aria-hidden="true">{(index + 1).toLocaleString('fa-IR')}</span><span className="story-studio__answer-copy"><strong>{question.question}</strong><small>{briefAnswers[question.id]}</small></span><Icon name="chevron-left" size={18} aria-hidden="true" /></button>)}</div>
      </Dialog>

      <Dialog open={characterEditorOpen} title="شخصیت‌ها رو ویرایش کن" onClose={() => setCharacterEditorOpen(false)} showFooter={false} panelClassName="story-studio-dialog">
        <div className="story-studio__dialog-body">
          <p className="story-studio__dialog-lead">اسم‌ها رو عوض کن. برای شخصیت تازه، نقشش و دلیل اومدنش به قصه رو هم بنویس.</p>
          {characterNameDraft.map((character, index) => <div key={`character-${index}`} className={`story-studio__character-edit${character.isNew ? ' is-new' : ''}`}>
            <div className="story-studio__character-row">
              <span className="story-studio__avatar" aria-hidden="true">{(character.name || plan?.characters[index]?.name || '؟').trim().charAt(0) || '؟'}</span>
              <input value={character.name} onChange={(event) => setCharacterNameDraft((items) => items.map((item, itemIndex) => itemIndex === index ? { ...item, name: event.target.value.slice(0, 40) } : item))} placeholder={character.isNew ? 'اسم شخصیت تازه' : plan?.characters[index]?.name || 'اسم شخصیت'} maxLength={40} aria-label={`نام ${character.isNew ? 'شخصیت تازه' : 'شخصیت'}`} />
              <button type="button" className="story-studio__icon-btn" onClick={() => setCharacterNameDraft((items) => items.filter((_, itemIndex) => itemIndex !== index))} aria-label={`حذف ${character.name || 'شخصیت'}`}><Icon name="delete" size={16} aria-hidden="true" /></button>
            </div>
            {character.isNew ? <div className="story-studio__new-character">
              <label><span>نقشش توی قصه چیه؟</span><input value={character.role} onChange={(event) => setCharacterNameDraft((items) => items.map((item, itemIndex) => itemIndex === index ? { ...item, role: event.target.value.slice(0, 80) } : item))} placeholder="مثلاً دوست کنجکاو قهرمان" maxLength={80} /></label>
              <label><span>چرا وارد قصه می‌شه؟</span><input value={character.purpose} onChange={(event) => setCharacterNameDraft((items) => items.map((item, itemIndex) => itemIndex === index ? { ...item, purpose: event.target.value.slice(0, 140) } : item))} placeholder="مثلاً کمک می‌کنه راز مهمونی رو پیدا کنن" maxLength={140} /></label>
            </div> : null}
          </div>)}
          {characterError ? <p className="story-studio__hint is-error" role="alert">{characterError}</p> : null}
          <div className="story-studio__dialog-actions"><StudioButton variant="secondary" icon={<Icon name="plus" size={16} aria-hidden="true" />} onClick={() => setCharacterNameDraft((items) => [...items, { name: '', role: '', purpose: '', isNew: true }])}>شخصیت تازه</StudioButton><StudioButton icon={<Icon name="check" size={18} aria-hidden="true" />} onClick={saveCharacterNames}>ثبت شخصیت‌ها</StudioButton></div>
        </div>
      </Dialog>

      <Dialog
        open={scenarioDialogOpen}
        title={isGenerating ? 'داریم سناریو رو می‌نویسیم' : scenarioError ? 'دوباره امتحان کنیم؟' : 'سناریوی تو آماده شد!'}
        onClose={closeScenarioDialog}
        closeLabel={isGenerating ? 'لغو ساخت سناریو' : 'بستن پنجره'}
        showFooter={false}
        panelClassName={`story-studio-dialog story-studio-dialog--scenario${isGenerating ? ' story-studio-dialog--game' : ''}`}
      >
        {isGenerating ? <StoryWormGame onCancel={closeScenarioDialog} /> : null}
        {scenarioError ? <div className="story-studio__dialog-body"><div className="story-studio__notice is-error" role="alert"><span className="story-studio__notice-icon" aria-hidden="true"><Icon name="alert-triangle" size={18} /></span><p className="story-studio__notice-copy">{scenarioError}</p></div><div className="story-studio__dialog-actions"><StudioButton icon={<Icon name="retry" size={18} aria-hidden="true" />} onClick={() => void runScenarioGeneration()}>دوباره بساز</StudioButton></div></div> : null}
        {scenario ? <div className="story-studio__dialog-body">
          <article className="story-studio__scenario" aria-label="سناریوی نهایی"><ReactMarkdown remarkPlugins={[remarkGfm]}>{scenario}</ReactMarkdown></article>
          <aside className="story-studio__notice" aria-label="مرحله بعدی ساخت کاراکتر"><span className="story-studio__notice-icon" aria-hidden="true"><Icon name="family" size={18} /></span><div className="story-studio__notice-copy"><strong>قدم بعدی: طراحی کاراکترها</strong><p>سناریو رو به کارگاه ساخت کاراکتر می‌بریم؛ کار فقط با تأیید تو شروع می‌شه.</p></div></aside>
          <div className="story-studio__dialog-actions story-studio__dialog-actions--wrap">
            <StudioButton icon={<Icon name="family" size={18} aria-hidden="true" />} onClick={startCharacterDesign}>طراحی کاراکترها</StudioButton>
            {scenarioStory ? <StudioButton variant="secondary" icon={<Icon name="edit" size={18} aria-hidden="true" />} onClick={() => { closeScenarioDialog(); setEditorOpen(true); }}>ویرایش سناریو</StudioButton> : null}
            <StudioButton variant="secondary" icon={<Icon name="copy" size={18} aria-hidden="true" />} onClick={() => void copyScenario()}>کپی سناریو</StudioButton>
            <StudioButton variant="ghost" onClick={closeScenarioDialog}>بستن</StudioButton>
          </div>
        </div> : null}
      </Dialog>
      <StoryEditorDialog open={editorOpen} story={scenarioStory} expectedScenes={scenarioStory?.scenes.length || 0} versions={activeVersions} onClose={() => setEditorOpen(false)} onSaved={saveEditedStory} onRestore={restoreStoryVersion} />
    </main>
  );
}
