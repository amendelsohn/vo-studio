/*
 * Whether a take can be a reading of its scene: one that can't (an R pressed twice, a muted microphone) is kept, but
 * doesn't go into use by itself, and the take list and the timing say why.
 */

/** Seconds a word takes read fast, at 300 words a minute: a take shorter than this per word can't hold them all. */
export const FAST_WORD = 0.2;
/** A take shorter than this holds no reading, however few the words. */
export const MIN_TAKE = 1;
/** The loudest sample (full scale is 1) at or under which a take is silent: -40 dBFS, under any speech, over a quiet room. */
export const SILENT_PEAK = 0.01;

/** The loudest sample in any channel. */
export const loudest = (channels: ArrayLike<number>[]) => {
  let m = 0;
  for (const ch of channels)
    for (let i = 0; i < ch.length; i++) {
      const v = Math.abs(ch[i]);
      if (v > m) m = v;
    }
  return m;
};

/**
 * Why a take `duration` seconds long can't be a reading of `words` words, or null: it is silent (its loudest sample is
 * `peak`, when that is known), or too short. `why` follows "the take" or "it": "is silent (…)".
 */
export const takeTrouble = (duration: number, words: number, peak?: number): { chip: string; why: string } | null => {
  if (peak !== undefined && peak <= SILENT_PEAK) return { chip: 'silent', why: 'is silent (nothing in it is louder than a quiet room)' };
  const need = Math.max(MIN_TAKE, words * FAST_WORD);
  if (duration < need)
    return { chip: 'too short', why: `is ${duration.toFixed(1)}s long, too short to read ${words} word${words === 1 ? '' : 's'} (${need.toFixed(1)}s read fast)` };
  return null;
};
