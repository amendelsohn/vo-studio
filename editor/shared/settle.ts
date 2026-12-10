import { elementDef } from '../../src/plugin/registry';
import { DEFAULT_ENTER, DEFAULT_PULSE, DEFAULT_STEP, instanceCue, mergeProps, type CueClock } from '../../src/doc/render/state';
import { REVEAL_FRAMES, revealCues } from '../../src/doc/reveal';
import { resolveArg, withSlot } from '../../src/doc/render/slots';
import type { AnyElement, CameraShot, CueRef, DocElement, Library, SceneDoc } from '../../src/doc/types';
import { NEVER, findLibraryDoc, withOverride } from '../../src/doc/types';

/**
 * Where a cue's changes have settled: the frame Stage parks on, and the storyboard's still for the cue. Shared by the
 * editor (store.ts) and the storyboard (server/storyboard.ts), so a still shows what parking on its cue shows.
 */

/** What `settleFrame` reads of a scene or library doc (the editor's canvas target has it all). */
export interface SettleTarget {
  elements: DocElement[];
  cueOrder: string[];
  cueFrame: (c: CueRef) => number;
  duration: number;
  /** Camera shots (scenes only): their pushes count when parking. */
  camera: CameraShot[];
  library: Library;
  /** The slot fills at the top: a library doc open on its own is drawn with its defaults; a scene has none. */
  args?: Record<string, unknown>;
}

/** A scene as Stage clocks it: its cues in frame order, each at its frame, and its length. */
export const sceneTarget = (sc: SceneDoc, library: Library): SettleTarget => ({
  elements: sc.elements,
  cueOrder: Object.entries(sc.timing.frames)
    .sort((a, b) => a[1] - b[1])
    .map(([k]) => k),
  cueFrame: (c) => (c === null ? 0 : (sc.timing.frames[c] ?? NEVER)),
  duration: Math.max(1, sc.timing.end),
  camera: sc.camera,
  library,
});

/**
 * Where to park the playhead to see a cue's state: where everything that starts
 * at the cue (moves, entrances, exits, camera pushes, and a layout's own beats
 * staggered after its entrance) has finished, before the next cue. On the cue
 * itself when nothing moves there. Start (`null`) settles the same way, so parking
 * on it shows a title that fades in, not the empty frame before it.
 */
export const settleFrame = (t: SettleTarget, cue: string | null): number => {
  const at = t.cueFrame(cue);
  if (at >= NEVER) return 0;
  // A cue on the scene's first frame leaves Start only that frame: on any later one, that cue is the one showing.
  const next = Math.min(...t.cueOrder.map((c) => t.cueFrame(c)).filter((f) => f > at || (cue === null && f === at)), t.duration);
  let end = at;
  const settle = (start: number, dur: number) => {
    if (start >= at && start < next) end = Math.max(end, start + dur);
  };
  // Each element as the renderer draws it: its slot filled from the args in scope, the moves' content over that. `from`:
  // drawn so from a move's frame on, what ends by then doesn't play (the move shows it whole, or after it ended); what
  // is still running then plays out, a fade the move's words come in partway through.
  const visit = (els: DocElement[], clock: CueClock, depth: number, args: Record<string, unknown>, from = -Infinity) => {
    const span = (start: number, dur: number) => {
      if (start + dur > from) settle(start, dur);
    };
    for (const raw of els) {
      const e = withSlot(raw, args);
      if (e.enter) span(clock(e.enter.cue) + (e.enter.delay ?? 0), e.enter.dur ?? DEFAULT_ENTER);
      if (e.exit) span(clock(e.exit.cue) + (e.exit.delay ?? 0), e.exit.dur ?? DEFAULT_ENTER);
      for (const st of e.steps ?? []) span(clock(st.cue) + (st.delay ?? 0), st.dur ?? DEFAULT_STEP);
      for (const pu of e.pulses ?? []) span(clock(pu.cue) + (pu.delay ?? 0), pu.dur ?? DEFAULT_PULSE);
      // Parts that land on their own cues (a table's rows, the words after a reveal mark) take about 20 frames to
      // settle, as the element has them and as a move sets them. A plugin's element says its own (`ElementDef.spans`).
      const landsAt = (c: CueRef | undefined) => (c === undefined ? (e.enter ? clock(e.enter.cue) + (e.enter.delay ?? 0) : clock(null)) : clock(c));
      const own = elementDef(e.type)?.spans;
      const parts = (x: DocElement) => {
        if (own) return own(x as AnyElement, clock).forEach(([start, dur]) => span(start, dur));
        // A table's row with no cue, on a table with no entrance, is there from the start: it doesn't land.
        if (x.type === 'table') x.rows.forEach((r) => (r.cue !== undefined || e.enter) && span(landsAt(r.cue), 20));
        if (x.type === 'text' || x.type === 'pill') revealCues(x.text).forEach((c) => span((clock.mark ?? clock)(c), REVEAL_FRAMES));
      };
      parts(e);
      // A move's content over the base. One that plays its moves itself (`applyProps`) reads them off the element.
      if (!elementDef(e.type)?.applyProps) for (const st of e.steps ?? []) if (st.props) parts({ ...e, ...st.props } as DocElement);
      // Inside an instance, its doc's parts as this use draws them: its overrides on them, and its fills (the doc's
      // defaults where it has none) in their slots, so a reveal mark in the words it fills a slot with counts. As it
      // draws from the start, and from each move that sets its args or overrides on: the renderer lays a move's props
      // over the base, a later move's over an earlier one's. What such a move draws counts from its frame, so one that
      // never plays (its cue on the shelf) counts for nothing.
      if (e.type === 'instance' && depth < 8) {
        const doc = findLibraryDoc(t.library, e.ref);
        if (!doc) continue;
        const cue = instanceCue(e, doc.cues, e.enter ? clock(e.enter.cue) + (e.enter.delay ?? 0) : clock(null), clock);
        const set: Record<string, unknown> = {};
        const looks = [{ u: e, from }];
        const when = (st: { cue: CueRef; delay?: number }) => clock(st.cue) + (st.delay ?? 0);
        for (const st of [...(e.steps ?? [])].sort((a, b) => when(a) - when(b)))
          if (st.props && ('args' in st.props || 'overrides' in st.props)) looks.push({ u: { ...e, ...mergeProps(set, st.props) } as typeof e, from: Math.max(from, when(st)) });
        for (const { u, from: shown } of looks) {
          const inner: Record<string, unknown> = {};
          for (const p of doc.params) if (p.default !== undefined) inner[p.name] = p.default;
          for (const [k, v] of Object.entries(u.args ?? {})) {
            const r = resolveArg(v, args);
            if (r !== undefined) inner[k] = r;
          }
          const kids = u.overrides ? doc.elements.map((c) => withOverride(c, u.overrides?.[c.id])) : doc.elements;
          visit(kids, cue, depth + 1, inner, shown);
        }
      }
    }
  };
  visit(t.elements, t.cueFrame, 0, t.args ?? {});
  for (const c of t.camera) settle(t.cueFrame(c.cue), c.dur ?? 30);
  return Math.max(0, Math.min(end, next - 1, t.duration - 1));
};
