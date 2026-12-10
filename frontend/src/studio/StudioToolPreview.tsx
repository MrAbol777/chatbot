import type { StudioTool } from './studio.types';

// Lightweight, decorative samples shared by the image and video choices.
function StoryLandscape() {
  return (
    <svg viewBox="0 0 280 148" fill="none" preserveAspectRatio="xMidYMid slice" focusable="false">
      <rect width="280" height="148" fill="#ede9f6" />
      <circle className="studio-hub__moon" cx="225" cy="36" r="19" fill="#f9f3d8" />
      <path d="M0 123C52 77 78 83 133 118c49-39 91-32 147-9v39H0Z" fill="#c9d2c2" />
      <path d="M0 138c66-15 101-21 148 1 48-12 90-15 132-7v16H0Z" fill="#a8b8a0" />
      <path d="M41 41h15m-7-7v14m128-22h8m-4-4v8" stroke="#b7a4d8" strokeWidth="2" strokeLinecap="round" />
      <g className="studio-hub__balloon">
        <path d="m73 108 2-26m-8 1c-21-9-18-40 6-40s28 31 7 40Z" fill="#c5a8e7" />
        <path d="M73 43c-12 8-15 22-6 40m7-40c12 8 15 22 6 40" stroke="#a88acb" strokeWidth="1.5" />
        <path d="M66 89h16l-3 14h-10Z" fill="#b99575" />
        <path d="m68 82 2 7m9-7-1 7" stroke="#896e5b" strokeWidth="1.5" />
      </g>
      <ellipse cx="173" cy="129" rx="24" ry="4" fill="#8f9e86" />
      <path d="M169 112c15-10 30-5 28 5-1 8-17 8-23 3" fill="#c77f4d" />
      <path d="m173 120 16-1c7-2 8-5 5-8-1 6-8 6-15 7Z" fill="#fff2da" />
      <path d="M155 107c2-11 20-11 23 0l-3 16h-18Z" fill="#d8915b" />
      <path d="m154 103 1-18 11 12 11-12 1 18c0 15-23 15-24 0Z" fill="#dc955e" />
      <path d="m155 101 11 4 11-4c-1 17-21 17-22 0Z" fill="#fff0d8" />
      <path d="m157 93 4 5-5-1m19-4-4 5 5-1" fill="#a96242" />
      <circle cx="160" cy="102" r="1.3" fill="#503c34" />
      <circle cx="172" cy="102" r="1.3" fill="#503c34" />
      <path d="m164 107 2 2 2-2" stroke="#503c34" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export default function StudioToolPreview({ toolId }: { toolId: StudioTool['id'] }) {
  if (toolId === 'image') {
    return (
      <span className="studio-hub__preview studio-hub__preview--image" aria-hidden="true">
        <span className="studio-hub__frame"><StoryLandscape /></span>
        <span className="studio-hub__sample-tag">یه دنیای خیالی</span>
      </span>
    );
  }

  if (toolId === 'video') {
    return (
      <span className="studio-hub__preview studio-hub__preview--video" aria-hidden="true">
        <span className="studio-hub__frame studio-hub__frame--film"><StoryLandscape /></span>
        <span className="studio-hub__play-mark">
          <svg viewBox="0 0 24 24" width="23" height="23" fill="currentColor" focusable="false">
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
          <span className="studio-hub__sheet-heading">روباه و ماه</span>
          <span className="studio-hub__sheet-copy">
            روزی روزگاری، یه روباه کوچولو<br />
            تصمیم گرفت تا ماه پرواز کنه…
          </span>
          <span className="studio-hub__sheet-lines"><i /><i /></span>
          <svg className="studio-hub__sheet-star" viewBox="0 0 32 32" width="25" height="25" fill="#d3bbeb" focusable="false">
            <path d="m16 2 3.8 9.2L30 12l-7.8 6.8 2.5 10L16 23.4 7.3 29l2.5-10L2 12l10.2-.8Z" />
          </svg>
        </span>
      </span>
    );
  }

  return null;
}
