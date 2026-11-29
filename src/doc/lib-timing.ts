import type { CueRef } from './types';
import { NEVER } from './types';
import type { CueClock } from './render/state';

/**
 * A library doc played on its own, in the editor's Layouts and Components preview, the Stage palette's tiles and the
 * `Lib-<id>` specimens: its internal cues land a second apart after a short lead, and it holds a second after the last.
 */
export const LIB_LEAD = 15;
export const LIB_GAP = 30;

/**
 * The frame each of the doc's cues lands on; the start (null) and a cue it doesn't have at 0. An instance inside reads it
 * raw, with NEVER for a cue it doesn't have, so such a name counts from that instance's entrance, as in a scene.
 */
export const libCueFrame = (doc: { cues: string[] }): CueClock => {
  const at = (c: CueRef, none: number) => {
    if (c === null) return 0;
    const i = doc.cues.indexOf(c);
    return i < 0 ? none : LIB_LEAD + (i + 1) * LIB_GAP;
  };
  return Object.assign((c: CueRef) => at(c, 0), { raw: (c: CueRef) => at(c, NEVER) });
};

export const libDuration = (doc: { cues: string[] }) => LIB_LEAD + (doc.cues.length + 2) * LIB_GAP;
