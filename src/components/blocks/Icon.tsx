import React from 'react';
import { theme } from '../../lib/theme';

/**
 * A small set of line icons drawn on one 100-unit grid, one stroke weight, so
 * they read as a family: verdicts (check, cross), a padlock for something
 * that can't move, a warning, a question, and a few for direction and time.
 */
export const ICONS = ['check', 'cross', 'lock', 'unlock', 'warn', 'question', 'eye', 'clock', 'pause', 'plus', 'minus', 'up', 'down'] as const;
export type IconName = (typeof ICONS)[number];

const paths = (name: IconName): React.ReactNode => {
  switch (name) {
    case 'check':
      return <polyline points="22,53 42,72 78,30" />;
    case 'cross':
      return (
        <>
          <line x1="28" y1="28" x2="72" y2="72" />
          <line x1="72" y1="28" x2="28" y2="72" />
        </>
      );
    case 'lock':
      return (
        <>
          <rect x="24" y="46" width="52" height="38" rx="7" />
          <path d="M35,46 V35 a15,15 0 0 1 30,0 V46" />
          <line x1="50" y1="60" x2="50" y2="70" />
        </>
      );
    case 'unlock':
      return (
        <>
          <rect x="24" y="46" width="52" height="38" rx="7" />
          <path d="M35,46 V35 a15,15 0 0 1 29,-5" />
          <line x1="50" y1="60" x2="50" y2="70" />
        </>
      );
    case 'warn':
      return (
        <>
          <path d="M50,16 L86,80 H14 Z" strokeLinejoin="round" />
          <line x1="50" y1="40" x2="50" y2="58" />
          <line x1="50" y1="69" x2="50" y2="70" />
        </>
      );
    case 'question':
      return (
        <>
          <path d="M36,36 a14,14 0 1 1 20,13 c-4,2 -6,5 -6,10 V62" />
          <line x1="50" y1="74" x2="50" y2="75" />
        </>
      );
    case 'eye':
      return (
        <>
          <path d="M14,50 Q50,14 86,50 Q50,86 14,50 Z" />
          <circle cx="50" cy="50" r="11" />
        </>
      );
    case 'clock':
      return (
        <>
          <circle cx="50" cy="50" r="34" />
          <polyline points="50,30 50,50 64,58" />
        </>
      );
    case 'pause':
      return (
        <>
          <line x1="37" y1="28" x2="37" y2="72" strokeWidth={15} />
          <line x1="63" y1="28" x2="63" y2="72" strokeWidth={15} />
        </>
      );
    case 'plus':
      return (
        <>
          <line x1="50" y1="24" x2="50" y2="76" />
          <line x1="24" y1="50" x2="76" y2="50" />
        </>
      );
    case 'minus':
      return <line x1="24" y1="50" x2="76" y2="50" />;
    case 'up':
      return <polyline points="24,62 50,36 76,62" />;
    case 'down':
      return <polyline points="24,38 50,64 76,38" />;
  }
};

export const Icon: React.FC<{ name: IconName; color: string; size: number | string; ring?: boolean; inline?: boolean }> = ({ name, color, size, ring, inline }) => (
  <svg width={size} height={size} viewBox="0 0 100 100" style={inline ? { display: 'block', flex: 'none', overflow: 'visible' } : { position: 'absolute', left: 0, top: 0, overflow: 'visible' }}>
    {ring && <circle cx="50" cy="50" r="47" fill={theme.plate(0.88)} stroke={color} strokeWidth={4} />}
    <g transform={ring ? 'translate(50 50) scale(0.72) translate(-50 -50)' : undefined} fill="none" stroke={color} strokeWidth={9} strokeLinecap="round" strokeLinejoin="round">
      {paths(name)}
    </g>
  </svg>
);
