/**
 * React keys for a scene's paragraphs that stay with each paragraph when the list changes around it: a paragraph
 * the file added above (a merge), one deleted, one being typed in. Keyed by position, a merge that adds a paragraph
 * above the one being typed in moves the caret into its neighbour, and the next keystrokes land there.
 *
 * Paragraphs that read the same before and after keep their keys (a longest common run, in order, at the same place
 * where there's a choice). Between two of those, each old paragraph goes to the new one of its kind most like it, in
 * order, if any is much like it; then what is left between those pairs is paired in order where as many are left on
 * each side (one paragraph rewritten, or typed into from empty). Anything else gets a new key. Texts come in as
 * `kind\u0001text`.
 */

let next = 0;
const fresh = () => `b${next++}`;

/** A paragraph's kind, and its words without cue markers or the NEW VO tag: what is compared. */
const parts = (t: string) => {
  const i = t.indexOf('\u0001');
  const text = (i >= 0 ? t.slice(i + 1) : t).replace(/%%[\s\S]*?%%/g, '').replace(/\[NEW VO[^\]]*\]\s*/g, '').replace(/\s+/g, ' ').trim();
  return { kind: i >= 0 ? t.slice(0, i) : '', text };
};

/** How alike two paragraphs of a kind are, 0 to 1: their shared start and end against the longer, or the words they share. */
export const alike = (a: string, b: string): number => {
  const x = parts(a);
  const y = parts(b);
  if (x.kind !== y.kind) return 0;
  const n = Math.min(x.text.length, y.text.length);
  let p = 0;
  while (p < n && x.text[p] === y.text[p]) p++;
  let q = 0;
  while (q < n - p && x.text[x.text.length - 1 - q] === y.text[y.text.length - 1 - q]) q++;
  const ends = (p + q) / Math.max(x.text.length, y.text.length, 1);
  const words = (s: string): string[] => s.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? [];
  const wx = words(x.text);
  const left = words(y.text);
  let shared = 0;
  for (const w of wx) {
    const k = left.indexOf(w);
    if (k >= 0) {
      shared++;
      left.splice(k, 1);
    }
  }
  const total = wx.length + words(y.text).length;
  return Math.max(ends, total ? (2 * shared) / total : 0);
};

/** Much alike: a paragraph edited, not another one. */
export const MUCH = 0.4;

export const matchKeys = (oldTexts: string[], oldKeys: string[], texts: string[]): string[] => {
  const n = oldTexts.length;
  const m = texts.length;
  // Longest common run of equal texts. Of runs as long, the one with more pairs at the same place from the start or
  // the end: two paragraphs that read the same (two empty ones) keep their own keys, not each other's.
  const W = n + m + 2;
  const step = (i: number, j: number) => (oldTexts[i] === texts[j] ? W + (i === j || n - i === m - j ? 1 : 0) : -Infinity);
  const L = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = Math.max(L[i + 1][j + 1] + step(i, j), L[i + 1][j], L[i][j + 1]);
  const anchors: [number, number][] = [];
  for (let i = 0, j = 0; i < n && j < m; ) {
    if (L[i][j] === L[i + 1][j + 1] + step(i, j)) anchors.push([i++, j++]);
    else if (L[i + 1][j] >= L[i][j + 1]) i++;
    else j++;
  }
  const keys: (string | undefined)[] = Array.from({ length: m }, () => undefined);
  const used = new Set<string>();
  const give = (j: number, k: string | undefined) => {
    if (k === undefined || used.has(k)) return;
    keys[j] = k;
    used.add(k);
  };
  /** Old pi..ai against new pj..aj: the most alike pairs, in order, then what's left between them in order where it's as many. */
  const gap = (pi: number, ai: number, pj: number, aj: number) => {
    const p = ai - pi;
    const q = aj - pj;
    const w = (i: number, j: number) => {
      const s = alike(oldTexts[pi + i], texts[pj + j]);
      return s > MUCH ? s : -1;
    };
    // Most alike pairs in order: best[i][j] over the first i old and j new.
    const best = Array.from({ length: p + 1 }, () => new Array<number>(q + 1).fill(0));
    for (let i = 1; i <= p; i++)
      for (let j = 1; j <= q; j++) {
        const s = w(i - 1, j - 1);
        best[i][j] = Math.max(best[i - 1][j], best[i][j - 1], s > 0 ? best[i - 1][j - 1] + s : -Infinity);
      }
    const pairs: [number, number][] = [];
    for (let i = p, j = q; i > 0 && j > 0; ) {
      const s = w(i - 1, j - 1);
      if (s > 0 && best[i][j] === best[i - 1][j - 1] + s) pairs.unshift([--i, --j]);
      else if (best[i][j] === best[i - 1][j]) i--;
      else j--;
    }
    let i0 = 0;
    let j0 = 0;
    for (const [i, j] of [...pairs, [p, q] as [number, number]]) {
      if (i - i0 === j - j0)
        for (let k = 0; k < i - i0; k++) if (parts(oldTexts[pi + i0 + k]).kind === parts(texts[pj + j0 + k]).kind) give(pj + j0 + k, oldKeys[pi + i0 + k]);
      if (i < p) give(pj + j, oldKeys[pi + i]);
      i0 = i + 1;
      j0 = j + 1;
    }
  };
  let pi = 0;
  let pj = 0;
  for (const [ai, aj] of [...anchors, [n, m] as [number, number]]) {
    gap(pi, ai, pj, aj);
    if (ai < n) give(aj, oldKeys[ai]);
    pi = ai + 1;
    pj = aj + 1;
  }
  return keys.map((k) => k ?? fresh());
};
