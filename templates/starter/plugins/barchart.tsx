import React from 'react';
import { defineElement, definePlugin, partAt, progress, putIfChanged, theme, tone, type CueRef, type ElementBase } from 'vo-studio/plugin';

/**
 * An example plugin: one element, a bar chart whose bars land on cues.
 *
 * It is here to be read and changed. A plugin is a plain object: this one
 * registers a single element type with how to draw it (`Body`), what a new one
 * holds (`create`), which of its fields name cues (`cues`, `spans`), and its
 * inspector as a list of fields. Nothing else is needed for the editor to place
 * it, time it, name it in Layers and render it.
 */

export interface BarsEl extends ElementBase {
  type: 'barchart.bars';
  rows: { label: string; value: number; tone?: string; cue?: CueRef }[];
  /** The value a full-width bar stands for. Unset: the largest row's. */
  max?: number;
  /** Written after each number: "%", " km". */
  unit?: string;
}

// So `DocElement` knows the type wherever this plugin is used.
declare module 'vo-studio/doc' {
  interface ElementTypeMap {
    'barchart.bars': BarsEl;
  }
}

/** How long a bar takes to grow, in frames. */
const GROW = 24;

const bars = defineElement<BarsEl>({
  type: 'barchart.bars',
  label: 'Bar chart',
  palette: { group: 'Charts', glyph: '▂▅▇', hint: 'Bars that grow on cues' },

  create: () => ({
    w: 1100,
    h: 420,
    rows: [
      { label: 'First', value: 40 },
      { label: 'Second', value: 65 },
      { label: 'Third', value: 90, tone: 'accent' },
    ],
  }),

  Body: ({ el, w, h, ctx }) => {
    // `at(cue)` is the frame a part lands on: its own cue, or with the element when it has none.
    const { at } = partAt(el, ctx);
    const max = el.max ?? Math.max(1, ...el.rows.map((r) => r.value));
    const rowH = h / Math.max(1, el.rows.length);
    const size = Math.min(44, rowH * 0.42);
    const labelW = w * 0.24;
    return (
      <div style={{ position: 'absolute', inset: 0, fontFamily: theme.fontUi, color: theme.text }}>
        {el.rows.map((r, i) => {
          const p = progress(ctx.frame, ctx.fps, at(r.cue), GROW, 'smooth');
          const full = (w - labelW - size * 3.2) * Math.min(1, r.value / max);
          return (
            <div key={i} style={{ position: 'absolute', left: 0, top: i * rowH, width: w, height: rowH, display: 'flex', alignItems: 'center', opacity: Math.min(1, p * 4) }}>
              <div style={{ width: labelW, fontSize: size, fontWeight: 700, color: theme.textDim, textAlign: 'right', paddingRight: size * 0.6, boxSizing: 'border-box' }}>{r.label}</div>
              <div style={{ width: Math.max(2, full * p), height: rowH * 0.56, borderRadius: rowH * 0.12, background: tone(r.tone, 'text') }} />
              <div style={{ marginLeft: size * 0.4, fontSize: size, fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>
                {Math.round(r.value * p)}
                {el.unit ?? ''}
              </div>
            </div>
          );
        })}
      </div>
    );
  },

  // The cues its rows name: renaming a cue in the script renames it here, and the editor knows the chart waits on it.
  cues: (o, map) => {
    const rows = o.rows as BarsEl['rows'] | undefined;
    rows?.forEach((r) => putIfChanged(r, 'cue', map(r.cue)));
  },
  // When its bars are moving, so the editor parks where they have settled.
  spans: (el, cue) => el.rows.flatMap((r): [number, number][] => (r.cue === undefined || r.cue === null ? [] : [[cue(r.cue), GROW]])),
  // What it puts on screen in words, for the Layers filter.
  words: (o) => ((o.rows as BarsEl['rows'] | undefined) ?? []).map((r) => r.label),
  name: (el) => `bar chart, ${el.rows.length} bars`,

  fields: [
    {
      kind: 'list',
      key: 'rows',
      label: 'Bars',
      itemLabel: 'Bar',
      create: () => ({ label: 'New', value: 50 }),
      item: [
        { kind: 'text', key: 'label', label: 'Label' },
        { kind: 'number', key: 'value', label: 'Value' },
        { kind: 'tone', key: 'tone', label: 'Colour', clearable: true },
        { kind: 'cue', key: 'cue', label: 'Lands on', startLabel: 'with the chart' },
      ],
    },
    { kind: 'number', key: 'max', label: 'Full width is', min: 0, hint: 'Empty: the largest bar' },
    { kind: 'text', key: 'unit', label: 'Unit' },
  ],
});

export default definePlugin({
  name: 'barchart',
  version: '0.1.0',
  description: 'A bar chart whose bars grow on cues. An example to copy.',
  elements: [bars],
});
