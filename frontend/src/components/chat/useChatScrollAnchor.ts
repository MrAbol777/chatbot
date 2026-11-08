import { RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

interface AnchorMessage {
  id?: string;
  role: string;
  timestamp: string;
}

const ANCHOR_OFFSET = 16;
const JUMP_THRESHOLD = 160;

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
 * ChatGPT-style scrolling: opening a conversation jumps to the end; sending a
 * message eases the new user message to the top; streaming never moves the view.
 */
export function useChatScrollAnchor(
  containerRef: RefObject<HTMLElement | null>,
  spacerRef: RefObject<HTMLDivElement | null>,
  conversationId: string | null | undefined,
  messages: AnchorMessage[],
  enabled: boolean
) {
  const anchorRef = useRef<HTMLElement | null>(null);
  const seenRef = useRef<{ conversationId: string | null | undefined; lastUserKey: string | null } | null>(null);

  const [showJump, setShowJump] = useState(false);

  const measureJump = useCallback(() => {
    const container = containerRef.current;
    if (!container) return;
    // Sticky offsets are measured from the padding edge, so cancel the container's bottom padding
    // and the button can sit a fixed, small distance above the composer.
    container.style.setProperty('--jump-pb', getComputedStyle(container).paddingBottom || '0px');
    const far = isFarFromBottom({
      scrollTop: container.scrollTop,
      clientHeight: container.clientHeight,
      scrollHeight: container.scrollHeight,
      spacerHeight: spacerRef.current?.offsetHeight ?? 0
    });
    setShowJump((current) => (current === far ? current : far));
  }, [containerRef, spacerRef]);

  const scrollToBottom = useCallback(() => {
    const container = containerRef.current;
    if (!container) return;
    const contentEnd = container.scrollHeight - (spacerRef.current?.offsetHeight ?? 0);
    container.scrollTo({
      top: Math.max(0, contentEnd - container.clientHeight),
      behavior: prefersReducedMotion() ? 'auto' : 'smooth'
    });
  }, [containerRef, spacerRef]);

  useEffect(() => {
    const container = containerRef.current;
    if (!enabled || !container) { setShowJump(false); return undefined; }
    container.addEventListener('scroll', measureJump, { passive: true });
    window.addEventListener('resize', measureJump);
    return () => {
      container.removeEventListener('scroll', measureJump);
      window.removeEventListener('resize', measureJump);
    };
  }, [containerRef, enabled, measureJump, conversationId]);

  // Streaming grows the content without a scroll event, so re-measure on every update.
  useEffect(() => { if (enabled) measureJump(); }, [enabled, messages, measureJump]);

  useLayoutEffect(() => {
    const container = containerRef.current;
    const spacer = spacerRef.current;
    if (!enabled || !container) return undefined;

    const lastUser = [...messages].reverse().find((message) => message.role === 'user');
    const lastUserKey = lastUser ? (lastUser.id ?? lastUser.timestamp) : null;
    const previous = seenRef.current;
    seenRef.current = { conversationId, lastUserKey };

    const updateSpacer = () => {
      const anchor = anchorRef.current;
      if (!spacer) return 0;
      if (!anchor || !anchor.isConnected) {
        spacer.style.height = '0px';
        return 0;
      }
      const currentSpacer = spacer.offsetHeight;
      const anchorTop = anchor.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop;
      const height = computeSpacerHeight({
        anchorTop,
        clientHeight: container.clientHeight,
        scrollHeightWithoutSpacer: container.scrollHeight - currentSpacer
      });
      spacer.style.height = `${height}px`;
      return anchorTop;
    };

    const conversationChanged = !previous || previous.conversationId !== conversationId;
    // A brand-new chat gets its id on the first send: treat that as a send, not a switch.
    const firstSend = conversationChanged && messages.length === 1 && Boolean(lastUser) && Boolean(previous);
    const switched = conversationChanged && !firstSend;
    let frame = 0;

    if (switched) {
      anchorRef.current = null;
      updateSpacer();
      container.scrollTop = container.scrollHeight;
      // Late layout (images, fonts) can change the height; settle once more.
      frame = window.requestAnimationFrame(() => { container.scrollTop = container.scrollHeight; });
    } else if (lastUserKey && lastUserKey !== previous?.lastUserKey) {
      const rows = container.querySelectorAll<HTMLElement>('.message-row.user');
      anchorRef.current = rows[rows.length - 1] ?? null;
      const anchorTop = updateSpacer();
      if (anchorRef.current) {
        container.scrollTo({
          top: Math.max(0, anchorTop - ANCHOR_OFFSET),
          behavior: prefersReducedMotion() ? 'auto' : 'smooth'
        });
      }
    } else {
      updateSpacer();
    }

    return () => { if (frame) window.cancelAnimationFrame(frame); };
  }, [containerRef, spacerRef, conversationId, messages, enabled]);

  return { showJump, scrollToBottom };
}
