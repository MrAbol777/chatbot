import React, { useId } from 'react';

export type BuddyMood = 'idle' | 'look' | 'wait' | 'happy' | 'love' | 'worry' | 'think';

interface AuthBuddyProps {
  mood: BuddyMood;
  /** What Danoa says; purely decorative, the form carries the real copy. */
  line: string;
  /** Where the eyes look, -1 (left) .. 1 (right) and -1 (up) .. 1 (down). */
  lookX?: number;
  lookY?: number;
  /** A paper plane leaving (the code is being sent) or arriving (the code is on its way). */
  plane?: 'depart' | 'arrive';
  /** Changing this replays the little sparkle burst. */
  burstKey?: string;
}

const clamp = (value: number) => Math.max(-1, Math.min(1, value));

/**
 * Danoa itself: the violet speech bubble from the logo, with a face that
 * reads along, waits for the SMS, worries about a wrong code and beams at the child's name.
 */
export function AuthBuddy({ mood, line, lookX = 0, lookY = 0, plane, burstKey }: AuthBuddyProps) {
  const gradientId = `auth-buddy-body-${useId().replace(/:/g, '')}`;
  const style = {
    '--look-x': clamp(lookX).toFixed(2),
    '--look-y': clamp(lookY).toFixed(2)
  } as React.CSSProperties;

  return (
    <div className={`auth-buddy auth-buddy--${mood}`} style={style} aria-hidden="true">
      <div className="auth-buddy__figure">
        {/* Re-mounting on mood restarts the one-shot hop/shake. */}
        <svg key={mood} className="auth-buddy__svg" viewBox="0 0 100 96" width="108" height="104" focusable="false">
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#8b45f5" />
              <stop offset="1" stopColor="#630ed4" />
            </linearGradient>
          </defs>
          <g className="auth-buddy__bob">
            <path
              className="auth-buddy__body"
              d="M50 14C74 14 92 28 92 47C92 66 74 80 50 80C43 80 36 79 30 76L14 87L18 70C11 64 8 56 8 47C8 28 26 14 50 14Z"
              fill={`url(#${gradientId})`}
              stroke="#1b1140"
              strokeWidth="3"
              strokeLinejoin="round"
            />
            <path d="M24 30C30 23 39 20 47 20" fill="none" stroke="#ffffff" strokeOpacity="0.45" strokeWidth="3" strokeLinecap="round" />
            <rect x="23" y="34" width="56" height="28" rx="14" fill="#ffffff" stroke="#1b1140" strokeWidth="2.5" />
            <g className="auth-buddy__blush">
              <ellipse cx="30" cy="56" rx="4.5" ry="2.6" fill="#ff8fa3" />
              <ellipse cx="72" cy="56" rx="4.5" ry="2.6" fill="#ff8fa3" />
            </g>
            <g className="auth-buddy__look">
              <g className="auth-buddy__eyes">
                <ellipse cx="40" cy="48" rx="4.4" ry="5.8" fill="#1b1140" />
                <ellipse cx="62" cy="48" rx="4.4" ry="5.8" fill="#1b1140" />
                <circle cx="41.6" cy="46" r="1.5" fill="#ffffff" />
                <circle cx="63.6" cy="46" r="1.5" fill="#ffffff" />
              </g>
            </g>
            <g className="auth-buddy__joy" fill="none" stroke="#1b1140" strokeWidth="3.2" strokeLinecap="round">
              <path d="M35 50q5-8 10 0" />
              <path d="M57 50q5-8 10 0" />
              <path d="M46.5 55q4.5 4 9 0" strokeWidth="2.4" />
            </g>
            <g className="auth-buddy__brows" fill="none" stroke="#1b1140" strokeWidth="2.4" strokeLinecap="round">
              <path d="M34 41.5l9-3" />
              <path d="M68 41.5l-9-3" />
            </g>
            <path className="auth-buddy__drop" d="M86 34c3 4 4 6 4 8a4 4 0 0 1-8 0c0-2 1-4 4-8Z" fill="#8fd8ff" stroke="#1b1140" strokeWidth="1.8" />
          </g>
          <path
            className="auth-buddy__spark"
            d="M80 1C81 9 84 12 92 13C84 14 81 17 80 25C79 17 76 14 68 13C76 12 79 9 80 1Z"
            fill="#2ee6c5"
            stroke="#1b1140"
            strokeWidth="2"
            strokeLinejoin="round"
          />
        </svg>
        <span className="auth-buddy__tag">دانوآ</span>
        {plane ? (
          <svg key={plane} className={`auth-plane auth-plane--${plane}`} viewBox="0 0 32 32" width="34" height="34" focusable="false">
            <path d="M3 15 29 4 22 28 15 19Z" fill="#ffffff" stroke="#1b1140" strokeWidth="2.2" strokeLinejoin="round" />
            <path d="M29 4 15 19v8l4-5" fill="#d3dafc" stroke="#1b1140" strokeWidth="2.2" strokeLinejoin="round" />
          </svg>
        ) : null}
        {burstKey ? (
          <span key={burstKey} className="auth-burst">
            {Array.from({ length: 6 }, (_, index) => <i key={index} style={{ '--i': index } as React.CSSProperties} />)}
          </span>
        ) : null}
      </div>
      <span key={mood} className="auth-buddy__say">
        <span className="auth-buddy__line">{line}</span>
        {mood === 'think' ? <span className="auth-buddy__dots"><i /><i /><i /></span> : null}
      </span>
    </div>
  );
}

export default AuthBuddy;
