import { alignVO, type AlignResult, type TranscriptWord } from './align';
import type { SceneTiming } from './types';
import { voTokens } from './vo';

/**
 * A scene's cue frames, from its VO.
 *
 * Three sources, best available wins:
 *   aligned     word timestamps from the forced aligner: a cue lands on its word's start
 *   recorded    a recording but no alignment yet: the word clock stretched to the take's length
 *   clock       no recording: words x frames per word at the video's wpm
 * The composition is the VO's length plus `tail` frames of hold. Per-cue
 * `offsets` (a deliberate lead or lag) are added after, so they survive a re-time.
 */
export interface TimingInput {
  vo: string;
  fps: number;
  wpm: number;
  tail?: number;
  lead?: number;
  offsets?: Record<string, number>;
  /** Seconds. */
  audioDuration?: number;
  transcript?: TranscriptWord[];
}

export interface TimingResult extends SceneTiming {
  /** Cue ids in VO order. */
  order: string[];
  matchRate?: number;
  problems: string[];
}

export const DEFAULT_TAIL = 30;
/** Share of script words the aligner must match before its timings are used. */
export const MIN_ALIGNED = 0.8;
/**
 * Most words in a row a take may have that the script doesn't: an "um", "you
 * know", a short ad-lib. Five is a line the scene no longer has, such as a
 * paragraph moved to the next scene after the take: the U1 scripts' shortest
 * paragraph is five words. The tolerance is for a transcript that hears
 * fillers; the forced aligner writes only script words, so in its files a run
 * is always script text cut since the take was aligned. For the same reason
 * aligning the take again can't see the run: the words stay in the audio.
 */
export const MAX_EXTRA = 4;

/** Why an alignment's timings aren't used (it matches too little of the script, or the take has a line the script doesn't), or null. */
export const alignmentProblem = (aligned: AlignResult | null): string | null => {
  if (!aligned || aligned.rate < MIN_ALIGNED) return `the take matches ${Math.round((aligned?.rate ?? 0) * 100)}% of the script, under ${MIN_ALIGNED * 100}%`;
  const x = aligned.extra;
  if (x.length > MAX_EXTRA)
    return `the take has ${x.length} words in a row the script doesn't ("${x.slice(0, 5).join(' ')}${x.length > 5 ? '…' : ''}"), which aligning it again would only hide`;
  return null;
};

export const computeTiming = (input: TimingInput): TimingResult => {
  const { vo, fps, wpm, offsets = {} } = input;
  // Frames are integers: Remotion rejects a fractional composition length.
  const tail = Math.max(0, Math.round(input.tail ?? DEFAULT_TAIL));
  const lead = Math.max(0, Math.round(input.lead ?? 0));
  const { toks, cues } = voTokens(vo);
  const n = toks.length;
  const fpw = (fps * 60) / wpm;
  const problems: string[] = [];

  let tokFrame: (k: number) => number;
  let voFrames: number;
  let source: SceneTiming['source'] = 'clock';
  let matchRate: number | undefined;

  // Below 80%, or with a line the script doesn't have, the take and the script
  // disagree (a skipped line, a paragraph moved to another scene, the wrong
  // take): the alignment is not trusted, and the problem is reported.
  const aligned = input.transcript && n ? alignVO(toks, input.transcript) : null;
  if (aligned) matchRate = aligned.rate;
  const problem = input.transcript ? alignmentProblem(aligned) : null;
  if (aligned && !problem) {
    source = 'aligned';
    tokFrame = (k) => (k >= n ? Math.round(aligned.voEnd * fps) : Math.round(aligned.tokTime[k] * fps)) + lead;
    voFrames = Math.round(aligned.voEnd * fps) + lead;
  } else if (input.audioDuration && n) {
    if (problem) problems.push(`${problem}: timed by the take's length instead. Re-record, or fix the script.`);
    const audioFrames = Math.round(input.audioDuration * fps);
    source = 'recorded';
    tokFrame = (k) => lead + Math.round((k / n) * audioFrames);
    voFrames = lead + audioFrames;
  } else {
    tokFrame = (k) => lead + Math.round(k * fpw);
    voFrames = lead + Math.round(n * fpw);
  }
  if (input.audioDuration) voFrames = Math.max(voFrames, lead + Math.round(input.audioDuration * fps));

  const end = Math.max(1, voFrames + tail);
  const frames: Record<string, number> = {};
  const order: string[] = [];
  for (const c of cues) {
    if (c.id in frames) {
      problems.push(`cue ${c.id} appears twice in the VO`);
      continue;
    }
    order.push(c.id);
    frames[c.id] = Math.min(end - 1, Math.max(0, tokFrame(c.tok) + Math.round(offsets[c.id] ?? 0)));
  }
  const wordFrames = toks.map((_, k) => tokFrame(k));
  return { source, frames, end, words: n, wordFrames, order, matchRate, problems, lead };
};
