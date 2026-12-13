import React, { useId } from 'react';
import './WebPlanet.css';

const LAND = 'M2 7c2-2 5-2 6 0s-1 3-3 3-4-1-3-3Zm8 7c2-1 5 0 5 2s-2 4-4 3-3-4-1-5Zm6-9c2-1 4 0 4 2s-2 2-4 1-1-2 0-3Z';

/** The little planet that stands for "the internet" across the chat. Decorative. */
export const WebPlanet: React.FC<{ size?: number; className?: string }> = ({ size = 18, className = '' }) => {
  const id = useId();
  return (
    <svg className={`web-planet ${className}`.trim()} viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" focusable="false">
      <defs>
        <clipPath id={`${id}-disc`}><circle cx="12" cy="12" r="10" /></clipPath>
        <radialGradient id={`${id}-sea`} cx="35%" cy="28%" r="85%">
          <stop offset="0" stopColor="#7fd4ff" />
          <stop offset=".55" stopColor="#3a8ff0" />
          <stop offset="1" stopColor="#3b45b8" />
        </radialGradient>
      </defs>
      <circle cx="12" cy="12" r="10" fill={`url(#${id}-sea)`} />
      <g clipPath={`url(#${id}-disc)`}>
        {/* Drawn twice, one planet apart, so a spin ends exactly where it began. */}
        <g className="web-planet__land" fill="#7be0a3">
          <path d={LAND} />
          <path d={LAND} transform="translate(-24 0)" />
        </g>
      </g>
    </svg>
  );
};

export default WebPlanet;
