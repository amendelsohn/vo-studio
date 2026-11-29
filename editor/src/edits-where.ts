/*
 * Where an edit to one element lands, said one way for every surface that says it: the element editor's chip and its
 * tooltip, the Timing hint, the Pulse and Frame it buttons, and the transport's title. The rule is editsBase's (an
 * element that isn't on before the cue's stretch ends takes the edit into how it comes on); this only words it.
 */
import { NEVER, type DocElement } from '../../src/doc/types';
import { cueShowing, editsBase, enterFrame, playFrame, windowEnd, type Clock } from './doc-ops';

export type EditsWhere = {
  /** override: a part inside an instance. base: base mode. start: before the first cue. cue: a move at `cue`.
   * entrance: the base, which is how it looks as it comes on at `entrance`. */
  kind: 'override' | 'base' | 'start' | 'cue' | 'entrance';
  /** The element editor's state line, in words: the cue it names (`at`) follows it as a cue pill. */
  chip: string;
  /** The chip's tooltip, the whole story. */
  title: string;
  /** The line under the chip: why, and what to do instead. It doesn't repeat the chip. Empty: nothing to add. The
   * disabled Pulse and Frame it point at it (aria-describedby) when it says why they are off. */
  hint: string;
  /** The cue edits record at (kind 'cue'), or that it comes on at (kind 'entrance'; null: on from the start). */
  at: string | null;
  /** Whether it is on screen at the active cue (true with none): a pulse or a camera shot there has something to show. */
  onAtCue: boolean;
};

/** The cue its entrance plays in, by name: null when it is on from the start. */
const entranceCue = (el: DocElement, t: Clock): string | null => {
  if (!el.enter || el.enter.cue === null) return null;
  return cueShowing(t, el.enter) ?? el.enter.cue;
};

/** Whether `el` is drawn at some point in `cue`'s stretch: it has come on before the stretch ends, and not left by its start. */
export const onAtCue = (el: DocElement, cue: string | null, t: Clock): boolean => {
  if (cue === null) return true;
  const exit = el.exit && t.cueFrame(el.exit.cue) < NEVER ? playFrame(el.exit, t.cueFrame) : Infinity;
  return enterFrame(el, t.cueFrame) < windowEnd(t, cue) && exit > t.cueFrame(cue);
};

/**
 * Where `el`'s edits go. `cue` is the active cue (activeCue: null in base mode or at the start), `parked` the cue parked
 * on, `child` whether it is a part inside an instance.
 */
export const editsWhere = (el: DocElement, o: { cue: string | null; parked: string | null; baseEdit: boolean; child?: boolean; t: Clock }): EditsWhere => {
  const { cue, parked, baseEdit, t } = o;
  const on = onAtCue(el, cue, t);
  if (o.child) {
    return { kind: 'override', chip: 'override in instance', title: 'A part of an instance: edits change this scene\'s override of it', hint: 'Edits change this scene\'s override.', at: null, onAtCue: on };
  }
  const enters = entranceCue(el, t);
  if (baseEdit) {
    return { kind: 'base', chip: 'base mode', title: 'Base mode (B): edits change the base state', hint: 'Edits change the base state. Press B, then park on a cue to record a move.', at: null, onAtCue: true };
  }
  if (cue === null) {
    const later = enters ? `, which is how it looks as it comes on at @${enters}` : '';
    return { kind: 'start', chip: 'at Start', title: `Before the first cue: edits change the base state${later}`, hint: 'Park on a cue to record a move.', at: null, onAtCue: true };
  }
  if (!editsBase(el, cue, t)) {
    const where = parked === cue ? `Parked on @${cue}` : `The playhead is past @${cue}`;
    // On at the cue, the chip says it all. Gone by then (it left before the cue), the line says why Pulse and Frame it are off.
    const hint = on ? '' : `Not on screen at @${cue}: it has left by then.`;
    return { kind: 'cue', chip: 'editing', title: `${where}: edits record a move at @${cue}`, hint, at: cue, onAtCue: on };
  }
  // A cue at or before the element comes on: an edit is its base, the look it comes on with.
  const from = enterFrame(el, t.cueFrame);
  const next = t.cueOrder.filter((c) => t.cueFrame(c) > from).sort((a, b) => t.cueFrame(a) - t.cueFrame(b))[0];
  const record = next ? `Park on @${next} or later to record a move.` : '';
  if (enters === null) {
    // On from the start, and the cue is at the first frame.
    return { kind: 'entrance', chip: 'edits its base', title: `It is on from the start, and @${cue} is at the first frame: edits change the base state`, hint: record, at: null, onAtCue: on };
  }
  const title =
    enters === cue
      ? `It comes on at @${cue}: edits change how it looks as it comes on, not a move`
      : `It comes on at @${enters}, after @${cue}: edits change how it looks as it comes on, not a move at @${cue}`;
  const hint = [enters === cue ? `It comes on at @${cue}.` : `Not on yet at @${cue}.`, record].filter(Boolean).join(' ');
  return { kind: 'entrance', chip: 'edits its entrance', title, hint, at: enters, onAtCue: on };
};

/** Why a pulse or a camera shot at `cue` is off for `el`: undefined when it is on there. */
export const notOnAtCue = (el: DocElement, cue: string | null, t: Clock): string | undefined => {
  if (cue === null || onAtCue(el, cue, t)) return undefined;
  const enters = entranceCue(el, t);
  return enterFrame(el, t.cueFrame) >= windowEnd(t, cue) ? `Not on screen at @${cue}: it comes on at @${enters ?? '?'}. Park on a cue it is on at` : `Not on screen at @${cue}: it has left by then. Park on a cue it is on at`;
};

/**
 * The element the stage draws as its entrance though it isn't on yet (RenderCtx.focus): the one selected, a whole
 * element (not a part inside an instance), whose edits change an entrance it isn't on for at the active cue. Without
 * it the stage shows that edit as an empty box until the playhead reaches its cue. undefined when there is none.
 */
export const entranceGhost = (
  selection: readonly string[],
  elements: readonly DocElement[],
  o: { cue: string | null; parked: string | null; baseEdit: boolean; t: Clock },
): string | undefined => {
  if (selection.length !== 1 || selection[0].includes('/')) return undefined;
  const el = elements.find((e) => e.id === selection[0]);
  if (!el || el.hidden) return undefined;
  const where = editsWhere(el, o);
  return where.kind === 'entrance' && !where.onAtCue ? el.id : undefined;
};
