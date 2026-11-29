import { Easing, spring } from 'remotion';
import { elementDef } from '../../plugin/registry';
import type { AnyElement, Anim, CueRef, DocElement, Ease, EnterPreset, InstanceEl, Transform } from '../types';
import { NEVER } from '../types';

/**
 * Where an element is, and how visible, at a frame.
 *
 * The cue model: an element has a base state, an optional entrance and exit
 * pinned to cues, and steps pinned to cues that move it ("at `total`, slide to
 * the left"). Transform fields and numeric props (glow, dim) ease from
 * wherever the previous step left them; counts (a counter's value) tick a unit
 * at a time; a plugin's element may ease a prop its own way (`ElementDef.tween`:
 * a card turning over to another face); anything else (a text) switches at the
 * cue.
 */

export interface TimeCtx {
  frame: number;
  fps: number;
  /** Frame a cue lands on. `null` = the start of the scene (or instance). */
  cue: CueClock;
}

export const DEFAULT_ENTER = 18;
export const DEFAULT_STEP = 24;
export const DEFAULT_PULSE = 18;

export const progress = (frame: number, fps: number, start: number, dur: number, ease: Ease): number => {
  if (frame < start) return 0;
  if (ease === 'snap' || dur <= 0) return 1;
  if (ease === 'spring')
    return spring({ frame: frame - start, fps, config: { damping: 15, mass: 0.85 }, durationInFrames: dur });
  const t = Math.min(1, (frame - start) / dur);
  return ease === 'linear' ? t : Easing.inOut(Easing.cubic)(t);
};

/**
 * How far a move bows off its straight line at progress p: `arc` of half the
 * distance at the middle, along the normal that points up (or left, for a move
 * straight down). A move that goes nowhere doesn't bow.
 */
export const bow = (dx: number, dy: number, arc: number, p: number): { x: number; y: number } => {
  const d = Math.hypot(dx, dy);
  if (!(d > 0)) return { x: 0, y: 0 };
  let nx = dy / d;
  let ny = -dx / d;
  if (ny > 0 || (ny === 0 && nx > 0)) [nx, ny] = [-nx, -ny];
  const b = arc * (d / 2) * 4 * p * (1 - p);
  return { x: nx * b, y: ny * b };
};

/**
 * Something turning over across `dur` frames from `at`: past the middle the new
 * face shows (`turned`), and `flipY` is how far it is edge-on, 90 at the middle
 * and 0 once done.
 */
export const turnAt = (frame: number, fps: number, at: number, dur: number): { turned: boolean; flipY: number } => {
  const f = progress(frame, fps, at, dur, 'smooth');
  return { turned: !(f < 0.5), flipY: f < 1 ? 90 * (f < 0.5 ? f * 2 : (1 - f) * 2) : 0 };
};

export interface Look {
  dx: number;
  dy: number;
  scale: number;
  opacity: number;
  rotateY: number;
}

const presetEase = (p: EnterPreset): Ease => (p === 'pop' || p === 'grow' ? 'spring' : p === 'none' ? 'snap' : 'smooth');

/** The entrance's effect at progress p (0 hidden .. 1 settled). */
const enterLook = (preset: EnterPreset, p: number): Look => {
  const look: Look = { dx: 0, dy: 0, scale: 1, opacity: 1, rotateY: 0 };
  const c = (v: number) => Math.min(1, Math.max(0, v));
  switch (preset) {
    case 'fade':
      look.opacity = c(p);
      break;
    case 'pop':
      look.opacity = c(p * 1.4);
      look.scale = 0.85 + 0.15 * p;
      break;
    case 'grow':
      look.opacity = c(p * 3);
      look.scale = Math.max(0, p);
      break;
    case 'rise':
      look.opacity = c(p);
      look.dy = (1 - p) * 48;
      break;
    case 'drop':
      look.opacity = c(p);
      look.dy = -(1 - p) * 48;
      break;
    case 'slide-left':
      look.opacity = c(p);
      look.dx = (1 - p) * 180;
      break;
    case 'slide-right':
      look.opacity = c(p);
      look.dx = -(1 - p) * 180;
      break;
    case 'flip':
      look.opacity = p > 0.02 ? 1 : 0;
      look.rotateY = (1 - c(p)) * 90;
      break;
    case 'none':
      look.opacity = p > 0 ? 1 : 0;
      break;
  }
  return look;
};

/** The exit's effect at q (1 present .. 0 gone). Directional exits keep going the way they point. */
const exitLook = (preset: EnterPreset, q: number): Look => {
  const look = enterLook(preset, q);
  if (preset === 'rise' || preset === 'drop' || preset === 'slide-left' || preset === 'slide-right') {
    look.dx = -look.dx;
    look.dy = -look.dy;
  }
  return look;
};

/** When an entrance (or exit) starts. With none, the start of the scene, or of the instance the element is in. */
export const animStart = (a: Anim | undefined, t: TimeCtx): number => (a ? t.cue(a.cue) + (a.delay ?? 0) : t.cue(null));

/** When a part with nothing to land with lands: so long before any frame that it is there, landed, from the first. */
export const LANDED = -NEVER;

/**
 * When a part of an element lands. One with no cue of its own (a row or a block "with" its element, or a total or a
 * result "with" it, the start) lands with the element's entrance. With none, the element is on screen from its start
 * (the scene's, or the instance's it is in), and such a part has nothing to land with: it is there, landed, as a
 * table's row is.
 */
export const partAt = (el: { enter?: Anim }, t: TimeCtx) => {
  const base = animStart(el.enter, t);
  return { base, at: (c: CueRef | undefined) => (!el.enter && (c === undefined || c === null) ? LANDED : c === undefined ? base : t.cue(c)) };
};

/**
 * When a cue lands. A clock that lands a name it doesn't know somewhere (an
 * instance's at its start, a specimen's at 0) carries `raw`: the same clock
 * with NEVER for such a name, which is how an instance inside it reads it. An
 * instance's carries `mark` too: when the words after a reveal mark come in,
 * never for a name nothing above it places, as a text's in the scene on a cue
 * still on the shelf.
 */
export type CueClock = ((c: CueRef) => number) & { raw?: (c: CueRef) => number; mark?: (c: CueRef) => number };

/**
 * Where a library doc's own cues land inside an instance of it: on the host
 * cue it is mapped to, or, unmapped, staggered after the instance's entrance in
 * the doc's order. `start` is the instance's entrance frame. The doc's clock
 * starts there, or at its `clockFrom` anchor when that lands earlier (a copy
 * keeping its original's clock). A name the doc doesn't have is the host's own
 * cue (a reveal mark in a slot's words timed to the scene, say): the doc's wins
 * when both have it, and one neither has lands at the clock's start. The host
 * is read raw for those names and the anchor, so one it doesn't know either
 * counts from the entrance, however deep the instance is nested; read raw, a
 * doc cue mapped to a name nothing above has is NEVER too. A reveal mark on
 * such a name (`mark`) is the exception: its words hold back, as a text's on a
 * shelf cue in the scene do, where an element on it shows with the instance.
 * Only a specimen, which lands every name, brings them in with the instance.
 */
export const instanceCue = (el: InstanceEl, docCues: string[], start: number, host: CueClock): CueClock => {
  const raw = host.raw ?? host;
  const words = host.mark ?? host;
  const from = el.clockFrom ? Math.min(start, raw(el.clockFrom.cue) + (el.clockFrom.delay ?? 0)) : start;
  const at = (c: CueRef, up: (c: string) => number, none: (c: string) => number): number => {
    if (c === null) return from;
    const mapped = el.cueMap?.[c];
    if (mapped !== undefined) return mapped === null ? from : up(mapped);
    const i = docCues.indexOf(c);
    if (i >= 0) return from + (i + 1) * 12;
    return none(c);
  };
  return Object.assign((c: CueRef) => at(c, host, (n) => { const own = raw(n); return own < NEVER ? own : from; }), {
    raw: (c: CueRef) => at(c, raw, raw),
    mark: (c: CueRef) => at(c, words, (n) => { const own = raw(n); return own < NEVER || words(n) >= NEVER ? own : from; }),
  });
};

export interface ElementState {
  visible: boolean;
  /** Settled transform after steps, before the entrance/exit look. */
  tf: Transform;
  look: Look;
  /** Prop overrides from steps reached so far. */
  props: Record<string, unknown>;
}

const TF_KEYS: (keyof Transform)[] = ['x', 'y', 'w', 'h', 'rotation', 'scale', 'opacity'];

/** Props of the core's elements that tick a whole unit at a time, one every 3 frames, rather than easing with the move. */
const CORE_COUNTS = new Set(['value']);

/** Whether prop `k` of an element of `type` is a count: it ticks from old to new a unit at a time. */
export const isCount = (type: string, k: string): boolean => {
  const def = elementDef(type);
  // A plugin's element says which of its props count (`counts`): one that happens to be called `value` eases like any other.
  return def ? !!def.counts?.includes(k) : CORE_COUNTS.has(k);
};

type Drawn = (el: Record<string, unknown>) => number;

/**
 * What the renderer draws for a numeric prop the base leaves unset, so a move
 * that sets it eases from there rather than from 0. Keep it in step with
 * Elements.tsx and the blocks it draws with. A prop not here switches at the cue.
 */
const DRAWN_DEFAULT: Record<string, Record<string, Drawn>> = {
  text: { weight: () => 700, letterSpacing: () => 0 },
  pill: { size: () => 40 },
  shape: { strokeWidth: () => 4, fillAlpha: (el) => (el.fill === 'plate' ? 0.8 : 1), radius: () => 18, bend: () => 0 },
  table: { size: () => 40 },
  video: { volume: () => 0, radius: () => 0 },
  audio: { volume: () => 1 },
};

const drawnOf = (type: string, k: string): Drawn | undefined => DRAWN_DEFAULT[type]?.[k] ?? (elementDef(type)?.drawn?.[k] as Drawn | undefined);

/** What the renderer draws for a numeric prop the base leaves unset, where that is known. */
export const drawnDefault = (el: DocElement | AnyElement, k: string): number | undefined => drawnOf(el.type, k)?.(el as unknown as Record<string, unknown>);

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * A later move's props over an earlier one's (mutates `into`). A prop its
 * element's definition lists in `mergeProps` merges by key (a move names only
 * the parts it changes); any other is replaced.
 */
export const mergeProps = (into: Record<string, unknown>, add: Record<string, unknown> | undefined, type?: string): Record<string, unknown> => {
  const merged = type ? elementDef(type)?.mergeProps : undefined;
  for (const [k, v] of Object.entries(add ?? {})) into[k] = merged?.includes(k) && isRecord(into[k]) && isRecord(v) ? { ...into[k], ...v } : v;
  return into;
};

/** An element with the props its moves set so far: laid over it, unless its definition folds them in its own way. */
export const applyProps = <E extends DocElement | AnyElement>(el: E, props: Record<string, unknown>): E => {
  const apply = elementDef(el.type)?.applyProps;
  return apply ? (apply(el as AnyElement, props) as E) : ({ ...el, ...props } as E);
};

export const elementState = (el: DocElement | AnyElement, t: TimeCtx): ElementState => {
  const def = elementDef(el.type);
  const tf: Transform = { x: el.x, y: el.y, w: el.w, h: el.h, rotation: el.rotation, scale: el.scale, opacity: el.opacity };
  const props: Record<string, unknown> = {};
  const steps = [...(el.steps ?? [])]
    .map((s) => ({ s, at: t.cue(s.cue) + (s.delay ?? 0) }))
    .sort((a, b) => a.at - b.at);
  let flipY = 0;
  for (const { s, at } of steps) {
    const p = progress(t.frame, t.fps, at, s.dur ?? DEFAULT_STEP, s.ease ?? 'spring');
    const fx = tf.x;
    const fy = tf.y;
    for (const k of TF_KEYS) {
      const to = s.set[k];
      if (typeof to === 'number') tf[k] = tf[k] + (to - tf[k]) * p;
    }
    if (s.arc && t.frame >= at) {
      const b = bow((s.set.x ?? fx) - fx, (s.set.y ?? fy) - fy, s.arc, p);
      tf.x += b.x;
      tf.y += b.y;
    }
    if (s.props && t.frame >= at) {
      for (const [k, v] of Object.entries(s.props)) {
        const from = k in props ? props[k] : (el as unknown as Record<string, unknown>)[k];
        const dur = s.dur ?? DEFAULT_STEP;
        const own = def?.tween?.({ el: el as AnyElement, key: k, from, to: v, p, frame: t.frame, fps: t.fps, at, dur, snap: s.ease === 'snap' || dur <= 0, props });
        if (own) {
          props[k] = own.value;
          if (own.also) Object.assign(props, own.also);
          // Two turns overlapping: the one further over shows, so nothing jumps back flat mid-turn.
          if (own.flipY) flipY = Math.max(flipY, own.flipY);
        } else if (isCount(el.type, k) && typeof from === 'number' && typeof v === 'number') {
          // A count ticks toward its new value, one unit every 3 frames. A snap (or a move with no time) sets it at once.
          const steps3 = s.ease === 'snap' || (s.dur ?? DEFAULT_STEP) <= 0 ? Infinity : Math.floor((t.frame - at) / 3);
          props[k] = v > from ? Math.min(v, from + steps3) : Math.max(v, from - steps3);
        } else if (typeof v === 'number' && (typeof from === 'number' || from == null)) {
          // Any other number (a stroke's width, a size) eases with the move, from what was drawn before it.
          const a = typeof from === 'number' ? from : drawnOf(el.type, k)?.({ ...el, ...props });
          props[k] = a === undefined ? v : a + (v - a) * p;
        } else mergeProps(props, { [k]: v }, el.type);
      }
    }
  }

  let look: Look = { dx: 0, dy: 0, scale: 1, opacity: 1, rotateY: 0 };
  let visible = true;
  if (el.enter) {
    const at = animStart(el.enter, t);
    if (t.frame < at) visible = false;
    else look = enterLook(el.enter.preset, progress(t.frame, t.fps, at, el.enter.dur ?? DEFAULT_ENTER, presetEase(el.enter.preset)));
  }
  if (el.exit && visible) {
    const at = animStart(el.exit, t);
    if (t.frame >= at) {
      const q = 1 - progress(t.frame, t.fps, at, el.exit.dur ?? DEFAULT_ENTER, presetEase(el.exit.preset) === 'spring' ? 'smooth' : presetEase(el.exit.preset));
      if (q <= 0.001) visible = false;
      else {
        const out = exitLook(el.exit.preset, q);
        look = { dx: look.dx + out.dx, dy: look.dy + out.dy, scale: look.scale * out.scale, opacity: look.opacity * out.opacity, rotateY: look.rotateY + out.rotateY };
      }
    }
  }
  if (flipY) look = { ...look, rotateY: look.rotateY + flipY };
  for (const pu of el.pulses ?? []) {
    const at = t.cue(pu.cue) + (pu.delay ?? 0);
    const dur = pu.dur ?? DEFAULT_PULSE;
    const u = (t.frame - at) / dur;
    // A pulse with no length has nothing to play (and 0/0 would make the look NaN on its cue).
    if (dur <= 0 || u < 0 || u >= 1) continue;
    const bump = Math.sin(Math.PI * u);
    if (pu.kind === 'pop') look = { ...look, scale: look.scale * (1 + 0.14 * bump) };
    else if (pu.kind === 'nod') look = { ...look, dy: look.dy - 22 * bump };
    else look = { ...look, dx: look.dx + Math.sin(u * Math.PI * 6) * 22 * (1 - u) };
  }
  if (el.hidden) visible = false;
  return { visible, tf, look, props };
};
