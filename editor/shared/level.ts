/*
 * How loud a recording is as it came from the microphone, before the VO chain levels it: Voiceover's input meter and
 * the take list read it the same way. Full scale is 1. The chain can bring a quiet take up and a loud one down, but a
 * sample that hit full scale was cut off in the converter, and nothing after it puts the top of the wave back.
 */

/** A sample this loud (-0.01 dBFS) is at full scale: the converter clipped it. */
export const CLIP = 0.999;
/*
 * A clip under full scale: the interface clipped, and a system input volume under 100% turned it down after, so the
 * top of the wave is cut flat well under 1. A flat top is FLAT samples or more (0.17 ms at 48 kHz) within FLAT_SPREAD
 * of each other at the loudest the recording gets, with the wave EDGE_DROP under it EDGE samples past each end: it
 * was cut off while it was still rising. A voice's own crest is round. A low one can hold one 16-bit value for longer
 * than FLAT in a quiet room, but it falls away from its top slowly.
 */
export const FLAT = 8;
/** A clip resampled on its way to the page (a 48 kHz microphone recorded at 44.1) ripples by about this much. */
const FLAT_SPREAD = 3e-4;
const EDGE = 8;
const EDGE_DROP = 0.01;
/** A flat top under -20 dB isn't taken for a clip: no input volume turns a microphone down that far. */
const FLAT_FLOOR = 0.1;
/** Peaks over this leave under 3 dB before a louder word clips. */
export const HOT_DB = -3;
/** Peaks under this: levelling the take to the chain's loudness lifts the room's hiss with the voice. */
export const LOW_DB = -18;
/** Clipped samples this close (50 ms of 48 kHz stereo) are one clip. */
export const CLIP_GAP = 4800;

/** A level in dB under full scale. Digital silence reads -120. */
export const dbfs = (x: number) => (x > 1e-6 ? 20 * Math.log10(x) : -120);

/** A recording's loudest sample, and how many times it clipped. */
export type Level = { peak: number; clips: number };

/** The loudest sample of `x`. */
export const peakOf = (x: ArrayLike<number>) => {
  let peak = 0;
  for (let i = 0; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]));
  return peak;
};

/** Which samples of `x` (`channels` interleaved, `peak` its loudest) were clipped: at full scale, or on a flat top. */
export const clipMarks = (x: ArrayLike<number>, peak: number, channels: number) => {
  const n = x.length;
  const marks = new Uint8Array(n);
  const a = (i: number) => Math.abs(x[i]);
  for (let i = 0; i < n; i++) if (a(i) >= CLIP) marks[i] = 1;
  if (peak < FLAT_FLOOR) return marks;
  const top = peak * 0.99;
  const spread = peak * FLAT_SPREAD;
  for (let c = 0; c < channels; c++) {
    let i = c;
    while (i < n) {
      if (a(i) < top) {
        i += channels;
        continue;
      }
      // The longest run from here that stays at the top and flat: i up to j, j not in it.
      let lo = a(i);
      let hi = lo;
      let j = i + channels;
      for (; j < n && a(j) >= top && Math.max(hi, a(j)) - Math.min(lo, a(j)) <= spread; j += channels) {
        lo = Math.min(lo, a(j));
        hi = Math.max(hi, a(j));
      }
      if ((j - i) / channels < FLAT) {
        i += channels;
        continue;
      }
      const before = i - EDGE * channels;
      const after = j - channels + EDGE * channels;
      const under = lo * (1 - EDGE_DROP);
      if (before >= 0 && after < n && a(before) < under && a(after) < under) for (let k = i; k < j; k += channels) marks[k] = 1;
      i = j;
    }
  }
  return marks;
};

/** The level of a recording's samples, `channels` of them interleaved. */
export const levelOf = (x: ArrayLike<number>, channels = 1): Level => {
  const peak = peakOf(x);
  const marks = clipMarks(x, peak, channels);
  let clips = 0;
  let last = -Infinity;
  for (let i = 0; i < marks.length; i++)
    if (marks[i]) {
      if (i - last > CLIP_GAP) clips++;
      last = i;
    }
  return { peak, clips };
};
