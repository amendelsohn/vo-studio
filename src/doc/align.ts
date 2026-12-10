/**
 * Transcript-to-script word matching, for timing cues off a recorded VO.
 *
 * A port of the matcher in `scripts/timings.mjs` (keep the two in step): the VO
 * text is the truth, the aligner's words are matched to it by content, not by
 * position, so a dropped or misheard word does not shift every later cue. "3"
 * and "three" are the same word, "=" reads as "equals", hyphen and slash
 * compounds split, punctuation and quote marks are ignored.
 */

const SMALL = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const SYMBOL: Record<string, string> = { '=': 'equals', '==': 'equals', '+': 'plus', '×': 'times', x: 'times', '&': 'and' };
const canon = (w: string) => (SMALL.includes(w) ? String(SMALL.indexOf(w)) : w in TENS ? String(TENS[w]) : w);

/** One whitespace token -> the words it is spoken as, normalized for matching. */
export const partsOf = (tok: string): string[] => {
  const t = tok.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[‘’ʼ`]/g, "'");
  if (Object.hasOwn(SYMBOL, t)) return [SYMBOL[t]];
  // Letters of any alphabet, with the marks that are part of them (a Devanagari vowel sign, a kana's voicing mark).
  return (t.match(/[\p{L}\p{M}\p{N}']+|[=+×&]+/gu) ?? [])
    .map((p) => SYMBOL[p] ?? p.replace(/'/g, ''))
    .filter(Boolean)
    .map(canon);
};

export interface Unit {
  w: string;
  tok: number;
}

export const unitsOf = (toks: string[]): Unit[] => toks.flatMap((tok, i) => partsOf(tok).map((w) => ({ w, tok: i })));

export interface TranscriptWord {
  text: string;
  start?: number;
  end?: number;
}

const finite = (x: unknown): number | undefined =>
  typeof x === 'number' && Number.isFinite(x)
    ? x
    : typeof x === 'string' && x.trim() && Number.isFinite(Number(x))
      ? Number(x)
      : undefined;

/** Pull the word list out of any accepted aligner/ASR output shape. */
const wordList = (raw: unknown, depth = 0): unknown[] | null => {
  if (raw == null || depth > 3) return null;
  if (Array.isArray(raw)) {
    if (raw.length && raw.every(Array.isArray)) return raw.flat();
    if (raw.some((x) => x && Array.isArray((x as { words?: unknown }).words)))
      return raw.flatMap((x) => (x as { words?: unknown[] })?.words ?? []);
    return raw;
  }
  if (typeof raw === 'object')
    for (const k of ['word_segments', 'words', 'segments', 'time_stamps', 'timestamps', 'items', 'results', 'result', 'output']) {
      const r = wordList((raw as Record<string, unknown>)[k], depth + 1);
      if (r) return r;
    }
  return null;
};

/** Normalize aligner output to [{text, start, end}] in seconds. Throws on an unusable file. */
export const readTranscript = (raw: unknown): TranscriptWord[] => {
  const list = wordList(raw);
  if (!list) throw new Error('no word list found in the alignment output');
  const words = list
    .filter((w): w is Record<string, unknown> => !!w && typeof w === 'object')
    .map((w) => ({
      text: String(w.word ?? w.text ?? ''),
      start: finite(w.start ?? w.start_time),
      end: finite(w.end ?? w.end_time),
    }))
    .filter((w) => w.text.trim());
  if (!words.length) throw new Error('the alignment word list is empty');
  const times = words.flatMap((w) => [w.start, w.end]).filter((t): t is number => t !== undefined);
  if (!times.length) throw new Error('no aligned word has a start or end time');
  if (inMilliseconds(raw, words, times))
    for (const w of words) {
      if (w.start !== undefined) w.start /= 1000;
      if (w.end !== undefined) w.end /= 1000;
    }
  return words;
};

/**
 * Whether a word list's times are milliseconds. The aligner (`aligner/`)
 * writes seconds, and the audio's length as `duration`, also in seconds: times
 * that fit inside it are seconds, times that only fit once divided by 1000 are
 * milliseconds. How long the words last settles the rest: no spoken word takes
 * five seconds, and none takes five milliseconds. The word count is the last
 * resort (ten seconds a word is not a VO); alone it misread a short take with a
 * long pause as milliseconds.
 */
const inMilliseconds = (raw: unknown, words: TranscriptWord[], times: number[]): boolean => {
  const max = Math.max(...times);
  const lengths = words.flatMap((w) => (w.start !== undefined && w.end !== undefined && w.end > w.start ? [w.end - w.start] : [])).sort((a, b) => a - b);
  const wordLength = lengths.length ? lengths[lengths.length >> 1] : undefined;
  const duration = raw && typeof raw === 'object' && !Array.isArray(raw) ? finite((raw as Record<string, unknown>).duration) : undefined;
  if (duration !== undefined && duration > 0) {
    const slack = Math.max(1, duration * 0.1);
    // Inside it: seconds, unless the words last hundreds of "seconds" (then the duration is in milliseconds too).
    if (max <= duration + slack) return wordLength !== undefined && wordLength >= 5;
    if (max / 1000 <= duration + slack) return true;
  }
  if (wordLength !== undefined) return wordLength >= 5;
  return max > words.length * 10;
};

/** Rows of the edit distance, kept between calls: a scene's alignment asks it of thousands of pairs of words. */
let rows = [new Int32Array(32), new Int32Array(32)];
/** Whether `a` is at most `k` edits from `b`: stops at the first row whose every cell is past `k`. */
const near = (a: string, b: string, k: number) => {
  if (rows[0].length <= b.length) rows = [new Int32Array(b.length + 1), new Int32Array(b.length + 1)];
  let [prev, cur] = rows;
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    let least = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      least = Math.min(least, cur[j]);
    }
    if (least > k) return false;
    [prev, cur] = [cur, prev];
  }
  return prev[b.length] <= k;
};
/** 0 same word, 1 a near-miss spelling, 3 different. */
const sim = (a: string, b: string) => {
  if (a === b) return 0;
  const long = Math.max(a.length, b.length);
  return Math.min(a.length, b.length) >= 4 && Math.abs(a.length - b.length) <= 2 && near(a, b, Math.floor(long / 4)) ? 1 : 3;
};

type Pair = { j: number; kind: 'exact' | 'fuzzy' | 'sub' } | null;

/**
 * Global alignment of VO units to transcript units (edit distance: match 0,
 * near-miss 1, substitution 3, dropped or extra word 2). Of the alignments that
 * cost the least, the one with the fewest gaps wins, so a stretch the take adds
 * stays one stretch: a paragraph moved to another scene ends "...for one
 * attack", and the script's own "for one" isn't paired inside it.
 */
export const alignSequences = (a: { w: string }[], b: { w: string }[]): Pair[] => {
  const n = a.length;
  const m = b.length;
  const W = m + 1;
  // Costs scaled by S, plus 1 for each gap opened: no path opens S gaps, so the count only breaks ties.
  const S = n + m + 1;
  const GAP = 2 * S;
  // Cheapest path to each cell ending in a pair (0), a VO unit the take lacks (1), or a take unit the VO lacks (2),
  // a row at a time; `from` keeps, two bits per state, the state each came from.
  let prev = [new Float64Array(W), new Float64Array(W), new Float64Array(W)];
  let cur = [new Float64Array(W), new Float64Array(W), new Float64Array(W)];
  const from = new Uint8Array((n + 1) * W);
  // Which of three costs is least, the first on a tie.
  const least = (x: number, y: number, z: number) => (x <= y && x <= z ? 0 : y <= z ? 1 : 2);
  for (let i = 0; i <= n; i++) {
    const [p0, p1, p2] = prev;
    const [c0, c1, c2] = cur;
    for (let j = 0; j <= m; j++) {
      if (i === 0 && j === 0) {
        c0[0] = 0;
        c1[0] = c2[0] = Infinity;
        continue;
      }
      let f = 0;
      c0[j] = c1[j] = c2[j] = Infinity;
      if (i > 0 && j > 0) {
        const s = least(p0[j - 1], p1[j - 1], p2[j - 1]);
        c0[j] = prev[s][j - 1] + sim(a[i - 1].w, b[j - 1].w) * S;
        f |= s;
      }
      if (i > 0) {
        const x = p0[j] + GAP + 1;
        const y = p1[j] + GAP;
        const z = p2[j] + GAP + 1;
        const s = least(x, y, z);
        c1[j] = s === 0 ? x : s === 1 ? y : z;
        f |= s << 2;
      }
      if (j > 0) {
        const x = c0[j - 1] + GAP + 1;
        const y = c1[j - 1] + GAP + 1;
        const z = c2[j - 1] + GAP;
        const s = least(x, y, z);
        c2[j] = s === 0 ? x : s === 1 ? y : z;
        f |= s << 4;
      }
      from[i * W + j] = f;
    }
    [prev, cur] = [cur, prev];
  }
  const pair: Pair[] = new Array(n).fill(null);
  let st = least(prev[0][m], prev[1][m], prev[2][m]);
  for (let i = n, j = m; i > 0 || j > 0; ) {
    const f = from[i * W + j];
    if (st === 0) {
      const s = sim(a[i - 1].w, b[j - 1].w);
      pair[i - 1] = { j: j - 1, kind: s === 0 ? 'exact' : s === 1 ? 'fuzzy' : 'sub' };
      st = f & 3;
      i--;
      j--;
    } else if (st === 1) {
      st = (f >> 2) & 3;
      i--;
    } else {
      st = (f >> 4) & 3;
      j--;
    }
  }
  return pair;
};

export interface AlignResult {
  /** Seconds each VO token starts. */
  tokTime: number[];
  /** Seconds the VO's last matched word ends. */
  voEnd: number;
  /** Matched share of VO words, 0..1. */
  rate: number;
  /** The longest run of words in a row the take has and the VO doesn't (nothing in it matched), as the transcript spells them. */
  extra: string[];
}

/** Seconds for every VO token, from the transcript; unmatched words are interpolated. */
export const alignVO = (toks: string[], transcript: TranscriptWord[]): AlignResult | null => {
  const units = unitsOf(toks);
  const tunits = transcript.flatMap((w, j) =>
    partsOf(w.text).map((p, k, all) => ({ w: p, start: k === 0 ? w.start : undefined, word: j, last: k === all.length - 1 })),
  );
  if (!units.length || !tunits.length) return null;
  const pair = alignSequences(units, tunits);
  const known: number[] = [];
  const time: (number | undefined)[] = units.map((_, i) => {
    const p = pair[i];
    const t = p ? tunits[p.j].start : undefined;
    if (t !== undefined) known.push(i);
    return t;
  });
  if (!known.length) return null;
  const first = known[0];
  const last = known[known.length - 1];
  const rate = last > first ? ((time[last] as number) - (time[first] as number)) / (last - first) : 0.4;
  for (let i = 0, k = 0; i < time.length; i++) {
    if (time[i] !== undefined) continue;
    while (k < known.length && known[k] < i) k++;
    const lo = known[k - 1];
    const hi = known[k];
    if (lo === undefined) time[i] = (time[hi] as number) - (hi - i) * rate;
    else if (hi === undefined) time[i] = (time[lo] as number) + (i - lo) * rate;
    else time[i] = (time[lo] as number) + (((time[hi] as number) - (time[lo] as number)) * (i - lo)) / (hi - lo);
  }
  const tokTime: number[] = new Array(toks.length);
  units.forEach((u, i) => {
    if (tokTime[u.tok] === undefined) tokTime[u.tok] = time[i] as number;
  });
  let next: number | undefined;
  for (let t = tokTime.length - 1; t >= 0; t--) {
    if (tokTime[t] === undefined) tokTime[t] = next ?? (time[time.length - 1] as number);
    next = tokTime[t];
  }
  let lastMatched = -1;
  for (let i = pair.length - 1; i >= 0; i--) {
    const p = pair[i];
    if (p && p.kind !== 'sub') {
      lastMatched = i;
      break;
    }
  }
  const lw = lastMatched >= 0 ? transcript[tunits[(pair[lastMatched] as { j: number }).j].word] : null;
  const voEnd = lw ? (lw.end ?? lw.start ?? (time[time.length - 1] as number)) : (time[time.length - 1] as number);
  const matched = pair.filter((p) => p && p.kind !== 'sub').length;
  // Words the take has that the VO doesn't: a rate of VO words found can't see them, and a take still holding a
  // paragraph moved to another scene matches all of what is left.
  const heard = new Set(pair.flatMap((p) => (p && p.kind !== 'sub' ? [tunits[p.j].word] : [])));
  let extra: number[] = [];
  let run: number[] = [];
  for (const k of [...new Set(tunits.map((u) => u.word)), -1]) {
    if (k >= 0 && !heard.has(k)) run.push(k);
    else {
      if (run.length > extra.length) extra = run;
      run = [];
    }
  }
  return { tokTime, voEnd, rate: matched / units.length, extra: extra.map((k) => transcript[k].text) };
};
