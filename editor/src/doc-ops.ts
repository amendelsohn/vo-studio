import { elementDef, elementDefs } from '../../src/plugin/registry';
import { slotOf } from '../../src/doc/render/slots';
import type { EditClock } from '../../src/plugin/types';
import { mergeProps } from '../../src/doc/render/state';
import { contentCues, docsIn, visitContentCues, type DocOf } from '../../src/doc/cues';
import type {
  AnyElement,
  Anim,
  CueRef,
  DocElement,
  ElementType,
  InstanceEl,
  Library,
  LibraryDoc,
  SceneDoc,
  SceneTemplateDoc,
  Step,
  TableEl,
  Transform,
} from '../../src/doc/types';
import { NEVER, findLibraryDoc, isCleared, withOverride } from '../../src/doc/types';
import { slug } from '../shared/script-md';

export const newId = (prefix = 'e') => `${prefix}${Math.random().toString(36).slice(2, 8)}`;

/**
 * A library doc's id (and file name), from its name: `ly-two-columns`, `-2` if taken. `also` holds ids taken though
 * not in `lib` (store.takenLibIds: deleted docs that videos still point at).
 */
export const libId = (prefix: 'ly' | 'cp' | 'tp', name: string, lib: Library, also: Set<string> = new Set()): string => {
  const taken = new Set([...also, ...Object.keys(lib.layouts), ...Object.keys(lib.components), ...Object.keys(lib.templates)]);
  const base = `${prefix}-${slug(name)}`;
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
};

const base = (x: number, y: number, w: number, h: number): Transform => ({ x, y, w, h, rotation: 0, scale: 1, opacity: 1 });

/** A fresh element of a type, centred on (x, y): one of the core's, or a plugin's as its definition makes it. */
export const makeElement = (type: ElementType | (string & {}), x = 960, y = 540, extra: Partial<DocElement> = {}): DocElement => {
  const id = newId(type.replace(/^.*\./, '').slice(0, 2));
  const el = ((): DocElement => {
    switch (type) {
      case 'text':
        return { id, type: 'text', ...base(x, y, 700, 90), text: 'Text', size: 56, weight: 800, tone: 'text', align: 'center' };
      case 'pill':
        return { id, type: 'pill', ...base(x, y, 260, 80), text: 'LABEL', tone: 'accent', variant: 'stamp', size: 40 };
      case 'counter':
        return { id, type: 'counter', ...base(x, y, 200, 160), value: 10, label: 'COUNT', tone: 'accent' };
      case 'shape':
        return { id, type: 'shape', ...base(x, y, 400, 300), shape: 'rect', stroke: 'text', strokeWidth: 4, fill: 'none', dashed: true, radius: 18 };
      case 'image':
        return { id, type: 'image', ...base(x, y, 300, 160), src: '', fit: 'contain' };
      case 'video':
        return { id, type: 'video', ...base(x, y, 960, 540), src: '', fit: 'cover', volume: 0 };
      case 'audio':
        return { id, type: 'audio', ...base(x, y, 360, 64), src: '', volume: 1 };
      case 'icon':
        return { id, type: 'icon', ...base(x, y, 120, 120), icon: 'check', tone: 'good' };
      case 'table': {
        // Body size, the box as high as its header and three rows draw.
        const tbl = { header: ['Option', 'Value'], rows: [{ cells: ['Option A', '*0*'] }, { cells: ['Option B', '*0*'], mark: true }, { cells: ['Option C', '*0*'] }], size: TABLE_SIZE };
        return { id, type: 'table', ...base(x, y, 1100, tableHeight(tbl)), ...tbl, cols: [{ w: 3 }, {}] };
      }
      case 'instance':
        return { id, type: 'instance', ...base(x, y, 1920, 1080), ref: '', args: {} };
      default: {
        const def = elementDef(type);
        if (!def) throw new Error(`No plugin in this project makes a “${type}”.`);
        const { w, h, ...content } = def.create();
        const made = { id, type, ...base(x, y, w, h), ...content } as unknown as AnyElement;
        if (def.heightFor) made.h = def.heightFor(made, made.w);
        return made as unknown as DocElement;
      }
    }
  })();
  return { ...el, ...extra } as DocElement;
};

const CORE_LABELS: Record<string, string> = {
  text: 'Text',
  pill: 'Pill / stamp',
  counter: 'Counter',
  shape: 'Shape',
  image: 'Image',
  video: 'Video clip',
  audio: 'Sound',
  table: 'Table',
  icon: 'Icon',
  instance: 'Instance',
};

/** What the editor calls an element type: the core's own name for it, a plugin's label, else the type as written. */
export const elementLabel = (type: string): string => CORE_LABELS[type] ?? elementDef(type)?.label ?? type;

/** Every type the palette can make: the core's, then the plugins' that have a tile. */
export const paletteGroups = (): { label: string; types: ReturnType<typeof paletteTypes> }[] => {
  const groups = new Map<string, ReturnType<typeof paletteTypes>>();
  // A plugin's own groups come first, in the order its elements name them: what a project installed it for.
  const all = paletteTypes();
  const core = new Set(['Writing', 'Drawing', 'Media']);
  for (const t of [...all.filter((x) => !core.has(x.group)), ...all.filter((x) => core.has(x.group))]) groups.set(t.group, [...(groups.get(t.group) ?? []), t]);
  return [...groups].map(([label, types]) => ({ label, types: [...types].sort((a, b) => a.order - b.order) }));
};

/** Every type the palette can make: the core's, then the plugins' that have a tile. */
export const paletteTypes = (): { type: string; label: string; group: string; order: number; hint?: string; glyph?: string }[] => [
  { type: 'text', glyph: 'T', label: 'Text', group: 'Writing', order: 0 },
  { type: 'pill', glyph: '⬭', label: 'Pill / stamp', group: 'Writing', order: 1 },
  { type: 'table', glyph: '▤▤', label: 'Table', group: 'Writing', order: 2 },
  { type: 'counter', glyph: '#', label: 'Counter', group: 'Writing', order: 3 },
  { type: 'shape', glyph: '▭', label: 'Shape', group: 'Drawing', order: 0 },
  { type: 'icon', glyph: '✓', label: 'Icon', group: 'Drawing', order: 1 },
  { type: 'image', glyph: '🖼', label: 'Image', group: 'Media', order: 0 },
  { type: 'video', glyph: '▶', label: 'Video clip', group: 'Media', order: 1 },
  { type: 'audio', glyph: '♪', label: 'Sound', group: 'Media', order: 2 },
  ...elementDefs().flatMap((d) => (d.palette === false ? [] : [{ type: d.type, label: d.label, group: d.palette?.group ?? 'More', order: d.palette?.order ?? 0, hint: d.palette?.hint, glyph: d.palette?.glyph }])),
];

/** An instance of a library doc, sized to its frame (a layout fills the stage). */
export const makeInstance = (doc: LibraryDoc, x: number, y: number): InstanceEl => {
  const fit = doc.kind === 'layout' ? 1 : Math.min(1, 900 / doc.size.w, 700 / doc.size.h);
  const el = makeElement('instance', doc.kind === 'layout' ? 960 : x, doc.kind === 'layout' ? 540 : y) as InstanceEl;
  // No name of its own: it is called after the doc, whatever the doc is called later.
  return { ...el, ref: doc.id, w: doc.size.w * fit, h: doc.size.h * fit, args: {} };
};

/** Fresh ids throughout (a pasted or templated copy must not share ids). */
export const cloneFresh = (el: DocElement): DocElement => {
  const c = structuredClone(el);
  c.id = newId(c.type.replace(/^.*\./, '').slice(0, 2));
  c.steps = c.steps?.map((s) => ({ ...s, id: newId('st') }));
  return c;
};

/**
 * The index of the first item after `from` that `ok` takes, else the first before it: an asset pick that began midway
 * comes round to the ones it passed. -1 when none but `from` is left.
 */
export const nextRound = <T>(items: readonly T[], from: number, ok: (x: T, i: number) => boolean): number => {
  const i = items.findIndex((x, j) => j > from && ok(x, j));
  return i >= 0 ? i : items.findIndex((x, j) => j < from && ok(x, j));
};

/**
 * A doc cue of an instance still waiting for a word in the scene: on auto, or mapped onto a cue the scene doesn't place
 * (a pasted copy's, onto the scene before's, on the shelf here). `placed`: the scene's cue frames.
 */
export const awaitsWord = (inst: InstanceEl, c: string, placed: Record<string, number>) => {
  const m = inst.cueMap?.[c];
  return m === undefined || (typeof m === 'string' && placed[m] === undefined);
};

/**
 * A table's rows after its Rows box is edited to `lines` (cells split by |, kept as typed). Each line keeps the cue and
 * mark of the row that had its text (cells compared trimmed, the table trims them when drawn), wherever that row stood:
 * a row moved up or down, or one added above it, keeps them. Rows that read the same are told apart by their order:
 * lines at the top and the bottom that read as the rows in their place keep those rows (so of X, X, X with the middle
 * one typed over, each X keeps its own); between them, the longest run of lines that read as rows did, in the same
 * order, keeps those rows (so of X, Y, X with the first X gone, the X left is the second), then a line of a text left
 * over takes the first row of it left over (a row moved).
 * A line whose text is new (a row typed over) takes the row that stood in its place, between the rows on either side
 * of it that kept their text. A row in no line is gone.
 */
export const carryRows = <R extends { cells: string[] }>(before: readonly R[], lines: readonly string[]): (Partial<R> & { cells: string[] })[] => {
  const cells = lines.map((l) => l.split('|'));
  const from = matchRows(before.map((r) => rowText(r.cells)), cells.map(rowText));
  return cells.map((c, i) => ({ ...(from[i] >= 0 ? before[from[i]] : {}), cells: c }) as Partial<R> & { cells: string[] });
};

/**
 * A table's Rows box as it puts its lines in: without the empty lines (or lines of spaces) at the end, which aren't
 * rows. Enter after the last row puts it in with the line break in, and that line is where the next row is typed.
 * Empty lines between rows stay: each is an empty row.
 */
export const rowLines = (text: string): string => text.replace(/(?:\n[^\S\n]*)+$/, '');

/** A table row's text as the rows are matched by: its cells trimmed (the table trims them when drawn). */
export const rowText = (cells: readonly string[]): string => cells.map((c) => c.trim()).join('|');

/** For each of the rows `now` (their rowText), the one of `was` that carries its cue and mark to it, or -1: as carryRows says. */
export const matchRows = (was: readonly string[], now: readonly string[]): number[] => {
  const from: number[] = now.map(() => -1);
  const taken = new Set<number>();
  const claim = (i: number, j: number) => {
    from[i] = j;
    taken.add(j);
  };
  // Lines that read as the rows in their place at the top and the bottom keep those rows, so of rows that read the
  // same, one typed over takes its own row's cue and the others keep theirs.
  let top = 0;
  while (top < now.length && top < was.length && now[top] === was[top]) claim(top, top++);
  let end = 0;
  while (end < now.length - top && end < was.length - top && now[now.length - 1 - end] === was[was.length - 1 - end]) {
    claim(now.length - 1 - end, was.length - 1 - end);
    end++;
  }
  const [nEnd, wEnd] = [now.length - end, was.length - end];
  // Between them, the same text in the same order: the longest such run (run[i][j]: of lines i on and rows j on), the
  // earliest lines and rows of it where there is a choice.
  const run = Array.from({ length: now.length + 1 }, () => new Array<number>(was.length + 1).fill(0));
  for (let i = nEnd - 1; i >= top; i--)
    for (let j = wEnd - 1; j >= top; j--) run[i][j] = now[i] === was[j] ? run[i + 1][j + 1] + 1 : Math.max(run[i + 1][j], run[i][j + 1]);
  for (let i = top, j = top; i < nEnd && j < wEnd; ) {
    if (now[i] === was[j] && run[i][j] === run[i + 1][j + 1] + 1) claim(i++, j++);
    else if (run[i + 1][j] >= run[i][j + 1]) i++;
    else j++;
  }
  // The same text out of that order (a row moved): the first row of it not yet taken.
  now.forEach((k, i) => {
    if (from[i] >= 0) return;
    const j = was.findIndex((w, n) => !taken.has(n) && w === k);
    if (j >= 0) claim(i, j);
  });
  // New text: the rows not kept between the kept rows either side of it, in order.
  for (let i = 0; i < now.length; i++) {
    if (from[i] >= 0) continue;
    let end = i;
    while (end < now.length && from[end] < 0) end++;
    const lo = i > 0 ? from[i - 1] : -1;
    const hi = end < now.length ? from[end] : was.length;
    const free = was.map((_, k) => k).filter((k) => k > lo && k < hi && !taken.has(k));
    for (let n = i; n < end && free.length; n++) claim(n, free.shift()!);
    i = end;
  }
  return from;
};

/**
 * Keys for a table's rows (`now`, their rowText) after an edit, given those before (`was`, keyed `keys`): each row
 * keeps the key of the row that carries its cue and mark to it (matchRows), a new row takes `fresh()`. The inspector's
 * Row N fields are keyed by these, so one in use as the Rows box puts its lines in stays with its row.
 */
export const carryKeys = (was: readonly string[], keys: readonly string[], now: readonly string[], fresh: () => string): string[] =>
  matchRows(was, now).map((j) => (j >= 0 ? keys[j] : fresh()));

/* ----------------------------------------------------------------- paths */

/** The top-level element a path belongs to, and the child id inside an instance (if any). */
export const splitPath = (path: string): { top: string; child?: string } => {
  const [top, ...rest] = path.split('/');
  return { top, child: rest.length ? rest.join('/') : undefined };
};

/** The element a path names, as rendered (overrides merged), for display. */
export const resolvePath = (els: DocElement[], path: string, lib: Library): DocElement | undefined => {
  const parts = path.split('/');
  let list = els;
  let el: DocElement | undefined;
  let overrides: Record<string, Partial<DocElement>> | undefined;
  for (const id of parts) {
    const found = list.find((e) => e.id === id);
    if (!found) return undefined;
    el = withOverride(found, overrides?.[id]);
    if (el.type === 'instance') {
      overrides = el.overrides;
      list = findLibraryDoc(lib, el.ref)?.elements ?? [];
    } else list = [];
  }
  return el;
};

/** What the renderer has to hand drawing an element: the slot fills in scope, and the elements beside it. */
export interface SlotScope {
  args: Record<string, unknown>;
  layer: DocElement[];
}

/**
 * The element a path names as the renderer draws it (overrides merged), with its scope. In an instance the fills are
 * the doc's defaults and then what the use fills, a fill it passes through from the use around it read there; the
 * elements beside it are its doc's, with the use's overrides. `args` are the fills at the top: a scene has none, a
 * library doc open on its own shows its defaults.
 */
export const scopeAt = (els: DocElement[], path: string, lib: Library, args: Record<string, unknown> = {}): ({ el: DocElement } & SlotScope) | undefined => {
  let list = els;
  let layer = els;
  let el: DocElement | undefined;
  let overrides: Record<string, Partial<DocElement>> | undefined;
  let scope = args;
  for (const id of path.split('/')) {
    if (el) {
      // The step before was an instance: go into its doc.
      if (el.type !== 'instance') return undefined;
      const doc = findLibraryDoc(lib, el.ref);
      const inner: Record<string, unknown> = {};
      for (const p of doc?.params ?? []) if (p.default !== undefined) inner[p.name] = p.default;
      for (const [k, v] of Object.entries(el.args ?? {})) {
        const r = v && typeof v === 'object' && '$param' in v ? scope[(v as { $param: string }).$param] : v;
        if (r !== undefined) inner[k] = r;
      }
      scope = inner;
      overrides = el.overrides;
      list = doc?.elements ?? [];
      const ov = overrides;
      layer = ov ? list.map((c) => withOverride(c, ov[c.id])) : list;
    }
    const found = list.find((e) => e.id === id);
    if (!found) return undefined;
    el = withOverride(found, overrides?.[id]);
  }
  return el && { el, args: scope, layer };
};

/* ------------------------------------------------------- editing at a cue */

/** A clock as editing at a cue reads it: each cue's frame, the cues in frame order, and how long it runs. */
export type Clock = EditClock;

/** The frame a move, entrance, exit or pulse starts, as the renderer plays it: its cue's, plus its delay. */
export const playFrame = (x: { cue: CueRef; delay?: number }, cueFrame: (c: CueRef) => number) => cueFrame(x.cue) + (x.delay ?? 0);

/**
 * The frame `cue`'s stretch of the clock ends: the next cue's (a later one, not one on its word), or the end. Parked
 * on `cue`, Stage shows a frame before it, where all that starts before it has started (settleFrame). A cue at or
 * past the end (one not on the clock) has no end to its stretch.
 */
export const windowEnd = (t: Clock, cue: string): number => {
  const at = t.cueFrame(cue);
  const end = t.duration !== undefined && at < t.duration ? t.duration : Infinity;
  return Math.min(end, ...t.cueOrder.map((c) => t.cueFrame(c)).filter((f) => f > at));
};

/** Whether a move (or an entrance, an exit or a pulse) starts in `cue`'s stretch: from its frame to windowEnd. */
export const startsIn = (t: Clock, cue: string) => {
  const [from, end] = [t.cueFrame(cue), windowEnd(t, cue)];
  return (x: { cue: CueRef; delay?: number }) => {
    const at = playFrame(x, t.cueFrame);
    return at >= from && at < end;
  };
};

/**
 * The cue whose stretch frame `at` falls in, where parking shows what starts then: `own` when it is one of the cues on
 * that word, else the last cue at or before `at`. Null: it is before every cue.
 */
export const cueAtFrame = (t: Clock, at: number, own: string | null = null): string | null => {
  if (own !== null && at >= t.cueFrame(own) && at < windowEnd(t, own)) return own;
  return [...t.cueOrder].filter((c) => t.cueFrame(c) <= at).sort((a, b) => t.cueFrame(a) - t.cueFrame(b)).at(-1) ?? null;
};

/**
 * The cue to park on to see a move, pulse or entrance play: its own, unless its delay starts it in another cue's
 * stretch, then that cue. Null: it starts before every cue, or waits on a cue on the shelf.
 */
export const cueShowing = (t: Clock, x: { cue: CueRef; delay?: number }): string | null =>
  x.cue !== null && !t.cueOrder.includes(x.cue) ? null : cueAtFrame(t, playFrame(x, t.cueFrame), x.cue);

/**
 * The cue to park on to see `el` on the stage: the one its entrance plays in (cueShowing), or for one that comes on
 * before every cue, the first. Null: on from the start, or waiting on a cue on the shelf.
 */
export const cueToSee = (t: Clock, el: DocElement): string | null => {
  if (!el.enter || t.cueFrame(el.enter.cue) >= NEVER) return null;
  const at = playFrame(el.enter, t.cueFrame);
  if (at <= 0) return null;
  return cueShowing(t, el.enter) ?? t.cueOrder.filter((c) => t.cueFrame(c) > at).sort((a, b) => t.cueFrame(a) - t.cueFrame(b))[0] ?? null;
};

/** The frame `el` comes on: its entrance's, delay and all, or the start. */
export const enterFrame = (el: DocElement, cueFrame: (c: CueRef) => number) => (el.enter ? playFrame(el.enter, cueFrame) : 0);

/**
 * The cue an entrance or exit preset picked for `el` goes on when it has none yet: the cue parked on (none: the start),
 * unless that would have it leave at or before it comes on, or come on where parking never shows it, each where the
 * renderer plays it (its delay too). Then an exit goes on the first cue after its entrance, and an entrance on the last
 * cue before its exit, or at the start. undefined: no cue fits, and nothing should be set. An entrance fits a cue only
 * if its exit plays once that cue's stretch is over (windowEnd, to `duration`): parked there, Stage settles past an
 * exit inside it.
 */
export const animCueFor = (
  which: 'enter' | 'exit',
  el: DocElement,
  parked: string | null,
  cueOrder: readonly string[],
  cueFrame: (c: CueRef) => number,
  duration?: number,
): CueRef | undefined => {
  if (which === 'exit') {
    const from = el.enter ? playFrame(el.enter, cueFrame) : 0;
    const after = (c: string | null): c is string => c !== null && cueFrame(c) > from;
    if (after(parked)) return parked;
    return cueOrder.filter(after).sort((a, b) => cueFrame(a) - cueFrame(b))[0];
  }
  // One leaving on a cue on the shelf never leaves.
  const until = el.exit && cueFrame(el.exit.cue) < NEVER ? playFrame(el.exit, cueFrame) : Infinity;
  const before = (c: string | null) => (c === null ? cueFrame(null) < until : windowEnd({ cueFrame, cueOrder, duration }, c) <= until);
  if (before(parked)) return parked;
  return cueOrder.filter(before).sort((a, b) => cueFrame(b) - cueFrame(a))[0] ?? (before(null) ? null : undefined);
};

/**
 * Whether an edit to `el` should change its base or record a step at `cue`.
 * Base when there is no active cue, or the element comes on in the cue's
 * stretch or later (the first time it is seen IS its base), unless a move
 * starts before that stretch ends: a copy made at a cue keeps the original's,
 * which would draw over a base edit.
 */
export const editsBase = (el: DocElement, cue: CueRef, t: Clock): boolean => {
  if (cue === null) return true;
  const end = windowEnd(t, cue);
  return t.cueFrame(cue) <= enterFrame(el, t.cueFrame) && !el.steps?.some((s) => playFrame(s, t.cueFrame) < end);
};

/** `el`'s moves in the order the renderer plays them: by the frame each starts, then as listed. */
const playOrder = (el: DocElement, cueFrame: (c: CueRef) => number) =>
  (el.steps ?? []).map((s) => ({ s, at: playFrame(s, cueFrame) })).sort((a, b) => a.at - b.at);

/** `cue`'s own move that starts in its stretch, if it has one: a delay can start one of its moves after the next cue. */
export const ownStep = (el: DocElement, cue: string, t: Clock): Step | undefined => {
  const starts = startsIn(t, cue);
  return el.steps?.find((x) => x.cue === cue && starts(x));
};

/**
 * The move at `cue` that starts in its stretch, made if there is none: one a delay starts after the next cue isn't
 * seen parked here, so an edit here goes in a move of its own, with no delay. One made where the element comes on lands
 * at once: it is how it comes on.
 */
export const stepAt = (el: DocElement, cue: string, t: Clock): Step => {
  let s = ownStep(el, cue, t);
  if (!s) {
    s = { id: newId('st'), cue, set: {}, ...(t.cueFrame(cue) <= enterFrame(el, t.cueFrame) ? { ease: 'snap' as const, dur: 0 } : {}) };
    (el.steps ??= []).push(s);
  }
  return s;
};

/**
 * The move a change at `cue` to a field the `sets` test picks goes in, so that it shows: of the moves that start in
 * the cue's stretch (its own, one of another cue on its word, or one a delay holds back from an earlier cue), the last
 * the renderer plays that sets the field draws over the rest. undefined: none sets it, and the change goes in `cue`'s
 * own (stepAt).
 */
export const showingStep = (el: DocElement, cue: string, t: Clock, sets: (s: Step) => boolean): Step | undefined => {
  const starts = startsIn(t, cue);
  return playOrder(el, t.cueFrame)
    .filter(({ s }) => starts(s) && sets(s))
    .at(-1)?.s;
};

/** The move a change at `cue` to a field the `sets` test picks would go in, if there is one yet. */
export const editStep = (el: DocElement, cue: string, t: Clock, sets: (s: Step) => boolean): Step | undefined => showingStep(el, cue, t, sets) ?? ownStep(el, cue, t);

/** A new table's row size: body text, 44. A table with none draws at the renderer's 40. */
export const TABLE_SIZE = 44;
/**
 * Inter's line at its normal height, at font size `f`: its ascender and descender (1984 and 494 of 2048), each rounded
 * to the pixel as Chrome lays a line out.
 */
const interLine = (f: number) => Math.round((f * 1984) / 2048) + Math.round((f * 494) / 2048);

/**
 * How high a table draws its header and rows at row size `size`, as src/components/blocks/Table.tsx lays them out: a
 * header line in Inter at 0.62 of the size, rows round(1.9 size) high, round(0.28 size) apart, all centred in the box.
 * The box's width changes none of it: a cell too long for its column shrinks to fit it.
 */
export const tableHeight = (el: Pick<TableEl, 'header' | 'rows' | 'size'>, size = el.size ?? 40): number => {
  const header = el.header?.some((c) => c.trim()) ? interLine(size * 0.62) : 0;
  const lines = el.rows.length + (header ? 1 : 0);
  return header + el.rows.length * Math.round(size * 1.9) + Math.max(0, lines - 1) * Math.round(size * 0.28);
};

/**
 * Grow a table's box to hold what it draws (tableHeight), about its centre: the base's, and each move's that sets a
 * height or a row size, at the size it draws at there. Never shrinks it: a box left taller was set so by hand. `only`: just
 * these moves, the base left alone.
 */
export const fitTable = (el: TableEl, cueFrame: (c: CueRef) => number, only?: Set<string>) => {
  if (!only) el.h = Math.max(el.h, tableHeight(el));
  // In play order: a move's pose starts from the ones before it, as grown.
  for (const { s } of playOrder(el, cueFrame)) {
    if (only && !only.has(s.id)) continue;
    const size = s.props?.size;
    if (s.set.h === undefined && typeof size !== 'number') continue;
    const before = poseBefore(el, s, cueFrame);
    const need = tableHeight(el, typeof size === 'number' ? size : typeof before.props.size === 'number' ? before.props.size : el.size);
    if ((s.set.h ?? before.tf.h) < need) s.set.h = need;
  }
};

/** The row size each of a table's moves draws at, by id: its own, or else the last one set before it, or the base's. */
export const sizesInEffect = (el: TableEl, cueFrame: (c: CueRef) => number) => {
  let size = el.size;
  return new Map(playOrder(el, cueFrame).map(({ s }) => [s.id, (size = typeof s.props?.size === 'number' ? s.props.size : size)]));
};

/** The pose `step` starts from: the base, then each move the renderer plays before it. */
export const poseBefore = (el: DocElement, step: Step, cueFrame: (c: CueRef) => number) => {
  const order = playOrder(el, cueFrame);
  const i = order.findIndex((x) => x.s === step);
  return posed(el, (i < 0 ? order : order.slice(0, i)).map((x) => x.s));
};

/** A move that no longer changes anything goes. */
export const dropIfEmpty = (el: DocElement, s: Step) => {
  if (Object.keys(s.set).length || Object.keys(s.props ?? {}).length) return;
  el.steps = (el.steps ?? []).filter((x) => x.id !== s.id);
  if (!el.steps.length) delete el.steps;
};

/**
 * An instance draws its doc scaled to its width, from the top-left of its box,
 * so its height has to be its width at the doc's aspect, or what it draws sits
 * off the box's centre. A change to either one sets both.
 */
export const keepInstanceAspect = (el: DocElement, patch: Partial<Transform>, library: Library): Partial<Transform> => {
  const doc = el.type === 'instance' ? findLibraryDoc(library, el.ref) : undefined;
  if (!doc) return patch;
  if (patch.w !== undefined) return { ...patch, h: (patch.w * doc.size.h) / doc.size.w };
  if (patch.h !== undefined) return { ...patch, w: (patch.h * doc.size.w) / doc.size.h };
  return patch;
};

/**
 * Apply a transform change (mutates the draft). At a cue, a value set back to
 * what it was before the move is dropped from the move, so "rotation 0" never
 * lingers as a move that does nothing. With the library, an instance keeps its
 * doc's aspect. A field another move seen at the cue draws over goes in that move (showingStep).
 */
export const setTransform = (el: DocElement, raw: Partial<Transform>, cue: CueRef, t: Clock, library?: Library) => {
  const patch = library ? keepInstanceAspect(el, raw, library) : raw;
  if (editsBase(el, cue, t)) {
    Object.assign(el, patch);
    // A fixed aspect (a plugin's card, say): its height follows its width.
    const fixed = elementDef(el.type)?.heightFor;
    if (fixed && patch.w !== undefined) el.h = fixed(el as AnyElement, el.w);
    return;
  }
  const touched = new Set<Step>();
  for (const [k, v] of Object.entries(patch)) {
    const s = showingStep(el, cue as string, t, (x) => typeof (x.set as Record<string, unknown>)[k] === 'number') ?? stepAt(el, cue as string, t);
    const prior = poseBefore(el, s, t.cueFrame).tf as unknown as Record<string, number>;
    if (typeof v === 'number' && Math.abs(v - prior[k]) < 1e-6) delete (s.set as Record<string, unknown>)[k];
    else (s.set as Record<string, unknown>)[k] = v;
    touched.add(s);
  }
  for (const s of touched) dropIfEmpty(el, s);
};

/**
 * Apply a prop change (mutates the draft). At a cue, a value set back to what it was is dropped from the move. A prop
 * another move seen at the cue draws over goes in that move (showingStep).
 */
export const setProps = (el: DocElement, patch: Record<string, unknown>, cue: CueRef, t: Clock) => {
  if (editsBase(el, cue, t)) {
    Object.assign(el, patch);
    return;
  }
  // What a move keeps of a prop can be less than the base holds (`ElementDef.moveProp`): a fan's move keeps each
  // position's lift, not which card is in it.
  const keep = elementDef(el.type)?.moveProp;
  const compact = (k: string, v: unknown) => (keep ? keep(k, v) : v);
  const touched = new Set<Step>();
  for (const [k, raw] of Object.entries(patch)) {
    const s = showingStep(el, cue as string, t, (x) => !!x.props && k in x.props) ?? stepAt(el, cue as string, t);
    const before = poseBefore(el, s, t.cueFrame).props;
    const props = { ...(s.props ?? {}) };
    const v = compact(k, raw);
    const was = compact(k, k in before ? before[k] : (el as unknown as Record<string, unknown>)[k]);
    if (JSON.stringify(was) === JSON.stringify(v)) delete props[k];
    else props[k] = v;
    if (Object.keys(props).length) s.props = props;
    else delete s.props;
    touched.add(s);
  }
  for (const s of touched) dropIfEmpty(el, s);
};

/** The base, then `steps` on it in turn, each one finished. */
const posed = (el: DocElement, steps: Step[]): { tf: Transform; props: Record<string, unknown> } => {
  const tf: Transform = { x: el.x, y: el.y, w: el.w, h: el.h, rotation: el.rotation, scale: el.scale, opacity: el.opacity };
  const props: Record<string, unknown> = {};
  for (const s of steps) {
    for (const [k, v] of Object.entries(s.set)) if (typeof v === 'number') (tf as unknown as Record<string, number>)[k] = v;
    mergeProps(props, s.props, el.type);
  }
  return { tf, props };
};

/**
 * The pose an edit at `cue` starts from: the base, plus every move that starts
 * before the cue's stretch ends (windowEnd), each one finished, in the order the
 * renderer plays them. What parking on the cue shows, delays and all. Not the
 * frame on screen, which may be mid-spring; the editor edits targets, never
 * in-between poses.
 */
export const poseAt = (el: DocElement, cue: CueRef, t: Clock): { tf: Transform; props: Record<string, unknown> } => {
  if (cue === null) return posed(el, []);
  const end = windowEnd(t, cue);
  return posed(
    el,
    playOrder(el, t.cueFrame)
      .filter((x) => x.at < end)
      .map((x) => x.s),
  );
};

/** The pose an edit applies to: the base when editing base, else the pose at the active cue. */
export const editPose = (el: DocElement, cue: CueRef, t: Clock) => poseAt(el, editsBase(el, cue, t) ? null : cue, t);

/**
 * An element as base mode draws it: no moves, and its entrance and exit instant, so at a cue it enters or leaves on it
 * is already landed or gone, as parking there shows it, and a click can pick what's entering.
 */
export const baseEl = <T extends { steps?: unknown; enter?: Anim; exit?: Anim }>(e: T): T => {
  const x = { ...e, steps: undefined };
  // An override's cleared entrance stays cleared.
  if (x.enter && !isCleared(x.enter)) x.enter = { ...x.enter, preset: 'none' };
  if (x.exit && !isCleared(x.exit)) x.exit = { ...x.exit, preset: 'none' };
  return x;
};

/** A scene as base mode draws it: every element at its base, the camera on the full frame. */
export const baseOf = (scene: SceneDoc): SceneDoc => ({
  ...scene,
  camera: [],
  elements: scene.elements.map((e) => {
    const x = baseEl(e);
    if (x.type === 'instance' && x.overrides) x.overrides = Object.fromEntries(Object.entries(x.overrides).map(([k, o]) => [k, baseEl(o)]));
    return x;
  }),
});

/** A library doc as base mode draws it. */
export const baseOfDoc = (doc: LibraryDoc): LibraryDoc => ({ ...doc, elements: doc.elements.map(baseEl) });

/* ------------------------------------------------------------- templates */

/**
 * A scene as a template: its VO cues in order, then any cue its elements or camera wait on that isn't in the VO (on
 * the shelf), so whatever waits on one still comes on in a scene made from it.
 */
export const sceneToTemplate = (scene: SceneDoc, name: string, cueOrder: string[], lib: Library, taken?: Set<string>): SceneTemplateDoc => {
  const waits = [...cuesUsed(scene.elements, docsIn(lib)), ...scene.camera.map((c) => c.cue).filter((c): c is string => !!c)];
  return {
    version: 1,
    id: libId('tp', name, lib, taken),
    kind: 'template',
    name,
    cues: [...new Set([...cueOrder, ...waits])],
    background: structuredClone(scene.background),
    camera: structuredClone(scene.camera),
    elements: structuredClone(scene.elements),
  };
};

/** Every cue id an element list refers to. `docOf` tells a cue an instance's doc keeps for itself from the host's (visitContentCues). */
export const cuesUsed = (els: DocElement[], docOf: DocOf): Set<string> => {
  const out = new Set<string>();
  const add = (c: CueRef | undefined) => c && out.add(c);
  for (const e of els) {
    add(e.enter?.cue);
    add(e.exit?.cue);
    e.steps?.forEach((s) => add(s.cue));
    e.pulses?.forEach((p) => add(p.cue));
    contentCues(e, docOf).forEach(add);
  }
  return out;
};

/**
 * Map every cue an element's own content refers to (a table's rows, the parts of a plugin's element, an
 * instance's map...), in the element and in the moves that set it, not its entrance, exit, moves or pulses. Absent
 * stays absent. A reveal mark in an instance's words naming a cue its doc keeps for itself is the doc's, and stays
 * (`docOf`). Mutates.
 */
export const mapContentCues = (e: DocElement, fn: (c: CueRef) => CueRef, docOf: DocOf) => visitContentCues(e, fn, docOf);

/** Each cue an element list refers to, as `fix` maps it (mutates). */
const mapCuesIn = (els: DocElement[], fix: (c: CueRef) => CueRef, docOf: DocOf) => {
  for (const e of els) {
    if (e.enter) e.enter.cue = fix(e.enter.cue);
    if (e.exit) e.exit.cue = fix(e.exit.cue);
    e.steps?.forEach((s) => (s.cue = fix(s.cue) as string));
    e.pulses?.forEach((p) => (p.cue = fix(p.cue) as string));
    mapContentCues(e, fix, docOf);
  }
};

/** Rename a cue everywhere an element list refers to it (mutates). */
export const renameCueIn = (els: DocElement[], from: string, to: string, docOf: DocOf) => mapCuesIn(els, (c) => (c === from ? to : c), docOf);

/**
 * Rename cues by a map (mutates), all in one pass, so b1 -> b1-3 and b1-2 -> b1-4 don't run into each other. (Through
 * placeholders, a reveal mark kept the placeholder: its name has only letters, digits, - and _.)
 */
export const renameCuesIn = (els: DocElement[], names: Record<string, string>, docOf: DocOf) =>
  mapCuesIn(els, (c) => (c !== null && Object.prototype.hasOwnProperty.call(names, c) ? names[c] : c), docOf);

/**
 * Names for cues coming into a scene (a template dropped on it, another scene's staging moved in). One that the
 * scene's own staging uses (`used`) gets the first `-n` the scene has nowhere (`has`: its cues and VO), or both would
 * play on the first's words (b1 -> b1-2). The rest keep their names.
 */
export const freeCueNames = (incoming: string[], used: Set<string>, has: (c: string) => boolean): Record<string, string> => {
  const given = new Set<string>();
  const busy = (x: string) => used.has(x) || has(x) || incoming.includes(x) || given.has(x);
  const names: Record<string, string> = {};
  for (const c of incoming) {
    let as = c;
    if (used.has(c) || given.has(c)) for (let n = 2; ; n++) if (!busy(`${c}-${n}`)) { as = `${c}-${n}`; break; }
    names[c] = as;
    given.add(as);
  }
  return names;
};

/**
 * Point everything in an element that names slot `from` at `to` (mutates): its own slot, the number a chart's bar
 * follows, what a nested instance passes through, and the slots a plugin's element holds beyond its own
 * (`ElementDef.renameSlot`: each card of a row of cards, say).
 */
export const renameSlotIn = (e: DocElement, from: string, to: string) => {
  if (e.slot === from) e.slot = to;
  elementDef(e.type)?.renameSlot?.(e as AnyElement, from, to);
  if (e.type === 'shape' && e.heightOf === from) e.heightOf = to;
  if (e.type === 'instance')
    for (const [k, v] of Object.entries(e.args ?? {}))
      if (v && typeof v === 'object' && (v as { $param?: string }).$param === from) e.args[k] = { $param: to };
};

/**
 * Change what an instance's override holds for a library doc's element (mutates the override): it is laid on the
 * element, `fn` changes the whole, and the fields the override holds take the result. The fields it doesn't hold are
 * the element's own, not the override's to change.
 */
export const editOverride = (master: DocElement, ov: Partial<DocElement>, fn: (e: DocElement) => void) => {
  const whole = JSON.parse(JSON.stringify(withOverride(master, ov))) as DocElement;
  fn(whole);
  const o = ov as Record<string, unknown>;
  const w = whole as unknown as Record<string, unknown>;
  // Only what changed, so an override the edit doesn't reach stays as it was.
  for (const k of Object.keys(o)) if (!isCleared(o[k]) && k in w && JSON.stringify(o[k]) !== JSON.stringify(w[k])) o[k] = w[k];
};

/** Slot names used in a library doc's elements, in order, each with the kind of parameter it is. */
export const slotsIn = (els: DocElement[], lib?: Library): { name: string; kind: string }[] => {
  const out: { name: string; kind: string }[] = [];
  const seen = new Set<string>();
  const add = (name: string | undefined, kind: string) => {
    if (name && !seen.has(name)) {
      seen.add(name);
      out.push({ name, kind });
    }
  };
  for (const e of els) {
    const def = elementDef(e.type);
    // Slots beyond the element's own (a row of cards, one by one, say).
    def?.slots?.(e as AnyElement).forEach((sl) => add(sl.name, sl.kind));
    // One whose type takes no slot of its own (a plugin's element with slots only for its parts) has none to list.
    if (e.slot && (slotOf(e.type) || !def)) add(e.slot, slotOf(e.type)?.kind ?? 'text');
    // A nested instance's pass-through: a slot of the kind its own doc gives it (with the library at hand), else text.
    if (e.type === 'instance') {
      const inner = lib ? findLibraryDoc(lib, e.ref) : undefined;
      for (const [k, v] of Object.entries(e.args ?? {}))
        if (v && typeof v === 'object' && '$param' in (v as object)) add((v as { $param: string }).$param, inner?.params.find((p) => p.name === k)?.kind ?? 'text');
    }
  }
  return out;
};

/**
 * The slots `els` draw, as the renderer does: an element hidden in Layers draws nothing (state.ts), and a slot passed
 * through to an instance inside counts only when that instance draws the slot it fills. The render check (lint.ts) and
 * the inspector's slot list (actions.ts) both read it, so they agree.
 */
export const drawnSlots = (els: DocElement[], docOf: DocOf, depth = 0): Set<string> => {
  const out = new Set<string>();
  for (const e of els) {
    if (e.hidden) continue;
    if (e.type !== 'instance') {
      for (const x of slotsIn([e])) out.add(x.name);
      continue;
    }
    const doc = docOf(e.ref);
    if (!doc || depth >= 8) continue;
    const inner = drawnSlots(doc.elements.map((c) => withOverride(c, e.overrides?.[c.id])), docOf, depth + 1);
    for (const [k, v] of Object.entries(e.args ?? {})) if (v && typeof v === 'object' && '$param' in v && inner.has(k)) out.add((v as { $param: string }).$param);
  }
  return out;
};
