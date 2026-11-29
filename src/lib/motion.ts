import { interpolate, spring } from 'remotion';

/**
 * Shared motion idioms: fades, springs and journeys. A coded clip or a plugin's element should reach here before
 * writing its own.
 */

export interface Pos {
  x: number;
  y: number;
}

/** Clamped 0→1 fade starting at `at`, over `dur` frames. */
export const appear = (frame: number, at: number, dur = 12): number =>
  interpolate(frame, [at, at + dur], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });

/** Clamped 1→0 fade starting at `at`, over `dur` frames. */
export const vanish = (frame: number, at: number, dur = 10): number =>
  interpolate(frame, [at, at + dur], [1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });

/**
 * A beat's life: fades in over `fade` frames from `from`, out over `fade` from `to`. The lower of the two, so a beat
 * whose fades overlap never reads brighter than either.
 */
export const phase = (frame: number, from: number, to: number, fade = 22): number =>
  Math.min(appear(frame, from, fade), vanish(frame, to, fade));

/** The spring every move eases on by default. A `config` passed to `springAt` is laid over this, key by key. */
export const SPRING = { damping: 15, mass: 0.85 } as const;

/**
 * Spring progress 0→1 for a move starting at `at` (0 before it starts). `config` overrides `SPRING` per key: pass
 * `{ damping: 12 }` and the mass stays 0.85. (It is laid over, not swapped in: a damping-only call must not fall back to
 * Remotion's mass of 1.)
 */
export const springAt = (
  frame: number,
  fps: number,
  at: number,
  durationInFrames = 26,
  config: { damping?: number; mass?: number } = {},
): number => (frame >= at ? spring({ frame: frame - at, fps, config: { ...SPRING, ...config }, durationInFrames }) : 0);

export interface Leg {
  at: number; // frame this leg starts
  to: Pos;
  duration?: number;
}

/**
 * A thing's journey across the stage: start position + successive legs
 * (a plugin's card going from one pile to the next, say). Each leg is spring-eased; later legs
 * take over from wherever the previous one landed. Returns the current
 * position plus the last leg's progress (for width/dim ramps).
 */
export const journey = (
  frame: number,
  fps: number,
  start: Pos,
  legs: Leg[],
): Pos & { leg: number; t: number } => {
  let x = start.x;
  let y = start.y;
  let lastLeg = -1;
  let lastT = 0;
  legs.forEach((leg, i) => {
    const t = springAt(frame, fps, leg.at, leg.duration ?? 26);
    if (t > 0) {
      lastLeg = i;
      lastT = t;
    }
    x += (leg.to.x - (i === 0 ? start.x : legs[i - 1].to.x)) * t;
    y += (leg.to.y - (i === 0 ? start.y : legs[i - 1].to.y)) * t;
  });
  return { x, y, leg: lastLeg, t: lastT };
};

/** Linear ramp between two values driven by a 0..1 progress. */
export const ramp = (t: number, from: number, to: number): number => from + (to - from) * t;
