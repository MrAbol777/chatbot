import { RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

interface AnchorMessage {
  id?: string;
  role: string;
  timestamp: string;
  streamStatus?: string;
  content?: string;
}

interface SavedPosition {
  top: number;
  atBottom: boolean;
}

const ANCHOR_OFFSET = 16;
const JUMP_THRESHOLD = 160;
const RESUME_VISIBLE_MS = 10000;
/** After opening a conversation, late content (history refetch, images) keeps the target in place. */
const SETTLE_MS = 1500;

/** True when the reader is far enough above the real end of the content to need a jump button. */
export function isFarFromBottom(input: { scrollTop: number; clientHeight: number; scrollHeight: number; spacerHeight: number; threshold?: number }): boolean {
  const contentEnd = input.scrollHeight - input.spacerHeight;
  return contentEnd - input.scrollTop - input.clientHeight > (input.threshold ?? JUMP_THRESHOLD);
}

/**
 * Height of the blank spacer that lets the anchored (latest user) message sit at
 * the top of the viewport while the reply is still short. It shrinks to 0 as the
 * reply grows, so no scrolling is ever forced during streaming.
 */
export function computeSpacerHeight(input: {
  anchorTop: number;
  clientHeight: number;
  scrollHeightWithoutSpacer: number;
  offset?: number;
}): number {
  const target = Math.max(0, input.anchorTop - (input.offset ?? ANCHOR_OFFSET));
  return Math.max(0, Math.ceil(target + input.clientHeight - input.scrollHeightWithoutSpacer));
}

function prefersReducedMotion() {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * ChatGPT-style scrolling: opening a conversation restores where the reader was (or the end);
 * sending a message eases it to the top; streaming never moves the view. Also drives the
 * jump-to-latest button, its "new reply" mark and the "back to where I was reading" chip.
 */
export function useChatScrollAnchor(
  containerRef: RefObject<HTMLElement | null>,
  spacerRef: RefObject<HTMLDivElement | null>,
  conversationId: string | null | undefined,
  messages: AnchorMessage[],
  enabled: boolean,
  isSending = false
) {
  const anchorRef = useRef<HTMLElement | null>(null);
  const seenRef = useRef<{
    conversationId: string | null | undefined;
    userCount: number;
    length: number;
    lastAssistant: { id: string | undefined; status: string | undefined } | null;
  } | null>(null);
  const positionsRef = useRef(new Map<string, SavedPosition>());
  // Where to put the view after opening a conversation; kept until the first frame after content exists.
  const pendingRef = useRef<SavedPosition | 'bottom' | null>(null);
  // Re-applied for a short while so late content cannot push the reader away from the target.
  const settleRef = useRef<{ target: SavedPosition | 'bottom'; until: number } | null>(null);
  const userMovedRef = useRef(false);
  const containerNodeRef = useRef<HTMLElement | null>(null);
  const wasAtBottomRef = useRef(true);
  const followTimerRef = useRef<number | null>(null);
  const conversationIdRef = useRef(conversationId);
  conversationIdRef.current = conversationId;
  const prevSendingRef = useRef(isSending);
  const resumeTimerRef = useRef<number | null>(null);

  const [showJump, setShowJump] = useState(false);
  const [unseenReply, setUnseenReply] = useState(false);
  const [resumeTop, setResumeTop] = useState<number | null>(null);

  const clearResume = useCallback(() => {
    if (resumeTimerRef.current !== null) {
      window.clearTimeout(resumeTimerRef.current);
      resumeTimerRef.current = null;
    }
    setResumeTop(null);
  }, []);

  /** Sizes the blank room below the content so the anchored message can sit at the top. */
  const updateSpacer = useCallback(() => {
    const container = containerRef.current;
    const spacer = spacerRef.current;
    const anchor = anchorRef.current;
    if (!container || !spacer) return 0;
    if (!anchor || !anchor.isConnected) {
      spacer.style.height = '0px';
      return 0;
    }
    const anchorTop = anchor.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop;
    const height = computeSpacerHeight({
      anchorTop,
      clientHeight: container.clientHeight,
      scrollHeightWithoutSpacer: container.scrollHeight - spacer.offsetHeight
    });
    spacer.style.height = `${height}px`;
    return anchorTop;
  }, [containerRef, spacerRef]);

  const measureJump = useCallback(() => {
    const container = containerRef.current;
    if (!container) return;
    const far = isFarFromBottom({
      scrollTop: container.scrollTop,
      clientHeight: container.clientHeight,
      scrollHeight: container.scrollHeight,
      spacerHeight: spacerRef.current?.offsetHeight ?? 0
    });
    setShowJump((current) => (current === far ? current : far));
    if (!far) setUnseenReply(false);
  }, [containerRef, spacerRef]);

  const scrollToBottom = useCallback(() => {
    const container = containerRef.current;
    if (!container) return;
    const contentEnd = container.scrollHeight - (spacerRef.current?.offsetHeight ?? 0);
    const from = container.scrollTop;
    const target = Math.max(0, contentEnd - container.clientHeight);
    if (target - from > container.clientHeight) {
      // A long jump: offer a way back for a few seconds (e.g. an accidental tap).
      setResumeTop(from);
      if (resumeTimerRef.current !== null) window.clearTimeout(resumeTimerRef.current);
      resumeTimerRef.current = window.setTimeout(() => {
        resumeTimerRef.current = null;
        setResumeTop(null);
      }, RESUME_VISIBLE_MS);
    }
    settleRef.current = null;
    userMovedRef.current = false;
    container.scrollTo({ top: target, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    // While a reply is streaming the end keeps moving: follow once more after the animation.
    if (followTimerRef.current !== null) window.clearTimeout(followTimerRef.current);
    followTimerRef.current = window.setTimeout(() => {
      followTimerRef.current = null;
      const node = containerRef.current;
      if (!node || userMovedRef.current) return;
      const end = node.scrollHeight - (spacerRef.current?.offsetHeight ?? 0) - node.clientHeight;
      if (end - node.scrollTop > 24) node.scrollTo({ top: Math.max(0, end), behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    }, 600);
  }, [containerRef, spacerRef]);

  const resumeReading = useCallback(() => {
    const container = containerRef.current;
    if (!container || resumeTop === null) return;
    container.scrollTo({ top: resumeTop, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    clearResume();
  }, [containerRef, resumeTop, clearResume]);

  useEffect(() => {
    const container = containerRef.current;
    if (!enabled || !container) {
      setShowJump(false);
      return undefined;
    }
    const syncPadding = () => container.style.setProperty('--jump-pb', getComputedStyle(container).paddingBottom || '0px');
    syncPadding();

    const markUserMoved = () => {
      userMovedRef.current = true;
      settleRef.current = null;
    };
    const atBottomNow = () => !isFarFromBottom({
      scrollTop: container.scrollTop,
      clientHeight: container.clientHeight,
      scrollHeight: container.scrollHeight,
      spacerHeight: spacerRef.current?.offsetHeight ?? 0,
      threshold: 24
    });
    const onScroll = () => {
      measureJump();
      const atBottom = atBottomNow();
      wasAtBottomRef.current = atBottom;
      const id = conversationIdRef.current;
      if (id && !pendingRef.current) {
        positionsRef.current.set(id, { top: container.scrollTop, atBottom });
      }
    };
    let lastClientHeight = container.clientHeight;
    const onResize = () => {
      syncPadding();
      updateSpacer();
      // The container shrank or grew (on-screen keyboard, rotation): a reader at the end stays at the end.
      if (container.clientHeight !== lastClientHeight && wasAtBottomRef.current) {
        const contentEnd = container.scrollHeight - (spacerRef.current?.offsetHeight ?? 0);
        container.scrollTop = Math.max(0, contentEnd - container.clientHeight);
      }
      lastClientHeight = container.clientHeight;
      measureJump();
    };
    // Content that changes height after rendering (images, markdown) must also refresh the spacer.
    const onContentResize = () => {
      updateSpacer();
      measureJump();
    };

    container.addEventListener('scroll', onScroll, { passive: true });
    container.addEventListener('wheel', markUserMoved, { passive: true });
    container.addEventListener('touchstart', markUserMoved, { passive: true });
    container.addEventListener('pointerdown', markUserMoved, { passive: true });
    container.addEventListener('keydown', markUserMoved);
    window.addEventListener('resize', onResize);
    // Keyboard open/close and orientation changes resize the container without a window resize.
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(onResize) : null;
    observer?.observe(container);
    const contentObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(onContentResize) : null;
    const observeLastRow = () => {
      contentObserver?.disconnect();
      const rows = container.querySelectorAll('.message-row');
      const last = rows[rows.length - 1];
      if (last) contentObserver?.observe(last);
    };
    observeLastRow();
    const rowWatcher = typeof MutationObserver === 'function' ? new MutationObserver(observeLastRow) : null;
    rowWatcher?.observe(container, { childList: true });
    return () => {
      container.removeEventListener('scroll', onScroll);
      container.removeEventListener('wheel', markUserMoved);
      container.removeEventListener('touchstart', markUserMoved);
      container.removeEventListener('pointerdown', markUserMoved);
      container.removeEventListener('keydown', markUserMoved);
      window.removeEventListener('resize', onResize);
      observer?.disconnect();
      contentObserver?.disconnect();
      rowWatcher?.disconnect();
    };
  }, [containerRef, spacerRef, enabled, measureJump, updateSpacer, conversationId]);

  // Streaming grows the content without a scroll event, so re-measure on every update.
  useEffect(() => { if (enabled) measureJump(); }, [enabled, messages, measureJump]);

  // A reply that finished while the reader was away from the end gets a "new" mark.
  useEffect(() => {
    if (prevSendingRef.current && !isSending) {
      const container = containerRef.current;
      if (container && isFarFromBottom({
        scrollTop: container.scrollTop,
        clientHeight: container.clientHeight,
        scrollHeight: container.scrollHeight,
        spacerHeight: spacerRef.current?.offsetHeight ?? 0
      })) {
        // Mark only when the reader is not already looking at the start of the new reply.
        const replies = container.querySelectorAll<HTMLElement>('.message-row.assistant');
        const reply = replies[replies.length - 1];
        const replyTop = reply ? reply.getBoundingClientRect().top - container.getBoundingClientRect().top : -1;
        if (replyTop < 0 || replyTop > container.clientHeight - 48) setUnseenReply(true);
      }
    }
    prevSendingRef.current = isSending;
  }, [isSending, containerRef, spacerRef]);

  useEffect(() => () => {
    if (resumeTimerRef.current !== null) window.clearTimeout(resumeTimerRef.current);
    if (followTimerRef.current !== null) window.clearTimeout(followTimerRef.current);
  }, []);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!enabled || !container) return undefined;

    const userCount = messages.reduce((count, message) => count + (message.role === 'user' ? 1 : 0), 0);
    let lastAssistantIndex = -1;
    messages.forEach((message, index) => { if (message.role === 'assistant') lastAssistantIndex = index; });
    const lastAssistantMessage = lastAssistantIndex >= 0 ? messages[lastAssistantIndex] : null;
    const lastAssistant = lastAssistantMessage
      ? { id: lastAssistantMessage.id, status: lastAssistantMessage.streamStatus }
      : null;
    const previous = seenRef.current;
    seenRef.current = { conversationId, userCount, length: messages.length, lastAssistant };
    // The chat view unmounts (e.g. while the studio is open): a new container is a fresh open.
    const containerReplaced = containerNodeRef.current !== container;
    containerNodeRef.current = container;

    const applyTarget = (target: SavedPosition | 'bottom') => {
      container.scrollTop = target === 'bottom' || target.atBottom ? container.scrollHeight : target.top;
    };

    // One new user message (plus at most its reply stub) is a send; a bulk jump is a history load.
    // A reply that is already complete means the messages came from a refetch, not from a send.
    let lastUserIndex = -1;
    messages.forEach((message, index) => { if (message.role === 'user') lastUserIndex = index; });
    const replyAfterUser = lastUserIndex >= 0 ? messages[lastUserIndex + 1] : undefined;
    const replyAlreadyComplete = Boolean(replyAfterUser && replyAfterUser.role === 'assistant'
      && replyAfterUser.streamStatus !== 'streaming' && replyAfterUser.content);
    const isSend = Boolean(previous) && !containerReplaced && !replyAlreadyComplete
      && userCount === (previous?.userCount ?? 0) + 1 && messages.length - (previous?.length ?? 0) <= 2;
    const conversationChanged = !previous || previous.conversationId !== conversationId || containerReplaced;
    // A brand-new chat gets its id on the first send: treat that as a send, not a switch.
    // `isSending` tells it apart from opening an existing conversation that holds one user message.
    const firstSend = conversationChanged && !containerReplaced && Boolean(previous) && !previous?.conversationId
      && isSending && messages.length === 1 && userCount === 1;
    const switched = conversationChanged && !firstSend;
    let frame = 0;

    if (switched) {
      anchorRef.current = null;
      userMovedRef.current = false;
      clearResume();
      setUnseenReply(false);
      pendingRef.current = (conversationId && positionsRef.current.get(conversationId)) || 'bottom';
      settleRef.current = null;
    }

    if (pendingRef.current) {
      const target = pendingRef.current;
      if (messages.length === 0) {
        updateSpacer();
      } else if (!switched && (previous?.length ?? 0) > 0) {
        // Already positioned (the frame that clears `pending` has not run yet): never re-apply it
        // over a send or other later update; the settle window below handles late content.
        pendingRef.current = null;
      } else if (!switched && messages.length === 1 && userCount === 1 && previous?.userCount === 0) {
        // The conversation was empty and its first message was just sent: anchor, don't restore.
        pendingRef.current = null;
      } else {
        updateSpacer();
        applyTarget(target);
        settleRef.current = { target, until: Date.now() + SETTLE_MS };
        // Late layout (images, fonts) can change the height; settle once more.
        frame = window.requestAnimationFrame(() => {
          if (!userMovedRef.current) applyTarget(target);
          pendingRef.current = null;
        });
      }
    }

    if (!pendingRef.current && settleRef.current && !switched) {
      // Content kept arriving right after opening the conversation (history refetch, images).
      const settle = settleRef.current;
      if (Date.now() > settle.until || userMovedRef.current || isSend) {
        settleRef.current = null;
      } else {
        updateSpacer();
        applyTarget(settle.target);
      }
    }

    if (!pendingRef.current && !switched && !settleRef.current) {
      const retried = Boolean(
        previous?.lastAssistant && lastAssistant
        && previous.lastAssistant.id && previous.lastAssistant.id === lastAssistant.id
        && previous.lastAssistant.status !== 'streaming' && lastAssistant.status === 'streaming'
      );
      if (isSend) {
        clearResume();
        const rows = container.querySelectorAll<HTMLElement>('.message-row.user');
        anchorRef.current = rows[rows.length - 1] ?? null;
        const anchorTop = updateSpacer();
        if (anchorRef.current) {
          container.scrollTo({
            top: Math.max(0, anchorTop - ANCHOR_OFFSET),
            behavior: prefersReducedMotion() ? 'auto' : 'smooth'
          });
        }
      } else if (retried) {
        // Retry replaces the reply in place: keep the start of the new reply in view.
        const row = container.querySelectorAll<HTMLElement>('.message-row')[lastAssistantIndex] ?? null;
        if (row) {
          anchorRef.current = row;
          const anchorTop = updateSpacer();
          const rowTop = row.getBoundingClientRect().top - container.getBoundingClientRect().top;
          if (rowTop < 0 || rowTop > container.clientHeight - 96) {
            container.scrollTo({
              top: Math.max(0, anchorTop - ANCHOR_OFFSET),
              behavior: prefersReducedMotion() ? 'auto' : 'smooth'
            });
          }
        }
      } else {
        updateSpacer();
      }
    }

    return () => { if (frame) window.cancelAnimationFrame(frame); };
  }, [containerRef, conversationId, messages, enabled, clearResume, updateSpacer]);

  return { showJump, unseenReply, scrollToBottom, hasResume: resumeTop !== null, resumeReading };
}
