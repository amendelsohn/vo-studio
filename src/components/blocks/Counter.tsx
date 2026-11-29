import React from 'react';
import { symbolDef } from '../../plugin/registry';
import { theme, withAlpha } from '../../lib/theme';

/**
 * Circular counter chip with a label: a score, a budget, a count of what is left.
 *
 * FLAT, like everything else on the stage: no highlight and no cast shadow. Lit as a sphere it would be the only 3D
 * thing among pills and text that are ink on a surface, and would read as a foreign object rather than as depth.
 *
 * `symbol` puts a plugin's symbol under the number. A counter is one object, not an icon labelling a number, so the
 * mark belongs behind the digit rather than next to it. It sits at low opacity on purpose: it says what is being
 * counted at a glance, and the number is still the thing being read.
 */
const LABEL_TRACK = 2;

export const Counter: React.FC<{
  x: number;
  y: number;
  value: number;
  label: string;
  symbol?: string; // a plugin's symbol, watermarked behind the value
  color?: string;
  pulse?: number; // 0..1 extra ring highlight
  /**
   * Grows the whole counter, label included, about its centre (x, y). For a total that is the beat's argument rather
   * than a readout beside it.
   */
  scale?: number;
}> = ({ x, y, value, label, symbol, color = theme.bad, pulse = 0, scale = 1 }) => {
  const r = 64;
  // A counter at zero is still a counter: it keeps its ring and its mark, and goes
  // grey rather than disappearing. Zero is a state to read, not an absence.
  const spent = value === 0;
  const hue = spent ? theme.textDim : color;
  // Scaled, the chip is drawn about (0, 0) inside a 0x0 box at (x, y), whose transform origin is exactly that point.
  const cx = scale === 1 ? x : 0;
  const cy = scale === 1 ? y : 0;
  const counter = (
    <div style={{ position: 'absolute', left: cx - r, top: cy - r, width: r * 2, textAlign: 'center' }}>
      <div
        style={{
          position: 'relative',
          width: r * 2,
          height: r * 2,
          borderRadius: '50%',
          boxSizing: 'border-box',
          background: theme.plate(0.85),
          border: `3px solid ${withAlpha(hue, spent ? 0.45 : 0.9)}`,
          boxShadow: pulse > 0 ? `0 0 ${28 * pulse}px ${6 * pulse}px ${theme.accent}` : undefined,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontFamily: theme.fontUi,
          fontSize: 64,
          fontWeight: 700,
          fontVariantNumeric: 'tabular-nums', // it ticks mid-scene, so the digits must not shift
          color: spent ? theme.textDim : theme.text,
        }}
      >
        {symbol &&
          symbolDef(symbol)?.render({
            position: 'absolute',
            inset: '12%',
            width: '76%',
            height: '76%',
            objectFit: 'contain',
            opacity: spent ? 0.18 : 0.45,
            filter: spent ? 'grayscale(1)' : undefined,
          }, 'fill')}
        <span style={{ position: 'relative' }}>{value}</span>
      </div>
      {/* Centred by flex, not `textAlign`: a label wider than the 128px chip
          ("RESOURCES", "OPPONENT") overflows a text-aligned box on the right
          only, which put it ~16px off the chip. A flex item overflows both
          sides evenly. `paddingLeft` equal to the tracking cancels the
          trailing space `letterSpacing` leaves after the last glyph. */}
      <div
        style={{
          marginTop: 10,
          display: 'flex',
          justifyContent: 'center',
          whiteSpace: 'nowrap',
          fontFamily: theme.fontUi,
          fontSize: 24,
          letterSpacing: LABEL_TRACK,
          paddingLeft: LABEL_TRACK,
          textTransform: 'uppercase',
          color: theme.textDim,
        }}
      >
        {label}
      </div>
    </div>
  );
  if (scale === 1) return counter;
  return <div style={{ position: 'absolute', left: x, top: y, width: 0, height: 0, transform: `scale(${scale})` }}>{counter}</div>;
};
