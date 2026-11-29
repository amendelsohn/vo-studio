import React from 'react';
import { Audio, Img, OffthreadVideo, Sequence, Video, getRemotionEnvironment, staticFile } from 'remotion';
import { useChalk } from '../../components/blocks/Chalk';
import { REVEAL_FRAMES } from '../reveal';
import { Counter } from '../../components/blocks/Counter';
import { Icon } from '../../components/blocks/Icon';
import { Table } from '../../components/blocks/Table';
import { Pill } from '../../components/blocks/Pill';
import { theme, withAlpha } from '../../lib/theme';
import { elementDef } from '../../plugin/registry';
import type { AnyElement, AudioEl, DocElement, InstanceEl, Library, ShapeEl, TextEl, VideoEl } from '../types';
import { findLibraryDoc, withOverride } from '../types';
import { DEFAULT_ENTER, applyProps, elementState, animStart, instanceCue, type TimeCtx } from './state';
import { plainText, richText, tone } from './tones';
import { lineWidths, useChalkLoaded, useInterLoaded } from './measure';
import { instanceFills, withSlot } from './slots';

/**
 * Renders a list of document elements. The same code draws the editor's live
 * preview (through the Remotion Player) and the final render.
 *
 * Every element is a box centred on (x, y), w x h, turned and scaled about its
 * centre. The box carries `data-el` (its path: ids joined by "/", instance
 * children under their instance) so the editor can measure what was actually
 * drawn and put its selection handles on it.
 */

export interface RenderCtx extends TimeCtx {
  library: Library;
  /** Slot / parameter values in scope (inside an instance). */
  args: Record<string, unknown>;
  /** The slots in scope its use set Empty on purpose (instanceFills): a pill they fill draws nothing. */
  emptied?: ReadonlySet<string>;
  depth: number;
  /** Editor preview: keep not-yet-visible elements in the DOM, transparent, so they can be picked. */
  editor?: boolean;
  /** Editor preview: draw those elements faintly instead of not at all. */
  ghosts?: boolean;
  /** Editor preview: the one element (its path) whose entrance is being edited at a cue it isn't on yet at, drawn
   * as it comes on, at 40%, ghosts on or off, so an edit to it shows. */
  focus?: string;
  /** Editor base mode: entrances and exits are instant, inside instances too, so what enters on a cue is there to pick. */
  base?: boolean;
  /** The elements drawn alongside, for one that follows another: a chart's bar reads the number beside it. */
  layer?: DocElement[];
  /** The frames the scene's narration plays over, for a sound that ducks under it. Absent in a library doc's preview. */
  voice?: { from: number; to: number };
}

/* ------------------------------------------------------------------- bars */

/**
 * The first number in a text's words, its markup and icons left out: `1,000` is a thousand, `.5` a half, a sign
 * before it counts (`-3`, `−3`) unless a letter or digit stands right before the sign (`2-for-1` reads 2). Below 0
 * reads 0. Words with no number read NaN.
 */
export const numberIn = (text: string): number => {
  const plain = plainText(text, () => '').replace(/(\d)[,  ](?=\d{3}(?!\d))/g, '$1');
  const m = /([+\-−]?)(\d+(?:\.\d+)?|\.\d+)/.exec(plain);
  if (!m) return NaN;
  const signed = m[1] && !/[\p{L}\p{N}]/u.test(plain[m.index - 1] ?? '');
  const n = Number(m[2]) * (signed && m[1] !== '+' ? -1 : 1);
  return Math.max(0, n);
};

/**
 * Where a bar of a chart (a shape with `heightOf`) is drawn: its y and h as the numbers make it. Each bar beside it in
 * `layer` with a text is as tall against the largest of their numbers as its own is, that largest standing as tall as
 * the tallest of their boxes, all on their boxes' bottom edges, and never under a pixel: a 0, or words with no number,
 * stand a pixel high. A number is the first in the words of the text whose slot the bar names, as `args` fill it and,
 * at `t`, as that text's moves have changed it by then. Null for a bar with no such text, or when none of their words
 * has a number (placeholders, say): it keeps its box.
 */
const barDrawn = (bar: ShapeEl, layer: DocElement[], args: Record<string, unknown>, t?: TimeCtx): { y: number; h: number } | null => {
  // Undefined with no text, NaN with no number in its words.
  const value = (b: ShapeEl) => {
    const text = layer.find((e) => e.type === 'text' && e.slot === b.heightOf);
    if (text?.type !== 'text') return undefined;
    const filled = withSlot(text, args) as TextEl;
    const now = t && text.steps?.length ? elementState(filled, t).props.text : undefined;
    return numberIn(String(now ?? filled.text));
  };
  const own = value(bar);
  if (own === undefined) return null;
  const bars = layer.filter((e): e is ShapeEl => e.type === 'shape' && !!e.heightOf).flatMap((b) => {
    const v = value(b);
    return v === undefined ? [] : [{ b, v }];
  });
  const numbers = bars.map((x) => x.v).filter((v) => !Number.isNaN(v));
  if (!numbers.length) return null;
  const top = Math.max(...numbers);
  const tallest = Math.max(...bars.map((x) => x.b.h));
  const h = top > 0 && !Number.isNaN(own) ? Math.max(1, (tallest * own) / top) : 1;
  return { y: bar.y + bar.h / 2 - h / 2, h };
};

/** Whether an element is drawn from what is beside it: a bar of a chart, or the text riding on one. */
const onBar = (el: DocElement, layer: DocElement[] | undefined): boolean =>
  (el.type === 'shape' && !!el.heightOf) || (el.type === 'text' && !!el.slot && !!layer?.some((e) => e.type === 'shape' && e.heightOf === el.slot));

/**
 * The element with a chart's numbers laid on it: a bar (a shape with `heightOf`) as tall as its number makes it
 * (barDrawn), and the text it names riding on its top, as far from it as the doc has it from the bar's box. `layer` is
 * what is drawn beside it, `args` the slots' fills, `t` the time (left out, the numbers as written, before any move).
 * Anything else comes back as it was.
 */
export const withBars = (el: DocElement, layer: DocElement[] | undefined, args: Record<string, unknown>, t?: TimeCtx): DocElement => {
  if (!layer || !onBar(el, layer)) return el;
  if (el.type === 'shape') {
    const d = barDrawn(el, layer, args, t);
    return d ? { ...el, ...d } : el;
  }
  const bar = layer.find((e): e is ShapeEl => e.type === 'shape' && e.heightOf === el.slot);
  const d = bar && barDrawn(bar, layer, args, t);
  return bar && d ? { ...el, y: el.y + d.y - d.h / 2 - (bar.y - bar.h / 2) } : el;
};

/* ------------------------------------------------------------------ shapes */

const ShapeBody: React.FC<{ el: ShapeEl; w: number; h: number }> = ({ el, w, h }) => {
  const sw = el.strokeWidth ?? 4;
  const stroke = el.stroke ? tone(el.stroke) : 'none';
  const fill =
    !el.fill || el.fill === 'none'
      ? 'none'
      : el.fill === 'plate'
        ? theme.plate(el.fillAlpha ?? 0.8)
        : withAlpha(tone(el.fill), el.fillAlpha ?? 1);
  const dash = el.dashed ? `${sw * 3} ${sw * 2}` : undefined;
  const label = el.label ? (
    <div
      style={{
        position: 'absolute',
        left: 0,
        right: 0,
        top: -30,
        textAlign: 'center',
        fontFamily: theme.fontUi,
        fontWeight: 700,
        fontSize: 20,
        letterSpacing: 4,
        color: theme.textDim,
        textTransform: 'uppercase',
      }}
    >
      {el.label}
    </div>
  ) : null;
  if ((el.shape === 'line' || el.shape === 'arrow') && el.bend) {
    // A curve through the box's middle line: a quadratic whose control point bows by `bend` of the length.
    const head = Math.max(12, sw * 4);
    const ink = stroke === 'none' ? theme.text : stroke;
    const cy = h / 2;
    const ctrl = { x: w / 2, y: cy - el.bend * w * 2 };
    const arrow = el.shape === 'arrow';
    // Each head points along the curve's tangent at its end, and the stroke stops short of it.
    const tip = (x: number, y: number, fx: number, fy: number) => {
      const a = Math.atan2(y - fy, x - fx);
      const back = (d: number, side: number) => `${x - Math.cos(a) * d - Math.sin(a) * side},${y - Math.sin(a) * d + Math.cos(a) * side}`;
      return { points: `${x},${y} ${back(head, -head * 0.6)} ${back(head, head * 0.6)}`, inset: { x: x - Math.cos(a) * head * 0.9, y: y - Math.sin(a) * head * 0.9 } };
    };
    const end = tip(w, cy, ctrl.x, ctrl.y);
    const start = tip(0, cy, ctrl.x, ctrl.y);
    const p0 = arrow && el.twoWay ? start.inset : { x: 0, y: cy };
    const p2 = arrow ? end.inset : { x: w, y: cy };
    return (
      <svg width={w} height={h} style={{ position: 'absolute', inset: 0, overflow: 'visible' }}>
        <path d={`M ${p0.x} ${p0.y} Q ${ctrl.x} ${ctrl.y} ${p2.x} ${p2.y}`} fill="none" stroke={ink} strokeWidth={sw} strokeDasharray={dash} strokeLinecap="round" />
        {arrow && <polygon points={end.points} fill={ink} />}
        {arrow && el.twoWay && <polygon points={start.points} fill={ink} />}
      </svg>
    );
  }
  if (el.shape === 'line' || el.shape === 'arrow') {
    const head = Math.max(12, sw * 4);
    const ink = stroke === 'none' ? theme.text : stroke;
    const both = el.shape === 'arrow' && el.twoWay;
    return (
      <svg width={w} height={h} style={{ position: 'absolute', inset: 0, overflow: 'visible' }}>
        <line x1={both ? head * 0.9 : 0} y1={h / 2} x2={el.shape === 'arrow' ? w - head * 0.9 : w} y2={h / 2} stroke={ink} strokeWidth={sw} strokeDasharray={dash} strokeLinecap="round" />
        {el.shape === 'arrow' && <polygon points={`${w},${h / 2} ${w - head},${h / 2 - head * 0.6} ${w - head},${h / 2 + head * 0.6}`} fill={ink} />}
        {both && <polygon points={`0,${h / 2} ${head},${h / 2 - head * 0.6} ${head},${h / 2 + head * 0.6}`} fill={ink} />}
      </svg>
    );
  }
  return (
    <>
      <svg width={w} height={h} style={{ position: 'absolute', inset: 0, overflow: 'visible' }}>
        {el.shape === 'ellipse' ? (
          <ellipse cx={w / 2} cy={h / 2} rx={Math.max(0, w / 2 - sw / 2)} ry={Math.max(0, h / 2 - sw / 2)} stroke={stroke} strokeWidth={sw} fill={fill} strokeDasharray={dash} />
        ) : (
          <rect x={sw / 2} y={sw / 2} width={Math.max(0, w - sw)} height={Math.max(0, h - sw)} rx={el.radius ?? 18} stroke={stroke} strokeWidth={sw} fill={fill} strokeDasharray={dash} />
        )}
      </svg>
      {label}
    </>
  );
};

/**
 * The largest size, up to the element's own, at which every line fits the box
 * unwrapped. Measured with the font itself, so it lands the same in the editor
 * and in a render once its font has loaded.
 */
const fittedSize = (el: TextEl, w: number, h: number, family: string): number => {
  const widths = lineWidths(el.text, el.size, el.weight ?? 700, el.letterSpacing ?? 0, el.uppercase, family);
  if (!widths) return el.size;
  const pad = el.plate ? el.size * 1.2 : 0;
  const widest = 1.02 * Math.max(1, ...widths);
  const tall = widths.length * el.size * 1.2 + (el.plate ? el.size * 0.6 : 0);
  return el.size * Math.min(1, (w - pad) / widest, h / tall);
};

/**
 * How far the words after a `{@cue}` mark have faded in, in a text or a pill: from the cue, over REVEAL_FRAMES. Inside
 * an instance, on its clock's `mark`: a name nothing places holds them back there too.
 */
const revealIn = (ctx: RenderCtx) => {
  const at = ctx.cue.mark ?? ctx.cue;
  return (c: string) => Math.min(1, Math.max(0, (ctx.frame - at(c)) / REVEAL_FRAMES));
};

type TextProps = { el: TextEl; w: number; h: number; ctx: RenderCtx };

/** Two components rather than one with a branch, so turning chalk on or off remounts the text and its hooks stay in order. */
const TextBody: React.FC<TextProps> = (p) => (p.el.font === 'chalk' ? <ChalkTextBody {...p} /> : <TextFace {...p} family={theme.fontUi} />);

const ChalkTextBody: React.FC<TextProps> = (p) => {
  useChalkLoaded();
  const chalk = useChalk();
  return (
    <>
      {chalk.defs}
      <TextFace {...p} family={theme.fontChalk} grain={chalk.style} />
    </>
  );
};

/** `grain` goes on the words, not the box: on a plate it would rough up the plate too. */
const TextFace: React.FC<TextProps & { family: string; grain?: React.CSSProperties }> = ({ el, w, h, ctx, family, grain }) => {
  useInterLoaded();
  const align = el.align ?? 'center';
  const size = el.fit ? fittedSize(el, w, h, family) : el.size;
  const words = richText(el.text, undefined, revealIn(ctx));
  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        display: 'flex',
        alignItems: 'center',
        justifyContent: align === 'left' ? 'flex-start' : align === 'right' ? 'flex-end' : 'center',
      }}
    >
      <div
        style={{
          fontFamily: family,
          fontSize: size,
          fontWeight: el.weight ?? 700,
          color: tone(el.tone),
          textAlign: align,
          textTransform: el.uppercase ? 'uppercase' : undefined,
          // Shrunk to fit, the spacing shrinks with the letters: it was measured at full size.
          letterSpacing: el.letterSpacing && (el.letterSpacing * size) / el.size,
          lineHeight: 1.2,
          whiteSpace: el.fit ? 'pre' : 'pre-wrap',
          maxWidth: '100%',
          // A plate is a bubble: its text is trimmed to the cap ink so it sits on the plate's middle (the pills' rule),
          // and the padding grows by what the trim took, so the plate keeps its height.
          ...(el.plate
            ? {
                background: theme.plate(0.85),
                borderRadius: size * 0.45,
                padding: `${size * 0.54}px ${size * 0.6}px`,
                textBoxTrim: 'trim-both',
                textBoxEdge: 'cap alphabetic',
              }
            : null),
        }}
      >
        {grain ? <span style={grain}>{words}</span> : words}
      </div>
    </div>
  );
};

/* --------------------------------------------------------------- instances */

const InstanceBody: React.FC<{ el: InstanceEl; w: number; ctx: RenderCtx; path: string }> = ({ el, w, ctx, path }) => {
  const doc = findLibraryDoc(ctx.library, el.ref);
  if ((!doc || ctx.depth > 8) && !ctx.editor) return null;
  if (!doc || ctx.depth > 8)
    return (
      <Missing label={doc ? 'nested too deep' : `missing: ${el.ref}`} />
    );
  const s = w / doc.size.w;
  const start = animStart(el.enter, ctx);
  const local = instanceCue(el, doc.cues, start, ctx.cue);
  const { args, emptied } = instanceFills(doc.params, el.args, ctx.args, ctx.emptied);
  const elements = el.overrides
    ? doc.elements.map((c) => withOverride(c, el.overrides?.[c.id]))
    : doc.elements;
  return (
    <div style={{ position: 'absolute', left: 0, top: 0, width: doc.size.w, height: doc.size.h, transform: `scale(${s})`, transformOrigin: 'top left' }}>
      <ElementsLayer elements={elements} ctx={{ ...ctx, cue: local, args, emptied, depth: ctx.depth + 1 }} prefix={`${path}/`} />
    </div>
  );
};

/* ------------------------------------------------------------------ bodies */

/* ------------------------------------------------------------- video, audio */

/** Frames from an entrance (or the start) to `frame`, never below 0. */
const since = (el: { enter?: DocElement['enter'] }, ctx: RenderCtx) => Math.max(0, animStart(el.enter, ctx));

/**
 * A video file in the element's box, playing from the frame the element comes on. A render reads it frame by frame
 * (OffthreadVideo), so a clip never drifts from the cue it started on; the editor plays it in a video tag.
 */
const VideoBody: React.FC<{ el: VideoEl; ctx: RenderCtx }> = ({ el, ctx }) => {
  if (!el.src) return ctx.editor ? <Missing label="no video file" /> : null;
  const from = since(el, ctx);
  const startFrom = Math.max(0, Math.round((el.from ?? 0) * ctx.fps));
  const style: React.CSSProperties = { position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: el.fit ?? 'cover', borderRadius: el.radius };
  const common = { src: staticFile(el.src), startFrom, playbackRate: el.rate ?? 1, volume: Math.min(1, Math.max(0, el.volume ?? 0)), muted: !(el.volume && el.volume > 0), style };
  return (
    <Sequence from={from} layout="none">
      {getRemotionEnvironment().isRendering ? <OffthreadVideo {...common} /> : <Video {...common} loop={el.loop} />}
    </Sequence>
  );
};

/**
 * A sound from the frame the element comes on to the frame it leaves (or the scene's end). Its volume fades in and out
 * over `fade` frames, and drops to `duck` of itself while the narration plays.
 */
const AudioBody: React.FC<{ el: AudioEl; ctx: RenderCtx; w: number; h: number }> = ({ el, ctx, w, h }) => {
  const from = since(el, ctx);
  const until = el.exit ? animStart(el.exit, ctx) : undefined;
  const fade = Math.max(0, el.fade ?? 0);
  const base = Math.min(1, Math.max(0, el.volume ?? 1));
  const duck = Math.min(1, Math.max(0, el.duck ?? 1));
  const voice = ctx.voice;
  // `f` counts from the sequence's start.
  const volume = (f: number) => {
    const at = from + f;
    const up = fade ? Math.min(1, f / fade) : 1;
    const down = fade && until !== undefined ? Math.min(1, Math.max(0, (until - at) / fade)) : 1;
    // The duck eases over 8 frames either side of the narration, so the bed never steps.
    const under = voice ? Math.min(1, Math.max(0, (at - voice.from + 8) / 8), Math.max(0, (voice.to - at + 8) / 8)) : 0;
    return base * up * down * (1 - (1 - duck) * under);
  };
  const dur = until !== undefined && until > from ? until - from : undefined;
  return (
    <>
      {el.src && (
        <Sequence from={from} durationInFrames={dur} layout="none">
          <Audio src={staticFile(el.src)} startFrom={Math.max(0, Math.round((el.from ?? 0) * ctx.fps))} loop={el.loop} volume={volume} />
        </Sequence>
      )}
      {/* Only the editor draws it: a chip to select and time. A render has nothing to show. */}
      {ctx.editor && (
        <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 12, borderRadius: Math.min(w, h) / 2, background: theme.plate(0.85), border: `2px dashed ${theme.textDim}`, color: theme.textDim, fontFamily: theme.fontUi, fontWeight: 700, fontSize: Math.min(28, h * 0.4), whiteSpace: 'nowrap', overflow: 'hidden' }}>
          ♪ {el.src ? el.src.split('/').pop() : 'no sound file'}
        </div>
      )}
    </>
  );
};

/** What the editor draws where something can't be: a missing file, an element type no plugin has. */
const Missing: React.FC<{ label: string }> = ({ label }) => (
  <div style={{ position: 'absolute', inset: 0, border: `3px dashed ${theme.bad}`, color: theme.bad, fontFamily: theme.fontUi, fontSize: 24, display: 'flex', alignItems: 'center', justifyContent: 'center', textAlign: 'center' }}>{label}</div>
);

/* ------------------------------------------------------------------ bodies */

/** `raw` is the element before its moves' props, for one that plays its moves itself. */
const Body: React.FC<{ el: DocElement | AnyElement; raw: DocElement | AnyElement; w: number; h: number; ctx: RenderCtx; path: string; rotation: number }> = ({ el: given, raw, w, h, ctx, path, rotation }) => {
  const cx = w / 2;
  const cy = h / 2;
  const def = elementDef(given.type);
  if (def) return <def.Body el={given as AnyElement} raw={raw as AnyElement} w={w} h={h} ctx={ctx} path={path} rotation={rotation} />;
  const el = given as DocElement;
  switch (el.type) {
    case 'text':
      return <TextBody el={el} w={w} h={h} ctx={ctx} />;
    case 'pill':
      return (
        <Pill x={cx} y={cy} text={el.text} markup reveal={revealIn(ctx)} label={el.label || undefined} symbol={el.symbol} icon={el.icon} tone={el.tone} variant={el.variant} size={el.size} faded={el.faded} pop={1} />
      );
    case 'counter':
      return <Counter x={cx} y={cy} value={el.value} label={el.label} symbol={el.symbol} color={tone(el.tone, 'bad')} />;
    case 'shape':
      return <ShapeBody el={el} w={w} h={h} />;
    case 'image':
      return el.src ? <Img src={staticFile(el.src)} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: el.fit ?? 'contain' }} /> : null;
    case 'video':
      return <VideoBody el={el} ctx={ctx} />;
    case 'audio':
      return <AudioBody el={el} ctx={ctx} w={w} h={h} />;
    case 'icon': {
      const size = Math.min(w, h);
      return (
        <div style={{ position: 'absolute', left: (w - size) / 2, top: (h - size) / 2, width: size, height: size }}>
          <Icon name={el.icon} color={tone(el.tone, 'accent')} size={size} ring={el.ring} />
        </div>
      );
    }
    case 'table': {
      // A row with no cue lands with the table's entrance. On screen from its start (the scene's, or the instance's it
      // is in), there is nothing for it to land with: it is there, landed.
      const base = el.enter ? animStart(el.enter, ctx) : undefined;
      return (
        <Table
          w={w}
          frame={ctx.frame}
          fps={ctx.fps}
          header={el.header}
          rows={el.rows.map((r) => ({ cells: r.cells, mark: r.mark, at: r.cue === undefined ? base : ctx.cue(r.cue) }))}
          cols={el.cols}
          size={el.size ?? 40}
          rich={richText}
        />
      );
    }
    case 'instance':
      return <InstanceBody el={el} w={w} ctx={ctx} path={path} />;
    default:
      // A type no plugin in this project registers: a document made with one that isn't installed.
      return ctx.editor ? <Missing label={`no plugin draws “${(given as AnyElement).type}”`} /> : null;
  }
};

/* ------------------------------------------------------------------- layer */

/** An element whose entrance and exit play with no animation (base mode in the editor). */
const instant = (e: DocElement): DocElement =>
  e.enter || e.exit ? { ...e, ...(e.enter && { enter: { ...e.enter, preset: 'none' } }), ...(e.exit && { exit: { ...e.exit, preset: 'none' } }) } : e;

type ViewProps = { el: DocElement; ctx: RenderCtx; path: string };

/**
 * The entrance being edited (ctx.focus), before it comes on: drawn as it is the frame its entrance lands, its parts
 * too (an instance's run on its clock, so at the playhead they aren't on either). Any other element: as it is.
 */
const focusCtx = (el: DocElement, ctx: RenderCtx, path: string): RenderCtx => {
  if (!ctx.editor || ctx.focus !== path || !el.enter || el.hidden) return ctx;
  const at = animStart(el.enter, ctx);
  return ctx.frame >= at ? ctx : { ...ctx, frame: at + Math.max(0, el.enter.dur ?? DEFAULT_ENTER) };
};

const View: React.FC<ViewProps> = ({ el: raw, ctx: given, path }) => {
  const ctx = focusCtx(raw, given, path);
  // The slot fills the base and the moves play over it, so a move that changes the slotted field (a counter's value, a picture's image) still shows.
  // A chart's bars and the numbers on them take their heights from what the slots fill too.
  const slotted = withBars(withSlot(raw, ctx.args, ctx.emptied), ctx.layer, ctx.args, ctx);
  const st = elementState(ctx.editor && ctx.base ? instant(slotted) : slotted, ctx);
  if (!st.visible && !ctx.editor) return null;
  const el = applyProps(slotted, st.props);
  const { tf, look } = st;
  const drawn = tf.opacity * look.opacity;
  // In the editor, something a move has faded right out is a ghost, as one not on yet is: faint with ghosts on, and
  // picked by a click only when nothing else is there.
  const faded = !!ctx.editor && st.visible && drawn <= 0.01;
  // Hidden (by the use, or a pill whose slot it set Empty) is never a ghost: it isn't drawn at any time.
  // The entrance being edited, not on yet at the playhead: as it lands, at 40%. Still a ghost to the canvas.
  const focus = ctx !== given && st.visible;
  const opacity = focus
    ? 0.4 * drawn
    : st.visible && !faded
      ? drawn
      : ctx.editor && ctx.ghosts && !slotted.hidden
        ? 0.22 * (faded ? 1 : tf.opacity)
        : faded
          ? drawn
          : 0;
  if (opacity <= 0.001 && !ctx.editor) return null;
  const w = Math.max(1, tf.w);
  const fixed = elementDef(el.type)?.heightFor;
  const h = fixed ? fixed(el as AnyElement, w) : Math.max(1, tf.h);
  return (
    <div
      data-el={path}
      data-type={el.type}
      data-ghost={st.visible && !faded && !focus ? undefined : '1'}
      style={{
        position: 'absolute',
        left: tf.x - w / 2,
        top: tf.y - h / 2,
        width: w,
        height: h,
        opacity,
        transform: `${look.rotateY ? 'perspective(1600px) ' : ''}translate(${look.dx}px, ${look.dy}px) rotate(${tf.rotation}deg) ${look.rotateY ? `rotateY(${look.rotateY}deg) ` : ''}scale(${tf.scale * look.scale})`,
        transformOrigin: 'center',
        pointerEvents: 'none',
      }}
    >
      <Body el={el} raw={slotted} w={w} h={h} ctx={ctx} path={path} rotation={tf.rotation} />
    </div>
  );
};

/**
 * Whether an element draws the same as before: its element, its path and every part of the render context it reads
 * are the same objects. The layer (what is drawn alongside) changes whenever any element of the list does, and only a
 * chart's bar, the number riding on one and an element whose definition says so (`readsLayer`) read it, so it counts for those alone. A drag in the editor then draws again the one element it
 * moves, not the scene's other sixty.
 */
export const sameView = (a: ViewProps, b: ViewProps): boolean => {
  if (a.el !== b.el || a.path !== b.path) return false;
  if (a.ctx === b.ctx) return true;
  const keys = Object.keys(a.ctx) as (keyof RenderCtx)[];
  if (keys.length !== Object.keys(b.ctx).length) return false;
  for (const k of keys) if (k !== 'layer' && a.ctx[k] !== b.ctx[k]) return false;
  // Before and after both count: a number whose bar went (or stopped following it) must come off the old bar's top.
  const reads = (v: ViewProps) => !!elementDef(v.el.type)?.readsLayer || onBar(v.el, v.ctx.layer);
  return (!reads(a) && !reads(b)) || a.ctx.layer === b.ctx.layer;
};

export const ElementView = React.memo(View, sameView);

export const ElementsLayer: React.FC<{ elements: DocElement[]; ctx: RenderCtx; prefix?: string }> = ({ elements, ctx, prefix = '' }) => {
  const layered = React.useMemo(() => ({ ...ctx, layer: elements }), [ctx, elements]);
  return (
    <>
      {elements.map((el) => (
        <ElementView key={el.id} el={el} ctx={layered} path={`${prefix}${el.id}`} />
      ))}
    </>
  );
};
