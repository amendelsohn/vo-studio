import { elementDef } from '../../../src/plugin/registry';
import type { LineShape } from '../actions';

/**
 * What a press on the stage that is let go without a drag picks, if anything. A press that kept the selection (`held`)
 * so a drag moves it together, inside a group's box over something else (`other`) or on one of several selected, was a
 * click on the element under it: that one alone. Shift adds and takes away instead, so it keeps the rest.
 */
export const pickOnRelease = (held: string[], hit: string | null, other: string | null, shift: boolean): string | null =>
  other ?? (!shift && hit !== null && held.length > 1 && held.includes(hit) ? hit : null);

/** A box the renderer drew for an element (`a`, or `a/b` inside instance `a`), on the overlay. */
export interface HitRect {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Drawn faintly: not on screen at the playhead (ghosts on). */
  ghost: boolean;
  /** The centre of the element's own box, where that isn't the middle of what it draws (a plugin's fan of cards, a bent line). */
  c?: { x: number; y: number };
  /** A line's or arrow's stroke and heads, as drawn: a press picks it only on or near them. */
  ink?: Ink;
  /**
   * What an element drawn at its own size draws (a pill, a component's parts), turned with it: its
   * middle, its half-sizes and its turn on the overlay. Its handles go round this, not its box.
   */
  own?: { c: Pt; hw: number; hh: number; deg: number };
}

type Pt = { x: number; y: number };
/** A line or arrow on the overlay: its path, the stroke's reach round it, and its heads. */
export type Ink = { path: Pt[]; r: number; heads: Pt[][] };
/** A line or arrow as the stage shows it: what it draws about its box's centre (lineShape), its turn and its scale. */
export type LineOnStage = { shape: LineShape; deg: number; f: number };
/**
 * An element drawn at its own size as the stage shows it: what it draws about its box's centre before its turn and
 * scale (ownDrawn in actions.ts), and the turn and scale the overlay shows it at.
 */
export type OwnOnStage = { box: { x0: number; y0: number; x1: number; y1: number }; deg: number; f: number };

/** How near a line's stroke or head a press picks it, in overlay pixels: a thin one is hard to hit dead on. */
const SLOP = 6;

/** How far (x, y) is from the segment a..b. */
const fromSegment = (a: Pt, b: Pt, x: number, y: number) => {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const u = dx || dy ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy))) : 0;
  return Math.hypot(x - a.x - u * dx, y - a.y - u * dy);
};

/** Whether (x, y) is on a line's stroke or a head, or within SLOP of one. */
const onInk = (ink: Ink, x: number, y: number) => {
  if (ink.path.some((p, i) => i > 0 && fromSegment(ink.path[i - 1], p, x, y) <= ink.r + SLOP)) return true;
  return ink.heads.some((h) => {
    const side = h.map((p, i) => {
      const q = h[(i + 1) % h.length];
      return (q.x - p.x) * (y - p.y) - (q.y - p.y) * (x - p.x);
    });
    const inside = side.some((s) => s !== 0) && (side.every((s) => s >= 0) || side.every((s) => s <= 0));
    return inside || h.some((p, i) => fromSegment(p, h[(i + 1) % h.length], x, y) <= SLOP);
  });
};

export type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw' | 'rot';

/** Where a resize handle sits on an upright box. */
export const handlePos = (h: Handle, r: { x: number; y: number; w: number; h: number }) => ({
  x: h.includes('w') ? r.x : h.includes('e') ? r.x + r.w : r.x + r.w / 2,
  y: h.includes('n') ? r.y : h.includes('s') ? r.y + r.h : r.y + r.h / 2,
});

/**
 * Where a resize or rotate handle sits on the overlay, for an element drawn in `r` whose own box is `own` (its
 * half-sizes on the overlay, and its turn in degrees). On the outline, unless the element is turned or the outline isn't
 * its box (a fan of cards, which a drag doesn't resize: it resizes the box, which the fan neither fills nor follows). Then
 * on its own box, turned with it, about the box's centre, so the handle dragged is the edge that moves. One drawn at its
 * own size (`r.own`) has them round what it draws, turned with it.
 */
export const handleSpot = (h: Handle, r: HitRect, own: { hw: number; hh: number; deg: number } | null): Pt => {
  if (r.own) return handleSpot(h, { ...r, c: r.own.c, own: undefined }, r.own);
  if (!own || (own.deg % 360 === 0 && !r.c)) return h === 'rot' ? { x: r.x + r.w / 2, y: r.y - 26 } : handlePos(h, r);
  const lx = h.includes('w') ? -own.hw : h.includes('e') ? own.hw : 0;
  const ly = h === 'rot' ? -own.hh - 26 : h.includes('n') ? -own.hh : h.includes('s') ? own.hh : 0;
  const a = (own.deg * Math.PI) / 180;
  const c = r.c ?? { x: r.x + r.w / 2, y: r.y + r.h / 2 };
  return { x: c.x + lx * Math.cos(a) - ly * Math.sin(a), y: c.y + lx * Math.sin(a) + ly * Math.cos(a) };
};

type ClientBox = { left: number; top: number; right: number; bottom: number; width: number; height: number };
/** What drawnRect reads of an element's wrapper (`[data-el]`). */
export interface Wrapper {
  dataset: { type?: string; ghost?: string };
  getBoundingClientRect(): ClientBox;
  firstElementChild: { getBoundingClientRect(): ClientBox } | null;
  querySelectorAll(selector: '*'): ArrayLike<{ getBoundingClientRect(): ClientBox }>;
}

/**
 * The overlay box for an element, from its wrapper `n` and the stage's corner `o`: round what it draws, as the edge
 * check measures it (drawnBox in actions.ts). A counter (`natural`) is drawn at its own size, which
 * can be wider than its box: the box and the drawing. A pill or a component (`own`) is what it draws
 * alone, turned with it about its box's centre, which `own` keeps for its handles. A fan of cards spills past its box,
 * or sits well inside it: the cards and their badges alone, and the box's centre, which its handles go round. A line or
 * arrow (`line`) is its stroke and heads, about its box's centre (the wrapper's, turned or not): its box is as tall as
 * the bend needs, and turned, its corners reach well past what is drawn.
 */
export const drawnRect = (n: Wrapper, o: { left: number; top: number }, natural: boolean, line?: LineOnStage | null, own?: OwnOnStage | null): HitRect => {
  const r = n.getBoundingClientRect();
  if (own) {
    const c = { x: (r.left + r.right) / 2 - o.left, y: (r.top + r.bottom) / 2 - o.top };
    const [cos, sin] = [Math.cos((own.deg * Math.PI) / 180), Math.sin((own.deg * Math.PI) / 180)];
    const on = (px: number, py: number) => ({ x: c.x + (px * cos - py * sin) * own.f, y: c.y + (px * sin + py * cos) * own.f });
    const { x0, y0, x1, y1 } = own.box;
    const pts = [on(x0, y0), on(x1, y0), on(x0, y1), on(x1, y1)];
    const [ax, ay] = [Math.min(...pts.map((p) => p.x)), Math.min(...pts.map((p) => p.y))];
    const [bx, by] = [Math.max(...pts.map((p) => p.x)), Math.max(...pts.map((p) => p.y))];
    const mid = on((x0 + x1) / 2, (y0 + y1) / 2);
    return { x: ax, y: ay, w: bx - ax, h: by - ay, ghost: n.dataset.ghost === '1', c, own: { c: mid, hw: ((x1 - x0) * own.f) / 2, hh: ((y1 - y0) * own.f) / 2, deg: own.deg } };
  }
  if (line) {
    const c = { x: (r.left + r.right) / 2 - o.left, y: (r.top + r.bottom) / 2 - o.top };
    const [cos, sin] = [Math.cos((line.deg * Math.PI) / 180), Math.sin((line.deg * Math.PI) / 180)];
    const on = ([px, py]: [number, number]) => ({ x: c.x + (px * cos - py * sin) * line.f, y: c.y + (px * sin + py * cos) * line.f });
    const ink: Ink = { path: line.shape.path.map(on), r: line.shape.r * line.f, heads: line.shape.heads.map((h) => h.map(on)) };
    const pts = [...ink.path.flatMap((p) => [{ x: p.x - ink.r, y: p.y - ink.r }, { x: p.x + ink.r, y: p.y + ink.r }]), ...ink.heads.flat()];
    const [x0, y0] = [Math.min(...pts.map((p) => p.x)), Math.min(...pts.map((p) => p.y))];
    const [x1, y1] = [Math.max(...pts.map((p) => p.x)), Math.max(...pts.map((p) => p.y))];
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0, ghost: n.dataset.ghost === '1', c, ink };
  }
  // One that draws past its box (`ElementDef.bounds`: a fan of pictures, say) is hit where its parts are drawn.
  const fan = elementDef(n.dataset.type ?? '')?.bounds ? Array.from(n.querySelectorAll('*'), (c) => c.getBoundingClientRect()).filter((b) => b.width > 0 || b.height > 0) : [];
  const child = natural ? n.firstElementChild?.getBoundingClientRect() : undefined;
  const drawn = fan.length ? fan : child ? [r, child] : [r];
  const x0 = Math.min(...drawn.map((b) => b.left));
  const y0 = Math.min(...drawn.map((b) => b.top));
  const x1 = Math.max(...drawn.map((b) => b.right));
  const y1 = Math.max(...drawn.map((b) => b.bottom));
  const out: HitRect = { x: x0 - o.left, y: y0 - o.top, w: x1 - x0, h: y1 - y0, ghost: n.dataset.ghost === '1' };
  if (fan.length) out.c = { x: (r.left + r.right) / 2 - o.left, y: (r.top + r.bottom) / 2 - o.top };
  return out;
};

/**
 * What a press at (x, y) hits: the topmost drawn element, `order` being paint order, a line only on or within SLOP of
 * its stroke or a head. A part of an instance is hit only
 * where `deepHit` reaches it (the instance double-clicked into, or true for any, as Alt); elsewhere the instance is,
 * but only where one of its parts is drawn, since a full-frame layout's box covers everything. A ghost is hit only
 * when nothing on screen is. A ghosted part out of reach picks its instance (or the part within reach that holds it):
 * a component whose parts all come on later draws nothing else to click, and ghosts are there to see and pick what is
 * off screen.
 */
export const hitTest = (
  order: string[],
  rects: Record<string, HitRect>,
  elements: { id: string; type: string; locked?: boolean }[],
  x: number,
  y: number,
  deepHit: string | boolean | null,
): string | null => {
  // A line's outline is mostly empty.
  const inside = (r: HitRect) => (r.ink ? onInk(r.ink, x, y) : x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h);
  let ghostHit: string | null = null;
  for (let i = order.length - 1; i >= 0; i--) {
    const id = order[i];
    const r = rects[id];
    if (!r || !inside(r)) continue;
    const top = elements.find((e) => e.id === id.split('/')[0]);
    if (top?.locked) continue;
    const reach = !id.includes('/') || deepHit === true || (typeof deepHit === 'string' && id.startsWith(`${deepHit}/`));
    if (!reach || id.split('/').length > 2) {
      if (r.ghost && top) ghostHit ??= reach ? id.split('/').slice(0, 2).join('/') : top.id;
      continue;
    }
    if (!id.includes('/') && top?.type === 'instance' && !order.some((c) => c.startsWith(`${id}/`) && rects[c] && inside(rects[c]) && !rects[c].ghost)) continue;
    if (r.ghost) {
      ghostHit ??= id;
      continue;
    }
    return id;
  }
  return ghostHit;
};

/**
 * How near where a drag began it lands back there, as a share of the snap reach `th` (8 screen px): under 3 screen px.
 * A hand brings a drag back that near; the whole reach would also take a nudge of a few pixels back to the start.
 */
const HOME = 3 / 8;

/** Whether a drag by (dx, dy), `th` the snap reach, is near enough where it began to land back there. */
export const nearStart = (dx: number, dy: number, th: number) => Math.hypot(dx, dy) < th * HOME;

/**
 * Where a drag by (dx, dy) of an element whose centre starts at `at`, `hw` and `hh` its half-sizes, lands: its centre
 * or an edge on the nearest of the lines across (`xs`) and down (`ys`) within `th`, each way on its own. Within HOME of
 * where it started, the start is a line too, the strongest: it wins a tie, so a drag let go back where it began, or
 * near there and no nearer any other line, lands exactly there (no undo step), though a line is in reach of where it
 * stood. Past that it snaps as any drag does, and with nothing in reach goes where the pointer does. `g` is each way's
 * line snapped to, for its guide; the start has none.
 */
export const snapDrag = (
  at: Pt & { hw: number; hh: number },
  dx: number,
  dy: number,
  xs: number[],
  ys: number[],
  th: number,
): { dx: number; dy: number; g: { x?: number; y?: number } } => {
  const axis = (from: number, d: number, lines: number[], half: number) => {
    const home = Math.abs(d) < th * HOME;
    let best = home ? Math.abs(d) : th;
    let out: { d: number; line?: number } = { d: home ? 0 : d };
    for (const c of lines)
      for (const off of [0, -half, half])
        if (Math.abs(from + d + off - c) < best) {
          best = Math.abs(from + d + off - c);
          out = { d: c - off - from, line: c };
        }
    return out;
  };
  const x = axis(at.x, dx, xs, at.hw);
  const y = axis(at.y, dy, ys, at.hh);
  return { dx: x.d, dy: y.d, g: { ...(x.line !== undefined ? { x: x.line } : {}), ...(y.line !== undefined ? { y: y.line } : {}) } };
};

/** A line's or arrow's box: its centre, its length before its scale, its scale and its turn in degrees. */
type LineBox = { x: number; y: number; w: number; scale: number; rotation: number };

/** A line's two ends, [tail, head], from its box. */
export const lineEndsOf = (tf: LineBox): [Pt, Pt] => {
  const a = (tf.rotation * Math.PI) / 180;
  const half = (tf.w * tf.scale) / 2;
  return [
    { x: tf.x - half * Math.cos(a), y: tf.y - half * Math.sin(a) },
    { x: tf.x + half * Math.cos(a), y: tf.y + half * Math.sin(a) },
  ];
};

/**
 * A line's box once end `end` (0 the tail, 1 the head) is dragged to `to`, the other end exactly where it was: the box
 * is laid from that end along the line, unrounded, as From and To set it. A box rounded to whole pixels and tenths of a
 * degree put the other end up to half a pixel off, a little more each drag. Shift keeps the angle to 15° steps, at the
 * length the pointer gives; it is never shorter than 8. Let go where it began, the box is the one it had: rebuilt from
 * its ends, it came back a float off (a turn of 30 as 29.999999999999996), an undo step that changed nothing.
 */
export const dragLineEnd = (tf: LineBox, end: 0 | 1, to: Pt, shift: boolean): Pick<LineBox, 'x' | 'y' | 'w' | 'rotation'> => {
  const own = { x: tf.x, y: tf.y, w: tf.w, rotation: tf.rotation };
  const ends = lineEndsOf(tf);
  if (!shift && to.x === ends[end].x && to.y === ends[end].y) return own;
  const fixed = ends[1 - end];
  // The tail is ends[0]: keep the arrow pointing from tail to head whichever end moves.
  let deg = (Math.atan2(end ? to.y - fixed.y : fixed.y - to.y, end ? to.x - fixed.x : fixed.x - to.x) * 180) / Math.PI;
  // The turn nearest the one it started at, so a move at a cue never spins the line the long way round.
  deg += 360 * Math.round((tf.rotation - deg) / 360);
  if (shift) deg = Math.round(deg / 15) * 15;
  const len = Math.max(8, Math.hypot(to.x - fixed.x, to.y - fixed.y));
  const a = (deg * Math.PI) / 180;
  const half = ((end ? 1 : -1) * len) / 2;
  // A turn of -0 would read as a change from 0.
  const out = { x: fixed.x + half * Math.cos(a), y: fixed.y + half * Math.sin(a), w: len / (tf.scale || 1), rotation: deg || 0 };
  // What only float noise keeps from being what it was (Shift on a turn already at a 15° step) is what it was.
  for (const k of ['x', 'y', 'w', 'rotation'] as const) if (Math.abs(out[k] - own[k]) < 1e-9) out[k] = own[k];
  return out;
};
