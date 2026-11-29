import { elementDef } from '../../src/plugin/registry';
import { contentCues, docsIn, fillCues, type DocOf } from '../../src/doc/cues';
import type { CueInfo, CueRef, DocElement, SceneDoc } from '../../src/doc/types';
import { COMMENT_RE, TAG_RE, cueIdsIn, cueMarker, nextCueId, voTokens } from '../../src/doc/vo';
import type { SceneSection, ScriptBlock, ScriptDoc } from '../shared/script-md';
import { enclosed, inComment, lineKind, pctMasked, sceneVO, scenesOf, voCues } from '../shared/script-md';
import { cuesUsed, renameCueIn } from './doc-ops';
import { layerNames } from './names';
import type { Docs } from './store';

/**
 * Cue placement inside the script's VO. A cue is a `%%cue:id%%` marker in the
 * text and lands on the word after it; moving a cue is moving its marker.
 */

export type Seg =
  | { kind: 'word'; text: string; start: number; end: number }
  | { kind: 'space'; text: string; start: number }
  | { kind: 'cue'; id: string; start: number; end: number }
  | { kind: 'hidden'; text: string; start: number; end: number };

/**
 * A VO block as words, gaps, cue markers, and hidden bits (other comments, provenance tags). Its `%%`s pair as its
 * file pairs them (`pctMasked`), which is how the word clock reads them (`sceneVO`): a `%%` left over is part of a
 * word, and every cue after it is one.
 */
export const segments = (text: string): Seg[] => {
  const out: Seg[] = [];
  // The tag as `TAG_RE` reads it: it ends on its own line.
  const re = /%%cue:([A-Za-z0-9_-]+)%%|%%[\s\S]*?%%|\[NEW VO[^\]\n]*\]|\s+|[^\s%[]+|[%[]/g;
  for (const m of pctMasked(text).matchAll(re)) {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    const t = text.slice(start, end);
    if (m[1]) out.push({ kind: 'cue', id: m[1], start, end });
    else if (m[0].startsWith('%%') && m[0].endsWith('%%') && m[0].length >= 4) out.push({ kind: 'hidden', text: t, start, end });
    else if (m[0].startsWith('[NEW VO')) out.push({ kind: 'hidden', text: t, start, end });
    else if (/^\s+$/.test(m[0])) out.push({ kind: 'space', text: t, start });
    else {
      // Glue a word that a marker or a stray % split back together.
      const prev = out[out.length - 1];
      if (prev && prev.kind === 'word' && prev.end === start) {
        prev.text += t;
        prev.end = end;
      } else out.push({ kind: 'word', text: t, start, end });
    }
  }
  return out;
};

export const sceneSection = (script: ScriptDoc | null, id: string | null): SceneSection | undefined =>
  script && id ? scenesOf(script).find((s) => s.id === id) : undefined;

/** Where a cue goes in its paragraph: inside the line at the word, or on a line of its own just before that line. */
export type CuePlacement = 'inline' | 'own-line';

/**
 * Where an own-line marker goes for `offset` of a VO paragraph: the start of the offset's line, or, when a comment runs
 * over that start, the start of the line the comment opens on. A marker inside a comment would split it in two, its
 * words heard.
 */
const ownLineAt = (text: string, offset: number): number => {
  const hidden = segments(text).filter((s) => s.kind === 'hidden');
  const over = (at: number) => hidden.find((s) => s.start < at && s.end > at);
  let at = text.lastIndexOf('\n', Math.max(0, offset - 1)) + 1;
  for (let h = over(at); h; h = over(at)) at = text.lastIndexOf('\n', Math.max(0, h.start - 1)) + 1;
  return at;
};

/**
 * Where an inline marker goes for `offset` of a VO paragraph: there, or out of what it is inside, which a marker would
 * break: before a marker or a comment, after the NEW VO tag (a line opens with it), before a `%%` left over in a word.
 * Between two of them it stays. At the end of a word that ends in `%`, which would read as a `%%` with the marker,
 * it goes past the space or line break after, before the next word (after the tag a line opens with), or at least
 * past the spaces after: the word the cue lands on is the same. With neither, `placeCue` says why it can't go.
 */
const inlineAt = (text: string, offset: number): number => {
  const segs = segments(text);
  const s = segs.find((x) => x.kind !== 'space' && x.start < offset && x.end > offset);
  if (s && s.kind !== 'word') return s.kind === 'hidden' && s.text.startsWith('[NEW VO') ? s.end : s.start;
  let at = offset;
  if (s) while (at > s.start && text[at - 1] === '%' && text[at] === '%') at--;
  if (text[at - 1] === '%' && segs.some((x) => x.kind === 'word' && x.end === at)) {
    const rest = text.slice(at);
    at += /^\s*(?=\S)/.exec(rest)?.[0].length ?? /^[ \t]*/.exec(rest)?.[0].length ?? 0;
    // A line the step reaches that opens with the tag: after it, as a cue put inside it goes.
    const tag = segs.find((x) => x.kind === 'hidden' && x.start === at && x.text.startsWith('[NEW VO'));
    if (tag && tag.kind === 'hidden') at = tag.end + (/^[ \t]*/.exec(text.slice(tag.end))?.[0].length ?? 0);
  }
  return at;
};

/** Whether an own-line marker for `offset` goes above an earlier line than the offset's own (`ownLineAt`): a comment runs on into that line. */
export const ownLineAbove = (text: string, offset: number): boolean => ownLineAt(text, offset) < text.lastIndexOf('\n', Math.max(0, offset - 1)) + 1;

/**
 * Put cue `id` at character `offset` of VO block `blockIndex` (offset in that
 * block's current text), removing it from wherever it was. Mutates the draft.
 * `own-line` puts the marker on its own line above the line holding the
 * offset, which leaves that line's text untouched (approved VO); above
 * the line a comment opens on, when the comment runs on into that line.
 * Refused, with why, where a word heard would hide or show (`heardChange`).
 */
export const placeCue = (d: Docs, sceneId: string, id: string, blockIndex: number, offset: number, how: CuePlacement = 'inline'): string | null => {
  const sec = sceneSection(d.script, sceneId);
  if (!sec) return null;
  const PUT = '\u0002';
  const b = sec.blocks[blockIndex];
  if (!b || b.kind !== 'vo') return null;
  const at = how === 'own-line' ? ownLineAt(b.text, offset) : inlineAt(b.text, offset);
  // Worked out on copies and written back only where a text differs: a cue dropped where it already is is no edit, and no undo step.
  const texts = sec.blocks.map((x, k) => {
    if (x.kind !== 'vo') return x.text;
    if (k !== blockIndex) return unmarked(x.text, id);
    const m = markedAt(x.text, id, at);
    const t = unsent(m.text.slice(0, m.at) + PUT + m.text.slice(m.at));
    // The one put in, not one the text has: as many go before it as the text has before the place.
    let s = -1;
    for (let n = m.text.slice(0, m.at).split(PUT).length; n > 0; n--) s = t.indexOf(PUT, s + 1);
    return t.slice(0, s) + (how === 'own-line' ? `${cueMarker(id)}\n` : cueMarker(id)) + t.slice(s + 1);
  });
  const doing = `${placedIn(sec).has(id) ? 'Moving' : 'Putting'} @${id}`;
  const why = heardChange(voOf(sec.blocks), voOf(sec.blocks, texts), `${doing} there`);
  if (why) return (how === 'inline' && pctGlueWhy(sec, blockIndex, at, doing)) || why;
  sec.blocks.forEach((x, k) => {
    if (x.kind === 'vo' && x.text !== texts[k]) x.text = texts[k];
  });
  const sc = d.lesson?.scenes[sceneId];
  if (sc && !sc.cues[id]) sc.cues[id] = {};
  return null;
};

/**
 * Why an inline marker at `at` of VO block `blockIndex` can't go, said plainly, when the `%` a word has just before it
 * would read as a `%%` with the marker's first `%`: no word follows in the paragraph for it to go in front of
 * (`inlineAt`), or it is inside the word. Null when no word's `%` is just before it.
 */
const pctGlueWhy = (sec: SceneSection, blockIndex: number, at: number, doing: string): string | null => {
  const text = sec.blocks[blockIndex]?.text ?? '';
  const w = text[at - 1] === '%' ? segments(text).find((s) => s.kind === 'word' && s.start < at && s.end >= at) : undefined;
  if (!w || w.kind !== 'word') return null;
  const reads = "would make its marker read as a `%%` with that `%`";
  if (w.end > at) return `${doing} inside "${w.text}", right after its \`%\`, ${reads}. Put it before the word or after it.`;
  const next = sec.blocks.slice(blockIndex + 1).some((b) => b.kind === 'vo' && hasWords(b.text));
  return `${doing} right after "${w.text}" ${reads}, and the paragraph ends there. ${next ? "Put it on the next paragraph's first word instead: it lands there anyway." : `Type a space after "${w.text}" first.`}`;
};

/** The word a placed cue lands on, as spoken and without the punctuation around it; null at the end of the VO or if it isn't placed. */
export const landingWord = (sec: SceneSection, id: string): string | null => {
  const v = voTokens(sceneVO(sec));
  const tok = v.toks[v.cues.find((c) => c.id === id)?.tok ?? -1];
  return tok ? tok.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '') || tok : null;
};

/** The word at an offset in a VO paragraph (or the first after it), without the punctuation around it. */
export const wordAt = (text: string, offset: number): string | null => {
  const w = segments(text).find((s) => s.kind === 'word' && s.end > offset);
  return w && w.kind === 'word' ? w.text.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '') || w.text : null;
};

/**
 * The first cue that lands on the word at an offset of VO block `blockIndex` (or the first word after it): a marker
 * just before it, on a line of its own above it, or after the last word of the paragraph before. Null if none does.
 */
export const cueOnWord = (sec: SceneSection, blockIndex: number, offset: number): string | null => {
  let waiting: string[] = [];
  for (const [bi, b] of sec.blocks.entries()) {
    if (b.kind !== 'vo') continue;
    for (const x of segments(b.text)) {
      if (x.kind === 'cue') waiting.push(x.id);
      else if (x.kind === 'word') {
        if (bi === blockIndex && x.end > offset) return waiting[0] ?? null;
        waiting = [];
      }
    }
  }
  return null;
};

/**
 * Take a cue's marker out of the VO. Its staging stays, on the shelf, until it is placed again or dropped. Refused,
 * with why, where a `%%` left over would pair across where it was (`heardChange`).
 */
export const unplaceCue = (d: Docs, sceneId: string, id: string): string | null => {
  const sec = sceneSection(d.script, sceneId);
  if (!sec) return null;
  const texts = sec.blocks.map((x) => (x.kind === 'vo' ? unmarked(x.text, id) : x.text));
  const why = heardChange(voOf(sec.blocks), voOf(sec.blocks, texts), `Taking @${id} out of the VO`);
  if (why) return why;
  sec.blocks.forEach((x, k) => {
    if (x.kind === 'vo' && x.text !== texts[k]) x.text = texts[k];
  });
  return null;
};

/** Every cue id in a scene's VO and staging. */
export const cueIdsOf = (d: Docs, sceneId: string): Set<string> => {
  const sc = d.lesson?.scenes[sceneId];
  const sec = sceneSection(d.script, sceneId);
  const inText = sec ? sec.blocks.flatMap((b) => (b.kind === 'vo' ? voCues(b.text) : [])) : [];
  return new Set([...Object.keys(sc?.cues ?? {}), ...inText]);
};

/** Whether a scene's staging (its elements or camera) is timed to a cue. `docOf`: as cuesUsed. */
export const timedTo = (sc: SceneDoc | undefined, id: string, docOf: DocOf): boolean => !!sc && (cuesUsed(sc.elements, docOf).has(id) || sc.camera.some((c) => c.cue === id));

/** Forget a cue entirely if nothing refers to it any more. */
export const dropCueIfUnused = (d: Docs, sceneId: string, id: string) => {
  const sc = d.lesson?.scenes[sceneId];
  if (!sc) return;
  if (!timedTo(sc, id, docsIn(d.library))) delete sc.cues[id];
};

/**
 * What cues arriving in a scene's VO (a paragraph moved or pasted in) are
 * called there. `placed` is what the VO has already. A name it has gets a
 * number ("@chart-2") that the scene has nowhere: not in its VO, its cue list,
 * or what its staging waits on. A numbered one whose own name waits on the
 * scene's shelf with staging, and isn't placed, takes that name back, so a
 * paragraph moved out and back again times what it did.
 */
export const arrivingNames = (sc: SceneDoc | undefined, ids: string[], placed: Iterable<string>, docOf: DocOf): { id: string; as: string }[] => {
  const taken = new Set(placed);
  const timed = (x: string) => timedTo(sc, x, docOf);
  const held = (x: string) => !!sc && (x in sc.cues || timed(x));
  return ids.map((id) => {
    const own = /^(.+)-\d+$/.exec(id)?.[1];
    let as = id;
    // Its own name first, where staging waits on that.
    if (taken.has(id) || !timed(id)) {
      if (own && !taken.has(own) && !ids.includes(own) && timed(own)) as = own;
      else if (taken.has(id)) for (let n = 2; ; n++) if (!taken.has(`${id}-${n}`) && !ids.includes(`${id}-${n}`) && !held(`${id}-${n}`)) { as = `${id}-${n}`; break; }
    }
    taken.add(as);
    return { id, as };
  });
};

/** The cues a scene's VO places. */
export const placedIn = (sec: SceneSection | undefined): Set<string> => new Set(sec ? cueIdsIn(sceneVO(sec)) : []);

/**
 * What cues pasted into VO block `blockIndex` of a scene are called there
 * (`arrivingNames`): against that scene's VO only, with `outside` what is left
 * of the paragraph pasted into. Another scene having the name doesn't count.
 */
export const pastedNames = (d: Docs, sceneId: string, blockIndex: number, ids: string[], outside: string): { id: string; as: string }[] => {
  const sec = sceneSection(d.script, sceneId);
  const placed = (sec?.blocks ?? []).flatMap((b, k) => (b.kind === 'vo' && k !== blockIndex ? voCues(b.text) : []));
  return arrivingNames(d.lesson?.scenes[sceneId], ids, [...placed, ...voCues(outside)], docsIn(d.library));
};

/**
 * Whether cues `a` and `b` land on one word of a scene's VO, as the word clock times them (each name by its first
 * marker): stacked on it, with nothing spoken between them. Both at the end of the VO count too.
 */
export const sameWord = (sec: SceneSection | undefined, a: string, b: string): boolean => {
  if (!sec) return false;
  const v = voTokens(sceneVO(sec));
  const at = v.cues.find((c) => c.id === a)?.tok;
  return at !== undefined && at === v.cues.find((c) => c.id === b)?.tok;
};

/** Stands in for a marker of a cue in a text (`marked`). */
const SENT = '\u0001';

/**
 * A text with cue `id`'s markers, as `segments` reads them, each one SENT: a comment holding only the name
 * (`%%%cue:a%%`) or straddling it is no marker. `at`: where offset `put` of the text is in it, a marker's start for an
 * offset inside one.
 */
const markedAt = (text: string, id: string, put = 0): { text: string; at: number } => {
  let out = '';
  let at = 0;
  let shift = 0;
  let to = put;
  for (const s of segments(text)) {
    if (s.kind !== 'cue' || s.id !== id) continue;
    if (s.end <= put) shift += s.end - s.start - 1;
    else if (s.start < put) to = s.start;
    out += text.slice(at, s.start) + SENT;
    at = s.end;
  }
  return { text: out + text.slice(at), at: to - shift };
};

const marked = (text: string, id: string): string => markedAt(text, id).text;

/** A `marked` text with its markers out, and a line they had to themselves: the lock lets a kept line lose a whole comment and nothing else. */
const unsent = (text: string): string =>
  text
    .split('\n')
    .flatMap((l) => (!l.includes(SENT) ? [l] : l.split(SENT).join('').trim() ? [l.split(SENT).join('')] : []))
    .join('\n');

/** A text with cue `id`'s markers taken out (`marked`), and a line they had to themselves (`unsent`). */
const unmarked = (text: string, id: string): string => unsent(marked(text, id));

/** The words of VO texts as they are heard, in order: their `%%`s paired as the file pairs them (`segments`), a `%%` left over a word's. */
const heardWords = (texts: string[]): string[] => texts.flatMap((t) => segments(t).flatMap((s) => (s.kind === 'word' ? [s.text] : [])));

/**
 * Why an edit that should leave every word heard as it was (a cue placed, moved, renamed or taken out; two paragraphs
 * made one) can't go: from VO texts `was` to `now`, words would hide or show. No `%%` pairs across a marker or a
 * paragraph's end (`pctPlan`), so where one goes, a `%%` left over before it pairs with one after it and hides the
 * words between; a marker put between two that pair splits them, and their words are heard. Null when the words heard
 * stay, spacing aside. `doing` opens the refusal ("Taking @x out of the VO"); `instead` is another way that goes through.
 */
export const heardChange = (was: string[], now: string[], doing: string, instead = ''): string | null => {
  const a = heardWords(was);
  const b = heardWords(now);
  if (a.join('') === b.join('')) return null;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  let j = 0;
  while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
  const quote = (ws: string[]) => `"${ws.length > 6 ? `${ws.slice(0, 5).join(' ')} …` : ws.join(' ')}"`;
  const hid = a.slice(i, a.length - j);
  const shown = b.slice(i, b.length - j);
  if (!hid.length) return `${doing} would split a \`%%\` comment in two and make ${quote(shown)} heard.`;
  const also = shown.length ? ` and make ${quote(shown)} heard` : '';
  return `${doing} would pair a \`%%\` left over with another and hide ${quote(hid)}${also}. Take that \`%%\` out first${instead ? `, or ${instead}` : ''}.`;
};

/** The VO paragraphs' texts of `blocks`, or `texts` standing in for theirs, by index. */
const voOf = (blocks: ScriptBlock[], texts?: string[]): string[] => blocks.flatMap((b, k) => (b.kind === 'vo' ? [texts ? texts[k] : b.text] : []));

/**
 * Why a block moved, or a scene merged or split, can't go, from script `was` to `now`: the cue markers it moves or
 * renames would hide or show a word of a paragraph (`heardChange`), as a cue renamed onto a line of its own above a
 * protected line does when its marker kept a `%%` left over from pairing with another. Paragraphs move, so each is
 * matched by its words heard, wherever it is now. Null when every paragraph is heard as it was.
 */
export const movedWhy = (was: ScriptDoc, now: ScriptDoc, doing: string): string | null => {
  const paras = (s: ScriptDoc) => scenesOf(s).flatMap((x) => voOf(x.blocks));
  const key = (t: string) => heardWords([t]).join(' ');
  const count = (ts: string[]) => ts.reduce((m, t) => m.set(key(t), (m.get(key(t)) ?? 0) + 1), new Map<string, number>());
  /** The paragraphs of `ts` the other side has fewer of, by their words. */
  const unmatched = (ts: string[], other: Map<string, number>) => {
    const seen = new Map<string, number>();
    return ts.filter((t) => {
      const n = (seen.get(key(t)) ?? 0) + 1;
      seen.set(key(t), n);
      return n > (other.get(key(t)) ?? 0);
    });
  };
  const a = paras(was);
  const b = paras(now);
  return heardChange(unmatched(a, count(b)), unmatched(b, count(a)), doing);
};

/**
 * Two cues of a scene made one by renaming `from` to `to`, where the scene has `to` already: in its VO, its cue list,
 * or what its staging waits on. The one cue sits where `keep` does and has its offset: the one in the VO, or `to` if
 * both are (on one word, `stacked`) or neither is. What was timed to the other (`moved`) plays on it with `shift`
 * frames more delay (less, negative): two on one word keep the frames they have (a cue held at the scene's start or
 * end included), and one from the shelf plays at its own offset from the one cue, held inside the scene as a cue is.
 * `why` says why the two can't be one without moving something in time or losing an edit, and what to do instead;
 * null when they can. The editor reads each move, entrance, exit and pulse where it plays, its delay included, so a
 * shift that puts one after another cue in the VO, or starts an entrance before its cue, goes through: each cue reads
 * it where it plays, as the cue it was timed to did.
 */
export interface CueMerge {
  keep: string;
  moved: string;
  shift: number;
  stacked: boolean;
  why: string | null;
}

/**
 * How renaming `from` to `to` in a scene merges two cues (`CueMerge`); null when `to` is a new name there, or is `from`.
 * `back`: a refusal of two on one word says so when the rename the other way round would go through.
 */
export const cueMerge = (d: Docs, sceneId: string, from: string, to: string, back = true): CueMerge | null => {
  const sec = sceneSection(d.script, sceneId);
  const sc = d.lesson?.scenes[sceneId];
  const placed = placedIn(sec);
  if (from === to || !(placed.has(to) || (sc && (to in sc.cues || timedTo(sc, to, docsIn(d.library)))))) return null;
  const stacked = placed.has(from) && placed.has(to);
  const apart = stacked && !sameWord(sec, from, to);
  const keep = placed.has(from) && !placed.has(to) ? from : to;
  const moved = keep === from ? to : from;
  const off = (c: string) => sc?.cues[c]?.offset ?? 0;
  const frames = sc?.timing.frames ?? {};
  const at = frames[keep];
  const shift = (() => {
    if (apart) return 0;
    // Two on one word: the frames they have, which a lead or lag past the scene's start or end holds there.
    if (stacked) return at !== undefined && frames[moved] !== undefined ? frames[moved] - at : off(moved) - off(keep);
    // One from the shelf: its offset from the one cue, held inside the scene as a cue is.
    return at !== undefined && sc ? Math.min(sc.timing.end - 1, Math.max(0, at + off(moved))) - at : off(moved);
  })();
  const els = sc?.elements ?? [];
  const names = layerNames(els, d.library);
  const named = (xs: DocElement[], what = '') => xs.map((e) => `${names.get(e.id) ?? e.id}${what}`);
  const why = (() => {
    if (apart) return `@${to} is in this scene's VO already, on another word.`;
    // An edit at a cue changes an element's one move there: a second would be out of its reach.
    const both = els.filter((e) => e.steps?.some((s) => s.cue === from) && e.steps.some((s) => s.cue === to));
    if (both.length) return `@${from} and @${to} can't be one cue: ${listed(named(both))} ${both.length > 1 ? 'have' : 'has'} a move at each, and an element moves once a cue. Take one of those moves out first.`;
    // Two on one word: `from`'s markers go, and no word heard may come or go with them (`heardChange`).
    if (stacked && sec) {
      const vo = voOf(sec.blocks);
      const doing = `Taking @${from}'s marker out of the VO, as making it one with @${to} does,`;
      if (heardChange(vo, vo.map((t) => unmarked(t, from)), doing)) {
        const other = back && !cueMerge(d, sceneId, to, from, false)?.why;
        return heardChange(vo, vo.map((t) => unmarked(t, from)), doing, other ? `rename @${to} to @${from} instead` : '');
      }
    }
    if (!shift) return null;
    const mine = (x: { cue: CueRef }) => x.cue === moved;
    // A move or pulse starts at its cue or after: the inspector takes no delay below 0 for one.
    const early = (x: { cue: CueRef; delay?: number }) => mine(x) && (x.delay ?? 0) + shift < 0;
    const fixed = [...(sc?.camera.some(mine) ? ['the camera'] : []), ...named(els.filter((e) => contentCues(e, docsIn(d.library)).includes(moved)), "'s content")];
    const before = [...named(els.filter((e) => e.steps?.some(early)), "'s move"), ...named(els.filter((e) => e.pulses?.some(early)), "'s pulse")];
    if (!fixed.length && !before.length) return null;
    const kept = [
      fixed.length ? `${listed(fixed)} ${fixed.length > 1 ? 'take' : 'takes'} no delay` : '',
      before.length ? `${listed(before)} would start before ${before.length > 1 ? 'their' : 'its'} cue` : '',
    ].filter(Boolean);
    // Two on one word: the other way round moves the other's staging, by the opposite delay, which may go through.
    const turned = stacked && back && !cueMerge(d, sceneId, to, from, false)?.why;
    // One from the shelf: its offset is the trouble, and the inspector has no field for it. Its cue pickers time what
    // can't be kept to the one cue, which a protected line takes too; a marker placed there lands on its first word.
    const count = fixed.length + before.length;
    const instead = !stacked
      ? `Time ${count > 1 ? 'those' : 'that'} to @${keep} in the inspector first, or place @${moved} in the VO as a cue of its own.`
      : turned
        ? `Rename @${to} to @${from} instead, or give the two one offset first, in the inspector's cue list.`
        : "Give the two one offset first, in the inspector's cue list.";
    const puts = stacked ? `Their offsets put @${moved}` : `@${moved}'s offset puts it`;
    return `${puts} ${Math.abs(shift)} frames ${shift > 0 ? 'after' : 'before'} @${keep}, and as one cue that can't be kept: ${kept.join('; ')}. ${instead}`;
  })();
  return { keep, moved, shift, stacked, why };
};

/** What a merge's flash adds after what plays on the one cue: how much after or before it, by delay, as the offsets had it. */
export const shiftText = (m: CueMerge | null, them: boolean): string =>
  m?.shift
    ? `, ${Math.abs(m.shift)} frames ${m.shift > 0 ? 'after' : 'before'} it by delay, as ${m.stacked ? 'their offsets' : `@${m.moved}'s offset`} had ${them ? 'them' : 'it'}`
    : '';

/**
 * Rename cue `from` to `to` in a scene: its markers, its offset and the staging timed to it. Where the scene has `to`
 * already, the two become one cue (`cueMerge`), or the rename is refused (null) when they can't be without moving
 * something in time or losing an edit: both in the VO on different words, which would put one name in two places,
 * say. A name waiting on the shelf is placed by the rename, as by any marker of its name, and the staging waiting on
 * it plays there; two on one word (`sameWord`) time it both, and `from`'s markers go. The one cue has the offset of
 * the one in the VO, and what was timed to the other plays by its delays as `cueMerge` says. In a paragraph whose
 * lines stay as written (`ownLine`), the new marker goes on a line of its own above its line: `lifted` says one did,
 * so it lands on that line's first word now.
 */
export const renameCueInScene = (d: Docs, sceneId: string, from: string, to: string, ownLine: (b: ScriptBlock) => boolean = () => false): { lifted: boolean } | null => {
  const sec = sceneSection(d.script, sceneId);
  const merge = cueMerge(d, sceneId, from, to);
  if (!sec || from === to || merge?.why || renameWhy(d, sceneId, from, to, ownLine)) return null;
  const { texts, lifted } = renamedTexts(sec, from, to, !!merge?.stacked, ownLine);
  sec.blocks.forEach((b, k) => (b.text = texts[k]));
  const sc = d.lesson?.scenes[sceneId];
  if (!sc) return { lifted };
  if (merge) {
    // What waited on the other plays on the one cue when it did, or at its own offset from it: its delays make up the difference.
    const by = (x: { cue: CueRef; delay?: number }) => {
      if (x.cue !== merge.moved || !merge.shift) return;
      const delay = (x.delay ?? 0) + merge.shift;
      if (delay) x.delay = delay;
      else delete x.delay;
    };
    for (const e of sc.elements) {
      if (e.enter) by(e.enter);
      if (e.exit) by(e.exit);
      e.steps?.forEach(by);
      e.pulses?.forEach(by);
    }
    const info: CueInfo = { ...sc.cues[merge.keep], label: sc.cues[merge.keep]?.label ?? sc.cues[merge.moved]?.label };
    if (info.label === undefined) delete info.label;
    sc.cues[to] = info;
  } else if (sc.cues[from]) sc.cues[to] = sc.cues[from];
  delete sc.cues[from];
  renameCueIn(sc.elements, from, to, docsIn(d.library));
  sc.camera.forEach((c) => c.cue === from && (c.cue = to));
  return { lifted };
};

/**
 * The texts of a scene's blocks with cue `from` renamed `to` (`renamedIn`), or, two on one word (`stacked`), with
 * `from`'s markers out and a line they had to themselves (`unmarked`). `lifted`: a marker went on a line of its own.
 */
const renamedTexts = (sec: SceneSection, from: string, to: string, stacked: boolean, ownLine: (b: ScriptBlock) => boolean): { texts: string[]; lifted: boolean } => {
  let lifted = false;
  const texts = sec.blocks.map((b) => {
    if (b.kind !== 'vo') return b.text;
    if (stacked) return unmarked(b.text, from);
    const r = renamedIn(b.text, from, to, ownLine(b));
    lifted ||= r.lifted;
    return r.text;
  });
  return { texts, lifted };
};

/**
 * Why `renameCueInScene` refuses to rename `from` to `to`: the two can't be one (`cueMerge`), or a marker that goes on
 * a line of its own above a protected line would change the words heard (`heardChange`). Null when it goes through.
 */
export const renameWhy = (d: Docs, sceneId: string, from: string, to: string, ownLine: (b: ScriptBlock) => boolean = () => false): string | null => {
  const sec = sceneSection(d.script, sceneId);
  const merge = cueMerge(d, sceneId, from, to);
  if (merge?.why) return merge.why;
  if (!sec || from === to) return null;
  const { texts } = renamedTexts(sec, from, to, !!merge?.stacked, ownLine);
  return heardChange(voOf(sec.blocks), voOf(sec.blocks, texts), `Renaming @${from} puts @${to} on a line of its own above its protected line, which`);
};

/**
 * Rename the one marker at `offset` of VO block `blockIndex`: a second marker
 * of a name the VO has already (a paragraph moved in the file can leave two),
 * which times nothing, as the first one wins. Its new name must not be in the
 * VO; one only on the shelf is placed by it. In a paragraph whose lines stay
 * as written, the new marker goes on a line of its own above its line
 * (`lifted`), above the line a comment opens on when one runs on into it
 * (`ownLineAt`). Null if there is no marker at `offset`, or the words heard
 * would change (`markerRenameWhy`).
 */
export const renameMarkerAt = (d: Docs, sceneId: string, blockIndex: number, offset: number, to: string, ownLine: (b: ScriptBlock) => boolean = () => false): { lifted: boolean } | null => {
  const sec = sceneSection(d.script, sceneId);
  const b = sec?.blocks[blockIndex];
  const r = b?.kind === 'vo' ? markerRenamedAt(b.text, offset, to, ownLine(b)) : null;
  if (!sec || !b || !r || placedIn(sec).has(to) || markerRenameWhy(d, sceneId, blockIndex, offset, to, ownLine)) return null;
  b.text = r.text;
  const sc = d.lesson?.scenes[sceneId];
  if (sc && !sc.cues[to]) sc.cues[to] = {};
  return { lifted: r.lifted };
};

/** A text with the cue marker at `offset` (as `segments` reads one) renamed `to`, on a line of its own (`ownLineAt`) where `ownLine` and its line has words. */
const markerRenamedAt = (text: string, offset: number, to: string, ownLine: boolean): { text: string; lifted: boolean } | null => {
  const m = segments(text).find((s) => s.kind === 'cue' && s.start === offset);
  if (!m || m.kind !== 'cue') return null;
  const start = offset ? text.lastIndexOf('\n', offset - 1) + 1 : 0;
  const nl = text.indexOf('\n', offset);
  const lifted = ownLine && hasWords(text.slice(start, nl < 0 ? undefined : nl));
  const rest = text.slice(0, offset) + (lifted ? '' : cueMarker(to)) + text.slice(m.end);
  const at = ownLineAt(text, offset);
  return { text: lifted ? `${rest.slice(0, at)}${cueMarker(to)}\n${rest.slice(at)}` : rest, lifted };
};

/** Why `renameMarkerAt` refuses: the marker on a line of its own would change the words heard (`heardChange`). */
export const markerRenameWhy = (d: Docs, sceneId: string, blockIndex: number, offset: number, to: string, ownLine: (b: ScriptBlock) => boolean = () => false): string | null => {
  const sec = sceneSection(d.script, sceneId);
  const b = sec?.blocks[blockIndex];
  const r = b?.kind === 'vo' ? markerRenamedAt(b.text, offset, to, ownLine(b)) : null;
  if (!sec || !r) return null;
  const texts = sec.blocks.map((x, k) => (k === blockIndex ? r.text : x.text));
  return heardChange(voOf(sec.blocks), voOf(sec.blocks, texts), `Renaming this marker puts @${to} on a line of its own above its protected line, which`);
};

/** A name for a second marker of `id`: `id-2`, or the next number the scene hasn't used. */
export const freeCueName = (d: Docs, sceneId: string, id: string): string => {
  const taken = cueIdsOf(d, sceneId);
  for (let n = 2; ; n++) if (!taken.has(`${id}-${n}`)) return `${id}-${n}`;
};

/**
 * The parts of `e` timed to one of `ids` ("row 1", "@l1", "the total"), when only parts are: a table's rows,
 * the parts of a plugin's element, an instance's own cues and the marks in its words.
 * Null when the element itself comes on, leaves, moves or pulses at one, or the cue is in a move's content: then it is
 * the element that waits.
 */
export const partsTimedTo = (e: DocElement, ids: string[], docOf: DocOf): string[] | null => {
  const on = (c: CueRef | undefined) => !!c && ids.includes(c);
  if (on(e.enter?.cue) || on(e.exit?.cue) || e.steps?.some((x) => on(x.cue)) || e.pulses?.some((x) => on(x.cue))) return null;
  const x = e as DocElement & {
    rows?: { cue?: CueRef }[];
    totalCue?: CueRef;
    rates?: { cue?: CueRef }[];
    blocks?: { cue?: CueRef }[];
    resultCue?: CueRef;
    reveal?: Partial<Record<string, CueRef>>;
    startCue?: CueRef;
    cueMap?: Record<string, CueRef>;
    clockFrom?: { cue: CueRef };
    text?: string;
  };
  const numbered = (what: string, list: { cue?: CueRef }[] | undefined) => (list ?? []).flatMap((r, i) => (on(r.cue) ? [`${what} ${i + 1}`] : []));
  const own = elementDef(e.type)?.waits;
  const parts = own
    ? own(x as unknown as Record<string, unknown>, on)
    : [
        ...(e.type === 'table' ? numbered('row', x.rows) : []),
        ...(e.type === 'instance' ? Object.entries(x.cueMap ?? {}).flatMap(([k, c]) => (on(c) ? [`@${k}`] : [])) : []),
        ...(e.type === 'instance' && on(x.clockFrom?.cue) ? ['the clock'] : []),
        ...((e.type === 'text' || e.type === 'pill') && typeof x.text === 'string' ? ids.filter((id) => x.text!.includes(`{@${id}}`)).map((id) => `the words held for @${id}`) : []),
        ...(e.type === 'instance' ? ids.filter((id) => fillCues({ ...e, steps: undefined }, docOf).includes(id)).map((id) => `the words held for @${id}`) : []),
      ];
  // Every cue it waits on found among its parts; one only in a move's content names the element.
  const found = contentCues(e, docOf).filter((c) => ids.includes(c));
  return parts.length && contentCues({ ...e, steps: undefined } as DocElement, docOf).filter((c) => ids.includes(c)).length === found.length ? parts : null;
};

/**
 * What a scene's staging has timed to any of `ids`, as the Layers list names it, and the camera. An element only part
 * of which waits names that part, so a flash doesn't say the whole of it plays there: 'row 1 of “table, 3 rows”'. A name
 * is in quotes, so a comma in it doesn't read as the list's ('“table, 3 rows” and “Bars”'), unless it has its own (a
 * text's words, a ledger's title).
 */
export const stagedOn = (d: Docs, sceneId: string, ids: string[]): string[] => {
  const sc = d.lesson?.scenes[sceneId];
  if (!sc) return [];
  const names = layerNames(sc.elements, d.library);
  const docOf = docsIn(d.library);
  return [
    ...sc.elements
      .filter((e) => ids.some((id) => cuesUsed([e], docOf).has(id)))
      .flatMap((e) => {
        // In quotes, so a comma in it doesn't read as the list's; a text's own name has them already.
        const name = names.get(e.id) ?? e.id;
        const quoted = /[“”]/.test(name) ? name : `“${name}”`;
        return partsTimedTo(e, ids, docOf)?.map((p) => `${p} of ${quoted}`) ?? [quoted];
      }),
    ...(sc.camera.some((c) => !!c.cue && ids.includes(c.cue)) ? ['the camera'] : []),
  ];
};

/** Cues a scene's VO places in `before` and not in `after`: an edit took them out. */
export const cuesLeft = (before: Docs, after: Docs, sceneId: string): string[] => {
  const now = placedIn(sceneSection(after.script, sceneId));
  return [...placedIn(sceneSection(before.script, sceneId))].filter((id) => !now.has(id));
};

/** What a flash says when cues left a scene's VO and staging waits for them on its shelf; null when none of them has any. */
export const leftVOText = (d: Docs, sceneId: string, ids: string[]): string | null => {
  const sc = d.lesson?.scenes[sceneId];
  const gone = ids.filter((id) => timedTo(sc, id, docsIn(d.library)));
  const what = stagedOn(d, sceneId, gone);
  if (!what.length) return null;
  return `${listed(gone.map((c) => `@${c}`))} left the VO; ${listed(what)} ${what.length > 1 ? 'wait' : 'waits'} on the shelf. Ctrl+Z puts ${gone.length > 1 ? 'them' : 'it'} back.`;
};

/** What a flash says after cues came into a scene's VO (`arrivingNames`) under other names, or placed what staging waited on; null if neither. */
export const arrivedText = (sc: SceneDoc | undefined, cues: { id: string; as: string }[], docOf: DocOf): string | null => {
  const at = (xs: string[]) => listed(xs.map((c) => `@${c}`));
  const numbered = cues.filter((c) => c.as.startsWith(`${c.id}-`));
  const back = cues.filter((c) => c.as !== c.id && !c.as.startsWith(`${c.id}-`));
  const found = cues.filter((c) => timedTo(sc, c.as, docOf)).map((c) => c.as);
  const msg = [
    numbered.length ? `${at(numbered.map((c) => c.id))} came in as ${at(numbered.map((c) => c.as))}: this scene's VO has ${numbered.length > 1 ? 'those names' : 'that name'} already.` : '',
    back.length ? `${at(back.map((c) => c.id))} came in as ${at(back.map((c) => c.as))}, the name staging here waits on.` : '',
    found.length ? `What waited on ${at(found)} plays on ${found.length > 1 ? 'them' : 'it'} now.` : '',
  ].filter(Boolean);
  return msg.length ? msg.join(' ') : null;
};

/** A list as a flash says it: "a", "a and b", "a, b, c and 2 more". */
export const listed = (xs: string[], max = 3): string => {
  const shown = xs.length > max + 1 ? [...xs.slice(0, max), `${xs.length - max} more`] : xs;
  return shown.length > 1 ? `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}` : (shown[0] ?? '');
};

/** A number spelled out, as a cue name has it (lower case, hyphens gone): "two", "twentyone", "hundred". */
const NUMBER_WORD = /^(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand)+$/;

/**
 * Words a cue isn't named after: articles, pronouns ("one" among them, as in
 * "pick this one", and so "1" too), prepositions, conjunctions, auxiliaries,
 * and "only", "just", "so", "there", "also", "very", "each", "every", "any",
 * "some", "no", "all" and "well". As a cue name
 * has them: lower case, apostrophes gone ("it's" is "its", "we'd" is "wed").
 * A word of one letter ("x") isn't a name either, nor a contraction of a little
 * word the list doesn't spell out (littleContraction: "here's", "shouldn't").
 */
const FUNCTION_WORD = new Set(
  (
    'a an the ' +
    'i me my you your he him his she her it its we us our they them their this that these those who which what one ' +
    'im ive youre youve youd youll hes hed shes theyre theyve theyd theyll weve wed lets itd itll thats theres whats ' +
    'of in on at to for with from by about into onto over under up down out off as than through after before between ' +
    'without within around across upon per ' +
    'and or but nor if because while when though although unless whether since until yet ' +
    'be is am are was were been being do does did have has had will would shall should can could may might must ' +
    'dont doesnt didnt cant wont isnt arent wasnt werent ' +
    'only just so there also very each every any some no all well'
  ).split(' '),
);

/** Words that, cut short with an apostrophe, are little words too ("here's", "where'd", "how'll", "why's"), beside FUNCTION_WORD's. */
const CONTRACTED = new Set(['here', 'where', 'how', 'why']);

/**
 * A contraction, as typed (apostrophe and all), of a little word: any "n't" ("shouldn't", "haven't"), or a little word,
 * a number or "here", "where", "how" or "why" with "'s", "'re", "'ll", "'d", "'ve" or "'m" ("here's", "who'd",
 * "what're"). A noun's possessive ("chart's") is a name.
 */
const littleContraction = (text: string): boolean => {
  const w = text.toLowerCase().replace(/’/g, "'").replace(/^[^a-z]+|[^a-z]+$/g, '');
  if (/n't$/.test(w)) return true;
  const stem = /^([a-z]+)'(?:s|re|ll|d|ve|m)$/.exec(w)?.[1];
  return !!stem && (FUNCTION_WORD.has(stem) || NUMBER_WORD.test(stem) || CONTRACTED.has(stem));
};

/**
 * A new cue at an offset, named after the word it lands on ("@chart",
 * "@total-2"), so the cue list reads like the VO. A number is a name, as the
 * VO says it: "five" gives "@five", and "4" "@four" (spelledNumber), up to
 * 100. A little word like "a", "at", "that", "so", "each" or "one", mostly a
 * pronoun (FUNCTION_WORD), isn't, nor a word of one letter ("x") or a sign
 * ("="). On "a chart" or "at four" the cue
 * is "@chart" or "@four", after the first word on from it in its sentence that
 * is none of those; else after the nearest such word before it in that
 * sentence ("@plan" on "it." in "My plan has it. Pick one.", "@year" for one
 * after "the end of the year."). A sentence ends at ".", "!", "?" or the
 * paragraph's end. One with no such word, only signs and little words ("They
 * have them.", "x = y."), gives a numbered name, "@c1". Only a cue past a
 * paragraph's last word, which lands on the next paragraph's first word, is
 * named from that paragraph's first sentence. Either way the cue goes where it
 * was put. Returns its id; null when `placeCue` refuses it.
 */
export const addCueAt = (d: Docs, sceneId: string, blockIndex: number, offset: number, how: CuePlacement = 'inline'): string | null => {
  const id = newCueName(d, sceneId, blockIndex, offset, how);
  return id && !placeCue(d, sceneId, id, blockIndex, offset, how) ? id : null;
};

const ONES = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const spell = (n: number): string =>
  n < 20 ? ONES[n] : n < 100 ? TENS[Math.floor(n / 10)] + (n % 10 ? ONES[n % 10] : '') : `${ONES[Math.floor(n / 100)]}hundred${n % 100 ? spell(n % 100) : ''}`;

/**
 * A word that is a whole number in digits ("4", "18.", "(3)"), as a cue name says it: "four", "eighteen",
 * "onehundred": named "4", a cue would be an integer key, which an object (a scene's cues, its frames) lists first,
 * whatever order it came in. Past 100 it is no name (""), and passed over: "777" would give a name of 24 letters.
 * Undefined for any other word ("4th", "1.5", "3/4").
 */
const spelledNumber = (text: string): string | undefined => {
  const digits = /^[^a-z0-9]*([0-9]+)[^a-z0-9]*$/i.exec(text)?.[1];
  if (digits === undefined) return undefined;
  const n = Number(digits);
  return n > 100 ? '' : spell(n);
};

type Word = Extract<Seg, { kind: 'word' }>;
/** Words by sentence: one ends on a word ending in ".", "!" or "?" (a closing quote or bracket after it too), or at the paragraph's end. */
const sentencesOf = (words: Word[]): Word[][] => {
  const out: Word[][] = [[]];
  for (const w of words) {
    out[out.length - 1].push(w);
    if (/[.!?]['"’”)\]]*$/.test(w.text)) out.push([]);
  }
  return out.filter((x) => x.length);
};

/** The name `addCueAt` gives a new cue at an offset; null without the scene's VO and staging. */
export const newCueName = (d: Docs, sceneId: string, blockIndex: number, offset: number, how: CuePlacement = 'inline'): string | null => {
  const sc = d.lesson?.scenes[sceneId];
  const sec = sceneSection(d.script, sceneId);
  if (!sc || !sec) return null;
  const taken = cueIdsOf(d, sceneId);
  const b = sec.blocks[blockIndex];
  // Named after the word it lands on: for own-line, the line's first word; at the end of a paragraph, the next paragraph's first.
  const from = b?.kind === 'vo' && how === 'own-line' ? ownLineAt(b.text, offset) : offset;
  const wordsOf = (t: string) => segments(t).filter((x): x is Word => x.kind === 'word');
  const words = b?.kind === 'vo' ? wordsOf(b.text) : [];
  const at = words.findIndex((x) => x.end > from);
  // Only the sentence it lands in: the words on from it, then the ones before it, nearest first. Past the paragraph's
  // last word it lands on the next paragraph's first, so that one's first sentence, then the last sentence it follows.
  // Another paragraph's words, or another sentence's, would name it after a word it doesn't land near.
  let on: Word[];
  let before: Word[];
  if (at >= 0) {
    const s = sentencesOf(words).find((x) => x.includes(words[at])) ?? [];
    on = s.filter((x) => x.end > from);
    before = s.filter((x) => x.end <= from).reverse();
  } else {
    const next = sec.blocks.slice(blockIndex + 1).filter((x) => x.kind === 'vo').map((x) => wordsOf(x.text)).find((ws) => ws.length) ?? [];
    on = sentencesOf(next)[0] ?? [];
    before = [...(sentencesOf(words).at(-1) ?? [])].reverse();
  }
  const nameOf = (s: Seg) => (s.kind === 'word' ? (spelledNumber(s.text) ?? s.text.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 14)) : '');
  // A name: two letters or more, starting with a letter, not a little word. A number is one, spelled out.
  const named = (s: Seg) => {
    const n = nameOf(s);
    return /^[a-z][a-z0-9]/.test(n) && !FUNCTION_WORD.has(n) && !(s.kind === 'word' && littleContraction(s.text));
  };
  const word = on.find(named) ?? before.find(named);
  let id = word ? nameOf(word) : nextCueId(taken);
  if (taken.has(id)) for (let n = 2; ; n++) if (!taken.has(`${id}-${n}`)) { id = `${id}-${n}`; break; }
  return id;
};

/**
 * Two VO paragraphs as one, a space between. A NEW VO tag the second opens
 * with (behind its cues too, as `lineOf` reads it) goes when the line it joins
 * is tagged too (one tag a line is enough), and the cues stay on their word; a
 * tag on a later line of the second stays, since that line is still the
 * agent's. `at` is where the second paragraph's text starts.
 */
export const joinParagraphs = (a: string, b: string): { text: string; at: number } => {
  const left = a.replace(/\s+$/, '');
  const lead = /^\s*((?:%%[^%\n]*%%[ \t]*)*)\[NEW VO[^\]]*\][ \t]*/.exec(b);
  const right = (lead && (left.split('\n').pop() ?? '').includes('[NEW VO') ? lead[1] + b.slice(lead[0].length) : b).replace(/^\s+/, '');
  const sep = left && right ? ' ' : '';
  return { text: left + sep + right, at: left.length + sep.length };
};

/**
 * Why two VO paragraphs can't be one (`joinParagraphs`): a `%%` left over in each would pair across the join and hide
 * the words between (`heardChange`). Null when the words heard stay.
 */
export const joinWhy = (a: string, b: string): string | null => heardChange([a, b], [joinParagraphs(a, b).text], 'Joining these paragraphs');

/** Whether VO text has words: its comments and the NEW VO tag aren't any. A `%%` left over is (`pctMasked`). */
export const hasWords = (t: string) => /\S/.test(pctMasked(t).replace(/%%[\s\S]*?%%/g, '').replace(/\[NEW VO[^\]]*\]/g, ''));
/**
 * Whether the line offset `at` is on has words before it. Spaces after them stay when cues come or go there, so the
 * line reads as it did less its comments, as the lock and blame compare it (`lineWords`).
 */
const wordedBefore = (text: string, at: number) => hasWords(text.slice(text.lastIndexOf('\n', at - 1) + 1, at));

/** A comment that is a cue, whole, as `voTokens` reads one. */
const CUE_COMMENT = /^%%cue:[A-Za-z0-9_-]+%%$/;

/**
 * The cue markers after a paragraph's last word, split off: the text without them, and the markers run together. Only
 * the markers go. Another comment after the last word (an aside written as a `%%` comment), or the tag, stays where it is,
 * with the spaces around it. The line with the last word keeps its spaces (`wordedBefore`); a line after it left with
 * nothing but spaces goes. Comments are paired as `voTokens` pairs them in the file (`pctMasked`): `%%%cue:a%%` holds
 * `%cue:a` and is no cue, and a `%%` left over is a word's. A comment left behind that a `%%` left over before the
 * markers would pair with once they go would hide or show words: the edits that split them off refuse that
 * (`keepTrailingCues`, `movedWhy`), as the comment may be the author's and stays where it is.
 */
export const splitTrailing = (text: string): { text: string; markers: string } | null => {
  const blank = (s: string) => s.replace(/[^\n]/g, ' ');
  const read = pctMasked(text);
  const comments = [...read.matchAll(COMMENT_RE)].map((c) => ({ start: c.index ?? 0, end: (c.index ?? 0) + c[0].length, cue: CUE_COMMENT.test(c[0]) }));
  // Position for position as `heardText` hears it: the comments blanked, then the tag.
  const unheard = read.replace(COMMENT_RE, blank);
  const tags = [...unheard.matchAll(TAG_RE)].map((t) => ({ start: t.index ?? 0, end: (t.index ?? 0) + t[0].length }));
  const heard = unheard.replace(TAG_RE, blank);
  let last = heard.length;
  while (last > 0 && /\s/.test(heard[last - 1])) last--;
  const cues = comments.filter((c) => c.cue && c.start >= last);
  if (!cues.length) return null;
  // What stays after the last word, and the same with each comment or tag that stays stood in for, newlines and all,
  // so a line holding one is kept whole.
  const solid = text.split('');
  for (const r of [...comments.filter((c) => !c.cue), ...tags]) for (let k = r.start; k < r.end; k++) solid[k] = 'x';
  let rest = '';
  let shape = '';
  let at = last;
  for (const c of [...cues, { start: text.length, end: text.length }]) {
    rest += text.slice(at, c.start);
    shape += solid.slice(at, c.start).join('');
    at = c.end;
  }
  const lines: string[] = [];
  for (let k = 0, from = 0, i = 0; i <= shape.length; i++) {
    if (i < shape.length && shape[i] !== '\n') continue;
    if ((k === 0 && wordedBefore(text, last)) || /\S/.test(shape.slice(from, i))) lines.push(rest.slice(from, i));
    from = i + 1;
    k++;
  }
  return { text: text.slice(0, last) + lines.join('\n'), markers: cues.map((c) => text.slice(c.start, c.end)).join('') };
};

/** Markers in front of a paragraph's first word: after the NEW VO tag it opens with, or on a line of their own above it. */
export const prependCues = (text: string, markers: string, ownLine: boolean): string => {
  if (ownLine) return `${markers}\n${text}`;
  const lead = /^\s*(\[NEW VO[^\]]*\] ?)?/.exec(text)?.[0] ?? '';
  return lead + markers + text.slice(lead.length);
};

/**
 * Markers after a paragraph's last word, at the end of the line or on a line of their own below it. The line with
 * the last word keeps its spaces (`wordedBefore`). After a word ending in `%`, a space goes first: the `%` and a
 * marker's would read as a `%%` (`inlineAt`).
 */
const appendCues = (text: string, markers: string, ownLine: boolean): string => {
  const t = text.replace(/\s+$/, (w, at: number) => (wordedBefore(text, at) ? w.split('\n')[0] : ''));
  return ownLine ? `${t}\n${markers}` : t + (t.endsWith('%') ? ' ' : '') + markers;
};

/**
 * A new VO paragraph has just gone in at `at` (Enter, + VO). A cue at the very
 * end of the VO paragraph before it landed on the next paragraph's first word;
 * left there, it would land on the first word typed into the new one. Its
 * marker moves to where the next paragraph's words start, so it keeps timing
 * the word it did: on a line of its own above when `ownLine` says that
 * paragraph's lines must stay as they are. With no words after it, the cue
 * timed the end of the VO and stays put. Refused, with why and nothing moved,
 * where a word heard would hide or show (`heardChange`).
 */
export const keepTrailingCues = (blocks: ScriptBlock[], at: number, ownLine: (b: ScriptBlock) => boolean = () => false): string | null => {
  let p = at - 1;
  while (p >= 0 && blocks[p].kind !== 'vo') p--;
  const prev = blocks[p];
  const t = prev ? splitTrailing(prev.text) : null;
  const next = blocks.slice(at + 1).find((b) => b.kind === 'vo' && hasWords(b.text));
  if (!prev || !t || !next) return null;
  const text = prependCues(next.text, t.markers, ownLine(next));
  const why = heardChange([prev.text, next.text], [t.text, text], `A new paragraph here, which takes ${listed(cueIdsIn(t.markers).map((c) => `@${c}`))} on to the next paragraph's first word,`);
  if (why) return why;
  prev.text = t.text;
  next.text = text;
  return null;
};

/**
 * Move block `i` of a scene to `j` (↑ or ↓ inside the scene). A cue lands
 * where it did, as `moveBlockAcross` keeps it: cues after a paragraph's last
 * word land on the next paragraph's first word, so where the move puts another
 * paragraph there, they go in front of the word they landed on (the moved
 * paragraph's own when they were above it, so they go with it), or after the
 * last words when they landed on the end of the VO. A paragraph of cues only
 * moved is moved for its cues: they go with it. On a paragraph whose lines stay
 * as written (`ownLine`), a cue added goes on a line of its own.
 */
export const moveBlockWithin = (blocks: ScriptBlock[], i: number, j: number, ownLine: (b: ScriptBlock) => boolean = () => false): void => {
  const worded = (x: ScriptBlock) => x.kind === 'vo' && hasWords(x.text);
  // Where each VO paragraph's trailing cues land: the next paragraph with words, or the end of the VO (null).
  const lands = (bs: ScriptBlock[]) => new Map(bs.flatMap((x, k) => (x.kind === 'vo' ? [[x, bs.slice(k + 1).find(worded) ?? null] as const] : [])));
  const was = lands(blocks);
  const [b] = blocks.splice(i, 1);
  blocks.splice(j, 0, b);
  const now = lands(blocks);
  const last = blocks.filter(worded).pop();
  // The cues that would land elsewhere now, gathered by the word they landed on, in the order they were in.
  const going = new Map<ScriptBlock | null, string>();
  for (const [x, to] of was) {
    if (now.get(x) === to || (x === b && !worded(b)) || (!to && !last)) continue;
    const t = splitTrailing(x.text);
    if (!t) continue;
    x.text = t.text;
    going.set(to, (going.get(to) ?? '') + t.markers);
  }
  for (const [to, markers] of going) {
    if (to) to.text = prependCues(to.text, markers, ownLine(to));
    else if (last) last.text = appendCues(last.text, markers, ownLine(last));
  }
};

/** A block moved into the scene next to it: where it went, and the cues it took. */
export interface Crossed {
  to: string;
  /** The cues that went with it, `as` they are called there: a name already in that scene's VO gets a number. */
  cues: { id: string; as: string }[];
  /** Cues that went whose staging in the scene they left still waits on them, on that scene's shelf. */
  waiting: string[];
  /** Cues that scene had waiting on its shelf, with staging timed to them, that the block placed (as named there). */
  found: string[];
  /** Cues renamed there that went on a line of their own above a protected line (as named there): they land on its first word now. */
  lifted: string[];
}

/**
 * A cue renamed in a paragraph. In one whose lines stay as they are, the new marker goes on a line of its own above
 * its line, so it lands on that line's first word now; a line with two markers of the name gets two there. With
 * whether a marker went on a line of its own (`lifted`). Markers as `segments` reads them; a line's go above the line a
 * comment opens on when one runs on into it (`ownLineAt`).
 */
const renamedIn = (text: string, id: string, as: string, ownLine: boolean): { text: string; lifted: boolean } => {
  const lineAt = (at: number) => (at ? text.lastIndexOf('\n', at - 1) + 1 : 0);
  const lines = new Map<number, { start: number; end: number }[]>();
  for (const s of segments(text)) if (s.kind === 'cue' && s.id === id) lines.set(lineAt(s.start), [...(lines.get(lineAt(s.start)) ?? []), s]);
  const edits: { at: number; end: number; put: string }[] = [];
  const above = new Map<number, number>();
  let lifted = false;
  for (const [start, ms] of lines) {
    const nl = text.indexOf('\n', start);
    let rest = '';
    let at = start;
    for (const m of ms) {
      rest += text.slice(at, m.start);
      at = m.end;
    }
    const lift = ownLine && hasWords(rest + text.slice(at, nl < 0 ? undefined : nl));
    lifted ||= lift;
    for (const m of ms) edits.push({ at: m.start, end: m.end, put: lift ? '' : cueMarker(as) });
    if (lift) above.set(ownLineAt(text, start), (above.get(ownLineAt(text, start)) ?? 0) + ms.length);
  }
  for (const [at, n] of above) edits.push({ at, end: at, put: `${cueMarker(as).repeat(n)}\n` });
  edits.sort((x, y) => x.at - y.at || x.end - y.end);
  let out = '';
  let at = 0;
  for (const e of edits) {
    out += text.slice(at, e.at) + e.put;
    at = e.end;
  }
  return { text: out + text.slice(at), lifted };
};

/**
 * Cues arriving in a scene renamed there (`arrivingNames`), in the paragraphs that bring them. The new names that went
 * on a line of their own above a line that stays as written (`renamedIn`), which land on its first word now.
 */
export const renameArriving = (blocks: ScriptBlock[], cues: { id: string; as: string }[], ownLine: (b: ScriptBlock) => boolean): string[] => {
  const lifted: string[] = [];
  for (const c of cues) {
    if (c.as === c.id) continue;
    for (const b of blocks) {
      if (b.kind !== 'vo') continue;
      const r = renamedIn(b.text, c.id, c.as, ownLine(b));
      if (r.lifted && !lifted.includes(c.as)) lifted.push(c.as);
      b.text = r.text;
    }
  }
  return lifted;
};

/** What a flash says of cues that went on a line of their own above a protected line (`renamedIn`); null for none. */
export const liftedText = (ids: string[]): string | null =>
  !ids.length
    ? null
    : ids.length > 1
      ? `${listed(ids.map((c) => `@${c}`))} went on lines of their own above protected lines, so each lands on its line's first word now.`
      : `@${ids[0]} went on a line of its own above a protected line, so it lands on that line's first word now.`;

/**
 * `cues` with each name `had` didn't have put where `vo` places it among the rest, as the sync writes a cue list. The
 * others keep their order. So a split merged back, or a paragraph moved over and back, writes the list in VO order,
 * which can differ from the order it had.
 */
export const voOrder = (cues: SceneDoc['cues'], had: string[], vo: string[]): SceneDoc['cues'] => {
  const at = (c: string) => vo.indexOf(c);
  const keys = Object.keys(cues).filter((c) => had.includes(c));
  for (const c of Object.keys(cues).filter((c) => !had.includes(c))) {
    const i = at(c) < 0 ? -1 : keys.findIndex((k) => at(k) > at(c));
    keys.splice(i < 0 ? keys.length : i, 0, c);
  }
  return Object.fromEntries(keys.map((k) => [k, { ...cues[k] }]));
};

/**
 * Move a scene's last block down to the start of the next scene (dir 1), or
 * its first block up to the end of the scene before (-1). A cue goes where the
 * word it lands on goes:
 *  - cues in the paragraph go with it, and so do cues at the end of the
 *    paragraph above it, which landed on its first word;
 *  - cues after its last word stay in the scene, on the word or the end of the
 *    VO they landed on;
 *  - cues at the end of the VO it joins stay at the end, after it.
 * A cue whose name the other scene's VO has already is renamed there, and one
 * renamed on its way in takes its name back where that waits on the shelf
 * (`arrivingNames`). One waiting on that scene's shelf is placed by it, as any
 * marker of its name is, so a block moved down and back up again times what it
 * did, renamed on the way or not. Staging doesn't move: the scene left keeps
 * anything timed to a cue that went, waiting on its shelf until a cue of that
 * name is placed there again, and drops a cue nothing used. `ownLine` says which paragraphs must keep their lines as
 * written (protected in the locked editor): a cue added to one goes on a line
 * of its own. Null if there is no scene that way or `i` isn't the block at
 * that edge.
 */
export const moveBlockAcross = (d: Docs, sceneId: string, i: number, dir: -1 | 1, ownLine: (b: ScriptBlock) => boolean = () => false): Crossed | null => {
  if (!d.script) return null;
  const all = scenesOf(d.script);
  const k = all.findIndex((s) => s.id === sceneId);
  const from = all[k];
  const to = all[k + dir];
  if (!from || !to || i !== (dir > 0 ? from.blocks.length - 1 : 0)) return null;
  const [b] = from.blocks.splice(i, 1);
  const vo = (bs: ScriptBlock[]) => bs.filter((x) => x.kind === 'vo');
  const worded = (bs: ScriptBlock[]) => bs.filter((x) => x.kind === 'vo' && hasWords(x.text));
  const spoken = b.kind === 'vo' && hasWords(b.text);
  if (spoken && dir > 0) {
    const prev = vo(from.blocks).pop();
    const t = prev && splitTrailing(prev.text);
    if (prev && t) {
      prev.text = t.text;
      b.text = prependCues(b.text, t.markers, ownLine(b));
    }
    const last = worded(from.blocks).pop();
    const u = last && splitTrailing(b.text);
    if (last && u) {
      b.text = u.text;
      last.text = appendCues(last.text, u.markers, ownLine(last));
    }
  } else if (spoken) {
    const next = worded(from.blocks)[0];
    const u = next && splitTrailing(b.text);
    if (next && u) {
      b.text = u.text;
      next.text = prependCues(next.text, u.markers, ownLine(next));
    }
  }
  // Renamed against the other scene's VO and shelf before the paragraph joins it.
  const src = d.lesson?.scenes[from.id];
  const dst = d.lesson?.scenes[to.id];
  // Each name once, as a merge asks: a cue the paragraph has twice gets one new name, written on both markers.
  const cues = arrivingNames(dst, b.kind === 'vo' ? [...new Set(voCues(b.text))] : [], cueIdsIn(sceneVO(to)), docsIn(d.library));
  const lifted = renameArriving([b], cues, ownLine);
  if (spoken && dir < 0) {
    const end = vo(to.blocks).pop();
    const t = end && splitTrailing(end.text);
    if (end && t) {
      end.text = t.text;
      b.text = appendCues(b.text, t.markers, ownLine(b));
    }
  }
  if (dir > 0) to.blocks.unshift(b);
  else to.blocks.push(b);
  const waiting: string[] = [];
  const left = sceneVO(from);
  const found = cues.filter((c) => timedTo(dst, c.as, docsIn(d.library))).map((c) => c.as);
  const had = Object.keys(dst?.cues ?? {});
  for (const c of cues) {
    if (src?.cues[c.id] && dst && !dst.cues[c.as]) dst.cues[c.as] = { ...src.cues[c.id] };
    if (!src || left.includes(cueMarker(c.id))) continue;
    dropCueIfUnused(d, from.id, c.id);
    if (src.cues[c.id]) waiting.push(c.id);
  }
  // In VO order among the cues there, as the sync writes a new scene's list: moved over and back, a list in VO order
  // is as it was. One that wasn't (Ctrl+K adds a cue at the end) can't be: a cue nothing waited on left the list, and the
  // video keeps nothing of where it sat. One staging waits on stayed on the list, where it was.
  if (dst && Object.keys(dst.cues).length > had.length) dst.cues = voOrder(dst.cues, had, cueIdsIn(sceneVO(to)));
  return { to: to.id, cues, waiting, found, lifted };
};

/**
 * An arrow key in a visual note's text, which the browser let take the caret from `p` to `q`: -1 or 1 when it ran into
 * the note's start or end (↑ on its first line, ← at its start, and the same the other way), so the caret goes on to
 * the block before or after, as it does between VO paragraphs; 0 otherwise.
 */
export const noteEdge = (key: string, value: string, p: number, q: number): -1 | 0 | 1 => {
  const end = value.length;
  if (key === 'ArrowLeft') return p === 0 && q === 0 ? -1 : 0;
  if (key === 'ArrowRight') return p === end && q === end ? 1 : 0;
  if (key === 'ArrowUp') return q === 0 && !value.slice(0, p).includes('\n') ? -1 : 0;
  if (key === 'ArrowDown') return q === end && !value.slice(p).includes('\n') ? 1 : 0;
  return 0;
};

/** Abbreviations whose `.` ends no sentence, as the word before a space: "e.g. ", "vs. ". */
const ABBREVIATION = /(?:^|[\s(["'“‘])(?:e\.g|i\.e|vs|cf|mr|mrs|ms|dr)\.$/i;

/**
 * Whether typing that took a VO paragraph's or a note's text from `before` to `after` ends its undo step: it added a
 * line break, or the space after a sentence's end (`.`, `!` or `?`, a closing quote or bracket allowed; not the `.` of
 * an abbreviation like "e.g."). The next keystroke starts a step of its own, so one Ctrl+Z takes back a sentence, not
 * all a quick typist wrote.
 */
export const endsRun = (before: string, after: string): boolean => {
  let p = 0;
  while (p < before.length && p < after.length && before[p] === after[p]) p++;
  let s = 0;
  while (s < before.length - p && s < after.length - p && before[before.length - 1 - s] === after[after.length - 1 - s]) s++;
  const added = after.slice(p, after.length - s);
  // A deletion adds nothing: it ends no step.
  if (!added) return false;
  if (added.includes('\n')) return true;
  const upTo = after.slice(0, after.length - s);
  const end = /[.!?]['"’”)\]]*[  ]$/.exec(upTo);
  return !!end && !(upTo[end.index] === '.' && end[0].length === 2 && ABBREVIATION.test(upTo.slice(0, end.index + 1)));
};

/**
 * Text typed over a selection (start..end) that holds cues: the cues stay, in
 * front of what's typed, so a reworded phrase keeps its timing. The new text
 * and the caret after the typing; null when the selection holds no cue.
 */
export const typedOver = (text: string, start: number, end: number, typed: string): { text: string; at: number } | null => {
  const kept = (text.slice(start, end).match(/%%cue:[A-Za-z0-9_-]+%%/g) ?? []).join('');
  return kept ? { text: text.slice(0, start) + kept + typed + text.slice(end), at: start + kept.length + typed.length } : null;
};

/** The space that keeps `a` and `b` from running two words together, where they would. */
const apart = (a: string, b: string) => (/\S$/.test(a) && /^\S/.test(b) ? ' ' : '');

/**
 * Every line break of text pasted or dropped in as the doc has them (`\n`): CRLF, and a lone CR (old Mac text, some
 * apps' clipboards), which would end the line in the file or sit inside it. A save gives each line the file's ending.
 */
const lineBreaks = (text: string) => text.replace(/\r\n?/g, '\n');

/**
 * Pasted VO as the paragraphs the file reads in it: split at its blank lines, but not at one inside a `%%` comment the
 * text closes after it. The file keeps such a comment in its paragraph, blank lines and all, hidden, as the parser, the
 * editor and the word clock read it. Split there, each half's `%%` would be left over, literal, and what it hid would
 * show. A cue or scene marker is whole: no comment runs past one, as none does in the file (`inComment`).
 */
const paragraphsOf = (text: string): string[] => {
  const hidden = inComment(text.split('\n'));
  const out: string[] = [];
  let from = 0;
  for (const m of text.matchAll(/\n\s*\n/g)) {
    // The run's first blank line: a comment that holds it holds the rest, which have no `%%` to close it.
    if (hidden[text.slice(0, m.index + 1).split('\n').length - 1]) continue;
    out.push(text.slice(from, m.index));
    from = m.index + m[0].length;
  }
  return [...out, text.slice(from)];
};

/** A space where `a` ends with a `%` left over (an odd run of them) and `b` starts with one: run together, they'd make a `%%`. */
const pctGap = (a: string, b: string) => ((/%*$/.exec(a)?.[0].length ?? 0) % 2 && b.startsWith('%') ? ' ' : '');

/**
 * Text pasted over start..end of a VO paragraph (the caret when they meet),
 * going in at `at`: the paragraph after it and the caret, or for paragraphs
 * pasted (blank lines between) the parts, the first to join the text before
 * the selection and the last the text after it (`pastedParagraphs`). Text
 * with a line break in it runs into no word either side, and leaves no line
 * with nothing on it. Cues in the
 * selection stay, in front of what is pasted, as they do when typed over
 * (`typedOver`), unless the paste brings their markers back itself. The
 * paste's own cues are called what `name` says, given what the paragraph
 * keeps outside the selection; one it gives no name, or a second marker of a
 * name, goes. A NEW VO tag stays only where it opens a line. Paragraphs are
 * split where the file splits them: a `%%` comment the paste closes keeps its
 * blank lines in its paragraph. The `%%`s pasted pair as the file pairs any
 * (`escapePct`): a cue marker whole, the rest top down but never across a
 * marker, one left over literal. Null when there is nothing to paste.
 */
export const pasteOver = (
  text: string,
  start: number,
  end: number,
  at: number,
  clip: string,
  name: (ids: string[], outside: string) => Record<string, string>,
): { text: string; at: number } | { parts: PastePart[] } | null => {
  const raw = lineBreaks(clip);
  if (noteLines(raw.split('\n')).some(Boolean)) return pasteWithNotes(text, start, end, at, raw, name);
  const ids = [...new Set(Array.from(raw.matchAll(/%%cue:([A-Za-z0-9_-]+)%%/g), (m) => m[1]))];
  const kept = (text.slice(start, end).match(/%%cue:[A-Za-z0-9_-]+%%/g) ?? []).filter((m) => !raw.includes(m)).join('');
  const names = name(ids, text.slice(0, start) + kept + text.slice(end));
  const seen = new Set<string>();
  const lines = raw
    .replace(/%%cue:([A-Za-z0-9_-]+)%%/g, (_m, id: string) => {
      if (seen.has(id) || !names[id]) return '';
      seen.add(id);
      return cueMarker(names[id]);
    })
    .split('\n');
  // A NEW VO tag pasted into the middle of a line would show there as text. One that opens a line keeps saying who
  // wrote it, with any cues in front of it (`isTagged` reads past them). The paste's first line with anything on it
  // keeps its tag until it is known whether it opens one here (`opening`).
  const first = lines.findIndex((l) => /\S/.test(l.replace(/\[NEW VO[^\]]*\] ?/g, '')));
  const pasted = lines
    .map((l, k) => {
      const lead = (first >= 0 && k >= first && /^\s*(?:%%[^%\n]*%%\s*)*\[NEW VO[^\]]*\] ?/.exec(l)?.[0]) || '';
      return lead + l.slice(lead.length).replace(/\[NEW VO[^\]]*\] ?/g, '');
    })
    .join('\n');
  const before = text.slice(0, at);
  const after = text.slice(Math.max(at, end));
  const emptyBefore = !/\S/.test(before.split('\n').pop() ?? '');
  // A line break the paste begins or ends with that would leave a line with nothing on it goes: the file keeps no
  // such line, so the editor shows none.
  const head = (x: string) => (emptyBefore ? x.replace(/^\s*\n/, '') : x);
  const tail = (x: string) => (/\S/.test(after.split('\n')[0]) ? x : x.replace(/\n\s*$/, ''));
  // The first line opens one where the line it goes into is empty, or where a line break of the paste's own is still
  // in front of it. Into the middle of a line its tag goes: the blank lines a copied paragraph brings above it go.
  const opening = (x: string) => (emptyBefore || /^\s*\n/.test(x) ? x : x.replace(/^([ \t]*(?:%%[^%\n]*%%[ \t]*)*)\[NEW VO[^\]]*\] ?/, '$1'));
  // Paragraphs pasted become paragraphs here too. The first keeps its leading space: it joins the words before it. The
  // last keeps its trailing spaces (not a line break): it joins the words after it.
  // Split where the file splits it.
  const parts = paragraphsOf(pasted).filter((x) => x.trim());
  const n = parts.length - 1;
  if (n > 0) return { parts: parts.map((x, k) => (k === 0 ? prependCues(opening(head(x).replace(/\s+$/, '')), kept, false) : k === n ? x.replace(/^\s+/, '').replace(/\n\s*$/, '') : x.trim())) };
  // One paragraph copied with the blank lines around it: the blank lines would go inside this one. Its spaces stay,
  // and it runs into no word either side, as the blank lines would have kept it. Text with a line break in it is
  // lines, not words: it runs into no word either. Words with no line break go in as they were copied.
  const blank = /\n\s*\n/.test(pasted);
  const body = opening(blank ? pasted.replace(/^\s*\n/, '').replace(/\n\s*$/, '') : tail(head(pasted)));
  if (!body) return null;
  const one = prependCues(pasted.includes('\n') ? apart(before, body) + body + apart(body, after) : body, kept, false);
  // No `%` either side of the paste runs into one of it. (Paragraphs pasted run into no word: `apart` keeps them off.)
  const l = pctGap(before, one);
  const r = pctGap(before + l + one, after);
  return { text: before + l + one + r + after, at: before.length + l.length + one.length + r.length };
};

/** A paragraph pasted: VO, or a visual note (a `> ` line copied from the script's file). */
export type PastePart = string | { note: string };

/**
 * Per pasted line, whether the file would read it as a note's: a `> ` line, and a line inside a `%%` comment a note
 * line opened. A `> ` line inside a code fence, an HTML comment or a `%%` comment the VO opened is not one.
 */
const noteLines = (lines: string[]): boolean[] => {
  const shut = enclosed(lines);
  const note: boolean[] = [];
  lines.forEach((l, k) => note.push(shut[k] ? k > 0 && note[k - 1] : lineKind(l) === 'note'));
  // A note with a `%%` left open (half a cue copied) would hide what comes after it in the file: a note's `%%` is not
  // escaped as VO's is. Its lines stay VO, as before notes were pasted.
  for (let k = 0; k < lines.length; ) {
    let z = k;
    while (z < lines.length && note[z] === note[k]) z++;
    if (note[k] && lines.slice(k, z).join('\n').split('%%').length % 2 === 0) note.fill(false, k, z);
    k = z;
  }
  return note;
};

/**
 * A paste with `> ` lines in it (`raw`, its line breaks as the doc has them), as the script's file reads it: each run
 * of them is a visual note, `>` taken off, where it is in the paste; the rest is VO paragraphs, as `pasteOver` makes
 * them. Cues in the selection stay in front of the first VO pasted. Always parts: a note is a block of its own.
 */
const pasteWithNotes = (
  text: string,
  start: number,
  end: number,
  at: number,
  raw: string,
  name: (ids: string[], outside: string) => Record<string, string>,
): { parts: PastePart[] } | null => {
  const lines = raw.split('\n');
  const note = noteLines(lines);
  const shut = enclosed(lines);
  // A cue marker in a note is the note's text: only the VO's are cues.
  const vo = lines.filter((_, k) => !note[k]).join('\n');
  const ids = [...new Set(Array.from(vo.matchAll(/%%cue:([A-Za-z0-9_-]+)%%/g), (m) => m[1]))];
  const kept = (text.slice(start, end).match(/%%cue:[A-Za-z0-9_-]+%%/g) ?? []).filter((m) => !vo.includes(m)).join('');
  const names = name(ids, text.slice(0, start) + kept + text.slice(end));
  const seen = new Set<string>();
  const spoken = (l: string) => {
    const named = l.replace(/%%cue:([A-Za-z0-9_-]+)%%/g, (_m, id: string) => {
      if (seen.has(id) || !names[id]) return '';
      seen.add(id);
      return cueMarker(names[id]);
    });
    // A NEW VO tag stays only where it opens a line.
    const lead = /^\s*(?:%%[^%\n]*%%\s*)*\[NEW VO[^\]]*\] ?/.exec(named)?.[0] ?? '';
    return lead + named.slice(lead.length).replace(/\[NEW VO[^\]]*\] ?/g, '');
  };
  const parts: PastePart[] = [];
  let run: string[] = [];
  let inNote = false;
  const flush = () => {
    if (inNote) {
      // Its empty lines at the end go, as a save leaves them.
      while (run.length > 1 && !run[run.length - 1].trim()) run.pop();
      if (run.some((l) => l.trim())) parts.push({ note: run.join('\n') });
    } else for (const p of paragraphsOf(run.join('\n'))) if (p.trim()) parts.push(p.trim());
    run = [];
  };
  lines.forEach((l, k) => {
    if (note[k] !== inNote) flush();
    inNote = note[k];
    // A line a comment holds is the note's as it is, with no `>` to take off.
    run.push(!inNote ? spoken(l) : shut[k] ? l : l.replace(/^\s*>\s?/, ''));
  });
  flush();
  if (!parts.length) return null;
  // Into the middle of a line, the first paragraph's tag goes: it joins the words before it.
  if (typeof parts[0] === 'string' && /\S/.test(text.slice(0, at).split('\n').pop() ?? '')) parts[0] = parts[0].replace(/^([ \t]*(?:%%[^%\n]*%%[ \t]*)*)\[NEW VO[^\]]*\] ?/, '$1');
  if (kept) {
    const first = parts.findIndex((p) => typeof p === 'string');
    if (first >= 0) parts[first] = prependCues(parts[first] as string, kept, false);
    else parts.unshift(kept);
  }
  return { parts };
};

/**
 * What a paste of paragraphs leaves of the VO paragraph it went into, over start..end (`pasteIn`'s parts): its blocks
 * in order, and where the caret goes (block `at`, offset `caret`). A VO paragraph first joins the text before the
 * range, and one last the text after it (`pastedParagraphs`); next to a note, that text stays a paragraph of its own.
 */
export const pastedBlocks = (text: string, start: number, end: number, parts: PastePart[]): { blocks: { kind: 'vo' | 'note'; text: string }[]; at: number; caret: number | 'end' } => {
  if (parts.every((p) => typeof p === 'string')) {
    const got = pastedParagraphs(text, start, end, parts as string[]);
    return { blocks: got.texts.map((t) => ({ kind: 'vo', text: t })), at: got.texts.length - 1, caret: got.caret };
  }
  const head = text.slice(0, start);
  const tail = text.slice(end);
  const blocks = parts.map((p) => (typeof p === 'string' ? { kind: 'vo' as const, text: p } : { kind: 'note' as const, text: p.note }));
  // The line the paste goes into, up to it. With no words, its tag and cues stay with the words after it, as Enter
  // there leaves them; with words, the half after keeps its tag (half of an agent's line is still the agent's).
  const nl = head.lastIndexOf('\n');
  const line = head.slice(nl + 1);
  const bare = blocks[0].kind === 'note' && !hasWords(line);
  const lead = bare ? line : (/^\s*(?:%%[^%\n]*%%\s*)*(\[NEW VO[^\]\n]*\])/.exec(line)?.[1] ?? '');
  if (blocks[0].kind === 'vo') blocks[0].text = head + apart(head, blocks[0].text) + blocks[0].text;
  else {
    // The lines above the one cut keep their bytes; the line cut loses the spaces at the cut.
    const above = bare ? head.slice(0, Math.max(nl, 0)) : head.replace(/[ \t]+$/, '');
    if (above.trim()) blocks.unshift({ kind: 'vo', text: above });
  }
  const n = blocks.length - 1;
  if (blocks[n].kind === 'vo' && !(bare && lead.trim())) {
    blocks[n].text += apart(blocks[n].text, tail);
    const caret = blocks[n].text.length;
    blocks[n].text += tail;
    return { blocks, at: n, caret };
  }
  // The text after the paste, a paragraph of its own. A note that went in above a line (nothing selected) leaves the line
  // as it was; a line cut loses the spaces at the cut, and a line under it (the paste went in at its end) keeps its bytes.
  const whole = lead + (start === end ? tail : tail.replace(/^[ \t]+/, ''));
  const rest = bare ? whole.replace(/^(?:[ \t]*\n)+/, '') : /^[ \t]*\n/.test(tail) ? tail.replace(/^(?:[ \t]*\n)+/, '') : tail.replace(/^[ \t]+/, '');
  const own = bare ? rest : (lead && rest.trim() && !/^[ \t]*\n/.test(tail) && !rest.startsWith('[NEW VO') ? `${lead} ` : '') + rest;
  if (!own.trim()) return { blocks, at: n, caret: 'end' };
  blocks.push({ kind: 'vo', text: own });
  return blocks[n].kind === 'vo' ? { blocks, at: n, caret: 'end' } : { blocks, at: n + 1, caret: bare ? Math.max(0, lead.length - (whole.length - own.length)) : 0 };
};

/**
 * Paragraphs pasted into a VO paragraph over start..end (`pasteOver`'s parts): the first joins the text before the
 * range, the last the text after it, the rest go between, and none runs into a word. The paragraphs, and where the
 * caret goes in the last: after what was pasted.
 */
export const pastedParagraphs = (text: string, start: number, end: number, parts: string[]): { texts: string[]; caret: number } => {
  const head = text.slice(0, start);
  const tail = text.slice(end);
  const texts = parts.map((p, k) => (k === 0 ? head + apart(head, p) + p : p));
  const n = texts.length - 1;
  texts[n] += apart(texts[n], tail);
  const caret = texts[n].length;
  texts[n] += tail;
  return { texts, caret };
};

/**
 * The line holding offset `o`: where it starts, and where its words start (after a NEW VO tag the line opens with,
 * and the cues in front of it: `isTagged` reads past them, as `pasteOver` does).
 */
export const lineOf = (text: string, o: number): { start: number; words: number } => {
  const start = o > 0 ? text.lastIndexOf('\n', o - 1) + 1 : 0;
  const m = /^[ \t]*(?:%%[^%\n]*%%[ \t]*)*\[NEW VO[^\]]*\] ?/.exec(text.slice(start));
  return { start, words: start + (m ? m[0].length : 0) };
};

/**
 * The line break at `nl` taken out, one space left between the words (Backspace at a line's start, Delete at its end).
 * A NEW VO tag the second line opens with, behind its cues too (as `lineOf` reads it), goes when the first line is
 * tagged, as `joinParagraphs` has it, and the cues stay on their word. `caret` is where the second line's words start.
 * Null when there is no line break at `nl`.
 */
export const joinLineAt = (text: string, nl: number): { text: string; caret: number } | null => {
  if (text[nl] !== '\n') return null;
  const m = /^((?:%%[^%\n]*%%[ \t]*)*)\[NEW VO[^\]]*\] ?/.exec(text.slice(nl + 1));
  const prevTagged = text.slice(text.lastIndexOf('\n', nl - 1) + 1, nl).includes('[NEW VO');
  const left = text.slice(0, nl).replace(/[ \t]+$/, '');
  const right = (prevTagged && m ? m[1] + text.slice(nl + 1 + m[0].length) : text.slice(nl + 1)).replace(/^[ \t]+/, '');
  const sep = left && right ? ' ' : '';
  return { text: left + sep + right, caret: left.length + sep.length + (!prevTagged && m ? m[0].length : 0) };
};

/**
 * A paste over start..end of a VO paragraph as the editor makes it (`pasteOver`): pasted with the caret ahead of a
 * line's tag, it goes where the words are, paragraphs too. Paragraphs come with the range they go over.
 */
export const pasteIn = (
  text: string,
  start: number,
  end: number,
  clip: string,
  name: (ids: string[], outside: string) => Record<string, string>,
): { text: string; at: number } | { parts: PastePart[]; start: number; end: number } | null => {
  const at = start === end ? Math.max(start, lineOf(text, start).words) : start;
  const got = pasteOver(text, start, end, at, clip, name);
  return got && 'parts' in got ? { parts: got.parts, start: at, end: Math.max(at, end) } : got;
};

/** Snap an offset in a block to the start of the word it falls in. */
export const snapToWord = (text: string, offset: number): number => {
  for (const s of segments(text)) if (s.kind === 'word' && offset > s.start && offset < s.end) return s.start;
  return offset;
};

/**
 * Text dropped at `offset`, to paste there (`pasteOver`): in front of the word under the pointer and of the cues
 * that time it, so they keep their word, with a space where it would run into a word.
 */
export const dropText = (text: string, offset: number, dropped: string): { at: number; text: string } => {
  const plain = lineBreaks(dropped);
  const word = snapToWord(text, offset);
  const at = word - (/(%%cue:[A-Za-z0-9_-]+%%)*$/.exec(text.slice(0, word))?.[0].length ?? 0);
  const pre = /\S$/.test(text.slice(0, at)) && /^\S/.test(plain) ? ' ' : '';
  const post = /\S$/.test(plain) && /^\S/.test(text.slice(at)) ? ' ' : '';
  return { at, text: pre + plain + post };
};
