import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ClipboardEvent, FormEvent, KeyboardEvent, ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import Icon from '../components/Icon';
import { applyColorMode } from '../theme/colorMode';
import {
  AssistantApiError,
  fetchAllowance,
  isSessionCode,
  messageForCode,
  streamChat,
  type Allowance,
  type AssistantEvent,
  type ChatTurn
} from './assistantApi';
import { postToParent, readEmbedParams, readIncoming } from './embedProtocol';
import './RoyanikEmbed.css';

const MAX_INPUT_CHARS = 2000;
const MAX_HISTORY_TURNS = 20;

type Bubble = {
  id: number;
  role: 'user' | 'assistant';
  content: string;
  state: 'streaming' | 'done' | 'stopped' | 'error';
  tools: string[];
  error?: string;
};

type SessionState = 'checking' | 'ready' | 'missing' | 'expired';

const TOOL_LABELS: Record<string, { active: string; done: string }> = {
  'project.read': { active: 'در حال خواندن پروژه‌ات…', done: 'پروژه‌ات را خواندم' },
  'lesson.read': { active: 'در حال خواندن درس…', done: 'درس را خواندم' },
  'simulation.result': { active: 'در حال دیدن نتیجهٔ شبیه‌ساز…', done: 'نتیجهٔ شبیه‌ساز را دیدم' }
};

const QUICK_PROMPTS = [
  'چرا برنامه‌ام خطا می‌دهد؟',
  'کدم را بررسی کن و بگو چه چیزی را بهتر کنم',
  'این درس را ساده برایم توضیح بده',
  'برنامه‌ام کار نمی‌کند ولی خطایی نمی‌بینم'
];

const faNumber = (value: number) => value.toLocaleString('fa-IR');

function CodeBlock({ children }: { children?: ReactNode }) {
  const [copied, setCopied] = useState(false);
  const preRef = useRef<HTMLPreElement>(null);
  const copy = async () => {
    const text = preRef.current?.textContent ?? '';
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard may be blocked inside a frame; the text stays selectable.
    }
  };
  return (
    <div className="rae-code">
      <button type="button" className="rae-code__copy" onClick={copy} aria-label="کپی کد">
        <Icon name={copied ? 'check' : 'copy'} size={16} aria-hidden="true" />
        <span>{copied ? 'کپی شد' : 'کپی'}</span>
      </button>
      <pre ref={preRef} dir="ltr">{children}</pre>
    </div>
  );
}

const markdownComponents = {
  pre: ({ children }: { children?: ReactNode }) => <CodeBlock>{children}</CodeBlock>,
  a: ({ children, href }: { children?: ReactNode; href?: string }) => (
    <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>
  )
};

const BubbleView = memo(function BubbleView({ bubble, onRetry }: { bubble: Bubble; onRetry?: () => void }) {
  const isUser = bubble.role === 'user';
  const waiting = bubble.state === 'streaming' && !bubble.content;
  return (
    <article className={`rae-bubble rae-bubble--${bubble.role}`} aria-busy={bubble.state === 'streaming'}>
      {bubble.tools.length > 0 && (
        <ul className="rae-tools" aria-label="کارهایی که دستیار انجام داد">
          {bubble.tools.map((tool) => (
            <li key={tool}><Icon name="check" size={14} aria-hidden="true" />{TOOL_LABELS[tool]?.done ?? 'اطلاعات پروژه را خواندم'}</li>
          ))}
        </ul>
      )}
      {isUser ? (
        <p className="rae-bubble__text">{bubble.content}</p>
      ) : waiting ? (
        <span className="rae-typing" role="status" aria-label="دستیار در حال نوشتن است"><i /><i /><i /></span>
      ) : (
        <div className="rae-markdown" dir="auto">
          <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>{bubble.content}</ReactMarkdown>
        </div>
      )}
      {bubble.state === 'stopped' && <p className="rae-bubble__note">جواب متوقف شد.</p>}
      {bubble.state === 'error' && (
        <p className="rae-bubble__error" role="alert">
          <Icon name="alert-triangle" size={16} aria-hidden="true" />
          <span>{bubble.error}</span>
          {onRetry && <button type="button" onClick={onRetry}>تلاش دوباره</button>}
        </p>
      )}
    </article>
  );
});

export default function RoyanikEmbed() {
  const params = useMemo(() => readEmbedParams(window.location.hash), []);
  const parentOrigin = params.parentOrigin;
  const [token, setToken] = useState(params.token);
  const [session, setSession] = useState<SessionState>(params.token ? 'checking' : 'missing');
  const [allowance, setAllowance] = useState<Allowance | null>(null);
  const [bubbles, setBubbles] = useState<Bubble[]>([]);
  const [input, setInput] = useState('');
  const [activeTool, setActiveTool] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const idRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);
  const sending = bubbles.some((bubble) => bubble.state === 'streaming');
  const limitReached = allowance !== null && allowance.remaining <= 0;

  // The token leaves the address bar as soon as it is read.
  useEffect(() => {
    document.title = 'دستیار رویانیک';
    if (window.location.hash) window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
    if (params.theme) applyColorMode(params.theme);
  }, [params.theme]);

  // Confirms the session and reads the allowance without spending a message.
  useEffect(() => {
    if (!token) return undefined;
    const controller = new AbortController();
    setSession('checking');
    fetchAllowance(token, controller.signal)
      .then((result) => {
        setAllowance(result.limits);
        setSession('ready');
        postToParent(parentOrigin, { type: 'ready' });
      })
      .catch((error) => {
        if ((error as Error)?.name === 'AbortError') return;
        if (error instanceof AssistantApiError && isSessionCode(error.code)) {
          setSession('expired');
          postToParent(parentOrigin, { type: 'session-expired' });
        } else if (error instanceof AssistantApiError && error.code === 'ASSISTANT_DISABLED') {
          setSession('ready');
          setNotice(messageForCode('ASSISTANT_DISABLED'));
        } else {
          // The page still works; the next message reports a real problem.
          setSession('ready');
        }
      });
    return () => controller.abort();
  }, [token, parentOrigin]);

  // Royanik may hand over a fresh token or a theme.
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const message = readIncoming(event, parentOrigin);
      if (!message) return;
      if (message.type === 'session') {
        setToken(message.token);
        setNotice('');
      } else {
        applyColorMode(message.theme);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [parentOrigin]);

  useEffect(() => () => abortRef.current?.abort(), []);

  useEffect(() => {
    const node = listRef.current;
    if (node && stickRef.current) node.scrollTop = node.scrollHeight;
  }, [bubbles, activeTool]);

  const onScroll = () => {
    const node = listRef.current;
    if (node) stickRef.current = node.scrollHeight - node.scrollTop - node.clientHeight < 80;
  };

  const patchBubble = useCallback((id: number, patch: (bubble: Bubble) => Bubble) => {
    setBubbles((current) => current.map((bubble) => (bubble.id === id ? patch(bubble) : bubble)));
  }, []);

  const send = useCallback(async (raw: string, base: Bubble[] = bubbles) => {
    const text = raw.trim();
    if (!text || !token || sending || session === 'expired') return;
    if (text.length > MAX_INPUT_CHARS) {
      setNotice(`پیام خیلی بلند است. حداکثر ${faNumber(MAX_INPUT_CHARS)} نویسه.`);
      return;
    }
    setNotice('');
    stickRef.current = true;

    const userId = ++idRef.current;
    const assistantId = ++idRef.current;
    const history: ChatTurn[] = base
      .filter((bubble) => bubble.state === 'done' && bubble.content.trim())
      .map((bubble) => ({ role: bubble.role, content: bubble.content }))
      .slice(-MAX_HISTORY_TURNS);
    const turns: ChatTurn[] = [...history, { role: 'user', content: text }];

    setBubbles([
      ...base,
      { id: userId, role: 'user', content: text, state: 'done', tools: [] },
      { id: assistantId, role: 'assistant', content: '', state: 'streaming', tools: [] }
    ]);
    setInput('');

    const controller = new AbortController();
    abortRef.current = controller;
    const failure: { current: AssistantApiError | null } = { current: null };

    const handle = (event: AssistantEvent) => {
      if (event.type === 'delta') {
        patchBubble(assistantId, (bubble) => ({ ...bubble, content: bubble.content + event.text }));
      } else if (event.type === 'tool_start') {
        setActiveTool(event.tool);
      } else if (event.type === 'tool_end') {
        setActiveTool(null);
        if (event.ok) {
          patchBubble(assistantId, (bubble) => (bubble.tools.includes(event.tool) ? bubble : { ...bubble, tools: [...bubble.tools, event.tool] }));
        }
      } else if (event.type === 'done') {
        setAllowance(event.limits);
        patchBubble(assistantId, (bubble) => ({ ...bubble, state: 'done' }));
      } else if (event.type === 'error') {
        failure.current = new AssistantApiError(event.code, 200, messageForCode(event.code));
      }
    };

    try {
      await streamChat(token, turns, handle, controller.signal);
      if (failure.current) throw failure.current;
    } catch (error) {
      if ((error as Error)?.name === 'AbortError') {
        patchBubble(assistantId, (bubble) => ({ ...bubble, state: bubble.content ? 'stopped' : 'error', error: bubble.content ? undefined : 'جواب متوقف شد.' }));
      } else {
        const apiError = error instanceof AssistantApiError ? error : new AssistantApiError('NETWORK', 0, messageForCode('NETWORK'));
        if (isSessionCode(apiError.code)) {
          setSession('expired');
          postToParent(parentOrigin, { type: 'session-expired' });
        }
        if (apiError.code === 'DAILY_LIMIT_REACHED') {
          setAllowance(apiError.limits ?? { dailyLimit: allowance?.dailyLimit ?? 0, remaining: 0 });
          postToParent(parentOrigin, { type: 'limit-reached' });
        }
        patchBubble(assistantId, (bubble) => ({ ...bubble, state: 'error', error: apiError.message }));
      }
    } finally {
      setActiveTool(null);
      abortRef.current = null;
    }
  }, [token, sending, session, bubbles, patchBubble, parentOrigin, allowance]);

  const stop = () => abortRef.current?.abort();

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void send(input);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void send(input);
    }
  };

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = event.clipboardData.getData('text');
    if (pasted.length + input.length > MAX_INPUT_CHARS) setNotice('متن چسبانده‌شده از حد مجاز بلندتر است و کوتاه می‌شود.');
  };

  const retry = () => {
    const lastUser = [...bubbles].reverse().find((bubble) => bubble.role === 'user');
    if (!lastUser) return;
    // Drop the failed answer and its question, then ask again from the earlier history.
    const cut = bubbles.map((bubble) => bubble.id).lastIndexOf(lastUser.id);
    void send(lastUser.content, bubbles.slice(0, cut));
  };

  const reset = () => {
    abortRef.current?.abort();
    setBubbles([]);
    setNotice('');
  };

  const lastBubble = bubbles[bubbles.length - 1];
  const canSend = session === 'ready' && !sending && !limitReached && input.trim().length > 0;

  if (session === 'missing' || session === 'expired') {
    return (
      <main className="rae" dir="rtl">
        <div className="rae-state" role="alert">
          <Icon name="alert-triangle" size={32} aria-hidden="true" />
          <h1>{session === 'expired' ? 'نشست تمام شد' : 'دستیار آماده نیست'}</h1>
          <p>{messageForCode(session === 'expired' ? 'TOKEN_EXPIRED' : 'TOKEN_INVALID')}</p>
        </div>
      </main>
    );
  }

  return (
    <main className="rae" dir="rtl">
      <header className="rae-header">
        <div className="rae-header__title">
          <Icon name="sparkles" size={20} aria-hidden="true" />
          <div>
            <h1>دستیار رویانیک</h1>
            <p>با پشتیبانی دانوآ</p>
          </div>
        </div>
        <div className="rae-header__actions">
          {allowance && (
            <span className={`rae-allowance${limitReached ? ' rae-allowance--empty' : ''}`} aria-label={`${faNumber(allowance.remaining)} پیام از ${faNumber(allowance.dailyLimit)} پیام امروز باقی مانده`}>
              {faNumber(allowance.remaining)} از {faNumber(allowance.dailyLimit)} پیام
            </span>
          )}
          {bubbles.length > 0 && (
            <button type="button" className="rae-icon-button" onClick={reset} aria-label="گفت‌وگوی تازه" title="گفت‌وگوی تازه">
              <Icon name="plus" size={18} aria-hidden="true" />
            </button>
          )}
          {parentOrigin && window.parent !== window && (
            <button type="button" className="rae-icon-button" onClick={() => postToParent(parentOrigin, { type: 'close' })} aria-label="بستن دستیار" title="بستن">
              <Icon name="x-close" size={18} aria-hidden="true" />
            </button>
          )}
        </div>
      </header>

      <div className="rae-list" ref={listRef} onScroll={onScroll} role="log" aria-live="polite" aria-label="گفت‌وگو با دستیار">
        {bubbles.length === 0 ? (
          <section className="rae-welcome">
            <Icon name="lightbulb" size={36} aria-hidden="true" />
            <h2>سلام! چطور کمکت کنم؟</h2>
            <p>پروژه‌ات را می‌بینم و کمکت می‌کنم خطاها را پیدا کنی و بهتر یاد بگیری.</p>
            <div className="rae-chips">
              {QUICK_PROMPTS.map((prompt) => (
                <button key={prompt} type="button" disabled={session !== 'ready' || limitReached} onClick={() => void send(prompt)}>{prompt}</button>
              ))}
            </div>
          </section>
        ) : (
          bubbles.map((bubble) => (
            <BubbleView key={bubble.id} bubble={bubble} onRetry={bubble.state === 'error' && bubble === lastBubble ? retry : undefined} />
          ))
        )}
        {activeTool && (
          <p className="rae-activity" role="status">
            <Icon name="spinner" size={16} className="rae-spin" aria-hidden="true" />
            {TOOL_LABELS[activeTool]?.active ?? 'در حال خواندن اطلاعات پروژه…'}
          </p>
        )}
      </div>

      {notice && <p className="rae-notice" role="status">{notice}</p>}
      {limitReached && <p className="rae-notice rae-notice--limit" role="status">{messageForCode('DAILY_LIMIT_REACHED')}</p>}

      <form className="rae-composer" onSubmit={onSubmit}>
        <label htmlFor="rae-input" className="rae-sr">پیامت را بنویس</label>
        <textarea
          id="rae-input"
          value={input}
          onChange={(event) => setInput(event.target.value.slice(0, MAX_INPUT_CHARS))}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          placeholder={limitReached ? 'سهمیهٔ امروز تمام شد' : 'مثلاً: چرا چراغ روشن نمی‌شود؟'}
          rows={2}
          disabled={session !== 'ready' || limitReached}
          maxLength={MAX_INPUT_CHARS}
          enterKeyHint="send"
        />
        {sending ? (
          <button type="button" className="rae-send rae-send--stop" onClick={stop} aria-label="توقف جواب">
            <Icon name="stop" size={20} aria-hidden="true" />
          </button>
        ) : (
          <button type="submit" className="rae-send" disabled={!canSend} aria-label="ارسال">
            <Icon name="send" size={20} aria-hidden="true" />
          </button>
        )}
      </form>
    </main>
  );
}
