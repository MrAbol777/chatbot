import type { StudioTool } from './studio.types';

// Full-bleed, theme-adaptive vector scenes driven by --st-* tokens in StudioPage.css.
// Hero subjects sit in the center-left zone so they remain vivid inside both desktop
// vertical frames and mobile horizontal gradient-masked cards.
function ImageScene() {
  return (
    <svg viewBox="0 0 320 160" fill="none" preserveAspectRatio="xMidYMid slice" focusable="false">
      <defs>
        <linearGradient id="st-img-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--st-img-sky-top)" />
          <stop offset="100%" stopColor="var(--st-img-sky-bot)" />
        </linearGradient>
      </defs>
      <rect width="320" height="160" fill="url(#st-img-sky)" />
      <g className="studio-hub__moon">
        <circle cx="186" cy="38" r="28" fill="var(--st-moon-glow)" />
        <circle cx="186" cy="38" r="18" fill="var(--st-moon)" />
      </g>
      <path
        className="studio-hub__sparkles"
        d="M42 36h14m-7-7v14M132 25h10m-5-5v10M248 44h10m-5-5v10M116 58h8m-4-4v8M282 28h8m-4-4v8"
        stroke="var(--st-sparkle)"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <g fill="var(--st-moon-glow)" opacity="0.5">
        <circle cx="256" cy="78" r="11" />
        <circle cx="270" cy="76" r="14" />
        <circle cx="284" cy="80" r="10" />
        <rect x="246" y="79" width="48" height="11" rx="5.5" />
      </g>
      <circle cx="294" cy="54" r="1.4" fill="var(--st-sparkle)" opacity="0.7" />
      <circle cx="268" cy="36" r="1.2" fill="var(--st-sparkle)" opacity="0.6" />
      <path d="M0 128C58 80 98 86 164 122c56-40 98-32 156-8v46H0Z" fill="var(--st-hill-1)" />
      <path d="M0 146c72-16 116-22 174 0 54-12 96-14 146-6v20H0Z" fill="var(--st-hill-2)" />
      <g className="studio-hub__balloon">
        <path d="m82 114 2-26m-9 1c-22-10-19-42 6-42s29 32 7 42Z" fill="var(--st-balloon)" />
        <path d="M82 47c-12 8-15 22-6 41m7-41c12 8 15 22 6 41" stroke="var(--st-balloon-line)" strokeWidth="1.5" />
        <path d="M75 95h16l-3 14H78Z" fill="var(--st-basket)" />
        <path d="m77 88 2 7m9-7-1 7" stroke="var(--st-basket-rope)" strokeWidth="1.5" />
      </g>
      <ellipse cx="152" cy="136" rx="26" ry="4.5" fill="var(--st-fox-shadow)" />
      <path d="M148 118c16-10 31-5 29 5-1 8-17 8-24 3" fill="var(--st-fox-tail)" />
      <path d="m152 126 17-1c7-2 8-5 5-8-1 6-8 6-16 7Z" fill="var(--st-fox-belly)" />
      <path d="M134 113c2-11 20-11 23 0l-3 16h-18Z" fill="var(--st-fox)" />
      <path d="m133 109 1-18 11 12 11-12 1 18c0 15-23 15-24 0Z" fill="var(--st-fox)" />
      <path d="m134 107 11 4 11-4c-1 17-21 17-22 0Z" fill="var(--st-fox-belly)" />
      <path d="m136 99 4 5-5-1m19-4-4 5 5-1" fill="var(--st-fox-ear)" />
      <circle cx="139" cy="108" r="1.4" fill="var(--st-fox-ink)" />
      <circle cx="151" cy="108" r="1.4" fill="var(--st-fox-ink)" />
      <path d="m143 113 2 2 2-2" stroke="var(--st-fox-ink)" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function VideoScene() {
  return (
    <svg viewBox="0 0 240 160" fill="none" preserveAspectRatio="xMidYMid slice" focusable="false">
      <defs>
        <linearGradient id="st-vid-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--st-vid-sky-top)" />
          <stop offset="100%" stopColor="var(--st-vid-sky-bot)" />
        </linearGradient>
        <linearGradient id="st-vid-comet" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="var(--st-comet)" stopOpacity="0" />
          <stop offset="100%" stopColor="var(--st-comet)" stopOpacity="0.95" />
        </linearGradient>
      </defs>
      <rect width="240" height="160" fill="url(#st-vid-sky)" />
      <g className="studio-hub__sparkles" fill="var(--st-vid-star)">
        <circle cx="28" cy="28" r="1.5" opacity="0.85" />
        <circle cx="64" cy="20" r="1.1" opacity="0.65" />
        <circle cx="112" cy="30" r="1.6" opacity="0.85" />
        <circle cx="154" cy="22" r="1.3" opacity="0.7" />
        <circle cx="198" cy="36" r="1.4" opacity="0.75" />
        <circle cx="42" cy="66" r="1.2" opacity="0.6" />
      </g>
      <g className="studio-hub__comet">
        <path
          d="M24 34Q88 38 150 64"
          stroke="url(#st-vid-comet)"
          strokeWidth="2.5"
          strokeLinecap="round"
        />
        <circle cx="152" cy="65" r="5.5" fill="var(--st-comet)" opacity="0.28" />
        <circle cx="152" cy="65" r="2.6" fill="var(--st-comet)" />
      </g>
      <path d="M0 124 38 86l38 28 46-34 52 30 66-24v74H0Z" fill="var(--st-mtn-1)" />
      <path d="M0 134 28 110l42 18 50-26 46 22 74-14v50H0Z" fill="var(--st-mtn-2)" />
    </svg>
  );
}

export default function StudioToolPreview({ toolId }: { toolId: StudioTool['id'] }) {
  if (toolId === 'image') {
    return (
      <span className="studio-hub__preview studio-hub__preview--image" aria-hidden="true">
        <span className="studio-hub__art"><ImageScene /></span>
      </span>
    );
  }

  if (toolId === 'video') {
    return (
      <span className="studio-hub__preview studio-hub__preview--video" aria-hidden="true">
        <span className="studio-hub__art"><VideoScene /></span>
        <span className="studio-hub__play-mark">
          <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" focusable="false">
            <path d="M9 5.5a1 1 0 0 1 1.5-.86l9 5.5a1 1 0 0 1 0 1.72l-9 5.5A1 1 0 0 1 9 16.5Z" transform="translate(-1 1)" />
          </svg>
        </span>
        <span className="studio-hub__film-timeline">
          {Array.from({ length: 8 }, (_, index) => <i key={index} />)}
        </span>
      </span>
    );
  }

  if (toolId === 'story') {
    return (
      <span className="studio-hub__preview studio-hub__preview--story" aria-hidden="true">
        <span className="studio-hub__story-sheet">
          <span className="studio-hub__story-spine" />
          <span className="studio-hub__story-ribbon" />
          <span className="studio-hub__story-emblem">
            <svg viewBox="0 0 44 36" width="44" height="36" fill="none" focusable="false">
              <circle cx="20" cy="18" r="14" fill="currentColor" opacity="0.14" />
              <path
                d="M23.5 9.5a9 9 0 1 0 8 13.1 7.2 7.2 0 0 1-8-13.1Z"
                fill="currentColor"
              />
              <path
                className="studio-hub__sheet-star"
                d="m34 6 1.4 3.4 3.6.4-2.8 2.4.9 3.6-3.1-2-3.1 2 .9-3.6L29 9.8l3.6-.4Z"
                fill="currentColor"
              />
            </svg>
          </span>
          <span className="studio-hub__sheet-heading">روباه و ماه</span>
          <span className="studio-hub__sheet-lines"><i /><i /><i /></span>
        </span>
      </span>
    );
  }

  return null;
}
