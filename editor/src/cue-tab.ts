import type { CameraShot, DocElement } from '../../src/doc/types';
import type { ScriptBlock } from '../shared/script-md';
import { segments } from './vo-ops';

/**
 * What Stage's Cue tab says about one cue: the word it lands on, where it sits in the scene's cue order, and what the
 * staging does there. Pure, so the tab only lays it out.
 */

/** The word a cue lands on in the scene's VO, as written (the first marker of the name times it), or null off the VO. */
export const cueWord = (blocks: ScriptBlock[], cue: string): string | null => {
  let on = false;
  // Through the paragraphs: a marker at one's end lands on the next one's first word.
  for (const b of blocks) {
    if (b.kind !== 'vo') continue;
    for (const x of segments(b.text)) {
      if (x.kind === 'cue' && x.id === cue) on = true;
      else if (on && x.kind === 'word') return x.text;
    }
  }
  return null;
};

/** "3 of 17", or null when the cue isn't in the order (the start, parked nowhere). */
export const cuePlace = (order: string[], cue: string | null): { n: number; of: number } | null => {
  const i = cue === null ? -1 : order.indexOf(cue);
  return i < 0 ? null : { n: i + 1, of: order.length };
};

export type CueEvent =
  | { kind: 'enters' | 'leaves'; id: string; preset: string; dur?: number; delay?: number }
  | { kind: 'moves'; id: string; keys: string[]; dur?: number; delay?: number }
  | { kind: 'pulse'; id: string; pulse: string }
  | { kind: 'camera'; id: string; zoom: number };

/**
 * What the scene's top-level elements and camera do at `cue`, in layer order (top first, as Layers lists them): an
 * element coming on or going, a move recorded there, a pulse, a camera shot. `null` is the scene's start.
 */
export const atCue = (elements: DocElement[], camera: CameraShot[], cue: string | null): CueEvent[] => {
  const out: CueEvent[] = [];
  for (const e of [...elements].reverse()) {
    if (e.enter && (e.enter.cue ?? null) === cue) out.push({ kind: 'enters', id: e.id, preset: e.enter.preset, dur: e.enter.dur, delay: e.enter.delay });
    if (cue !== null)
      for (const st of e.steps ?? []) if (st.cue === cue) out.push({ kind: 'moves', id: e.id, keys: Object.keys(st.set), dur: st.dur, delay: st.delay });
    if (cue !== null) for (const p of e.pulses ?? []) if (p.cue === cue) out.push({ kind: 'pulse', id: e.id, pulse: p.kind });
    if (e.exit && (e.exit.cue ?? null) === cue) out.push({ kind: 'leaves', id: e.id, preset: e.exit.preset, dur: e.exit.dur, delay: e.exit.delay });
  }
  for (const sh of camera) if ((sh.cue ?? null) === cue) out.push({ kind: 'camera', id: sh.id, zoom: sh.zoom });
  return out;
};

/** The line under an event's name: "fade · 18 frames", "x, y · 12 frames · +4f". */
export const eventDetail = (ev: CueEvent): string => {
  const timing = (dur?: number, delay?: number) => [dur !== undefined ? `${dur} frames` : '', delay ? `${delay > 0 ? '+' : ''}${delay}f` : ''].filter(Boolean);
  if (ev.kind === 'enters' || ev.kind === 'leaves') return [ev.preset, ...timing(ev.dur, ev.delay)].join(' · ');
  if (ev.kind === 'moves') return [ev.keys.join(', ') || 'no change', ...timing(ev.dur, ev.delay)].join(' · ');
  if (ev.kind === 'pulse') return ev.pulse;
  if (ev.kind === 'camera') return `zoom ${ev.zoom}`;
  return '';
};

/** The verb after an event's name. */
export const EVENT_VERB: Record<CueEvent['kind'], string> = { enters: 'comes on', leaves: 'goes', moves: 'moves', pulse: 'pulses', camera: 'shot' };
