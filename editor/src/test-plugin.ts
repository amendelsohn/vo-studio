/**
 * A small plugin for the core's own tests: fixtures that need a plugin hook no core element exercises. Tests only. It
 * loads under Node with no browser (it imports no editor module), so the server's and the renderer's tests can use it
 * as the editor's do.
 *
 *   test.pic    an asset kind: a picture by key, known once `registerPics` names it
 *   test.tile   one picture in a square box: an element with one slot, one place to pick, a fixed aspect
 *   test.row    several pictures side by side, each with its own optional slot and cue: slots beyond the element's own,
 *               parts that land on cues, several places to pick
 *
 * Shared by several test files: add exports, and leave what an existing one does as it is.
 */
import React from 'react';
import { installProject } from '../../src/plugin/registry';
import { defineElement, definePlugin, type AssetKind, type VoStudioPlugin, type ProjectConfig } from '../../src/plugin/types';
import { partAt } from '../../src/doc/render/state';
import type { CueRef, ElementBase } from '../../src/doc/types';

export const PIC_KIND = 'test.pic';

const pics = new Set<string>();

/** Make these keys known pictures, as a project's manifest would. */
export const registerPics = (keys: readonly string[]): void => {
  for (const k of keys) pics.add(k);
};

/** Forget every picture. */
export const resetPics = (): void => pics.clear();

/** The file under `public/` a picture is drawn from. */
export const picFile = (key: string): string => `pics/${key}.png`;

export const picKind: AssetKind = {
  kind: PIC_KIND,
  label: 'Picture',
  plural: 'Pictures',
  has: (key) => pics.has(key),
  name: (key) => `picture ${key}`,
  element: 'test.tile',
};

export interface TileEl extends ElementBase {
  type: 'test.tile';
  pic: string | null;
}

export interface RowEl extends ElementBase {
  type: 'test.row';
  items: { pic: string | null; slot?: string; cue?: CueRef }[];
}

/** How long a row's item takes to land, in frames. */
export const ROW_LAND = 20;

export const tileElement = defineElement<TileEl>({
  type: 'test.tile',
  label: 'Tile',
  Body: ({ el, path }) => React.createElement('div', { 'data-test-tile': el.pic ?? '', 'data-path': path }),
  create: () => ({ w: 200, h: 200, pic: null }),
  // A square, whatever height the element holds.
  heightFor: (_el, w) => w,
  slot: { field: 'pic', kind: PIC_KIND },
  files: (el) => (el.pic ? [picFile(el.pic)] : []),
  name: (el) => (el.pic ? picKind.name(el.pic) : 'tile'),
  picks: {
    kind: PIC_KIND,
    targets: (el, shown) => [{ key: '', value: shown.pic, slot: el.slot, label: 'The tile' }],
  },
});

export const rowElement = defineElement<RowEl>({
  type: 'test.row',
  label: 'Row',
  Body: ({ el, path }) =>
    React.createElement(
      'div',
      { 'data-test-row': el.items.length },
      el.items.map((it, i) => React.createElement('span', { key: i, 'data-part': `${path}#${i}`, 'data-pic': it.pic ?? '' })),
    ),
  create: () => ({ w: 600, h: 200, items: [{ pic: null }, { pic: null }, { pic: null }] }),
  // Each item is a slot of its own; the element itself has none.
  slots: (el) => el.items.flatMap((it) => (it.slot ? [{ name: it.slot, kind: PIC_KIND, held: it.pic }] : [])),
  renameSlot: (el, from, to) => {
    for (const it of el.items)
      if (it.slot === from) {
        if (to === undefined) delete it.slot;
        else it.slot = to;
      }
  },
  fill: (el, args) => (el.items.some((it) => it.slot) ? { ...el, items: el.items.map((it) => (it.slot && args[it.slot] !== undefined ? { ...it, pic: args[it.slot] as string | null } : it)) } : el),
  cues: (o, map) => {
    (o.items as { cue?: CueRef }[] | undefined)?.forEach((it) => {
      const next = map(it.cue);
      if (it.cue !== next) it.cue = next;
    });
  },
  // An item with nothing to land with (no cue, on a row with no entrance) is there from the start: it settles nothing.
  spans: (el, cue) => {
    const { at } = partAt(el, { frame: 0, fps: 30, cue });
    return el.items.map((it): [number, number] => [at(it.cue), ROW_LAND]);
  },
  waits: (o, on) => ((o.items as { cue?: CueRef }[] | undefined) ?? []).flatMap((it, i) => (on(it.cue) ? [`item ${i + 1}`] : [])),
  files: (el) => [...new Set(el.items.flatMap((it) => (it.pic ? [picFile(it.pic)] : [])))],
  name: () => 'row',
  picks: {
    kind: PIC_KIND,
    targets: (el, shown) => el.items.map((it, i) => ({ key: String(i), value: shown.items[i]?.pic ?? null, slot: it.slot, label: `Item ${i + 1} of the row` })),
  },
});

/** The plugin: `test.pic`, `test.tile`, `test.row`. */
export const testPlugin: VoStudioPlugin = definePlugin({
  name: 'test',
  elements: [tileElement, rowElement],
  assets: [picKind],
});

/** Install a project with the test plugin (and `more` of its config: other plugins go after it). */
export const installTestProject = (more: ProjectConfig = {}): void => installProject({ ...more, plugins: [testPlugin, ...(more.plugins ?? [])] });

/* ------------------------------------------------------------ the stage kit
 *
 * A second plugin, for tests of the stage's actions: an asset kind with a special value, and elements that use most
 * of the hooks an `ElementDef` has. It stands on its own (`installStageProject` installs it beside the test plugin).
 *
 *   test.print    an asset kind: a print by key, known and named once `registerPrints` lists it; Blank is a value of
 *                 its own that is no print. A tile dropped on empty stage makes a poster.
 *   test.poster   one print, taller than wide: a fixed aspect, a slot, corner tags it draws past its box, looks a
 *                 move eases, a way to continue from the scene before, and its own rules for a resize and for being
 *                 made into a component
 *   test.rack     posters side by side, each with its own optional slot: places a tile fills one by one, a move that
 *                 swaps one at a cue, what it draws past its box, how it detaches from an instance
 *   test.gauge    a number that can follow what is in a slot it doesn't hold, its marks landing on cues
 *   test.puff     something that draws at its own size about its centre, whatever its box
 */

export const PRINT_KIND = 'test.print';

/** A value a print field can hold that is no print: a place left blank, there to be filled at a cue. */
export const BLANK = '__blank';

const prints = new Map<string, string>();

/** Make these keys known prints, each with the name lists and flashes call it by, as a project's manifest would. */
export const registerPrints = (named: Record<string, string>): void => {
  for (const [k, name] of Object.entries(named)) prints.set(k, name);
};

/** The file under `public/` a print is drawn from. */
export const printFile = (key: string): string => `prints/${key}.png`;

export const printKind: AssetKind = {
  kind: PRINT_KIND,
  label: 'Print',
  plural: 'Prints',
  has: (key) => prints.has(key),
  name: (key) => prints.get(key) ?? key,
  specials: [{ value: BLANK, label: 'Blank' }],
  element: 'test.poster',
};

/** A poster's height for its width. */
export const posterHeight = (w: number): number => (w * 762) / 546;

/** How far a corner tag stands past a poster's top or bottom, as a share of the poster's width. */
export const TAG_RISE = 0.16;
/** How far a corner tag laps past a poster's side, in pixels, whatever the poster's size. */
export const TAG_LAP = 8;

export type Corner = 'nw' | 'ne' | 'sw' | 'se';

export interface PosterEl extends ElementBase {
  type: 'test.poster';
  pic: string | null;
  /** Tags over its corners, drawn while it shows a known picture. */
  tags?: Corner[];
  tagScale?: number;
  glow?: number;
  dim?: number;
}

type Box = { x0: number; y0: number; x1: number; y1: number };

/** What a poster draws about its centre: its box, and each corner tag past it. An unknown picture draws no tag. */
export const posterBox = (pic: string | null | undefined, tags: readonly Corner[] | undefined, w: number, h: number, tagScale = 1): Box => {
  const box = { x0: -w / 2, y0: -h / 2, x1: w / 2, y1: h / 2 };
  if (!pic || !prints.has(pic)) return box;
  const rise = TAG_RISE * w * tagScale;
  for (const k of tags ?? []) {
    if (k === 'nw' || k === 'sw') box.x0 = -w / 2 - TAG_LAP;
    else box.x1 = w / 2 + TAG_LAP;
    if (k === 'nw' || k === 'ne') box.y0 = -h / 2 - rise;
    else box.y1 = h / 2 + rise;
  }
  return box;
};

const picShows = (value: string | null): string => (value === null ? 'empty' : value === BLANK ? 'blank' : printKind.name(value));

export const posterElement = defineElement<PosterEl>({
  type: 'test.poster',
  label: 'Poster',
  Body: ({ el, path }) => React.createElement('div', { 'data-test-poster': el.pic ?? '', 'data-path': path }),
  heightFor: (_el, w) => posterHeight(w),
  create: () => ({ w: 440, h: posterHeight(440), pic: null, tags: [] }),
  slot: { field: 'pic', kind: PRINT_KIND },
  // What is drawn for each when the base leaves it unset, so a move that sets it eases from there.
  drawn: { glow: () => 0, dim: () => 0, tagScale: () => 1 },
  files: (el) => (el.pic && el.pic !== BLANK ? [printFile(el.pic)] : []),
  palette: { group: 'Test', glyph: 'P' },
  enter: 'rise',
  // Named for the picture it shows, one a move turns it to included: detached from a layout, it keeps no name of the part it was.
  nameFollows: true,
  name: (e) => {
    const shows = [e.pic, ...(e.steps ?? []).map((st) => st.props?.pic)].find((k): k is string => typeof k === 'string' && prints.has(k));
    return shows ? printKind.name(shows) : e.pic === BLANK ? 'Blank poster' : e.slot ? `slot ${e.slot}` : 'Empty poster';
  },
  fillBy: 'size',
  moveLabel: (_el, key, value) => (key === 'pic' ? `turns to ${picShows(typeof value === 'string' ? value : null)}` : undefined),
  bounds: (el, { w, h }) => posterBox(el.pic, el.tags, w, h, el.tagScale),
  // One place: the poster itself. A tile fills it at the parked cue (the default `set`).
  picks: {
    kind: PRINT_KIND,
    targets: (el, shown) => [{ key: '', value: shown.pic || null, slot: el.slot, label: 'The poster' }],
  },
  // Drawn at its width: resized by a factor, its box is, and nothing else of it.
  resize: { fields: [] },
  // Made into a layout or component, a loose poster becomes a slot that defaults to the picture it held.
  extractSlots: (el, name) => {
    if (el.slot) return {};
    el.slot = name('pic');
    return { [el.slot]: el.pic };
  },
  continues: {
    unclocked: true,
    // It also continues from the same picture on a rack, or in a layout's slot.
    inside: true,
    // The same picture, whatever its tags or its glow.
    same: (a, b) => a.pic === b.pic,
  },
});

export interface RackEl extends ElementBase {
  type: 'test.rack';
  posters: { pic: string | null; slot?: string; raise?: number; dim?: number }[];
  /** How wide each poster is drawn. Unset: 218. */
  posterWidth?: number;
  /** From one poster's centre to the next. Unset: 190 at 218 wide, and in proportion. */
  spacing?: number;
  /** Tags on every poster. */
  tags?: Corner[];
  /** It holds the posters it has and takes no more. */
  fixed?: boolean;
}

/** How far a poster raised by 1 stands above the row, at 218 wide. */
export const RACK_RAISE = 90;

const rackScale = (el: Pick<RackEl, 'posterWidth'>) => (el.posterWidth ?? 218) / 218;

/** Where poster `i` of a rack is drawn about the rack's centre, and how wide. */
export const rackPlace = (el: Pick<RackEl, 'posters' | 'posterWidth' | 'spacing'>, i: number): { x: number; y: number; w: number } => {
  const k = rackScale(el);
  return { x: (i - (el.posters.length - 1) / 2) * (el.spacing ?? 190 * k), y: -RACK_RAISE * k * (el.posters[i]?.raise ?? 0), w: el.posterWidth ?? 218 };
};

/** What a rack draws about its centre: its posters, raised and tagged, which can run past its box. Null with none. */
export const rackBox = (el: RackEl): Box | null => {
  if (!el.posters.length) return null;
  const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  el.posters.forEach((p, i) => {
    const at = rackPlace(el, i);
    const b = posterBox(p.pic, el.tags, at.w, posterHeight(at.w));
    box.x0 = Math.min(box.x0, at.x + b.x0);
    box.x1 = Math.max(box.x1, at.x + b.x1);
    box.y0 = Math.min(box.y0, at.y + b.y0);
    box.y1 = Math.max(box.y1, at.y + b.y1);
  });
  return box;
};

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

type Lift = { raise?: number; dim?: number };

export const rackElement = defineElement<RackEl>({
  type: 'test.rack',
  label: 'Rack',
  Body: ({ el, path }) => React.createElement('div', { 'data-test-rack': el.posters.map((p) => p.pic ?? '').join(','), 'data-path': path }),
  create: () => ({ w: 900, h: 400, posters: [{ pic: null }, { pic: null }, { pic: null }, { pic: null }], posterWidth: 218 }),
  // Each poster is a slot of its own; the element itself has none.
  slots: (el) => el.posters.flatMap((p) => (p.slot ? [{ name: p.slot, kind: PRINT_KIND, held: p.pic }] : [])),
  renameSlot: (el, from, to) => {
    for (const p of el.posters)
      if (p.slot === from) {
        if (to === undefined) delete p.slot;
        else p.slot = to;
      }
  },
  fill: (el, args) => (el.posters.some((p) => p.slot) ? { ...el, posters: el.posters.map((p) => (p.slot && args[p.slot] !== undefined ? { ...p, pic: args[p.slot] as string | null } : p)) } : el),
  drawn: { posterWidth: () => 218, spacing: (el) => 190 * rackScale(el) },
  // A move that swaps posters names only the places it swaps. A move can also seat riders by name (`seats`), each
  // with its own delay after the move, so they land in turn: nothing is drawn for them, the prop is there to be timed.
  mergeProps: ['swaps', 'seats'],
  staggered: 'seats',
  // A move keeps only each place's raise and dim: which picture is in a place is the base's, or a swap's.
  moveProp: (key, value) => (key === 'posters' && Array.isArray(value) ? (value as Lift[]).map((p) => ({ raise: p.raise ?? 0, dim: p.dim ?? 0 })) : value),
  applyProps: (el, props) => {
    if (!Array.isArray(props.posters) && !isRecord(props.swaps)) return { ...el, ...props };
    const { posters, swaps, ...rest } = props;
    const at = (Array.isArray(posters) ? posters : []) as Lift[];
    const swap = (isRecord(swaps) ? swaps : {}) as Record<string, string | null>;
    return { ...el, ...rest, posters: el.posters.map((p, i) => ({ ...p, ...(at[i] ? { raise: at[i].raise ?? p.raise, dim: at[i].dim ?? p.dim } : {}), ...(i in swap ? { pic: swap[i] } : {}) })) };
  },
  // Before its first move that raises or dims a poster, each place is as the base has it.
  propBefore: (el, key, _value, before) => (key === 'posters' && !('posters' in before) ? { value: el.posters.map((p) => ({ raise: p.raise ?? 0, dim: p.dim ?? 0 })) } : undefined),
  name: () => 'rack',
  // Going into a frame too small for it, the row shrinks with its posters, not just its box.
  shrink: (el, k) => ({ w: Math.round(el.w * k), h: Math.round(el.h * k), posterWidth: Math.round((el.posterWidth ?? 218) * k) }),
  bounds: (el, { w, h }) => rackBox(el) ?? { x0: -w / 2, y0: -h / 2, x1: w / 2, y1: h / 2 },
  // A place per poster, left to right.
  picks: {
    kind: PRINT_KIND,
    targets: (el, shown) => shown.posters.map((p, i) => ({ key: String(i), value: p.pic || null, slot: el.posters[i]?.slot, label: `Poster ${i + 1} of the rack`, tag: `Poster ${i + 1}` })),
    // A place with nothing of its own is empty, unless it is a slot whose fill it is drawn with (a layout's sample).
    // Parked on a cue, a place still blank there counts too: it is there to be filled.
    empty: (target, ctx) => (target.value === null && !(target.slot && ctx.args?.[target.slot] != null)) || (!ctx.base && target.value === BLANK),
    // The poster drawn at the point: empty places lie under the filled, and a later poster over an earlier one.
    at: (_el, shown, point) => {
      const hit = (i: number) => {
        const at = rackPlace(shown, i);
        return Math.abs(point.x - at.x) <= at.w / 2 && Math.abs(point.y - at.y) <= posterHeight(at.w) / 2;
      };
      const order = shown.posters.map((_, i) => i).reverse();
      const i = order.find((n) => shown.posters[n].pic && hit(n)) ?? order.find((n) => !shown.posters[n].pic && hit(n));
      return i === undefined ? null : String(i);
    },
    // In the base the place holds the picture. Parked on a cue, a move there swaps it, leaving the base; swapped back
    // to what it showed before the cue, the swap goes.
    set: (el, key, value, ctx) => {
      const i = Number(key);
      if (!el.posters[i]) return;
      const n = `Poster ${i + 1} of the rack`;
      const what = picShows(value);
      const { cue } = ctx;
      if (ctx.base || cue === null) {
        el.posters[i].pic = value;
        return `${n} is now ${what}.`;
      }
      const at = ctx.clock.cueFrame(cue);
      const earlier = (el.steps ?? []).filter((x) => ctx.clock.cueFrame(x.cue) < at).sort((a, b) => ctx.clock.cueFrame(a.cue) - ctx.clock.cueFrame(b.cue));
      let shown = el.posters[i].pic;
      for (const x of earlier) if (isRecord(x.props?.swaps) && i in x.props.swaps) shown = x.props.swaps[i] as string | null;
      let s = el.steps?.find((x) => x.cue === cue);
      const had = isRecord(s?.props?.swaps) && i in s.props.swaps;
      const swaps = { ...((s?.props?.swaps as Record<string, string | null> | undefined) ?? {}) };
      if (shown === value) delete swaps[i];
      else swaps[i] = value;
      if (Object.keys(swaps).length) {
        if (!s) (el.steps ??= []).push((s = { id: `swap-${cue}`, cue, set: {} }));
        s.props = { ...(s.props ?? {}), swaps };
      } else if (s) {
        const { swaps: _gone, ...rest } = s.props ?? {};
        if (Object.keys(rest).length) s.props = rest;
        else delete s.props;
        if (!s.props && !Object.keys(s.set).length) el.steps = el.steps!.filter((x) => x !== s);
        if (!el.steps?.length) delete el.steps;
      }
      if (shown !== value) return `${n} swaps to ${what} at @${cue}.`;
      return had ? `${n} no longer swaps at @${cue}: it stays ${what}.` : `${n} already shows ${what} at @${cue}.`;
    },
    // With no place left, it takes one more at the end, unless it is fixed.
    add: (el, value) => {
      if (el.fixed) return;
      el.posters.push({ pic: value });
      return String(el.posters.length - 1);
    },
    outline: (el, key) => {
      const i = Number(key);
      if (!el.posters[i]) return null;
      const at = rackPlace(el, i);
      const [hw, hh] = [at.w / 2, posterHeight(at.w) / 2];
      return [{ x: at.x - hw, y: at.y - hh }, { x: at.x + hw, y: at.y - hh }, { x: at.x + hw, y: at.y + hh }, { x: at.x - hw, y: at.y + hh }];
    },
  },
  // Detached from an instance: a slot passed through stays a slot, a filled one takes its picture.
  detach: (el, { fill }) => {
    el.posters = el.posters.map(({ slot, ...p }) => {
      const f = fill(slot);
      return f.passOn ? { ...p, slot: f.passOn } : f.value !== undefined ? { ...p, pic: f.value as string | null } : p;
    });
  },
  // Resized by a factor, the row is too: its posters (218 wide unless set), and its spacing where it is set.
  resize: {
    fields: ['posterWidth', 'spacing'],
    apply: (el, k) => {
      el.posterWidth = (el.posterWidth ?? 218) * k;
      if (el.spacing !== undefined) el.spacing *= k;
    },
  },
  continues: {
    unclocked: true,
    // Its posters, each where the row draws it, raised and dimmed, with the rack's tags.
    inner: ({ shown }) =>
      shown.posters.flatMap((p, i) => {
        if (!p.pic) return [];
        const at = rackPlace(shown, i);
        return [{ key: String(i), type: 'test.poster', el: { pic: p.pic, dim: p.dim, tags: shown.tags }, x: at.x, y: at.y, rotation: 0, w: at.w }];
      }),
  },
});

/** The size a picture is listed with, for a gauge that follows it: the number its key ends with (`oak7` is 7), else NaN. */
export const picSize = (key: unknown): number => (typeof key === 'string' ? Number(/(\d+)$/.exec(key)?.[1] ?? NaN) : NaN);

export interface GaugeEl extends ElementBase {
  type: 'test.gauge';
  /** Its own number, which its slot fills. */
  value: number;
  /** A slot it follows without holding it: it shows the size of the picture there, in place of its own number. */
  of?: string;
  /** Marks along it: each lands on its cue (none: with the gauge), and can follow the picture in a slot the same way. */
  marks: { value: number; cue?: CueRef; from?: string; label?: string }[];
  /** When its total lands. Unset: just after its last mark. */
  totalCue?: CueRef;
  noTotal?: boolean;
}

/** How long a gauge's mark, or its total, takes to land, in frames. */
export const GAUGE_LAND = 20;

/** When a gauge's marks land, and its total (null with none): after its last mark unless it has a cue. */
export const gaugeAt = (el: GaugeEl, t: { frame: number; fps: number; cue: (c: CueRef) => number }) => {
  const { base, at } = partAt(el, t);
  const marks = el.marks.map((m) => at(m.cue));
  const last = marks.length ? Math.max(...marks) : base;
  return { marks, total: el.noTotal ? null : el.totalCue === undefined ? last + 10 : at(el.totalCue) };
};

/** What a gauge draws: its own slot filled wins, then the size of the picture it follows, then its own number; a mark likewise. */
export const gaugeMath = (e: GaugeEl, args: Record<string, unknown> = {}): { value: number; marks: number[] } => {
  const sized = (slot: string | undefined) => (slot ? picSize(args[slot]) : NaN);
  const own = e.slot ? args[e.slot] : undefined;
  const followed = own === undefined ? sized(e.of) : NaN;
  return { value: Number.isFinite(followed) ? followed : own === undefined ? e.value : Number(own), marks: e.marks.map((m) => (Number.isFinite(sized(m.from)) ? sized(m.from) : m.value)) };
};

export const gaugeElement = defineElement<GaugeEl>({
  type: 'test.gauge',
  label: 'Gauge',
  Body: ({ el, ctx, path }) => {
    const m = gaugeMath(el, ctx.args);
    return React.createElement('div', { 'data-test-gauge': `${m.value}:${m.marks.join('+')}`, 'data-path': path });
  },
  create: () => ({ w: 1000, h: 220, value: 7, marks: [{ value: 3 }, { value: 3 }] }),
  slot: { field: 'value', kind: 'number' },
  // The picture in a slot it follows, from its entrance; a mark's, from the cue that mark lands on, and the total's.
  reads: (el, name) => {
    if (el.of === name) return true;
    const from = el.marks.filter((m) => m.from === name);
    if (!from.length) return false;
    return { lands: [...from.map((m) => m.cue), ...(el.noTotal || el.totalCue === undefined ? [] : [el.totalCue])] };
  },
  renameSlot: (el, from, to) => {
    if (el.of === from) {
      if (to === undefined) delete el.of;
      else el.of = to;
    }
    for (const m of el.marks)
      if (m.from === from) {
        if (to === undefined) delete m.from;
        else m.from = to;
      }
  },
  cues: (o, map) => {
    (o.marks as { cue?: CueRef }[] | undefined)?.forEach((m) => {
      const next = map(m.cue);
      if (m.cue !== next) m.cue = next;
    });
    if ('totalCue' in o) {
      const next = map(o.totalCue as CueRef | undefined);
      if (o.totalCue !== next) o.totalCue = next;
    }
  },
  spans: (el, cue) => {
    const at = gaugeAt(el, { frame: 0, fps: 30, cue });
    return [...at.marks, ...(at.total === null ? [] : [at.total])].map((f): [number, number] => [f, GAUGE_LAND]);
  },
  waits: (o, on) => [...((o.marks as { cue?: CueRef }[] | undefined) ?? []).flatMap((m, i) => (on(m.cue) ? [`mark ${i + 1}`] : [])), ...(on(o.totalCue as CueRef | undefined) ? ['the total'] : [])],
  counts: ['value'],
  name: (e, scope) => {
    const m = gaugeMath(e, scope.args);
    return `gauge ${m.value} of ${m.marks.join('+') || 'nothing'}`;
  },
  words: (o) => ((o.marks as { label?: string }[] | undefined) ?? []).flatMap((m) => (m.label ? [m.label] : [])),
  // Detached from an instance: following a slot the instance passes through, it keeps following it under that name;
  // else the size of the picture the slot held is baked in.
  detach: (el, { fill, ownFill }) => {
    const bake = (slot: string | undefined, put: (v: number) => void): string | undefined => {
      const f = fill(slot);
      if (f.passOn) return f.passOn;
      if (Number.isFinite(picSize(f.value))) put(picSize(f.value));
      return undefined;
    };
    const of = ownFill ? undefined : bake(el.of, (v) => (el.value = v));
    if (of) el.of = of;
    else delete el.of;
    el.marks = el.marks.map(({ from, ...m }) => {
      const on = bake(from, (v) => (m.value = v));
      return on ? { ...m, from: on } : m;
    });
  },
  continues: {
    // When its total lands is timed to its own scene's cues.
    timing: ['totalCue'],
    // A mark that came in on a cue shows from the cut.
    lists: ['marks'],
    // A total that waits here on a later cue, and had landed there by the end, takes the start.
    late: ({ el, shown, hidden, at }) => {
      if (!hidden(el.totalCue)) return [];
      const total = gaugeAt(shown, at).total;
      if (total === null || total > at.frame) return [];
      const waited = el.totalCue;
      el.totalCue = null;
      return [waited];
    },
  },
});

export interface PuffEl extends ElementBase {
  type: 'test.puff';
  amount: number;
}

/**
 * What a puff draws over its time on screen, about its box's centre before its turn and scale: its number, 41 px a
 * character with a sign in front and 77 px tall, rises from 10 px above the centre to 90 px above it.
 */
export const puffBox = (amount: number): Box => {
  const half = ((1 + String(Math.abs(Math.round(amount))).length) * 41) / 2;
  return { x0: -half, y0: -90 - 77 / 2, x1: half, y1: -10 + 77 / 2 };
};

export const puffElement = defineElement<PuffEl>({
  type: 'test.puff',
  label: 'Puff',
  Body: ({ el, path }) => React.createElement('div', { 'data-test-puff': el.amount, 'data-path': path }),
  create: () => ({ w: 160, h: 90, amount: 4 }),
  counts: ['amount'],
  enter: 'none',
  name: () => 'puff',
  // It draws at its own size: only its scale sizes it, and the editor measures what it draws, not its box.
  sizing: 'scale',
  snapsToParts: true,
  bounds: (el) => puffBox(el.amount),
});

/** The stage kit: `test.print`, `test.poster`, `test.rack`, `test.gauge`, `test.puff`. */
export const stagePlugin: VoStudioPlugin = definePlugin({
  name: 'test-stage',
  elements: [posterElement, rackElement, gaugeElement, puffElement],
  assets: [printKind],
});

/** Install a project with the test plugin and the stage kit. */
export const installStageProject = (more: ProjectConfig = {}): void => installProject({ ...more, plugins: [testPlugin, stagePlugin, ...(more.plugins ?? [])] });

/* -------------------------------------------------------- the inspector kit
 *
 * A third plugin, for tests of the inspector, the palette and what the editor calls things: elements whose inspector is
 * the fields they declare, and an asset kind with a special value. Installed beside the test plugin
 * (`installKitProject`).
 *
 *   test.art     an asset kind with a special value (Blank), known once `registerArt` names a key
 *   test.frame   one art in a box: one slot, one place to pick, no palette tile
 *   test.trio    three art in named places (a, b, c), each with its own optional slot: an asset field per place
 *   test.form    one field of every kind an inspector can declare, a list of rows with fields of their own included
 *   test.dial    a number that follows the art in a slot it doesn't hold: named, and drawn, from what is in scope
 *
 * It registers a symbol (`spark`) and a tone (`brand`) too, for the pickers that list them.
 */
import { setProps } from './doc-ops';
import type { DocElement } from '../../src/doc/types';

export const ART_KIND = 'test.art';
/** The art kind's special value: a place shown blank on purpose. */
export const ART_BLANK = '__blank';

const kitArt = new Set<string>();

/** Make these keys known art, as a project's manifest would. */
export const registerArt = (keys: readonly string[]): void => {
  for (const k of keys) kitArt.add(k);
};

export const artKind: AssetKind = {
  kind: ART_KIND,
  label: 'Art',
  plural: 'Art pieces',
  has: (key) => kitArt.has(key),
  name: (key) => `art ${key}`,
  specials: [{ value: ART_BLANK, label: 'Blank' }],
};

export interface FrameEl extends ElementBase {
  type: 'test.frame';
  art: string | null;
}

export const frameElement = defineElement<FrameEl>({
  type: 'test.frame',
  label: 'Frame',
  Body: ({ el, path }) => React.createElement('div', { 'data-test-frame': el.art ?? '', 'data-path': path }),
  create: () => ({ w: 200, h: 200, art: null }),
  slot: { field: 'art', kind: ART_KIND },
  palette: false,
  // One place: the frame itself. A tile fills it at the parked cue (the default `set`).
  picks: {
    kind: ART_KIND,
    targets: (el, shown) => [{ key: '', value: shown.art || null, slot: el.slot, label: 'The frame' }],
  },
});

export const TRIO_PLACES = ['a', 'b', 'c'] as const;
type KitPlace = (typeof TRIO_PLACES)[number];

export interface TrioEl extends ElementBase {
  type: 'test.trio';
  a: string | null;
  b: string | null;
  c: string | null;
  /** The slot that fills each place, where it has one. */
  slots?: Partial<Record<KitPlace, string>>;
}

export const trioElement = defineElement<TrioEl>({
  type: 'test.trio',
  label: 'Trio',
  Body: ({ el, path }) =>
    React.createElement(
      'div',
      { 'data-test-trio': path },
      TRIO_PLACES.map((k) => React.createElement('span', { key: k, 'data-part': `${path}#${k}`, 'data-art': el[k] ?? '' })),
    ),
  create: () => ({ w: 600, h: 200, a: null, b: null, c: null }),
  palette: false,
  // Each place can be a slot of its own; the element itself has none.
  slots: (el) => TRIO_PLACES.flatMap((k) => (el.slots?.[k] ? [{ name: el.slots[k] as string, kind: ART_KIND, held: el[k] }] : [])),
  renameSlot: (el, from, to) => {
    for (const k of TRIO_PLACES)
      if (el.slots?.[k] === from) {
        if (to === undefined) delete el.slots[k];
        else el.slots[k] = to;
      }
  },
  fill: (el, args) => {
    let out = el;
    for (const k of TRIO_PLACES) {
      const slot = el.slots?.[k];
      if (slot && args[slot] !== undefined) out = { ...out, [k]: args[slot] as string | null };
    }
    return out;
  },
  // A place per name. In the base the place holds the art; parked on a cue, a move there sets it.
  picks: {
    kind: ART_KIND,
    targets: (el, shown) => TRIO_PLACES.map((k) => ({ key: k, value: shown[k] || null, slot: el.slots?.[k], label: `Place ${k.toUpperCase()} of the trio`, tag: k.toUpperCase() })),
    set: (el, key, value, ctx) => {
      const k = TRIO_PLACES.find((x) => x === key);
      if (!k) return;
      if (ctx.base) el[k] = value;
      else setProps(el as unknown as DocElement, { [k]: value }, ctx.cue, ctx.clock);
    },
  },
  // Its inspector: an asset field per place, keyed as the places are.
  fields: TRIO_PLACES.map((k) => ({ kind: 'asset' as const, key: k, label: `Place ${k.toUpperCase()}`, asset: ART_KIND })),
});

export interface FormEl extends ElementBase {
  type: 'test.form';
  title: string;
  note?: string;
  count?: number;
  on?: boolean;
  mode?: string;
  size?: string;
  tint?: string;
  lands?: CueRef;
  art: string | null;
  mark?: string;
  rows: { label: string; value?: number; on?: boolean; cue?: CueRef; art?: string | null }[];
}

export const formElement = defineElement<FormEl>({
  type: 'test.form',
  label: 'Form',
  Body: ({ el, path }) => React.createElement('div', { 'data-test-form': el.title, 'data-path': path }),
  create: () => ({ w: 600, h: 300, title: 'Title', art: null, rows: [{ label: 'One' }] }),
  slot: { field: 'art', kind: ART_KIND },
  palette: { group: 'Kit', order: 2, glyph: 'F', hint: 'One field of every kind' },
  name: (el) => `form “${el.title}”`,
  // The words it puts on screen: its title, then each row's label.
  words: (o) => [...(typeof o.title === 'string' && o.title ? [o.title] : []), ...(Array.isArray(o.rows) ? (o.rows as FormEl['rows']).map((r) => r.label).filter(Boolean) : [])],
  // The cues its content names: the one it lands on, and each row's.
  cues: (o, map) => {
    if ('lands' in o) {
      const next = map(o.lands as CueRef | undefined);
      if (o.lands !== next) o.lands = next;
    }
    (o.rows as FormEl['rows'] | undefined)?.forEach((r) => {
      const next = map(r.cue);
      if (r.cue !== next) r.cue = next;
    });
  },
  picks: {
    kind: ART_KIND,
    targets: (el, shown) => [{ key: '', value: shown.art || null, slot: el.slot, label: 'The form' }],
  },
  fields: [
    { kind: 'text', key: 'title', label: 'Title', hint: 'What it says across the top' },
    { kind: 'text', key: 'note', label: 'Note', multiline: true },
    { kind: 'number', key: 'count', label: 'Count', min: 0, max: 99, step: 5 },
    { kind: 'toggle', key: 'on', label: 'On' },
    { kind: 'select', key: 'mode', label: 'Mode', options: ['plain', { value: 'loud', label: 'Loud' }], clearable: true },
    { kind: 'select', key: 'size', label: 'Size', options: ['small', 'large'] },
    { kind: 'tone', key: 'tint', label: 'Tint', clearable: true },
    { kind: 'cue', key: 'lands', label: 'Lands on', startLabel: 'with the form' },
    { kind: 'asset', key: 'art', label: 'Art', asset: ART_KIND },
    { kind: 'symbol', key: 'mark', label: 'Mark', clearable: true },
    {
      kind: 'list',
      key: 'rows',
      label: 'Rows',
      itemLabel: 'Row',
      create: () => ({ label: 'New' }),
      item: [
        { kind: 'text', key: 'label', label: 'Label' },
        { kind: 'number', key: 'value', label: 'Value' },
        { kind: 'toggle', key: 'on', label: 'On' },
        { kind: 'cue', key: 'cue', label: 'Lands on', startLabel: 'with the form' },
        { kind: 'asset', key: 'art', label: 'Art', asset: ART_KIND },
      ],
    },
  ],
});

/** What a piece of art weighs: the number its key ends with (`art-5` weighs 5). NaN for anything else. */
export const artWeight = (key: unknown): number => (typeof key === 'string' ? Number(/(\d+)$/.exec(key)?.[1] ?? NaN) : NaN);

export interface DialEl extends ElementBase {
  type: 'test.dial';
  /** Its own number, drawn where nothing else gives one. */
  value?: number;
  /** The slot whose art it follows: it draws that art's weight. */
  of?: string;
  /** Set as it is filled: the weight of the art in the slot it follows. */
  seen?: number;
}

export const dialElement = defineElement<DialEl>({
  type: 'test.dial',
  label: 'Dial',
  Body: ({ el, path }) => React.createElement('div', { 'data-test-dial': el.value ?? el.seen ?? 0, 'data-path': path }),
  create: () => ({ w: 200, h: 200, value: 0 }),
  slot: { field: 'value', kind: 'number' },
  palette: { group: 'Kit', order: 1, glyph: 'D' },
  reads: (el, name) => el.of === name,
  fill: (el, args) => {
    const w = artWeight(el.of ? args[el.of] : undefined);
    return Number.isFinite(w) ? { ...el, seen: w } : el;
  },
  // With no number of its own, it draws the weight it saw.
  drawn: { value: (el) => el.seen ?? 0 },
  // Named for the number it draws: its own slot's fill, else the weight of the art it follows (and what the part
  // holding that art adds to it, `bonus`), else its own number.
  name: (el, { args, layer }) => {
    const own = el.slot ? args[el.slot] : undefined;
    const w = artWeight(el.of ? args[el.of] : undefined);
    const holder = layer.find((x) => x.id !== el.id && x.slot === el.of) as { bonus?: number } | undefined;
    return `dial ${own !== undefined ? Number(own) : Number.isFinite(w) ? w + (holder?.bonus ?? 0) : (el.value ?? 0)}`;
  },
});

/** The inspector kit: `test.art`, `test.frame`, `test.trio`, `test.form`, `test.dial`, the symbol `spark` and the tone `brand`. */
export const kitPlugin: VoStudioPlugin = definePlugin({
  name: 'test-kit',
  elements: [frameElement, trioElement, formElement, dialElement],
  assets: [artKind],
  symbols: { spark: { w: 1, h: 1, label: 'Spark', render: () => null } },
  tones: { brand: '#3355ff' },
});

/** Install a project with the test plugin and the inspector kit. */
export const installKitProject = (more: ProjectConfig = {}): void => installProject({ ...more, plugins: [testPlugin, kitPlugin, ...(more.plugins ?? [])] });

/* --------------------------------------------------------- the continue kit
 *
 * A fourth plugin, for tests of "continue from the scene before" on an element whose parts land on cues. Installed
 * beside the test plugin (`installContinueProject`).
 *
 *   test.tally   lines that each land on an optional cue, and a sum that lands on a cue of its own: timing it keeps as
 *                its scene's own, a list whose items land on cues, a part that had landed in the scene before, what it
 *                shows apart from what Continue sets, and its own way of finishing
 */

export interface TallyEl extends ElementBase {
  type: 'test.tally';
  /** Printed over the lines. Each scene's tally keeps its own. */
  heading?: string;
  /** Its lines. One with a cue lands on it; one with none is on with the tally. */
  lines: { label: string; cue?: CueRef }[];
  /** The cue its sum lands on. Unset: with the tally. Null: at the start. */
  sumCue?: CueRef;
  /** Set as it is continued: how many of its lines had landed by the end of the scene before. */
  carried?: number;
}

export const tallyElement = defineElement<TallyEl>({
  type: 'test.tally',
  label: 'Tally',
  // Each line and the sum, drawn in full once landed and not at all before.
  Body: ({ el, ctx }) => {
    const { at } = partAt(el, ctx);
    const on = (c: CueRef | undefined) => (ctx.frame >= at(c) ? 1 : 0);
    return React.createElement(
      'div',
      { 'data-test-tally': el.lines.length },
      el.heading ? React.createElement('i', null, el.heading) : null,
      el.lines.map((l, i) => React.createElement('span', { key: i, style: { opacity: on(l.cue) } }, l.label)),
      React.createElement('b', { style: { opacity: on(el.sumCue) } }, 'sum'),
    );
  },
  create: () => ({ w: 600, h: 300, lines: [{ label: 'One' }] }),
  name: () => 'tally',
  cues: (o, map) => {
    (o.lines as TallyEl['lines'] | undefined)?.forEach((l) => {
      const next = map(l.cue);
      if (l.cue !== next) l.cue = next;
    });
    if ('sumCue' in o) {
      const next = map(o.sumCue as CueRef | undefined);
      if (o.sumCue !== next) o.sumCue = next;
    }
  },
  continues: {
    // When the sum lands is timed to its own scene's cues.
    timing: ['sumCue'],
    lists: ['lines'],
    // Two show the same whatever their headings, and whatever one carried over.
    shows: (el) => ({ ...el, heading: undefined, carried: undefined }),
    // It keeps its own heading, and counts the lines that had landed there by the end.
    carry: ({ el, was, match, at }) => {
      if (was.heading === undefined) delete el.heading;
      else el.heading = was.heading;
      const lands = partAt(match, at).at;
      const n = match.lines.filter((l) => lands(l.cue) <= at.frame).length;
      if (n) el.carried = n;
      else delete el.carried;
      return n && was.carried !== n ? `${n} of its lines had landed there` : undefined;
    },
    // A sum that waits here on a later cue, and had landed there by the end, takes the start.
    late: ({ el, shown, hidden, shownBy, at }) => {
      if (!hidden(el.sumCue) || !shownBy(shown.sumCue, partAt(shown, at).base)) return [];
      const waited = el.sumCue;
      el.sumCue = null;
      return [waited];
    },
  },
});

/** The continue kit: `test.tally`. */
export const continuePlugin: VoStudioPlugin = definePlugin({
  name: 'test-continue',
  elements: [tallyElement],
});

/** Install a project with the test plugin and the continue kit. */
export const installContinueProject = (more: ProjectConfig = {}): void => installProject({ ...more, plugins: [testPlugin, continuePlugin, ...(more.plugins ?? [])] });

/* ------------------------------------------------------------ the clip kit
 *
 * A fifth plugin, for tests of the video's flow: a coded clip a video can end on.
 *
 *   test.end     a clip called "End screen", 90 frames long, that draws the frame it is on and names a file it draws
 */
import { useCurrentFrame } from 'remotion';

/** The id of the end clip. */
export const END_CLIP = 'test.end';
/** The file the end clip draws, under `public/`. */
export const END_CLIP_FILE = 'clips/end.png';
/** How long the end clip runs, in frames. */
export const END_CLIP_FRAMES = 90;

/** What the end clip draws: the frame of its own it is on. */
const EndClip: React.FC = () => React.createElement('div', { 'data-test-end': useCurrentFrame() });

/** The clip kit: the clip `test.end`. */
export const clipPlugin: VoStudioPlugin = definePlugin({
  name: 'test-clip',
  clips: [{ id: END_CLIP, label: 'End screen', component: EndClip, durationInFrames: END_CLIP_FRAMES, files: [END_CLIP_FILE] }],
});

/** Install a project with the clip kit alone (and `more` of its config). */
export const installClipProject = (more: ProjectConfig = {}): void => installProject({ ...more, plugins: [clipPlugin, ...(more.plugins ?? [])] });
