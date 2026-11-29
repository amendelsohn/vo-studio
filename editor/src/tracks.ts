/*
 * The geometry of Stage's multi-track timeline (panels/MultiTrack), pure so it can be tested: frames to px and back,
 * the ruler's ticks, the lanes' heights, where each word of the VO sits, and each element's bars, moves and pulses on
 * the scene's clock.
 */
import { DEFAULT_ENTER, DEFAULT_STEP, instanceCue } from '../../src/doc/render/state';
import { NEVER, findLibraryDoc, withOverride, type CueRef, type DocElement, type Library } from '../../src/doc/types';
import type { ScriptBlock } from '../shared/script-md';
import { cueAtFrame, cueShowing, scopeAt, type Clock, type SlotScope } from './doc-ops';
import { segments } from './vo-ops';

/** Where frame `f` sits on a track `w` px wide showing a scene `D` frames long. Clamped to the track. */
export const frameX = (f: number, D: number, w: number): number => (Math.max(0, Math.min(D, f)) / Math.max(1, D)) * w;

/** The frame under `x` px on that track: the one whose span holds it, never past the scene's last frame. */
export const xFrame = (x: number, D: number, w: number): number => Math.max(0, Math.min(D - 1, Math.floor((x / Math.max(1, w)) * D)));

/**
 * The scroll that keeps what is under the pointer there as the track goes from `fromW` to `toW` px wide. `at`: the
 * pointer's px from the left of the track's visible part; `scroll`: how far the track is scrolled now.
 */
export const zoomScroll = (scroll: number, at: number, fromW: number, toW: number): number => Math.max(0, ((scroll + at) * toW) / Math.max(1, fromW) - at);

/** Seconds as the ruler prints them: 0:05, 1:30, and 0:02.5 between whole seconds. */
export const tcLabel = (sec: number): string => {
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  const whole = Math.floor(s + 1e-6);
  const half = s - whole > 0.25 ? '.5' : '';
  return `${m}:${String(whole).padStart(2, '0')}${half}`;
};

const STEPS = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];

/** The ruler's timecode ticks: the finest step in seconds that leaves `gap` px between labels, from 0 to the scene's end. */
export const rulerTicks = (D: number, fps: number, w: number, gap = 64): { frame: number; label: string }[] => {
  const pxPerSec = (fps / Math.max(1, D)) * w;
  const step = STEPS.find((s) => s * pxPerSec >= gap) ?? STEPS[STEPS.length - 1];
  const out: { frame: number; label: string }[] = [];
  for (let i = 0; ; i++) {
    const frame = Math.round(i * step * fps);
    if (frame >= D && i > 0) break;
    out.push({ frame, label: tcLabel(i * step) });
  }
  return out;
};

/** The tracks over the element lanes, top to bottom, and how tall each is. */
export type TopLane = 'ruler' | 'vo' | 'words' | 'cues' | 'camera';
export const LANE_H: Record<TopLane | 'element', number> = { ruler: 22, vo: 48, words: 28, cues: 40, camera: 26, element: 26 };
/** The VO lane with no take: a thin lane that says so. */
export const NO_TAKE_H = 20;

/** The lanes above the elements': the VO's as tall as a waveform needs, or thin with no take; the camera's only with shots. */
export const topLanes = ({ take, camera }: { take: boolean; camera: boolean }): { kind: TopLane; top: number; h: number }[] => {
  const kinds: TopLane[] = ['ruler', 'vo', 'words', 'cues', ...(camera ? (['camera'] as const) : [])];
  let top = 0;
  return kinds.map((kind) => {
    const h = kind === 'vo' && !take ? NO_TAKE_H : LANE_H[kind];
    const lane = { kind, top, h };
    top += h;
    return lane;
  });
};

/** One word of the scene's VO: its index in the scene's words (wordFrames, data-wi), where it is in the script, and when it starts. */
export interface WordSpot {
  wi: number;
  /** Its paragraph's index in the scene's blocks, and its offset in that paragraph's text: where putCue puts a cue. */
  bi: number;
  start: number;
  text: string;
  frame: number;
}

/** Every word of the scene's VO with a frame to start on, counted as the VO strip counts them. */
export const wordSpots = (blocks: ScriptBlock[], wordFrames: number[] | undefined): WordSpot[] => {
  const out: WordSpot[] = [];
  let wi = 0;
  blocks.forEach((b, bi) => {
    if (b.kind !== 'vo') return;
    for (const s of segments(b.text)) {
      if (s.kind !== 'word') continue;
      const frame = wordFrames?.[wi];
      if (frame !== undefined) out.push({ wi, bi, start: s.start, text: s.text, frame });
      wi++;
    }
  });
  return out;
};

/**
 * Which words get their text on the words lane: left to right, each one that starts `gap` px clear of the last one
 * printed. The others are a tick, their word in its tooltip, until the track is zoomed wide enough for them.
 */
export const wordLabels = (xs: number[], widths: number[], gap = 4): boolean[] => {
  let end = -Infinity;
  return xs.map((x, i) => {
    if (x < end + gap) return false;
    end = x + widths[i];
    return true;
  });
};

/** The word nearest frame `f`: where a cue dragged there lands. -1 with no words. */
export const nearestWord = (spots: WordSpot[], f: number): number => {
  let best = -1;
  let d = Infinity;
  spots.forEach((s, i) => {
    const e = Math.abs(s.frame - f);
    if (e < d) (best = i), (d = e);
  });
  return best;
};

/**
 * When an element is on screen: a span from its entrance to its exit, broken where a move fades it right out and until
 * a later move brings it back. `waiting`: it enters on a cue on the shelf, so it never comes on.
 */
export const onScreen = (e: DocElement, cueAt: (c: CueRef) => number, D: number): { waiting: boolean; spans: [number, number][] } => {
  const enterAt = e.enter ? cueAt(e.enter.cue) + (e.enter.delay ?? 0) : cueAt(null);
  const exitAt = e.exit ? cueAt(e.exit.cue) + (e.exit.delay ?? 0) + (e.exit.dur ?? DEFAULT_ENTER) : D;
  const waiting = enterAt >= NEVER;
  const hidden: [number, number][] = [];
  let off: number | null = e.opacity <= 0.01 ? enterAt : null;
  const fades = (e.steps ?? [])
    .map((s) => ({ s, at: cueAt(s.cue) + (s.delay ?? 0) }))
    .filter((x) => x.at < NEVER && typeof x.s.set.opacity === 'number')
    .sort((a, b) => a.at - b.at);
  for (const { s, at } of fades) {
    const o = s.set.opacity as number;
    if (o <= 0.01 && off === null) off = at + (s.ease === 'snap' ? 0 : (s.dur ?? DEFAULT_STEP));
    else if (o > 0.01 && off !== null) {
      if (at > off) hidden.push([off, at]);
      off = null;
    }
  }
  if (off !== null) hidden.push([off, D]);
  const spans: [number, number][] = [];
  let from = enterAt;
  for (const [a, b] of hidden) {
    if (Math.min(a, exitAt, D) > from) spans.push([from, Math.min(a, exitAt, D)]);
    from = Math.max(from, b);
  }
  if (Math.min(exitAt, D) > from) spans.push([from, Math.min(exitAt, D)]);
  return { waiting, spans };
};

/** One element lane: a scene element, or one of an open layout's own elements on the scene's clock. */
export interface ElementRow {
  /** Its selection path: the element's id, or `instance/child` inside an open layout. */
  path: string;
  el: DocElement;
  depth: 0 | 1;
  /** An instance of a layout or component: its lane opens to show the doc's own elements. */
  group: boolean;
  open: boolean;
  /** Its clock: the scene's, or for a layout's own element, the instance's mapping of the doc's cues onto it. */
  cueAt: (c: CueRef) => number;
  /** The cue a click on one of its moves or pulses parks on. */
  parkOn: (x: { cue: string; delay?: number }) => string | null;
  /** What to name it by inside its instance: what the instance fills its slots with. */
  scope?: SlotScope;
}

/**
 * The element lanes, top of the stack first as Layers lists them, each open layout's own elements under it. An inner
 * cue parks on the host cue it is mapped to, or the later one a delay starts it after; an unmapped one has no cue of
 * its own in the scene.
 */
export const elementRows = (
  t: Clock & { elements: DocElement[]; args?: Record<string, unknown> },
  library: Library,
  expanded: Record<string, boolean>,
): ElementRow[] => {
  const out: ElementRow[] = [];
  for (const e of [...t.elements].reverse()) {
    const doc = e.type === 'instance' ? findLibraryDoc(library, e.ref) : undefined;
    const open = !!(doc && expanded[e.id]);
    out.push({ path: e.id, el: e, depth: 0, group: !!doc, open, cueAt: t.cueFrame, parkOn: (x) => cueShowing(t, x) });
    if (!open || !doc || e.type !== 'instance') continue;
    const start = e.enter ? t.cueFrame(e.enter.cue) + (e.enter.delay ?? 0) : 0;
    const inner = instanceCue(e, doc.cues, start, t.cueFrame);
    const hostOf = (x: { cue: string; delay?: number }) => {
      const host = e.cueMap?.[x.cue] ?? null;
      return host === null ? host : cueAtFrame(t, inner(x.cue) + (x.delay ?? 0), host);
    };
    for (const c of [...doc.elements].reverse()) {
      const path = `${e.id}/${c.id}`;
      out.push({ path, el: withOverride(c, e.overrides?.[c.id]), depth: 1, group: false, open: false, cueAt: inner, parkOn: hostOf, scope: scopeAt(t.elements, path, library, t.args) });
    }
  }
  return out;
};

/** No word chip is drawn narrower than this: under it, it is its padding and nothing else. */
export const WORD_MIN_W = 12;

/**
 * Which words get their text on the words lane, how wide each may draw, and which of the rest keep a tick. Left to right,
 * as wordLabels, a word is printed when it starts `gap` px clear of the last one printed, and a word without text is a
 * tick, unless the tick would sit under or against a printed word (it would only read as a speck under the text): that
 * word is a zoom away. That is the lane at rest, and the word being spoken (`active`) changes nothing else in it: it is
 * printed whole over it, the printed word before it cut short to end `gap` before it (its text ellipsized), or left
 * out when that leaves under `min` (or its own in `mins`: room for a few letters and the …), and what it covers left
 * out. None of the others moves, shrinks or turns into a tick.
 */
export const wordLayout = (
  xs: number[],
  widths: number[],
  { gap = 3, active = -1, min = WORD_MIN_W, mins }: { gap?: number; active?: number; min?: number; mins?: number[] } = {},
): { label: boolean; room: number; tick: boolean }[] => {
  const none = () => ({ label: false, room: 0, tick: false });
  const out = xs.map(none);
  let end = -Infinity;
  xs.forEach((x, i) => {
    if (x < end + gap) return;
    out[i] = { label: true, room: widths[i], tick: false };
    end = x + widths[i];
  });
  const printed = out.map((o, i) => i).filter((i) => out[i].label);
  let p = 0;
  xs.forEach((x, i) => {
    if (out[i].label) return;
    // The last printed word starting at or before this one, and the next: is the tick clear of both?
    while (p + 1 < printed.length && xs[printed[p + 1]] <= x) p++;
    const before = printed[p] !== undefined && xs[printed[p]] <= x ? printed[p] : -1;
    const after = printed.find((j) => xs[j] > x);
    const clearBefore = before < 0 || x > xs[before] + out[before].room + gap;
    const clearAfter = after === undefined || xs[after] > x + gap;
    out[i].tick = clearBefore && clearAfter;
  });
  if (active < 0 || active >= xs.length) return out;
  const at = xs[active];
  const to = at + widths[active];
  xs.forEach((x, i) => {
    if (i === active) return;
    const o = out[i];
    if (x >= at) {
      // Under the word being spoken, or against its end: it is drawn over them.
      if (x < to + gap) out[i] = none();
    } else if (o.label && x + o.room > at - gap) {
      const room = at - gap - x;
      if (room >= Math.max(WORD_MIN_W, mins?.[i] ?? min)) o.room = room;
      else out[i] = none();
    } else if (o.tick && x > at - gap) out[i] = none();
  });
  out[active] = { label: true, room: widths[active], tick: false };
  return out;
};

/**
 * The cues as the cues lane draws them: those within `near` px of the first of a run share one pill (two cues on one
 * word, or a frame apart), the earliest first. `solo`: a cue that never shares (the one being dragged, which has left
 * its word).
 */
export const cueGroups = (cues: { id: string; x: number }[], near = 6, solo?: string): { ids: string[]; x: number }[] => {
  const sorted = cues.map((c, i) => ({ ...c, i })).sort((a, b) => a.x - b.x || a.i - b.i);
  const out: { ids: string[]; x: number }[] = [];
  let open: { ids: string[]; x: number } | null = null;
  for (const c of sorted) {
    if (c.id === solo) {
      out.push({ ids: [c.id], x: c.x });
      continue;
    }
    if (open && c.x - open.x <= near) open.ids.push(c.id);
    else out.push((open = { ids: [c.id], x: c.x }));
  }
  return out.sort((a, b) => a.x - b.x);
};

/**
 * A cue pill's text in `room` px: "@attack", or "@attack +1" for a pill two cues share. Cut short it keeps the count
 * ("@att… +1"), and never goes under its "@a…" minimum: '' then, and the pill is a dot whose tooltip names them.
 */
export const cuePillText = (ids: string[], room: number, measure: (s: string) => number): string => {
  const name = `@${ids[0]}`;
  const more = ids.length > 1 ? ` +${ids.length - 1}` : '';
  if (measure(name + more) <= room) return name + more;
  for (let n = name.length - 1; n >= 2; n--) {
    const cut = `${name.slice(0, n)}…${more}`;
    if (measure(cut) <= room) return cut;
  }
  return '';
};

/**
 * Where an element bar's name can go: in the part of the bar on view (so it stays at the left as the track scrolls),
 * clear of its moves and pulses (`marks`, px spans). The first stretch between marks with room for the whole name, or
 * else the widest with `min` or more (the name then ellipsized); null when none has. `pad` keeps it off the edges.
 */
export const barLabelSlot = (
  bar: [number, number],
  marks: [number, number][],
  view: [number, number],
  want: number,
  { pad = 7, min = 40 }: { pad?: number; min?: number } = {},
): { x: number; w: number } | null => {
  const from = Math.max(bar[0], view[0]);
  const to = Math.min(bar[1], view[1]);
  if (to - from < min + 2 * pad) return null;
  const free: [number, number][] = [];
  let a = from;
  for (const [l, r] of [...marks].sort((p, q) => p[0] - q[0])) {
    if (r <= a) continue;
    if (l >= to) break;
    if (l > a) free.push([a, l]);
    a = Math.max(a, r);
  }
  if (to > a) free.push([a, to]);
  const rooms = free.map(([l, r]) => ({ x: l + pad, room: r - l - 2 * pad }));
  const whole = rooms.find((s) => s.room >= want);
  if (whole) return { x: whole.x, w: want };
  const best = rooms.reduce<{ x: number; room: number } | null>((b, s) => (!b || s.room > b.room ? s : b), null);
  return best && best.room >= min ? { x: best.x, w: best.room } : null;
};
