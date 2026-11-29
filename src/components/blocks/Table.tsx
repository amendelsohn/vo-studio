import React from 'react';
import { spring } from 'remotion';
import { theme, withAlpha } from '../../lib/theme';
import { lineWidths, useInterLoaded } from '../../doc/render/measure';

/**
 * Rows of text that land one at a time: every option priced, a comparison, a
 * total by year. A row with no frame to land at is there, landed, from the
 * table's first frame. Cells and headers take the text element's markup (`*3*` gold,
 * `{good:+1}` a tone, `{attack}` an icon), rendered by the caller's `rich`. A
 * marked row gets the accent outline: the one the video picks.
 */
export interface TableProps {
  /** Width of the table's box: a cell too long for its column shrinks to fit it. */
  w: number;
  frame: number;
  fps: number;
  header?: string[];
  /** `at`: the frame the row lands from. Without one it is there, landed. */
  rows: { cells: string[]; at?: number; mark?: boolean }[];
  cols?: { align?: 'left' | 'center' | 'right'; w?: number }[];
  size: number;
  rich: (s: string) => React.ReactNode;
}

const land = (frame: number, fps: number, at: number | undefined) =>
  at === undefined ? 1 : frame < at ? 0 : spring({ frame: frame - at, fps, config: { damping: 18, mass: 0.8 }, durationInFrames: 16 });

export const Table: React.FC<TableProps> = ({ w, frame, fps, header, rows, cols, size, rich }) => {
  useInterLoaded();
  const n = Math.max(header?.length ?? 0, ...rows.map((r) => r.cells.length), 1);
  const weights = Array.from({ length: n }, (_, i) => Math.max(0.1, cols?.[i]?.w ?? 1));
  const template = weights.map((x) => `${x}fr`).join(' ');
  const align = (i: number) => cols?.[i]?.align ?? (i === 0 ? 'left' : 'right');
  const rowH = Math.round(size * 1.9);
  const padX = Math.round(size * 0.55);
  const total = weights.reduce((a, b) => a + b, 0);
  // The size a cell's text can have and still fit its column on one line.
  const fit = (i: number, text: string, weight: number, base: number) => {
    const room = (w * weights[i]) / total - 2 * padX;
    const drawn = lineWidths(text, base, weight)?.[0];
    return drawn === undefined || drawn <= room ? base : Math.max(base * 0.5, (base * room) / (drawn * 1.02));
  };
  const cell = (i: number): React.CSSProperties => ({
    textAlign: align(i),
    padding: `0 ${padX}px`,
    minWidth: 0,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'clip',
  });
  return (
    <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: Math.round(size * 0.28), fontFamily: theme.fontUi }}>
      {header?.some((c) => c.trim()) && (
        <div style={{ display: 'grid', gridTemplateColumns: template, alignItems: 'end', fontSize: size * 0.62, fontWeight: 800, letterSpacing: 2, color: theme.textDim, textTransform: 'uppercase' }}>
          {Array.from({ length: n }, (_, i) => (
            <div key={i} style={cell(i)}>
              {rich((header[i] ?? '').trim())}
            </div>
          ))}
        </div>
      )}
      {rows.map((r, j) => {
        const p = land(frame, fps, r.at);
        if (p <= 0) return <div key={j} style={{ height: rowH, flex: 'none' }} />;
        return (
          <div
            key={j}
            style={{
              display: 'grid',
              gridTemplateColumns: template,
              alignItems: 'center',
              height: rowH,
              flex: 'none',
              borderRadius: Math.round(size * 0.35),
              background: theme.plate(0.72),
              boxShadow: r.mark ? `inset 0 0 0 ${Math.max(3, size / 14)}px ${theme.accent}, 0 0 ${size * 0.6}px ${withAlpha(theme.accent, 0.35)}` : undefined,
              fontSize: size,
              fontWeight: 700,
              color: theme.text,
              opacity: Math.min(1, p * 1.4),
              transform: `translateY(${(1 - p) * size * 0.6}px)`,
            }}
          >
            {Array.from({ length: n }, (_, i) => (
              <div key={i} style={{ ...cell(i), fontWeight: i === 0 ? 700 : 900, fontSize: fit(i, (r.cells[i] ?? '').trim(), i === 0 ? 700 : 900, size) }}>
                {/* Trimmed to the cap ink, so the words sit on the row's middle (the pills' rule), not above it. */}
                <span style={{ display: 'inline-block', lineHeight: 1, textBoxTrim: 'trim-both', textBoxEdge: 'cap alphabetic' } as React.CSSProperties}>
                  {rich((r.cells[i] ?? '').trim())}
                </span>
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
};
