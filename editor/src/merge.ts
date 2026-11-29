import { elementDef } from '../../src/plugin/registry';
import { findLibraryDoc, type DocElement, type LessonDoc, type Library, type LibraryDoc, type SceneDoc, type SceneTemplateDoc } from '../../src/doc/types';
import { current, isDraft } from 'immer';
import { cueMarker } from '../../src/doc/vo';
import { pctMasked, scenesOf, voCues, voKey, type SceneSection, type ScriptBlock, type ScriptDoc, type Section } from '../shared/script-md';
import { listed } from './vo-ops';

/**
 * Three-way merges for when a file changed on disk (another editor, an agent,
 * another tab) while the editor had edits of its own: `base` is what the editor
 * last read or wrote, `mine` the editor's copy, `theirs` the file now. A part
 * changed on one side takes that side's version. A part both sides changed,
 * differently, is a clash: the merge keeps mine there and names it, and the
 * editor holds that file's save until each clash is settled (`takeScriptPart`,
 * `takeLessonPart`, or keep mine). Everything else is merged right away.
 */

export interface Clash {
  /** Identifies the part: a script section key, or a staging path as JSON. */
  key: string;
  /** What the banner calls it. */
  name: string;
  /** What the file has there, briefly ("deleted in the file", the file's words, the file's value). */
  detail?: string;
  /** Staging and library docs: the fields both sides changed; "use the file's" takes only these. */
  paths?: string[][];
  /** Script: the scene as both sides agree on it (what only the file changed included), so "use the file's" takes only the paragraphs both changed. */
  base?: Section;
  /**
   * Staging and library docs: the part as both sides agree on it (what only one side changed included, the clashing
   * fields as they were before either changed them). While the clash waits, a newer file is merged against this, so
   * what either side changes meanwhile goes in, or joins the clash, instead of being kept from one side only.
   */
  was?: unknown;
  /** Script: cues this tab and the file put on different words. "Use the file's" leaves each on the file's word only. */
  cues?: string[];
  /**
   * Script: of `cues`, those the file put on a paragraph `base` has with only their markers out. "Use the file's" puts
   * each on the file's word in this tab's copy of that paragraph, so words this tab changed there meanwhile stay. While
   * the clash waits, a newer file is merged with their markers out of that paragraph again, so it stays this clash.
   */
  moved?: string[];
}

export interface Merged<T> {
  doc: T;
  clashes: Clash[];
  /** Names of the parts taken from the other side, for the toast. */
  fromDisk: string[];
}

/* ------------------------------------------------------------------ script */

type Keyed = { key: string; name: string; text: string; section: Section };

const blockKey = (b: ScriptBlock) => `${b.kind}\u0000${b.text}`;

/** A scene's heading and words, for telling versions apart. An empty paragraph (just added, nothing typed) is not an edit: it isn't in the file. */
const sceneText = (s: SceneSection) => [s.heading, ...s.blocks.filter((b) => b.text.trim()).map(blockKey)].join('\u0001');

/** A script's sections by identity: scenes by id, other `##` sections by heading (and occurrence). */
const keyed = (doc: ScriptDoc): Keyed[] => {
  const seen = new Map<string, number>();
  return doc.sections.map((s) => {
    if (s.kind === 'scene') return { key: `scene:${s.id}`, name: s.heading, text: sceneText(s), section: s };
    const head = s.raw.split('\n')[0].replace(/\r$/, '');
    const n = (seen.get(head) ?? 0) + 1;
    seen.set(head, n);
    return { key: `raw:${head}:${n}`, name: head.replace(/^#+\s*/, ''), text: s.raw, section: s };
  });
};

/** A scene with a paragraph the editor added and nothing is typed in yet (not in the file). */
const hasEmpty = (s: Section | undefined) => !!s && s.kind === 'scene' && s.blocks.some((b) => !b.text.trim());

/**
 * This editor's scene, kept where the file has the same words there or the ones it read: with the file's bytes for
 * it, so a change of bytes only (a note's `>` given a space in another editor) is written back as the file has it. What
 * scenes merged into it here brought stays.
 */
const fileBytes = (m: Section | undefined, t: Section | undefined): Section | null => {
  if (m?.kind !== 'scene' || t?.kind !== 'scene' || t.raw === undefined || (m.raw === t.raw && m.ends === t.ends && m.hadMarker === t.hadMarker)) return m ?? null;
  return { ...m, raw: t.raw, ends: t.ends, hadMarker: t.hadMarker };
};

const ORDER = 'order';
const PREAMBLE = 'preamble';
/** The whole script, when sections can't be told apart (two share a scene id or a heading). */
const ALL = 'all';
const dupes = (ks: Keyed[]) => new Set(ks.map((k) => k.key)).size !== ks.length || ks.some((k) => /^raw:.*:([2-9]|\d\d+)$/.test(k.key));
const whole = (d: ScriptDoc) => [d.preamble, ...keyed(d).map((k) => k.text)].join('\u0002');

/** Where `key` goes in `into` (keys already placed): right after its nearest predecessor in `from`. */
const placeAfter = (into: string[], from: string[], key: string) => {
  const i = from.indexOf(key);
  const prev = from.slice(0, Math.max(0, i)).reverse().find((k) => into.includes(k));
  into.splice(prev ? into.indexOf(prev) + 1 : 0, 0, key);
};

/** Order of the kept keys: whichever side moved things; both, differently, is a clash. */
const mergeOrder = (b: string[], m: string[], t: string[], kept: (k: string) => boolean): { seq: string[]; clash: boolean } => {
  const common = (xs: string[]) => xs.filter((k) => b.includes(k) && m.includes(k) && t.includes(k));
  const cb = common(b).join('\n');
  const cm = common(m).join('\n');
  const ct = common(t).join('\n');
  let seq = m;
  let clash = false;
  if (cm === cb) seq = t;
  else if (ct !== cb && ct !== cm) clash = true;
  const out = seq.filter(kept);
  const other = seq === m ? t : m;
  for (const k of [...other, ...b]) if (kept(k) && !out.includes(k)) placeAfter(out, other.includes(k) ? other : b, k);
  return { seq: out, clash };
};

/** Longest common subsequence of two lists (items that are `eq`, by default the same key), as index pairs in order. */
const lcs = <T>(a: T[], b: T[], eq: (x: T, y: T) => boolean = (x, y) => x === y): [number, number][] => {
  const n = a.length;
  const m = b.length;
  const L: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = eq(a[i], b[j]) ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out: [number, number][] = [];
  for (let i = 0, j = 0; i < n && j < m; ) {
    if (eq(a[i], b[j])) {
      out.push([i, j]);
      i++;
      j++;
    } else if (L[i + 1][j] >= L[i][j + 1]) i++;
    else j++;
  }
  return out;
};

/** A paragraph's words, cues and the new-VO tag left out. */
const wordsOf = (b: ScriptBlock) =>
  new Set(
    voKey(b.text.replace(/\[NEW VO[^\]]*\]/g, ' '))
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter(Boolean),
  );

/** Whether a paragraph reads as an edit of another: the same kind, and at least half the words of the longer in both. */
const alike = (a: ScriptBlock, b: ScriptBlock) => {
  if (a.kind !== b.kind) return false;
  const [x, y] = [wordsOf(a), wordsOf(b)];
  let n = 0;
  for (const w of x) if (y.has(w)) n++;
  return n > 0 && n * 2 >= Math.max(x.size, y.size);
};

/** Whether two of these paragraphs read the same, cues aside. */
const twinned = (xs: ScriptBlock[]) => new Set(xs.map((x) => `${x.kind}\u0000${voKey(x.text)}`)).size < xs.length;

/**
 * The paragraphs a side kept as they were, as base and side index pairs: the most that can be kept. With twins
 * (paragraphs that read the same) that can pair a base twin with the side's other one, the paragraphs between deleted
 * here and written anew there, which the other side's diff doesn't share: a paragraph lost or doubled, or a clash
 * that says the file removed paragraphs it didn't. So with twins it is the most paired, kept or edited in place (then
 * the most kept): a twin pairs with the one where it stood.
 */
const keptOf = (B: ScriptBlock[], S: ScriptBlock[]): [number, number][] => {
  const [kb, ks] = [B.map(blockKey), S.map(blockKey)];
  if (!twinned(B) && !twinned(S)) return lcs(kb, ks);
  const [n, m] = [B.length, S.length];
  // Of B[i..] and S[j..]: [paragraphs paired, kept or edited in place; of those, kept].
  const F = Array.from({ length: n + 1 }, () => Array.from({ length: m + 1 }, () => [0, 0]));
  const pair = (i: number, j: number) => (kb[i] === ks[j] || alike(B[i], S[j]) ? [F[i + 1][j + 1][0] + 1, F[i + 1][j + 1][1] + (kb[i] === ks[j] ? 1 : 0)] : undefined);
  const more = (x: number[], y: number[]) => x[0] > y[0] || (x[0] === y[0] && x[1] > y[1]);
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--) {
      const skip = more(F[i][j + 1], F[i + 1][j]) ? F[i][j + 1] : F[i + 1][j];
      const p = pair(i, j);
      F[i][j] = p && !more(skip, p) ? p : skip;
    }
  const out: [number, number][] = [];
  for (let i = 0, j = 0; i < n && j < m; ) {
    const p = pair(i, j);
    if (p && !more(F[i][j], p)) {
      if (kb[i] === ks[j]) out.push([i, j]);
      i++;
      j++;
    } else if (!more(F[i][j], F[i + 1][j])) i++;
    else j++;
  }
  return out;
};

/**
 * One side's edit: base paragraphs `b0..b1` became its paragraphs `s0..s1` (an insertion when the base run is empty).
 * `run`: an insertion put in place of base paragraphs `b0..run`, which the side deleted.
 */
type Hunk = { b0: number; b1: number; s0: number; s1: number; mine: boolean; run?: number };

/**
 * A side's edits against the base: the runs between the paragraphs it kept
 * (`kept`, as base and side index pairs), each cut as fine as can be told, so
 * one side editing next-door paragraphs doesn't make one edit that meets
 * everything the other side did there. A paragraph that reads like one of the
 * base's is an edit of it. The rest are deleted, or new (put in before the
 * paragraphs deleted where they stand), so "use the file's" never takes out a
 * new paragraph.
 */
const hunks = (B: ScriptBlock[], S: ScriptBlock[], kept: [number, number][], mine: boolean): Hunk[] => {
  const out: Hunk[] = [];
  const edit = (b: number, s: number) => out.push({ b0: b, b1: b + 1, s0: s, s1: s + 1, mine });
  // Base b0..b1 replaced by s0..s1, none alike: the new paragraphs go in before the old, which are deleted one by one.
  const replace = (b0: number, b1: number, s0: number, s1: number) => {
    if (s1 > s0) out.push({ b0, b1: b0, s0, s1, mine, ...(b1 > b0 ? { run: b1 } : {}) });
    for (let i = b0; i < b1; i++) out.push({ b0: i, b1: i + 1, s0: s1, s1, mine });
  };
  let [bi, si] = [0, 0];
  for (const [b, s] of [...kept, [B.length, S.length]]) {
    const [rb, rs] = [B.slice(bi, b), S.slice(si, s)];
    const pairs = rb.length && rs.length ? lcs(rb, rs, alike) : [];
    const [pb, ps] = [new Set(pairs.map((p) => p[0])), new Set(pairs.map((p) => p[1]))];
    // A leftover that reads like one too (a split, a join) can't be told apart: the run is edited in place if
    // it kept its count, else it is one edit.
    if (rb.some((x, i) => !pb.has(i) && rs.some((y) => alike(x, y))) || rs.some((y, j) => !ps.has(j) && rb.some((x) => alike(x, y)))) {
      if (rb.length === rs.length) rb.forEach((_, i) => edit(bi + i, si + i));
      else out.push({ b0: bi, b1: b, s0: si, s1: s, mine });
    } else {
      let [x0, y0] = [bi, si];
      for (const [x, y] of pairs) {
        replace(x0, bi + x, y0, si + y);
        edit(bi + x, si + y);
        [x0, y0] = [bi + x + 1, si + y + 1];
      }
      replace(x0, b, y0, s);
    }
    [bi, si] = [b + 1, s + 1];
  }
  return out;
};

/**
 * Where an edit sits on the base, with base paragraph i at 4i + 2 and the gap
 * before it at 4i: a changed run covers its paragraphs, an insertion only its
 * gap, and one put in place of paragraphs (`run`) just after the gap, before
 * them. Edits clash when these meet, so edits to next-door paragraphs don't, an
 * insertion meets only a run around its gap or another insertion there, and
 * one added before a paragraph the other side rewrote (or typed past twice its
 * words) meets nothing, as one added after it doesn't.
 */
const lo = (h: Hunk) => (h.b0 === h.b1 ? 4 * h.b0 + (h.run === undefined ? 0 : 1) : 4 * h.b0 + 2);
const hi = (h: Hunk) => (h.b0 === h.b1 ? lo(h) : 4 * h.b1 - 2);

/** Whether keys `a` start (or, `last`, end) keys `b`. */
const heads = (a: string[], b: string[], last = false) => a.length <= b.length && a.every((k, i) => b[last ? b.length - a.length + i : i] === k);

/**
 * New paragraphs a side put in place of ones it deleted go in before those, but
 * may as well stand after them. Where the other side added the same paragraphs
 * right after them, it is the same insertion: that part of `hs`'s insertion
 * (keys `S`) is moved to stand where `os`'s (keys `O`) does, so it is taken once.
 */
const align = (hs: Hunk[], os: Hunk[], S: string[], O: string[]) => {
  const gone = new Set(hs.filter((h) => h.b1 === h.b0 + 1 && h.s0 === h.s1).map((h) => h.b0));
  for (const h of [...hs]) {
    if (h.b0 !== h.b1) continue;
    const mine = S.slice(h.s0, h.s1);
    // How many of this insertion's last paragraphs the other has: all of them when the other starts or ends with them.
    const part = (o: Hunk) => {
      const theirs = O.slice(o.s0, o.s1);
      if (theirs.length > mine.length) return heads(mine, theirs) || heads(mine, theirs, true) ? mine.length : 0;
      return heads(theirs, mine, true) ? theirs.length : 0;
    };
    const o = os.find((o) => {
      if (o.b0 !== o.b1 || o.b0 <= h.b0) return false;
      for (let i = h.b0; i < o.b0; i++) if (!gone.has(i)) return false;
      return part(o) > 0;
    });
    if (!o) continue;
    // Moved, it stands where the other's does.
    const n = part(o);
    if (n === mine.length) Object.assign(h, { b0: o.b0, b1: o.b0, run: o.run });
    else {
      hs.push({ ...h, b0: o.b0, b1: o.b0, s0: h.s1 - n, run: o.run });
      h.s1 -= n;
    }
  }
};

/**
 * Three-way merge of a scene's paragraphs against their base (diff3). An edit
 * only one side made takes that side, and so does the same edit made on both.
 * Where the two sides' edits meet and differ, it is a clash: `prefer`'s version
 * is taken there, and `clashes` holds each side's paragraphs for each one.
 * `agreed` is the base with only the edits both sides now have. `strict`: an
 * insertion is the other side's only where that side adds as many paragraphs.
 */
const diff3 = (
  B: ScriptBlock[],
  M: ScriptBlock[],
  Tt: ScriptBlock[],
  prefer: 'mine' | 'theirs',
  strict = false,
): { items: ScriptBlock[]; agreed: ScriptBlock[]; clashes: { theirs: ScriptBlock[]; mine: ScriptBlock[] }[] } => {
  const [km, kt] = [M.map(blockKey), Tt.map(blockKey)];
  const [pm, pt] = [keptOf(B, M), keptOf(B, Tt)];
  const [bm, bt] = [new Map(pm), new Map(pt)];
  const [hm0, ht0] = [hunks(B, M, pm, true), hunks(B, Tt, pt, false)];
  align(hm0, ht0, km, kt);
  align(ht0, hm0, kt, km);
  // An insertion whose paragraphs the other side added too: its insertion at the same place starts or ends with them,
  // or its edit right next to this one ends (or starts) with them.
  const echo = (h: Hunk, o: Hunk) => {
    if (h.mine === o.mine || h.b0 !== h.b1) return false;
    const [added, has] = h.mine ? [km.slice(h.s0, h.s1), kt.slice(o.s0, o.s1)] : [kt.slice(h.s0, h.s1), km.slice(o.s0, o.s1)];
    if (o.b0 === o.b1) return o.b0 === h.b0 && (heads(added, has) || heads(added, has, true));
    return (o.b1 === h.b0 && heads(added, has, true)) || (o.b0 === h.b0 && heads(added, has));
  };
  // Edits that meet (or echo), directly or through another, settle together. One side's own edits never meet.
  const groups: Hunk[][] = [];
  let end = -1;
  for (const h of [...hm0, ...ht0].sort((x, y) => lo(x) - lo(y))) {
    const g = groups[groups.length - 1];
    if (g && (lo(h) <= end || g.some((o) => echo(h, o) || echo(o, h)))) g.push(h);
    else groups.push([h]);
    end = Math.max(end, hi(h));
  }
  /** Whether every edit in `xs` is an insertion one in `ys` already has (`strict`, as paragraphs it adds). */
  const echoed = (xs: Hunk[], ys: Hunk[]) => xs.every((h) => ys.some((o) => echo(h, o) && (!strict || o.s1 - o.s0 - (o.b1 - o.b0) >= h.s1 - h.s0)));
  // A side's paragraphs for base b0..b1: its edits there, and the base paragraphs it kept around them.
  const side = (S: ScriptBlock[], kept: Map<number, number>, hs: Hunk[], b0: number, b1: number): ScriptBlock[] => {
    const out: ScriptBlock[] = [];
    let at = b0;
    for (const h of hs) {
      for (; at < h.b0; at++) out.push(S[kept.get(at) as number]);
      out.push(...S.slice(h.s0, h.s1));
      at = h.b1;
    }
    for (; at < b1; at++) out.push(S[kept.get(at) as number]);
    return out;
  };
  // A group's span on the base, each side's paragraphs there, and which side it takes (or that it clashes).
  const settle = (g: Hunk[]) => {
    const b0 = Math.min(...g.map((h) => h.b0));
    const b1 = Math.max(...g.map((h) => h.b1));
    const hm = g.filter((h) => h.mine);
    const ht = g.filter((h) => !h.mine);
    const mine = side(M, bm, hm, b0, b1);
    const theirs = side(Tt, bt, ht, b0, b1);
    const same = mine.length === theirs.length && mine.every((x, i) => blockKey(x) === blockKey(theirs[i]));
    const take = !ht.length || same || echoed(ht, hm) ? 'mine' : !hm.length || echoed(hm, ht) ? 'theirs' : 'clash';
    return { b0, b1, hm, ht, mine, theirs, same, take };
  };
  const items: ScriptBlock[] = [];
  const agreed: ScriptBlock[] = [];
  const clashes: { theirs: ScriptBlock[]; mine: ScriptBlock[] }[] = [];
  let at = 0;
  for (let i = 0; i < groups.length; i++) {
    let s = settle(groups[i]);
    // New paragraphs that clash, put in place of old ones: the old ones join the clash, so either way gives that
    // side's paragraphs there (the file's way puts back a paragraph this side deleted and the file kept).
    const reach = () => Math.max(-1, ...groups[i].filter((h) => h.run !== undefined).map((h) => 4 * (h.run as number) - 2));
    while (s.take === 'clash' && i + 1 < groups.length && lo(groups[i + 1][0]) <= reach()) {
      groups[i].push(...groups.splice(i + 1, 1)[0]);
      s = settle(groups[i]);
    }
    const { b0, b1, hm, ht, mine, theirs, same } = s;
    // Base paragraphs between groups were kept by both sides.
    for (; at < b0; at++) {
      items.push(M[bm.get(at) as number]);
      agreed.push(B[at]);
    }
    agreed.push(...(!hm.length || same ? theirs : B.slice(b0, b1)));
    if (s.take === 'mine') items.push(...mine);
    else if (s.take === 'theirs') items.push(...theirs);
    else {
      clashes.push({ theirs: ht.flatMap((h) => Tt.slice(h.s0, h.s1)), mine: hm.flatMap((h) => M.slice(h.s0, h.s1)) });
      items.push(...(prefer === 'theirs' ? theirs : mine));
    }
    at = b1;
  }
  for (; at < B.length; at++) {
    items.push(M[bm.get(at) as number]);
    agreed.push(B[at]);
  }
  return { items, agreed, clashes };
};

/** The editor's empty paragraphs (added, nothing typed yet) put back into a merged block list, each after the paragraph it followed. */
const withEmpties = (mine: SceneSection, blocks: ScriptBlock[]): ScriptBlock[] => {
  const out = [...blocks];
  mine.blocks.forEach((b, i) => {
    if (b.text.trim()) return;
    const prev = mine.blocks.slice(0, i).reverse().find((x) => x.text.trim());
    const at = prev ? out.findIndex((x) => blockKey(x) === blockKey(prev)) : -1;
    out.splice(at + 1, 0, b);
  });
  return out;
};

/**
 * The file as the server wrote it (it tagged new lines), with the editor's empty
 * paragraphs kept where they were: after the same count of paragraphs, since
 * tagging changes words, not how many paragraphs there are.
 */
export const keepEmpties = (sent: ScriptDoc, fresh: ScriptDoc): ScriptDoc => {
  const byId = new Map(scenesOf(sent).map((x) => [x.id, x]));
  return {
    ...fresh,
    sections: fresh.sections.map((t) => {
      const m = t.kind === 'scene' ? byId.get(t.id) : undefined;
      if (!m || t.kind !== 'scene' || !m.blocks.some((b) => !b.text.trim())) return t;
      const full = m.blocks.filter((b) => b.text.trim());
      if (full.length !== t.blocks.length) return t;
      const out: ScriptBlock[] = [];
      let k = 0;
      for (const b of m.blocks) out.push(b.text.trim() ? t.blocks[k++] : b);
      return { ...t, blocks: out };
    }),
  };
};

const QUOTE = 160;
const said = (blocks: ScriptBlock[]) => blocks.map((x) => x.text.replace(/%%[\s\S]*?%%/g, '').replace(/\[NEW VO[^\]]*\]\s*/g, '').replace(/\s+/g, ' ').trim()).join(' / ');

/**
 * Paragraphs as the banner quotes them: words only, 160 characters at most. Given what this editor has there
 * (`mine`), a longer quote is the part around the first word the two differ on, so the change shows even at the end
 * of a long paragraph.
 */
const quote = (blocks: ScriptBlock[], mine?: ScriptBlock[]): string => {
  const text = said(blocks);
  if (text.length <= QUOTE) return `“${text}”`;
  let at = 0;
  if (mine) {
    const [a, b] = [text.split(' '), said(mine).split(' ')];
    let i = 0;
    while (i < a.length && a[i] === b[i]) i++;
    at = a.slice(0, i).join(' ').length + (i ? 1 : 0);
  }
  // A third of the quote before the difference, the rest after; whole words.
  let start = Math.max(0, Math.min(at - QUOTE / 3, text.length - QUOTE));
  if (start > 0 && text[start - 1] !== ' ') start = text.indexOf(' ', start) + 1;
  let end = Math.min(text.length, start + QUOTE);
  if (end < text.length && text[end] !== ' ') end = Math.max(start, text.lastIndexOf(' ', end));
  return `“${start > 0 ? '…' : ''}${text.slice(start, end).trim()}${end < text.length ? '…' : ''}”`;
};

/**
 * A scene both sides changed, merged paragraph by paragraph: what one side
 * changed is taken. Where both changed the same paragraphs (or the heading)
 * differently, `prefer`'s version is kept, and `detail` says what the file has
 * there; no `detail` means nothing clashed. `agreed` is the base with what both
 * sides now have (given a base): what a clash is settled against later.
 */
const mergeScene = (b: SceneSection | undefined, m: SceneSection, t: SceneSection, prefer: 'mine' | 'theirs'): { scene: SceneSection; detail?: string; agreed?: SceneSection } => {
  const base = b ?? { ...m, heading: '', blocks: [] };
  const headings = m.heading !== base.heading && t.heading !== base.heading && t.heading !== m.heading;
  const heading = m.heading === base.heading || (headings && prefer === 'theirs') ? t.heading : m.heading;
  const nonEmpty = (x: SceneSection) => x.blocks.filter((y) => y.text.trim());
  const [nb, nm, nt] = [nonEmpty(base), nonEmpty(m), nonEmpty(t)];
  let r = diff3(nb, nm, nt, prefer);
  // A paragraph count neither side has, nor both sides' changes add up to: an insertion was taken as the other side's
  // edit beside it, though that edit only replaced a paragraph the inserting side kept. That is a clash instead.
  if (![nm.length, nt.length, nm.length + nt.length - nb.length].includes(r.items.length)) r = diff3(nb, nm, nt, prefer, true);
  // The file's bytes for the scene, and those of the scenes merged into it here, for the blocks they brought.
  const scene = { ...t, heading, blocks: withEmpties(m, r.items), ...(m.merged ? { merged: m.merged } : {}) };
  const agreed = b && { ...b, heading: m.heading === base.heading || m.heading === t.heading ? t.heading : base.heading, blocks: r.agreed };
  if (!headings && !r.clashes.length) return { scene, agreed };
  const words = r.clashes.flatMap((c) => c.theirs);
  const what = [
    headings ? `the file's heading: “${t.heading}”` : '',
    words.length ? `the file has: ${quote(words, r.clashes.flatMap((c) => c.mine))}` : r.clashes.length ? 'the file removed paragraphs here' : '',
  ];
  return { scene, detail: what.filter(Boolean).join('; '), agreed };
};

/** What the file has for a clashing section: that it deleted it, or the paragraphs only it has. */
const fileSide = (m: SceneSection | Section | undefined, t: Section | undefined): string => {
  if (!t) return 'deleted in the file';
  if (t.kind !== 'scene') return 'changed in the file';
  const mine = new Set((m && m.kind === 'scene' ? m.blocks : []).map(blockKey));
  const theirs = new Set(t.blocks.map(blockKey));
  const only = t.blocks.filter((x) => x.text.trim() && !mine.has(blockKey(x)));
  return only.length ? `the file has: ${quote(only, (m && m.kind === 'scene' ? m.blocks : []).filter((x) => x.text.trim() && !theirs.has(blockKey(x))))}` : 'the file removed paragraphs here';
};

export const mergeScript = (
  base: ScriptDoc,
  mine: ScriptDoc,
  theirs: ScriptDoc,
  keep: Set<string> = new Set(),
  held?: Map<string, Section>,
  heldCues: Set<string> = new Set(),
  heldMoved: Set<string> = new Set(),
): Merged<ScriptDoc> => {
  if (mine === base && !keep.size) return { doc: theirs, clashes: [], fromDisk: changedNames(base, theirs) };
  if (theirs === base || theirs === mine) return { doc: mine, clashes: [], fromDisk: [] };
  const KB = keyed(base);
  const KM = keyed(mine);
  const KT = keyed(theirs);
  // Two sections with one key (a scene pasted twice in another editor): no per-section merge, the file is one part.
  if (dupes(KB) || dupes(KM) || dupes(KT)) {
    const [b, m, t] = [whole(base), whole(mine), whole(theirs)];
    if (m === b && !keep.has(ALL)) return { doc: theirs, clashes: [], fromDisk: ['the script'] };
    if (t === b || t === m) return { doc: mine, clashes: [], fromDisk: [] };
    return { doc: mine, clashes: [{ key: ALL, name: 'the whole script (two sections share a heading or scene id, so it is not merged section by section)' }], fromDisk: [] };
  }
  const B = new Map(KB.map((k) => [k.key, k]));
  const M = new Map(KM.map((k) => [k.key, k]));
  const T = new Map(KT.map((k) => [k.key, k]));
  const clashes: Clash[] = [];
  const fromDisk: string[] = [];
  const chosen = new Map<string, Section | null>();
  // What both sides have of a scene the file changed, where a merge worked it out: a cue clash there waits on it.
  const agreedOf = new Map<string, Section | undefined>();
  const count = cueCount;
  const inMine = count(KM.map((k) => k.section));
  const inFile = count(KT.map((k) => k.section));
  // Cues a held clash moved, merged again with their markers out of the file's paragraph: the clash is named again.
  const moving: { key: string; cue: string; para: ScriptBlock }[] = [];
  for (const key of new Set([...B.keys(), ...M.keys(), ...T.keys()])) {
    const b = B.get(key)?.text;
    const m = M.get(key)?.text;
    const t = T.get(key)?.text;
    const name = (M.get(key) ?? T.get(key) ?? B.get(key))!.name;
    const bs = B.get(key)?.section;
    const ms = M.get(key)?.section;
    const ts = T.get(key)?.section;
    // A scene both sides have, merged paragraph by paragraph: only the same paragraphs changed on both sides clash, and keep mine.
    const merged = () => (ms?.kind === 'scene' && ts?.kind === 'scene' ? mergeScene(bs?.kind === 'scene' ? bs : undefined, ms, ts, 'mine') : null);
    // A clashing scene still takes what only the file changed in it, so keeping mine loses only the clashing part.
    const clash = (r: ReturnType<typeof merged> = null) => {
      clashes.push({ key, name, detail: r?.detail ?? fileSide(ms, ts), base: r?.agreed ?? bs });
      agreedOf.set(key, r?.agreed ?? bs);
      chosen.set(key, r?.scene ?? ms ?? null);
      if (r && sceneText(r.scene) !== m) fromDisk.push(name);
    };
    const hb = keep.has(key) ? held?.get(key) : undefined;
    if (keep.has(key) && m !== t && hb?.kind === 'scene' && ms?.kind === 'scene' && ts?.kind === 'scene') {
      // Held, and agreed on as it was found: merged again against that, so a paragraph either side changed meanwhile goes
      // in, or joins the clash, and the banner says so. A cue the clash moved comes out of the file's paragraph first,
      // as the held base has it, so words this tab changed there meanwhile are its edit only, not both sides'.
      const twins = bareTwins(hb, ts, [...heldMoved].filter((c) => inFile.get(c) === 1 && (inMine.get(c) ?? 0) <= 1));
      const tb = [...ts.blocks];
      for (const [at, , cs] of twins) {
        tb[at] = { ...tb[at], text: cs.reduce((x, c) => unmark(x, cueMarker(c)), tb[at].text) };
        for (const cue of cs) moving.push({ key, cue, para: ts.blocks[at] });
      }
      const r = mergeScene(hb, ms, twins.length ? { ...ts, blocks: tb } : ts, 'mine');
      if (r.detail) clash(r);
      else {
        chosen.set(key, r.scene);
        agreedOf.set(key, r.agreed);
        if (sceneText(r.scene) !== m) fromDisk.push(name);
      }
    } else if (keep.has(key) && m !== t) clash(merged());
    else if (m === b) {
      // Unchanged here: the file's version (its formatting too), keeping any empty paragraph being typed into.
      if (t === b && hasEmpty(ms)) chosen.set(key, fileBytes(ms, ts));
      else chosen.set(key, ts && ts.kind === 'scene' && ms && ms.kind === 'scene' && hasEmpty(ms) ? { ...ts, blocks: withEmpties(ms, ts.blocks) } : (ts ?? null));
      if (t !== b) fromDisk.push(name);
    } else if (t === b || t === m) chosen.set(key, fileBytes(ms, ts));
    else {
      const r = merged();
      if (r && !r.detail) {
        chosen.set(key, r.scene);
        agreedOf.set(key, r.agreed);
        fromDisk.push(name);
      } else clash(r);
    }
  }
  // A cue each side moved to a different word comes out twice, once from each paragraph, and timing takes the first.
  // This tab's word keeps it; the scene with the file's is a clash that says where the file put it. It waits on what
  // both sides have there with the file's word still unmarked, so the next merge finds the cue twice again until it's
  // settled, and the clash names the cue, so the file's way leaves it on the file's word only.
  for (const [cue, n] of count([...chosen.values()])) {
    if (n < 2 || (inMine.get(cue) ?? 0) > 1 || (inFile.get(cue) ?? 0) > 1) continue;
    const marker = cueMarker(cue);
    for (const [key, sec] of chosen) {
      if (sec?.kind !== 'scene' || !sec.blocks.some((b) => b.text.includes(marker))) continue;
      const ms = M.get(key)?.section;
      const mb = ms?.kind === 'scene' ? ms.blocks : [];
      const mineHas = new Set(mb.map((b) => b.text));
      const times = (xs: ScriptBlock[], t: string) => xs.filter((b) => b.text === t).length;
      let own: Set<number> | undefined;
      // The file's copy: in a paragraph this tab doesn't have as it reads now. Or, where both put it on twins that now
      // read the same, the one that doesn't stand where this tab's does.
      const at = sec.blocks.flatMap((b, j) => {
        if (!b.text.includes(marker)) return [];
        if (!mineHas.has(b.text)) return [j];
        if (times(sec.blocks, b.text) <= times(mb, b.text)) return [];
        own ??= new Set(keptOf(mb, sec.blocks).map((p) => p[1]));
        return own.has(j) ? [] : [j];
      });
      if (!at.length) continue;
      const theirs = at.map((j) => sec.blocks[j]);
      const texts = new Set(theirs.map((b) => b.text));
      const off = (b: ScriptBlock) => ({ ...b, text: unmark(b.text, marker) });
      chosen.set(key, { ...sec, blocks: sec.blocks.map((b, j) => (at.includes(j) ? off(b) : b)) });
      // What both have holds the file's copy only (this tab's is its own edit), so its words find it.
      const was = agreedOf.get(key);
      const base = was?.kind === 'scene' ? { ...was, blocks: was.blocks.map((b) => (texts.has(b.text) ? off(b) : b)) } : (was ?? chosen.get(key)!);
      agreedOf.set(key, base);
      const detail = `@${cue} is on another word in the file: ${quote(theirs)}. Use the file's puts it there.`;
      const had = clashes.find((c) => c.key === key);
      if (had) {
        had.detail = `${had.detail}; ${detail}`;
        had.base = base;
        had.cues = [...(had.cues ?? []), cue];
        had.moved = [...(had.moved ?? []), cue];
      } else clashes.push({ key, name: (M.get(key) ?? T.get(key))!.name, detail, base, cues: [cue], moved: [cue] });
    }
  }
  // A held cue clash merged again with the marker out of the file's paragraph: the same clash, on what both have now.
  const placedNow = count([...chosen.values()]);
  for (const { key, cue, para } of moving) {
    const had = clashes.find((c) => c.key === key);
    if (had?.cues?.includes(cue)) continue;
    const where = placedNow.get(cue) ? `@${cue} is on another word in the file:` : `@${cue} is on no word here; in the file it's on`;
    const detail = `${where} ${quote([para])}. Use the file's puts it there.`;
    const base = agreedOf.get(key);
    if (had) {
      had.detail = had.detail ? `${had.detail}; ${detail}` : detail;
      had.base = base;
      had.cues = [...(had.cues ?? []), cue];
      had.moved = [...(had.moved ?? []), cue];
    } else clashes.push({ key, name: (M.get(key) ?? T.get(key))!.name, detail, base, cues: [cue], moved: [cue] });
  }
  // A cue the file moved onto a paragraph this tab changed (a clash, kept as this tab's) comes out on no word. The
  // clash on the file's paragraph names it, so the file's way puts it there; this tab's way leaves it on none. One a
  // waiting clash named is still named while it's on no word here, though this tab's copy no longer has it.
  const left = count([...chosen.values()]);
  const lost = new Set([...[...inMine].filter(([, n]) => n === 1).map(([cue]) => cue), ...heldCues]);
  for (const cue of lost) {
    if (inFile.get(cue) !== 1 || left.get(cue)) continue;
    const marker = cueMarker(cue);
    const at = (x: Keyed) => (x.section.kind === 'scene' ? x.section.blocks.find((b) => b.text.includes(marker)) : undefined);
    const file = KT.find(at)!;
    const detail = `@${cue} is on no word here; in the file it's on ${quote([at(file)!])}. Use the file's puts it there.`;
    const had = clashes.find((c) => c.key === file.key);
    if (had?.cues?.includes(cue)) continue;
    if (had) {
      had.detail = had.detail ? `${had.detail}; ${detail}` : detail;
      had.cues = [...(had.cues ?? []), cue];
    } else if (inMine.get(cue)) clashes.push({ key: file.key, name: file.name, detail, base: agreedOf.get(file.key), cues: [cue] });
  }
  const ks = (xs: Keyed[]) => xs.map((k) => k.key);
  const order = mergeOrder(ks(KB), ks(KM), ks(KT), (k) => !!chosen.get(k));
  if (order.clash || (keep.has(ORDER) && ks(KM).join() !== ks(KT).join())) clashes.push({ key: ORDER, name: 'the order of the scenes' });
  let preamble = theirs.preamble;
  if (keep.has(PREAMBLE) && mine.preamble !== theirs.preamble) {
    preamble = mine.preamble;
    clashes.push({ key: PREAMBLE, name: 'the top of the file' });
  } else if (mine.preamble !== base.preamble) {
    if (theirs.preamble === base.preamble || theirs.preamble === mine.preamble) preamble = mine.preamble;
    else {
      preamble = mine.preamble;
      clashes.push({ key: PREAMBLE, name: 'the top of the file' });
    }
  } else if (theirs.preamble !== base.preamble) fromDisk.push('the top of the file');
  const preambleEnds = (preamble === theirs.preamble ? theirs : mine).preambleEnds;
  return { doc: { ...theirs, preamble, preambleEnds, sections: order.seq.map((k) => chosen.get(k) as Section) }, clashes, fromDisk };
};

/** Names of the sections that differ between two versions (what a plain take brings in). */
const changedNames = (a: ScriptDoc, b: ScriptDoc): string[] => {
  const A = new Map(keyed(a).map((k) => [k.key, k.text]));
  const out = keyed(b)
    .filter((k) => A.get(k.key) !== k.text)
    .map((k) => k.name);
  for (const k of keyed(a)) if (!keyed(b).some((x) => x.key === k.key)) out.push(k.name);
  if (a.preamble !== b.preamble) out.push('the top of the file');
  return out;
};

/**
 * Settle a script clash with the file's version of that part (mutates `doc`, an
 * immer draft or a copy). Given the scene both sides agree on (the clash's
 * `base`), only the paragraphs (and heading) both changed take the file's; this
 * editor's other edits there stay. A cue the clash `moved` goes on the file's
 * word in this editor's copy of its paragraph.
 */
export const takeScriptPart = (doc: ScriptDoc, key: string, theirs: ScriptDoc, base?: Section, cues?: string[], moved?: string[]) => {
  /** Where each cue is: its scene's key, the paragraph's place in it, and its text. The first, if it's on more than one. */
  const places = (d: ScriptDoc) => {
    const out = new Map<string, { key: string; index: number; text: string }>();
    for (const k of keyed(d)) if (k.section.kind === 'scene') k.section.blocks.forEach((b, index) => { for (const id of voCues(b.text)) if (!out.has(id)) out.set(id, { key: k.key, index, text: b.text }); });
    return out;
  };
  const was = places(doc);
  const inFile = places(theirs);
  const fileCount = cueCount(scenesOf(theirs));
  // The file's lines with every comment typed out: a line of this tab's is the file's line by its words and cues.
  const fileLines = new Set(scenesOf(theirs).flatMap((x) => x.blocks.flatMap((y) => y.text.split('\n'))).map(typedOut));
  const placed = takePart(doc, key, theirs, base, moved);
  /** The VO paragraph in scene `key` reading one of `texts`, nearest `index`: [section, block] indexes. */
  const find = (key: string, texts: string[], index: number): [number, number] | undefined => {
    const i = keyed(doc).findIndex((k) => k.key === key);
    const x = doc.sections[i];
    if (x?.kind !== 'scene') return undefined;
    let best = -1;
    x.blocks.forEach((y, j) => {
      if (y.kind === 'vo' && y.text.trim() && texts.includes(y.text) && (best < 0 || Math.abs(j - index) < Math.abs(best - index))) best = j;
    });
    return best >= 0 ? [i, best] : undefined;
  };
  // New sections and blocks, not edits in place: a section just taken can be the file's own, frozen.
  const rewrite = (fn: (y: ScriptBlock, i: number, j: number) => string) => {
    doc.sections = doc.sections.map((x, i) => {
      if (x.kind !== 'scene') return x;
      const blocks = x.blocks.map((y, j) => {
        const text = fn(y, i, j);
        return text === y.text ? y : { ...y, text };
      });
      return blocks.some((y, j) => y !== x.blocks[j]) ? { ...x, blocks } : x;
    });
  };
  // A cue the file has once, in what was just taken: on the file's word, and nowhere else, wherever this tab had it
  // (another scene too). However the clash came about: a cue clash, a paragraph both edited, a scene deleted here.
  const taken = key === ALL ? scenesOf(theirs) : [keyed(theirs).find((k) => k.key === key)?.section].filter((x): x is SceneSection => x?.kind === 'scene');
  const brought = new Set([...(cues ?? []), ...taken.flatMap((x) => x.blocks.flatMap((b) => voCues(b.text)))]);
  for (const cue of brought) {
    const at = inFile.get(cue);
    if (!at || fileCount.get(cue) !== 1) continue;
    const marker = cueMarker(cue);
    const keepAt = find(at.key, [at.text, placed.get(cue) ?? at.text], at.index);
    if (!keepAt) continue;
    // Line by line, as the lock compares: typed out of a line the file has as typed (this tab's copy of it, the cue
    // moved off); or else the marker only.
    const off = (t: string) =>
      t
        .split('\n')
        .flatMap((l) => {
          if (!l.includes(marker)) return [l];
          const rest = fileLines.has(typedOut(l)) ? untype(l, marker) : unmark(l, marker);
          return rest.trim() ? [rest] : [];
        })
        .join('\n');
    rewrite((y, i, j) => (y.text.includes(marker) && !(i === keepAt[0] && j === keepAt[1]) ? off(y.text) : y.text));
  }
  // A cue this tab had, on a paragraph the file's way just replaced or took out, and the file has once: on the file's
  // paragraph if this tab has it as it reads there without the cue, or else back on this tab's as it was. Exact
  // matches in that scene only: a cue on no word shows on the Stage shelf, one on the wrong paragraph wouldn't.
  const now = cueCount(scenesOf(doc));
  for (const [cue, mine] of was) {
    const at = inFile.get(cue);
    if (now.get(cue) || !at || fileCount.get(cue) !== 1) continue;
    const marker = cueMarker(cue);
    for (const where of [at, mine]) {
      const put = find(where.key, bareOf(where.text, marker), where.index);
      if (!put) continue;
      rewrite((y, i, j) => (i === put[0] && j === put[1] ? where.text : y.text));
      break;
    }
  }
  // A cue the clash named, still on no word (this tab deleted the paragraph the file has it on): the file's paragraph
  // comes back, after the one the file has before it, as the clash said it would.
  for (const cue of cues ?? []) {
    const at = inFile.get(cue);
    if (cueCount(scenesOf(doc)).get(cue) || !at || fileCount.get(cue) !== 1 || (key !== ALL && at.key !== key)) continue;
    const i = keyed(doc).findIndex((k) => k.key === at.key);
    const x = doc.sections[i];
    const t = keyed(theirs).find((k) => k.key === at.key)?.section;
    if (x?.kind !== 'scene' || t?.kind !== 'scene') continue;
    const before = at.index > 0 ? x.blocks.findIndex((y) => y.text === t.blocks[at.index - 1].text) : -1;
    const pos = at.index === 0 ? 0 : before >= 0 ? before + 1 : Math.min(at.index, x.blocks.length);
    doc.sections = doc.sections.map((y, k) => (k === i ? { ...x, blocks: [...x.blocks.slice(0, pos), t.blocks[at.index], ...x.blocks.slice(pos)] } : y));
  }
};

/** How many times each cue is marked in these scenes. */
const cueCount = (secs: (Section | null | undefined)[]) => {
  const n = new Map<string, number>();
  for (const x of secs) if (x?.kind === 'scene') for (const b of x.blocks) for (const c of voCues(b.text)) n.set(c, (n.get(c) ?? 0) + 1);
  return n;
};

/**
 * A cue's marker out of a paragraph: the marker only, so a line keeps its spacing (the VO lock compares a kept line
 * with its comments taken out and nothing else), or its line when it had one to itself. As vo-ops' `unmarked` does.
 */
const unmark = (text: string, marker: string) =>
  text
    .split('\n')
    .flatMap((l) => {
      if (!l.includes(marker)) return [l];
      const rest = l.split(marker).join('');
      return rest.trim() ? [rest] : [];
    })
    .join('\n');

/** A cue's marker out of a paragraph as one would type it: with the space after it (before it, at a line's end). */
const untype = (text: string, marker: string) =>
  text
    .split('\n')
    .flatMap((l) => {
      if (!l.includes(marker)) return [l];
      const rest = l.endsWith(` ${marker}`) ? l.slice(0, -marker.length - 1) : l.replace(`${marker} `, '').replace(marker, '');
      return rest.trim() ? [rest] : [];
    })
    .join('\n');

/** A line with every comment taken out as one would type it. */
const typedOut = (l: string) => [...l.matchAll(/%%[\s\S]*?%%/g)].reduce((x, m) => untype(x, m[0]), l);

/** A paragraph as it reads without a cue's marker: as unmark leaves it, or as typed. */
const bareOf = (text: string, marker: string) => [...new Set([unmark(text, marker), untype(text, marker)])].filter((x) => x.trim());

/**
 * A paragraph's words, comments and the new-VO tag left out (a comment ends a word, as in `voTokens`): bare, and where
 * each is. Its `%%`s pair as its file pairs them (`pctMasked`): one left over is a word's, and a cue after it a cue.
 */
const spans = (text: string) =>
  [...pctMasked(text).replace(/%%[\s\S]*?%%|\[NEW VO[^\]\n]*\]/g, (x) => ' '.repeat(x.length)).matchAll(/\S+/g)].map((x) => ({
    w: x[0].toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ''),
    at: x.index ?? 0,
    end: (x.index ?? 0) + x[0].length,
  }));

/** Which word a marker at `at` lands on: the first after it (the count of words, after the last). */
const landsOn = (ws: ReturnType<typeof spans>, at: number) => {
  const n = ws.findIndex((x) => x.at > at);
  return n < 0 ? ws.length : n;
};

/**
 * Which of words `b` stands for word `k` of words `a`, by their place among the words both have: a word a longest
 * common run can pair it with, else as many words on from the last word before it that a run pairs (no further than
 * the next). Of several, the one nearest that.
 */
const wordFor = (a: string[], b: string[], k: number): number => {
  const [n, m] = [a.length, b.length];
  const pairs = lcs(a, b).filter(([x]) => x !== k);
  const prev = pairs.filter(([x]) => x < k).pop();
  const next = pairs.find(([x]) => x > k);
  const guess = Math.min(prev ? prev[1] + k - prev[0] : k, next ? next[1] : m);
  // Longest common runs of the words before (P) and after (S) each pair of places: a run as long that pairs word k.
  const P = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  const S = Array.from({ length: n + 2 }, () => new Array<number>(m + 2).fill(0));
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) P[i][j] = a[i - 1] === b[j - 1] ? P[i - 1][j - 1] + 1 : Math.max(P[i - 1][j], P[i][j - 1]);
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) S[i][j] = a[i] === b[j] ? S[i + 1][j + 1] + 1 : Math.max(S[i + 1][j], S[i][j + 1]);
  const ys = b.flatMap((w, y) => (w === a[k] && P[k][y] + 1 + S[k + 1][y + 1] === S[0][0] ? [y] : []));
  return ys.length ? ys.reduce((x, y) => (Math.abs(y - guess) < Math.abs(x - guess) ? y : x)) : guess;
};

/**
 * `mine`, this tab's copy of the file's paragraph `file`, with `marker` where the file has it: on the word it lands on
 * there (`wordFor`), or after the last word. A line this tab left as the file has it, but for the marker, takes the
 * file's line, as the VO lock compares lines. In a line it changed, the marker goes back where taking it out left the
 * file's spacing (after the same kind of thing: the start, a word, or a comment or the tag); else as typed, with the
 * file's spacing after it (before it, after the last word). One already on that word stays.
 */
const cueInto = (mine: string, file: string, marker: string): string => {
  const own = unmark(mine, marker);
  const [fw, mw] = [spans(file), spans(own)];
  const at = file.indexOf(marker);
  const k = landsOn(fw, at);
  const j = k === fw.length ? mw.length : wordFor(fw.map((x) => x.w), mw.map((x) => x.w), k);
  if (mine.includes(marker) && landsOn(spans(mine), mine.indexOf(marker)) === j) return mine;
  const w = mw[j];
  const to = w ? w.at : own.length;
  const lineOf = (t: string, i: number) => t.slice(0, i).split('\n').length - 1;
  const [fl, ol] = [file.split('\n'), own.split('\n')];
  const [a, b] = [lineOf(file, at), lineOf(own, to)];
  const before = (ws: typeof fw, t: string, line: number, i: number) => ws.filter((x) => x.at < i && lineOf(t, x.at) === line).length;
  const bare = unmark(fl[a], marker);
  if (bare && ol[b] === bare && before(fw, file, a, at) === before(mw, own, b, to)) return [...ol.slice(0, b), fl[a], ...ol.slice(b + 1)].join('\n');
  const pre = /\s*$/.exec(file.slice(0, at))![0];
  const post = /^\s*/.exec(file.slice(at + marker.length))![0];
  const gap = /\s*$/.exec(own.slice(0, to))![0];
  const kind = (t: string) => (!t ? 0 : /(%%|\[NEW VO[^\]\n]*\])$/.test(t) ? 1 : 2);
  if (gap === pre + post && kind(file.slice(0, at - pre.length)) === kind(own.slice(0, to - gap.length))) return own.slice(0, to - post.length) + marker + own.slice(to - post.length);
  if (!w) return own.replace(/\s+$/, '') + pre + marker;
  // On a line of its own above only where the word starts a line: elsewhere that would land on another word.
  if (post.includes('\n') && (j === 0 || own.slice(mw[j - 1].end, to).includes('\n'))) {
    const ls = own.lastIndexOf('\n', to - 1) + 1;
    return own.slice(0, ls) + marker + '\n' + own.slice(ls);
  }
  return own.slice(0, to) + marker + (post.includes('\n') ? ' ' : post) + own.slice(to);
};

const nonEmptyAt = (xs: ScriptBlock[]) => xs.flatMap((x, i) => (x.text.trim() ? [i] : []));

/**
 * The file's paragraphs in `theirs` that carry `moved` cues, each with the paragraph of `base` that reads as it does
 * with those markers out: the one that does (a clash's base has the file's paragraph so), or of twins, the one
 * mergeScene's diff pairs it with as an edit, so a twin elsewhere is never taken for it. [block index in theirs, block
 * index in base, the cues].
 */
const bareTwins = (base: SceneSection, theirs: SceneSection, moved: string[]): [number, number, string[]][] => {
  if (!moved.length) return [];
  const [ib, it] = [nonEmptyAt(base.blocks), nonEmptyAt(theirs.blocks)];
  const [nb, nt] = [ib.map((i) => base.blocks[i]), it.map((i) => theirs.blocks[i])];
  let edits: Map<number, number> | undefined;
  return nt.flatMap((p, s) => {
    const here = moved.filter((c) => p.text.includes(cueMarker(c)));
    const bare = here.reduce((x, c) => unmark(x, cueMarker(c)), p.text);
    const reads = here.length ? nb.flatMap((x, b) => (x.kind === p.kind && x.text === bare ? [b] : [])) : [];
    if (reads.length > 1) edits ??= new Map(hunks(nb, nt, keptOf(nb, nt), false).flatMap((h) => (h.b1 === h.b0 + 1 && h.s1 === h.s0 + 1 ? [[h.s0, h.b0] as const] : [])));
    const b = reads.length === 1 ? reads[0] : reads.find((x) => edits?.get(s) === x);
    return b === undefined ? [] : [[it[s], ib[b], here] as [number, number, string[]]];
  });
};

/**
 * Ready a cue clash's scene for "use the file's". Its base has the file's paragraph with the `moved` cues' markers out,
 * so once this tab changes that paragraph's words both sides changed it, and the file's would win whole, though the
 * clash said only that the cue moves. So the base takes the file's paragraph, and this tab's copy of it (an edit of
 * that one paragraph that reads as one) gets the markers at the file's words, unless its words (and this tab's cues)
 * are the file's still. `placed`: each cue's paragraph as it then reads.
 */
const cuesOnto = (base: SceneSection, mine: SceneSection, theirs: SceneSection, moved: string[]) => {
  const placed = new Map<string, string>();
  const [B, M] = [[...base.blocks], [...mine.blocks]];
  const [ib, im] = [nonEmptyAt(B), nonEmptyAt(M)];
  const [nb, nm] = [ib.map((i) => B[i]), im.map((i) => M[i])];
  // As mergeScene diffs it. Kept as it was here, the file's paragraph goes in as it is; split, joined or deleted, too.
  const kept = keptOf(nb, nm);
  const hs = hunks(nb, nm, kept, true);
  for (const [at, bAt, here] of bareTwins(base, theirs, moved)) {
    const bi = ib.indexOf(bAt);
    const h = kept.some(([x]) => x === bi) ? undefined : hs.find((x) => x.b0 === bi && x.b1 === bi + 1 && x.s1 === x.s0 + 1);
    // Paired only by place, not by its words, it is no edit of that paragraph: taking the file's way twice would differ.
    if (!h || !alike(nb[bi], nm[h.s0])) continue;
    const p = theirs.blocks[at];
    const was = nm[h.s0].text;
    // Its words (and this tab's cues) still the file's: the plain merge takes the file's paragraph, as it is.
    if (voKey(was) === voKey(p.text) && voCues(was).every((c) => voCues(p.text).includes(c))) continue;
    const text = here.reduce((x, c) => cueInto(x, p.text, cueMarker(c)), was);
    B[bAt] = p;
    M[im[h.s0]] = { ...nm[h.s0], text };
    for (const c of here) placed.set(c, text);
  }
  return { base: { ...base, blocks: B }, mine: { ...mine, blocks: M }, placed };
};

/** Take the file's side of a part (see takeScriptPart). Returns where `moved` cues went into this tab's words. */
const takePart = (doc: ScriptDoc, key: string, theirs: ScriptDoc, base?: Section, moved: string[] = []): Map<string, string> => {
  const none = new Map<string, string>();
  if (key === ALL) {
    doc.preamble = theirs.preamble;
    doc.preambleEnds = theirs.preambleEnds;
    doc.noFinalNewline = theirs.noFinalNewline;
    doc.sections = theirs.sections;
    return none;
  }
  if (key === PREAMBLE) {
    doc.preamble = theirs.preamble;
    doc.preambleEnds = theirs.preambleEnds;
    return none;
  }
  const KT = keyed(theirs);
  const KD = keyed(doc);
  if (key === ORDER) {
    const byKey = new Map(KD.map((k) => [k.key, k.section]));
    const seq = KT.map((k) => k.key).filter((k) => byKey.has(k));
    for (const k of KD.map((x) => x.key)) if (!seq.includes(k)) placeAfter(seq, KD.map((x) => x.key), k);
    doc.sections = seq.map((k) => byKey.get(k) as Section);
    return none;
  }
  const t = KT.find((k) => k.key === key)?.section;
  const i = KD.findIndex((k) => k.key === key);
  const d = i >= 0 ? doc.sections[i] : undefined;
  if (t && d && base && t.kind === 'scene' && d.kind === 'scene' && base.kind === 'scene') {
    const c = cuesOnto(base, (isDraft(d) ? current(d) : d) as SceneSection, t, moved);
    doc.sections[i] = mergeScene(c.base, c.mine, t, 'theirs').scene;
    return c.placed;
  } else if (t && i >= 0) doc.sections[i] = t;
  else if (t) {
    const keys = KD.map((k) => k.key);
    placeAfter(keys, KT.map((k) => k.key), key);
    doc.sections.splice(keys.indexOf(key), 0, t);
  } else if (i >= 0) doc.sections.splice(i, 1);
  return none;
};

/* ----------------------------------------------------------------- staging */

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => !!x && typeof x === 'object' && !Array.isArray(x);
/** An array whose items all carry an id (elements, steps, camera shots): merged item by item. */
const isIdArray = (x: unknown): x is { id: string }[] => Array.isArray(x) && x.every((v) => isObj(v) && typeof v.id === 'string');

/** Derived from the script and the takes: never a clash, re-made by the sync after the merge. */
const derived = (path: string[], k: string) => (path.length === 0 && k === 'order') || (path.length === 2 && path[0] === 'scenes' && (k === 'timing' || k === 'title'));

/** Deep equality that skips derived keys and stops at shared references (immer keeps unchanged parts shared). */
const eq = (a: unknown, b: unknown, path: string[] = []): boolean => {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === (b as unknown[]).length && a.every((x, i) => eq(x, (b as unknown[])[i], [...path, String(i)]));
  const keys = (o: Obj) => Object.keys(o).filter((k) => o[k] !== undefined && !derived(path, k));
  const ka = keys(a as Obj);
  const kb = keys(b as Obj);
  return ka.length === kb.length && ka.every((k) => eq((a as Obj)[k], (b as Obj)[k], [...path, k]));
};

/**
 * The unit a staging clash is settled at: an element (or camera shot) by id,
 * else a scene field, else a top-level field. Finer edits merge; two edits to
 * the same unit clash.
 */
const unit = (path: string[]): string[] => {
  if (path[0] === 'scenes') return path.slice(0, path[2] === 'elements' || path[2] === 'camera' ? 4 : 3);
  return path.slice(0, 2);
};
const keyOf = (path: string[]) => JSON.stringify(unit(path));

interface Ctx {
  keep: Set<string>;
  /** The held clashes' agreed parts (`Clash.was`), by key. */
  held?: Map<string, unknown>;
  /** The kept clash keys as paths (with any '#order' segment), to spot one below the current path. */
  keepPaths: string[][];
  clashes: string[][];
  fromDisk: string[][];
}

const merge3 = (b: unknown, m: unknown, t: unknown, path: string[], c: Ctx): unknown => {
  const atUnit = path.length > 0 && unit(path).length === path.length;
  if (atUnit && c.keep.has(keyOf(path)) && !eq(m, t, path)) {
    // Held, and agreed on as it was found: merged again against that, field by field. Held without it: mine stays whole.
    if (!c.held?.has(keyOf(path))) {
      c.clashes.push(path);
      return m;
    }
    b = c.held.get(keyOf(path));
  }
  // A clash still waiting somewhere below: no shortcut here, or a change elsewhere would settle it unseen.
  const waiting = c.keepPaths.some((k) => k.length > path.length && path.every((seg, i) => k[i] === seg));
  if (waiting && eq(m, t, path)) return m;
  if (!waiting && eq(m, b, path)) {
    if (!eq(t, b, path)) c.fromDisk.push(path);
    return t;
  }
  if (!waiting && (eq(t, b, path) || eq(m, t, path))) return m;
  if (isObj(m) && isObj(t) && (isObj(b) || b === undefined)) {
    const bb = (b ?? {}) as Obj;
    const out: Obj = {};
    for (const k of new Set([...Object.keys(bb), ...Object.keys(m), ...Object.keys(t)])) {
      // Derived parts come from mine; the sync re-makes them.
      const v = derived(path, k) ? (m[k] ?? t[k]) : merge3(bb[k], m[k], t[k], [...path, k], c);
      if (v !== undefined) out[k] = v;
    }
    return out;
  }
  if (isIdArray(m) && isIdArray(t) && (b === undefined || isIdArray(b))) {
    const bb = (b ?? []) as { id: string }[];
    const by = (xs: { id: string }[]) => new Map(xs.map((x) => [x.id, x]));
    const B = by(bb);
    const M = by(m);
    const T = by(t);
    const items = new Map<string, unknown>();
    for (const id of new Set([...B.keys(), ...M.keys(), ...T.keys()])) {
      const v = merge3(B.get(id), M.get(id), T.get(id), [...path, id], c);
      if (v !== undefined) items.set(id, v);
    }
    const ids = (xs: { id: string }[]) => xs.map((x) => x.id);
    const order = mergeOrder(ids(bb), ids(m), ids(t), (id) => items.has(id));
    // Two different restackings of the same scene: the layer order is the clash (and stays one until settled).
    const orderKey = JSON.stringify([...path, '#order']);
    const sameOrder = ids(m).filter((id) => T.has(id)).join() === ids(t).filter((id) => M.has(id)).join();
    if (order.clash || (c.keep.has(orderKey) && !sameOrder)) {
      c.clashes.push([...path, '#order']);
      return ids(m).filter((id) => items.has(id)).concat(order.seq.filter((id) => !M.has(id))).map((id) => items.get(id));
    }
    return order.seq.map((id) => items.get(id));
  }
  c.clashes.push(path);
  return m;
};

/** An unnamed instance goes by its doc's name, when the library is at hand. */
const elementLabel = (e: DocElement | undefined, lib?: Library) =>
  !e
    ? 'an element'
    : (e.name ??
      (e.type === 'text' || e.type === 'pill'
        ? `“${e.text.slice(0, 20)}”`
        : (e.type === 'instance' && lib && findLibraryDoc(lib, e.ref)?.name) || elementDef(e.type)?.name?.(e, { args: {}, layer: [] }) || e.type));

/** The value at a staging path (arrays with ids by id). */
const getAt = (doc: unknown, path: string[]): unknown => {
  let x = doc;
  for (const seg of path) x = Array.isArray(x) ? x.find((v) => isObj(v) && v.id === seg) : isObj(x) ? x[seg] : undefined;
  return x;
};
const show = (v: unknown) => (v === undefined ? 'none' : typeof v === 'number' ? String(Math.round(v * 100) / 100) : typeof v === 'string' ? `“${v.slice(0, 30)}”` : 'changed');

/** What the file has at a clash: deleted, or the field with both values. Of a part deleted here, what the file added to it and changed. */
const lessonDetail = (p: string[], u: string[], mine: unknown, theirs: unknown, base?: unknown, lib?: Library): string => {
  if (p[p.length - 1] === '#order') return 'the file stacks the layers differently';
  const t = getAt(theirs, p);
  if (getAt(theirs, u) === undefined) return 'deleted in the file';
  if (getAt(mine, u) === undefined) {
    const made = madeInFile(u, base, theirs, lib);
    return `deleted here${made ? `; the file ${made}` : ''}`;
  }
  const field = p.slice(u.length).join('.');
  return `${field ? `${field}: ` : ''}here ${show(getAt(mine, p))}, in the file ${show(t)}`;
};

/** What the file did to part `u` since `base`: “added “b9” and changed “n2””, by element (or camera shot) and field. */
const madeInFile = (u: string[], base: unknown, theirs: unknown, lib?: Library): string => {
  const b = getAt(base, u);
  const t = getAt(theirs, u);
  if (!isObj(b) || !isObj(t)) return '';
  const known = partIds(base);
  const added: string[] = [];
  const moved: string[] = [];
  const changed: string[] = [];
  for (const k of new Set([...Object.keys(b), ...Object.keys(t)])) {
    if (derived(u, k)) continue;
    const bk = b[k] ?? [];
    const tk = t[k] ?? [];
    if (isIdArray(bk) && isIdArray(tk) && (bk.length || tk.length)) {
      const was = new Map(bk.map((x) => [x.id, x]));
      const name = (x: { id: string }) => (k === 'elements' ? elementLabel(x as DocElement, lib) : k === 'camera' ? 'a camera shot' : x.id);
      for (const x of tk) {
        if (!was.has(x.id)) (known.has(x.id) ? moved : added).push(name(x));
        else if (!eq(was.get(x.id), x, [...u, k, x.id])) changed.push(name(x));
      }
    } else if (!eq(b[k], t[k], [...u, k])) changed.push((PARTS as readonly string[]).includes(u[u.length - 2]) ? k : `its ${k}`);
  }
  return listed([added.length ? `added ${listed(added)}` : '', moved.length ? `moved in ${listed(moved)}` : '', changed.length ? `changed ${listed(changed)}` : ''].filter(Boolean));
};

/** What a staging path is called in a banner or a toast. */
const pathName = (p: string[], mine: LessonDoc, theirs: LessonDoc, lib?: Library): string => {
  if (p[0] === 'scenes' && p[1]) {
    const sc = mine.scenes[p[1]] ?? theirs.scenes[p[1]];
    const title = sc?.title ?? p[1];
    if (p[2] === 'elements' && p[3] === '#order') return `${title}: the layer order`;
    if (p[2] === 'elements' && p[3]) {
      const e = (mine.scenes[p[1]]?.elements ?? []).find((x) => x.id === p[3]) ?? (theirs.scenes[p[1]]?.elements ?? []).find((x) => x.id === p[3]);
      return `${title}: ${elementLabel(e, lib)}`;
    }
    if (p[2] === 'camera') return `${title}: the camera`;
    return p[2] ? `${title} (${p[2]})` : title;
  }
  if (p[0] === 'video') return 'the video flow';
  return p.join('.') || 'the video';
};

/* Elements and camera shots that moved between scenes (a merge, a split, a dropped scene's staging moved) keep their ids. */

const PARTS = ['elements', 'camera'] as const;
type PartKind = (typeof PARTS)[number];
/** Each element's and camera shot's scenes (one, unless a paste kept its id), by `kind/id`. */
const placesOf = (l: LessonDoc): Map<string, string[]> => {
  const out = new Map<string, string[]>();
  for (const [sid, sc] of Object.entries(l.scenes ?? {}))
    for (const k of PARTS)
      for (const x of (sc?.[k] ?? []) as { id: string }[]) {
        const key = `${k}/${x.id}`;
        out.set(key, [...(out.get(key) ?? []), sid]);
      }
  return out;
};
type Moves = Map<string, { from: string; to: string }>;
const partsIn = (sc: SceneDoc | undefined, k: PartKind) => (sc?.[k] ?? []) as { id: string }[];

/**
 * `l` with each part `moves` names taken out of the scene it is in and put in the one it moved to, after what comes
 * before it there in `like`. A scene `l` lacks is made as `like` has it, holding only what moved in (the new half of a
 * split). A copy; `l` itself when nothing moves.
 */
const moveParts = (l: LessonDoc, moves: Moves, like: LessonDoc): LessonDoc => {
  if (!moves.size) return l;
  const scenes = { ...l.scenes };
  for (const [key, { from, to }] of moves) {
    const k = key.slice(0, key.indexOf('/')) as PartKind;
    const id = key.slice(k.length + 1);
    const x = partsIn(scenes[from], k).find((v) => v.id === id);
    if (!x || !like.scenes[to]) continue;
    scenes[from] = { ...scenes[from], [k]: partsIn(scenes[from], k).filter((v) => v.id !== id) };
    const dst = scenes[to] ?? { ...like.scenes[to], elements: [], camera: [] };
    const ids = partsIn(dst, k).map((v) => v.id);
    placeAfter(ids, partsIn(like.scenes[to], k).map((v) => v.id), id);
    const items = [...partsIn(dst, k)];
    items.splice(ids.indexOf(id), 0, x);
    scenes[to] = { ...dst, [k]: items };
  }
  return { ...l, scenes };
};

/**
 * Parts one side moved to another scene while the other side left them where they were: the other side's copy and the
 * base move with them, so an edit the other side made to one meets it where it went (merged field by field) rather than
 * clashing with the scene it left, and is neither lost with that scene nor doubled when the file's version comes back.
 * Parts both moved to the same scene move in the base only. Not into a scene the other side deleted: that clashes.
 */
const followMoves = (base: LessonDoc, mine: LessonDoc, theirs: LessonDoc): [LessonDoc, LessonDoc, LessonDoc] => {
  const B = placesOf(base);
  const M = placesOf(mine);
  const T = placesOf(theirs);
  const byMine: Moves = new Map();
  const byTheirs: Moves = new Map();
  const byBoth: Moves = new Map();
  // Into a scene the base has only if the other side has it too; into one the base lacks (made by the move) only if the other side lacks it too.
  const open = (to: string, other: LessonDoc) => !!base.scenes[to] === !!other.scenes[to];
  for (const [key, bs] of B) {
    const ms = M.get(key);
    const ts = T.get(key);
    if (bs.length !== 1 || ms?.length !== 1 || ts?.length !== 1) continue;
    const [b, m, t] = [bs[0], ms[0], ts[0]];
    if (m !== b && t === b && open(m, theirs)) byMine.set(key, { from: b, to: m });
    else if (t !== b && m === b && open(t, mine)) byTheirs.set(key, { from: b, to: t });
    else if (m !== b && m === t && base.scenes[m]) byBoth.set(key, { from: b, to: m });
  }
  return [moveParts(moveParts(moveParts(base, byMine, mine), byTheirs, theirs), byBoth, mine), moveParts(mine, byTheirs, theirs), moveParts(theirs, byMine, mine)];
};

/** `theirs` with each part `here` has in another scene put there (followMoves, from this tab's side): to take or compare the file's version of it. */
const toward = (here: LessonDoc, theirs: LessonDoc): LessonDoc => {
  const H = placesOf(here);
  const moves: Moves = new Map();
  for (const [key, ts] of placesOf(theirs)) {
    const hs = H.get(key);
    if (ts.length === 1 && hs?.length === 1 && hs[0] !== ts[0]) moves.set(key, { from: ts[0], to: hs[0] });
  }
  return moveParts(theirs, moves, here);
};

/**
 * Of a scene this tab deleted (merged into another, its staging moved or discarded) and the file changed, what the file
 * added to it: kept, as staging for a scene the script no longer has, while the clash waits and on Keep mine, so
 * neither choice loses it. What this tab moved out of it went where it went, the file's edits with it (followMoves).
 */
const fileAdded = (b: SceneDoc | undefined, t: SceneDoc | undefined, known: Set<string>): SceneDoc | undefined => {
  if (!b || !t) return undefined;
  const elements = t.elements.filter((e) => !known.has(e.id));
  const camera = (t.camera ?? []).filter((x) => !known.has(x.id));
  return elements.length || camera.length ? { ...t, elements, camera } : undefined;
};

/** The ids of a video's elements and camera shots, whichever scene has them. */
const partIds = (l: unknown): Set<string> => new Set(isObj(l) && isObj(l.scenes) ? [...placesOf(l as unknown as LessonDoc).keys()].map((k) => k.slice(k.indexOf('/') + 1)) : []);

export const mergeLesson = (base0: LessonDoc, mine0: LessonDoc, theirs0: LessonDoc, keep: Set<string> = new Set(), lib?: Library, held?: Map<string, unknown>): Merged<LessonDoc> => {
  const [base, mine, theirs] = followMoves(base0, mine0, theirs0);
  const c: Ctx = { keep, held, keepPaths: [...keep].map((k) => JSON.parse(k) as string[]), clashes: [], fromDisk: [] };
  const doc = merge3(base, mine, theirs, [], c) as LessonDoc;
  // New to the video: not what the file moved in from a scene the base or this merge has it in.
  let known: Set<string> | undefined;
  for (const p of c.clashes) {
    if (p.length !== 2 || p[0] !== 'scenes' || mine.scenes[p[1]]) continue;
    known ??= new Set([...partIds(base), ...partIds(doc)]);
    const kept = fileAdded(base.scenes[p[1]], theirs.scenes[p[1]], known);
    // A clash below `scenes` means merge3 made the merged video and its scenes afresh: they're this merge's own.
    if (kept) doc.scenes[p[1]] = kept;
  }
  const named = (ps: string[][]) => {
    const seen = new Map<string, Clash>();
    for (const p of ps) {
      const u = p[p.length - 1] === '#order' ? p : unit(p);
      const key = JSON.stringify(u);
      const had = seen.get(key);
      if (had) had.paths?.push(p);
      else seen.set(key, { key, name: pathName(u, mine, theirs, lib), detail: lessonDetail(p, u, mine, theirs, base, lib), paths: [p] });
    }
    return [...seen.values()];
  };
  return { doc, clashes: agreedOn(named(c.clashes), base, doc, theirs, held), fromDisk: [...new Set(named(c.fromDisk).map((x) => x.name))] };
};

/**
 * Each clash with what both sides agree on there (`Clash.was`): where the merged part and the file read the same, that;
 * elsewhere what the base (or the held clash's own agreed part) had. The file hasn't seen this tab's edits to the part
 * while it's held, so they stay this tab's edits on the next merge rather than look like the file undoing them.
 */
const agreedOn = <C extends Clash>(clashes: C[], base: unknown, doc: unknown, theirs: unknown, held?: Map<string, unknown>): C[] =>
  clashes.map((x) => {
    const u = JSON.parse(x.key) as string[];
    if (u[u.length - 1] === '#order') return x;
    // An order this clash covers (a library doc's clashes take in their parts' orders) is still to settle: as it was.
    const orders = new Set((x.paths ?? []).filter((p) => p[p.length - 1] === '#order').map((p) => p.slice(u.length, -1).join('.')));
    return { ...x, was: agreed(held?.has(x.key) ? held.get(x.key) : getAt(base, u), getAt(doc, u), getAt(theirs, u), [], orders) };
  });

const agreed = (b: unknown, d: unknown, t: unknown, at: string[] = [], orders = new Set<string>()): unknown => {
  if (JSON.stringify(d) === JSON.stringify(t)) return structuredClone(t);
  if (isObj(d) && isObj(t) && (isObj(b) || b === undefined)) {
    const bo = (b ?? {}) as Obj;
    const out: Obj = {};
    for (const k of new Set([...Object.keys(bo), ...Object.keys(d), ...Object.keys(t)])) {
      const v = agreed(bo[k], d[k], t[k], [...at, k], orders);
      if (v !== undefined) out[k] = v;
    }
    return out;
  }
  if (isIdArray(d) && isIdArray(t) && (isIdArray(b) || b === undefined)) {
    const bb = b ?? [];
    const by = (xs: { id: string }[], id: string) => xs.find((x) => x.id === id);
    const ids = (xs: { id: string }[]) => xs.map((x) => x.id);
    // The file's order, unless the clash covers it: then the base's, with what only the file has after what comes
    // before it there.
    let order = [...new Set([...ids(t), ...ids(bb)])];
    if (orders.has(at.join('.'))) {
      order = ids(bb);
      ids(t).forEach((id, k) => {
        if (order.includes(id)) return;
        const prev = ids(t).slice(0, k).reverse().find((p) => order.includes(p));
        order.splice(prev === undefined ? 0 : order.indexOf(prev) + 1, 0, id);
      });
    }
    return order.map((id) => agreed(by(bb, id), by(d, id), by(t, id), [...at, id], orders)).filter((x) => x !== undefined);
  }
  return structuredClone(b);
};

type Part3 = LessonDoc | LibraryDoc | SceneTemplateDoc;

/**
 * Settle a staging (or library doc) clash with the file's version (mutates
 * `doc`, an immer draft): of the fields both sides changed (`paths`) when the
 * clash has them, else of the whole part. The file's version is read with
 * what this tab moved between scenes where this tab put it (followMoves), so
 * it neither doubles it nor deletes it; a scene the file deleted stays deleted.
 */
export const takeLessonPart = (doc: Part3, key: string, theirs: Part3, paths?: string[][]) => {
  const lessons = 'scenes' in doc && 'scenes' in theirs;
  const moved = lessons ? toward((isDraft(doc) ? current(doc) : doc) as LessonDoc, theirs as LessonDoc) : theirs;
  for (const p of paths?.length ? paths : [JSON.parse(key) as string[]]) takeAt(doc, p, lessons && p.length === 2 && p[0] === 'scenes' && !(theirs as LessonDoc).scenes[p[1]] ? theirs : moved);
};

const takeAt = (doc: Part3, path: string[], theirs: Part3): void => {
  let mineAt: unknown = doc;
  let theirsAt: unknown = theirs;
  const step = (x: unknown, seg: string) => (Array.isArray(x) ? x.find((v) => isObj(v) && v.id === seg) : isObj(x) ? x[seg] : undefined);
  for (let j = 0; j < path.length - 1; j++) {
    mineAt = step(mineAt, path[j]);
    theirsAt = step(theirsAt, path[j]);
    // A field of something one side doesn't have (the file deleted the element): the file's way is that whole thing.
    if (mineAt === undefined || theirsAt === undefined) return takeAt(doc, path.slice(0, j + 1), theirs);
  }
  const last = path[path.length - 1];
  if (last === '#order' && Array.isArray(mineAt) && Array.isArray(theirsAt)) {
    const ids = (theirsAt as { id: string }[]).map((x) => x.id);
    (mineAt as { id: string }[]).sort((a, b) => (ids.indexOf(a.id) + 1 || 1e9) - (ids.indexOf(b.id) + 1 || 1e9));
    return;
  }
  const value = step(theirsAt, last);
  const copy = value === undefined ? undefined : structuredClone(value);
  if (Array.isArray(mineAt)) {
    const arr = mineAt as { id: string }[];
    const i = arr.findIndex((v) => v.id === last);
    if (copy === undefined) {
      if (i >= 0) arr.splice(i, 1);
    } else if (i >= 0) arr[i] = copy as { id: string };
    else {
      const tIds = ((theirsAt as { id: string }[]) ?? []).map((x) => x.id);
      const keys = arr.map((x) => x.id);
      placeAfter(keys, tIds, last);
      arr.splice(keys.indexOf(last), 0, copy as { id: string });
    }
  } else if (isObj(mineAt)) {
    if (copy === undefined) delete mineAt[last];
    else mineAt[last] = copy;
  }
};

/** Whether a clashing staging (or library doc) part now reads the same in both. */
export const sameLessonPart = (a: LessonDoc | LibraryDoc | SceneTemplateDoc, b: LessonDoc | LibraryDoc | SceneTemplateDoc, key: string): boolean => {
  const path = JSON.parse(key) as string[];
  const step = (x: unknown, seg: string) => (Array.isArray(x) ? x.find((v) => isObj(v) && v.id === seg) : isObj(x) ? x[seg] : undefined);
  if (path[path.length - 1] === '#order') {
    let x: unknown = a;
    let y: unknown = b;
    for (const seg of path.slice(0, -1)) {
      x = step(x, seg);
      y = step(y, seg);
    }
    const ids = (v: unknown) => (Array.isArray(v) ? v.map((i) => (isObj(i) ? i.id : '')).join() : '');
    return ids(x) === ids(y);
  }
  let x: unknown = a;
  let y: unknown = b;
  for (const seg of path) {
    x = step(x, seg);
    y = step(y, seg);
  }
  return eq(x, y, path);
};

/**
 * Whether a staging (or library doc) clash is settled: the fields both changed (or the whole part) read the same in
 * both, an element or camera shot `a` moved to another scene read where `a` has it. A whole scene is compared as each
 * has it: one deleted here that the file changed stays a clash until one is picked, though what the file added to it
 * is kept here either way.
 */
export const sameClash = (a: Part3, b: Part3, c: Clash): boolean => {
  const moved = 'scenes' in a && 'scenes' in b ? toward(a, b) : b;
  return (c.paths?.length ? c.paths : [JSON.parse(c.key) as string[]]).every((p) => sameLessonPart(a, p.length > 2 && p[0] === 'scenes' ? moved : b, JSON.stringify(p)));
};

/** Whether a script clash is settled: taking the file's side of it would change nothing here. */
export const sameScriptClash = (doc: ScriptDoc, theirs: ScriptDoc, c: Clash): boolean => {
  const copy = { ...doc, sections: [...doc.sections] };
  takeScriptPart(copy, c.key, theirs, c.base, c.cues, c.moved);
  // The whole script, as the file's way would leave it: taking a part can move a cue off this tab's word elsewhere.
  const all = (d: ScriptDoc) => [d.preamble, ...keyed(d).map((k) => `${k.key}\u0000${k.text}`)].join('\u0001');
  return all(copy) === all(doc);
};

/**
 * A library doc (layout, component, template) changed on disk while this
 * editor had edits to it: merged the way staging is, element by element and
 * field by field. Clashes keep this editor's value; the caller holds the doc.
 * A clash still held (`keep`) stays one until settled.
 */
export const mergeLibraryDoc = <D extends LibraryDoc | SceneTemplateDoc>(base: D, mine: D, theirs: D, keep: Set<string> = new Set(), lib?: Library, held?: Map<string, unknown>): Merged<D> => {
  const c: Ctx = { keep, held, keepPaths: [...keep].map((k) => JSON.parse(k) as string[]), clashes: [], fromDisk: [] };
  const doc = merge3(base, mine, theirs, [], c) as D;
  const label = (p: string[]) => {
    if (p[0] === 'elements' && p[1] === '#order') return `${mine.name}: the layer order`;
    if (p[0] === 'elements' && p[1]) return `${mine.name}: ${elementLabel([...mine.elements, ...theirs.elements].find((e) => e.id === p[1]), lib)}`;
    return `${mine.name} (${p[0] ?? 'the doc'})`;
  };
  const seen = new Map<string, Clash>();
  for (const p of c.clashes) {
    const key = JSON.stringify(p.slice(0, 2));
    const had = seen.get(key);
    if (had) had.paths?.push(p);
    else seen.set(key, { key, name: label(p), detail: lessonDetail(p, p.slice(0, 2), mine, theirs, base, lib), paths: [p] });
  }
  const clashes = agreedOn([...seen.values()], base, doc, theirs, held);
  return { doc, clashes, fromDisk: [...new Set(c.fromDisk.map(label))] };
};
