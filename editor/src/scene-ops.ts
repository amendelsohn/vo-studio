import { current, isDraft, produce, type Draft } from 'immer';
import type { CameraShot, CueRef, DocElement, SceneDoc } from '../../src/doc/types';
import { docsIn, type DocOf } from '../../src/doc/cues';
import { cueIdsIn } from '../../src/doc/vo';
import { bareTitle, endingRule, goneRaw, mergeRaw, renumber, sceneVO, scenesOf, sNumber, voCues, type SceneSection, type Section, type ScriptBlock, type ScriptDoc } from '../shared/script-md';
import { keptChanged, keptHeading } from '../shared/lock';
import { dropUnplaced, emptyScene, staleTake, startsAt, waitsLabel, waitsOn } from '../shared/sync';
import { cloneFresh, cuesUsed, freeCueNames, newId, renameCuesIn } from './doc-ops';
import { layerNames } from './names';
import { useStore, type Docs } from './store';
import { addCueAt, arrivedText, arrivingNames, cueOnWord, cuesLeft, freeCueName, hasWords, leftVOText, liftedText, listed, movedWhy, placedIn, prependCues, renameArriving, renameMarkerAt, sceneSection, segments, splitTrailing, timedTo, voOrder } from './vo-ops';

/**
 * Scenes split, merged and dropped, and what happens to their staging. The
 * staging goes where the cues it is timed to go, so a scene restructured in
 * the script keeps playing what was built for it.
 */

type OwnLine = (b: ScriptBlock) => boolean;
/** A heading the locked editor must keep: `renumber` leaves its number alone. */
type KeepHeading = (s: SceneSection) => boolean;

/** A copy to change: a draft's current value, or the thing itself. */
const grab = <T>(x: T): T => structuredClone(isDraft(x) ? (current(x as Draft<T>) as T) : x);

/** The cues a scene's staging is timed to: its elements' and its camera's. */
const stagingCues = (sc: Pick<SceneDoc, 'elements' | 'camera'>, docOf: DocOf): Set<string> => new Set(waitsOn(sc, docOf).keys());

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const one = (n: number, a: string, b: string) => (n === 1 ? a : b);
const cueList = (ids: string[]) => listed(ids.map((c) => `@${c}`));
/**
 * Merge into previous as a flash or a tip names it, with where it is: behind scene `name`'s Delete, in Script. Twice
 * for a scene two on: the first merge numbers that one as `name`, so its Delete is in the same place.
 */
export const mergeWhere = (name: string, twice = false) => `Merge into previous (${name}'s Delete${twice ? ', twice' : ''}, in Script)`;
/** A heading's number alone: "S2". */
export const numberOf = (heading: string) => /^S\d+/.exec(sNumber(heading) ?? '')?.[0];
/** A scene as a flash names it: "S2", or its title when it has no number. */
export const shortName = (heading: string) => numberOf(heading) ?? `“${heading}”`;

/* ------------------------------------------------------------ orphans */

/** Staging kept for a scene the script no longer has. */
export interface Orphan {
  id: string;
  /** Its heading when it was last in the script. */
  title: string;
  elements: number;
  shots: number;
  /** The scene whose VO has most of its cues now: where its staging can go. */
  home: string | null;
}

/**
 * The scene whose VO now holds the cues a dropped scene's staging was timed to,
 * all or most of them (its heading was deleted in the file, or its paragraphs
 * were moved there): where that staging belongs. Null if no one scene has
 * more than half.
 */
export const stagingHome = (d: Docs, id: string): string | null => {
  const sc = d.lesson?.scenes[id];
  if (!sc || !d.script) return null;
  const names = new Set([...Object.keys(sc.cues), ...stagingCues(sc, docsIn(d.library))]);
  if (!names.size) return null;
  const counts = scenesOf(d.script).map((s) => ({ id: s.id, n: new Set(cueIdsIn(sceneVO(s)).filter((c) => names.has(c))).size }));
  const top = Math.max(0, ...counts.map((c) => c.n));
  const best = counts.filter((c) => c.n === top);
  return top * 2 > names.size && best.length === 1 ? best[0].id : null;
};

export const orphansOf = (d: Docs): Orphan[] => {
  const l = d.lesson;
  if (!l) return [];
  return Object.keys(l.scenes)
    .filter((id) => !l.order.includes(id))
    .map((id) => ({ id, title: l.scenes[id].title, elements: l.scenes[id].elements.length, shots: l.scenes[id].camera.length, home: stagingHome(d, id) }));
};

/** "3 elements and 1 camera shot", or "nothing staged". */
export const stagedText = (o: { elements: number; shots: number }) =>
  [o.elements && plural(o.elements, 'element'), o.shots && plural(o.shots, 'camera shot')].filter(Boolean).join(' and ') || 'nothing staged';

/** How the notice names a dropped scene: its title, and the number it had. */
export const orphanName = (o: Orphan) => {
  const n = numberOf(o.title);
  return o.title ? `“${bareTitle(o.title)}”${n ? ` (was ${n})` : ''}` : o.id;
};

/* ------------------------------------------------------- staging moved */

/** Where a scene's staging went: what the flash says. */
export interface StagingMoved {
  to: string;
  elements: number;
  shots: number;
  /** Cues renamed because the scene's own staging is timed to that name too; `marker`: its second marker in the VO took the new name. */
  renamed: { id: string; as: string; marker?: boolean }[];
  /** Cues it is timed to that the scene's VO doesn't have: on its shelf. */
  waiting: string[];
  /** The cue the seam between the two became. */
  seam: string | null;
  /** Elements that were on from the old scene's start and come on at the seam now. */
  entered: number;
  /** The scene's own elements still on screen at the seam, which leave there now. */
  left: number;
}

/**
 * Move scene `fromId`'s staging into `toId`, on top of what is there, and drop
 * `fromId`'s. Elements and camera shots keep their cues, less `renames` (cues
 * the VO renamed on the way) and any cue `toId`'s own staging is timed to as
 * well, which gets a name of its own as a template's second copy does. An
 * element id the scene has already is made fresh, as a paste's is. Each cue's
 * offset comes along unless the scene has one set for that name, or its VO has
 * the name twice.
 *
 * The seam the two scenes met at becomes a cue (`seam`, else where `fromId`'s
 * paragraphs begin in `toId`'s VO, firstOf): what was on from `fromId`'s start
 * comes on there, a camera shot at its start goes there (or a full-stage one,
 * if the camera is pushed in by then), and what `toId` still shows by then
 * leaves there. Each part plays on a clear frame, as it did either side of
 * the cut. With `through`, what `toId` shows stays on and its camera stays
 * where it is: its staging was built to play on through what came in (a
 * split merged back), so the seam is only where what came on from `fromId`'s
 * start comes on.
 */
export const moveStaging = (
  d: Docs,
  fromId: string,
  toId: string,
  opts: { renames?: Record<string, string>; placed?: Set<string>; seam?: () => string | null; ownLine?: OwnLine; through?: boolean } = {},
): StagingMoved | null => {
  const l = d.lesson;
  const src = l?.scenes[fromId];
  const dst = l?.scenes[toId];
  const sec = sceneSection(d.script, toId);
  if (!l || !src || !dst || !sec || fromId === toId) return null;
  const ids = new Set(dst.elements.map((e) => e.id));
  const els = src.elements.map((e) => {
    const x = ids.has(e.id) ? cloneFresh(grab(e)) : grab(e);
    ids.add(x.id);
    return x;
  });
  const shotIds = new Set(dst.camera.map((s) => s.id));
  const shots: CameraShot[] = src.camera.map((s) => ({ ...grab(s), ...(shotIds.has(s.id) ? { id: newId('cam') } : {}) }));
  const given = opts.renames ?? {};
  const docOf = docsIn(d.library);
  const rename = (names: Record<string, string>) => {
    renameCuesIn(els, names, docOf);
    for (const s of shots) if (s.cue && names[s.cue]) s.cue = names[s.cue];
  };
  rename(given);
  // A name `toId`'s staging is timed to as well is two cues, unless a merge says it is one (`placed`: its word came
  // along, or it waits on that name).
  const incoming = [...stagingCues({ elements: els, camera: shots }, docOf)].filter((c) => !opts.placed?.has(c));
  // The file has a name twice when the heading between went: the later marker came with this staging's paragraphs and
  // times nothing (the first wins), so it takes the new name, one the VO has nowhere. Without a second marker, a `-n` in
  // the VO that nothing here is timed to counts as free: a paragraph moved across had its marker renamed so.
  const inVO = cueIdsIn(sceneVO(sec));
  const twice = new Set(inVO.filter((c, k) => inVO.indexOf(c) !== k));
  const names = freeCueNames(incoming, stagingCues(dst, docOf), (x) => twice.has(x.replace(/-\d+$/, '')) && inVO.includes(x));
  rename(names);
  const renamed: StagingMoved['renamed'] = incoming.filter((c) => names[c] !== c).map((c) => ({ id: c, as: names[c] }));
  for (const r of renamed) {
    const at = sec.blocks.flatMap((b, i) => (b.kind === 'vo' ? segments(b.text).flatMap((x) => (x.kind === 'cue' && x.id === r.id ? [{ i, at: x.start }] : [])) : []));
    const last = at[at.length - 1];
    if (at.length > 1 && !placedIn(sec).has(r.as)) r.marker = !!renameMarkerAt(d, toId, last.i, last.at, r.as, opts.ownLine);
  }
  const vo = cueIdsIn(sceneVO(sec));
  const used = stagingCues({ elements: els, camera: shots }, docOf);
  const as = (c: string) => names[given[c] ?? c] ?? given[c] ?? c;
  // Not onto a name the VO still has twice: the first marker, which times it, is `toId`'s own (firstOf).
  const dup = (c: string) => vo.indexOf(c) !== vo.lastIndexOf(c);
  for (const [c, info] of Object.entries(src.cues)) {
    const to = as(c);
    if ((used.has(to) || vo.includes(to)) && !dup(to) && !Object.keys(dst.cues[to] ?? {}).length) dst.cues[to] = { ...info };
  }
  for (const c of used) dst.cues[c] ??= {};

  let seam: string | null = null;
  let entered = 0;
  let left = 0;
  const fromStart = els.filter((e) => !e.enter?.cue);
  const startShots = shots.filter((s) => !s.cue);
  const clears = !opts.through;
  if ((els.length || shots.length) && (fromStart.length || startShots.length || (clears && (dst.elements.some((e) => !e.exit) || dst.camera.length)))) {
    seam = opts.seam?.() ?? firstOf(d, toId, src.cues, as, used, opts.ownLine);
  }
  if (seam) {
    const order = cueIdsIn(sceneVO(sec));
    const at = (c: CueRef | undefined) => (c ? order.indexOf(c) : -1);
    const s = at(seam);
    for (const e of fromStart) {
      e.enter = e.enter ? { ...e.enter, cue: seam } : { cue: seam, preset: 'fade' };
      entered++;
    }
    for (const sh of startShots) sh.cue = seam;
    for (const e of clears ? dst.elements : [])
      if (!e.exit && (!e.enter?.cue || (at(e.enter.cue) >= 0 && at(e.enter.cue) < s))) {
        e.exit = { cue: seam, preset: 'fade' };
        left++;
      }
    const before = dst.camera.filter((c) => !c.cue || (at(c.cue) >= 0 && at(c.cue) < s));
    const last = [...before].sort((a, b) => at(a.cue) - at(b.cue)).at(-1);
    if (clears && last && last.zoom !== 1 && !startShots.length) dst.camera.push({ id: newId('cam'), cue: seam, x: l.width / 2, y: l.height / 2, zoom: 1 });
  }
  dst.elements.push(...els);
  dst.camera.push(...shots);
  delete l.scenes[fromId];
  const placed = new Set(cueIdsIn(sceneVO(sec)));
  return { to: toId, elements: els.length, shots: shots.length, renamed, waiting: [...used].filter((c) => !placed.has(c)), seam, entered, left };
};

/**
 * Where a dropped scene's paragraphs begin in scene `toId`'s VO: the first marker of its cues (`cues`, called there
 * `as` says; `used`, what its staging is timed to). A name the VO has twice is `toId`'s at the first marker and the
 * dropped scene's at the later one (the heading between went), which times nothing: that one takes a name of its own,
 * and the cue's offset, to be the seam.
 */
const firstOf = (d: Docs, toId: string, cues: SceneDoc['cues'], as: (c: string) => string, used: Set<string>, ownLine?: OwnLine): string | null => {
  const sec = sceneSection(d.script, toId);
  if (!sec) return null;
  const theirs = new Set([...Object.keys(cues).map(as), ...used]);
  const markers = sec.blocks.flatMap((b, i) => (b.kind === 'vo' ? segments(b.text).flatMap((x) => (x.kind === 'cue' ? [{ i, at: x.start, id: x.id }] : [])) : []));
  const m = markers.find((x, k) => theirs.has(x.id) && markers.findLastIndex((y) => y.id === x.id) === k);
  if (!m || markers.find((y) => y.id === m.id) === m) return m?.id ?? null;
  const name = freeCueName(d, toId, m.id);
  if (!renameMarkerAt(d, toId, m.i, m.at, name, ownLine)) return null;
  const c = Object.keys(cues).find((k) => as(k) === m.id);
  const sc = d.lesson?.scenes[toId];
  if (c && sc && Object.keys(cues[c]).length) sc.cues[name] = { ...cues[c] };
  return name;
};

/** What a flash says after staging moved from scene `from` (a name) into `to`. */
export const movedText = (r: StagingMoved, from: string, to: string): string => {
  const twice = r.renamed.filter((c) => c.marker);
  return [
    r.elements || r.shots ? `${stagedText(r)} from ${from} ${one(r.elements + r.shots, 'plays', 'play')} in ${to} now.` : '',
    r.renamed.length ? `${to}'s own staging is timed to ${cueList(r.renamed.map((c) => c.id))} too, so what came in plays on ${cueList(r.renamed.map((c) => c.as))}.` : '',
    twice.length === 1
      ? `${to}'s VO had @${twice[0].id} twice: the second is @${twice[0].as} now.`
      : twice.length
        ? `${to}'s VO had ${cueList(twice.map((c) => c.id))} twice each: the second of each has its new name now.`
        : '',
    r.seam && r.entered ? `${plural(r.entered, 'element')} on from its start ${one(r.entered, 'comes', 'come')} on at @${r.seam}, where it began.` : '',
    r.seam && r.left ? `${plural(r.left, 'element')} ${to} still showed there ${one(r.left, 'leaves', 'leave')} at @${r.seam}.` : '',
    r.waiting.length ? `${cueList(r.waiting)} ${one(r.waiting.length, "isn't", "aren't")} in ${to}'s VO: drag ${one(r.waiting.length, 'it', 'them')} from the shelf onto words.` : '',
  ]
    .filter(Boolean)
    .join(' ');
};

/* -------------------------------------------------------------- merge */

/**
 * The cue on the first word of `toId`'s VO from block `start` on: one there already, else a new one, named as Ctrl+K
 * names one. A `%%` left over standing alone (`%% Now`) is a word to the word clock, but no word to time: the seam is
 * on the first with more than `%` to it.
 */
const seamCue = (d: Docs, toId: string, start: number, ownLine: OwnLine): string | null => {
  const sec = sceneSection(d.script, toId);
  if (!sec) return null;
  for (let j = start; j < sec.blocks.length; j++) {
    const b = sec.blocks[j];
    const w = b.kind === 'vo' ? segments(b.text).find((x) => x.kind === 'word' && /[^%]/.test(x.text)) : undefined;
    if (w) return cueOnWord(sec, j, w.start) ?? addCueAt(d, toId, j, w.start, ownLine(b) ? 'own-line' : 'inline');
  }
  return null;
};

/**
 * Of `ids`, the cues scene `sceneId`'s own staging (`own`: its element and camera shot ids before a merge) plays on
 * where it can be seen: a camera shot there, or an element timed to it that is on screen by then and hasn't left
 * before it. What the merge's seam took off ahead of a cue doesn't count.
 */
const seenOn = (d: Docs, sceneId: string, ids: string[], own: { elements: Set<string>; camera: Set<string> }): string[] => {
  const sc = d.lesson?.scenes[sceneId];
  const sec = sceneSection(d.script, sceneId);
  if (!sc || !sec) return [];
  const order = cueIdsIn(sceneVO(sec));
  return ids.filter((c) => {
    const i = order.indexOf(c);
    if (i < 0) return false;
    if (sc.camera.some((x) => own.camera.has(x.id) && x.cue === c)) return true;
    return sc.elements.some((e) => {
      if (!own.elements.has(e.id) || !cuesUsed([e], docsIn(d.library)).has(c)) return false;
      const on = e.enter?.cue ? order.indexOf(e.enter.cue) : 0;
      const off = e.exit?.cue ? order.indexOf(e.exit.cue) : order.length;
      return on >= 0 && on <= i && (off < 0 || off >= i);
    });
  });
};

export interface Merged {
  into: string;
  /** Its cues, `as` they are called now (`arrivingNames`). */
  cues: { id: string; as: string }[];
  /** What a flash says of their names (`arrivedText`), or null. */
  arrived: string | null;
  staging: StagingMoved | null;
  /** Headings after it the locked editor keeps, whose numbers stay as they were. */
  held: string[];
}

/**
 * Scene `id` into the scene before it: its blocks follow that scene's in the
 * file as they did, and only the heading between them goes, so no line moves
 * and a cue after the last word before the seam still lands on the first word
 * after it (moveBlockAcross would take that cue on to the end). Its cues are
 * named as a paragraph moved across names them (`arrivingNames`). Its staging
 * goes with its VO (moveStaging), the seam a cue on its first word. Null for
 * the first scene. A heading after it that `keepHeading` keeps keeps its number.
 *
 * A cue its VO brings whose name waits on the scene before's shelf is that
 * cue, with this scene's offset: Split leaves the old scene's staging timed to
 * the cues that went waiting so. What this scene's staging waits on (its
 * shelf) goes by where the name is. One the scene before's VO places is that
 * scene's own cue, so what came in waits on a name of its own (`-2`), with its
 * own offset, and that cue's entry stays as it was. One the scene before's
 * staging waits on too is one cue on the shelf when the scene after's VO
 * places it (a split inside the part a split took left both waiting on it),
 * and else two. A shelf name that staging comes on or moves the camera at
 * (startsAt) is never one cue with another scene's: a split never leaves those
 * on a shelf. One on the scene before's shelf takes a name of its own first.
 * Staging in the scene before that waits on a cue its VO brings, or one the
 * scene after it places, was built to play on through it (a split leaves what
 * stayed so): nothing there leaves at the seam, and the camera stays where it
 * is (moveStaging's `through`). Not when this scene has something on from its
 * start or a camera shot there, which a split never leaves: it was staged as a
 * frame of its own since, and the seam clears the frame for it. So a split
 * merged back plays as it did before, but for what went and is timed to a cue
 * that stayed, when something that stayed waits on a cue that went: two splits
 * merged back in either order too, when each time something did. With nothing
 * waiting, a split leaves no trace to go by, and a merge back clears the frame
 * at the seam as for any two scenes, so each part plays as it did after the
 * split, and the script gains the seam's cue on this scene's first word where
 * it had none. With nothing staged on what went, no seam is needed: the script is as
 * it was, and the staging plays as it did, its cue list in VO order (voOrder).
 * Either way what went comes back stacked over all that stayed (moveStaging adds
 * it on top): nothing kept says how the two were interleaved.
 */
export const mergeIntoPrevious = (d: Docs, id: string, ownLine: OwnLine = () => false, keepHeading: KeepHeading = () => false): Merged | null => {
  if (!d.script) return null;
  const all = scenesOf(d.script);
  const k = all.findIndex((s) => s.id === id);
  const from = all[k];
  const to = all[k - 1];
  if (!from || !to) return null;
  const dst = d.lesson?.scenes[to.id];
  const src = d.lesson?.scenes[id];
  const before = cueIdsIn(sceneVO(to));
  const ids = [...new Set(cueIdsIn(sceneVO(from)))];
  const next = all[k + 1];
  const after = next ? cueIdsIn(sceneVO(next)) : [];
  // A name its VO would place for the scene before's shelf (arrivingNames) where staging there comes on or moves the
  // camera is a cue of that scene's own (startsAt): it takes a name of its own first, so what came in is another cue.
  const docOf = docsIn(d.library);
  const ours = dst ? arrivingNames(dst, ids, before, docOf).map((c) => c.as).filter((c) => !before.includes(c) && timedTo(dst, c, docOf) && startsAt(dst, c)) : [];
  const busy = new Set([...before, ...ids, ...after, ...Object.keys(dst?.cues ?? {}), ...(dst ? stagingCues(dst, docOf) : []), ...(src ? [...stagingCues(src, docOf), ...Object.keys(src.cues)] : [])]);
  const aside = freeCueNames(ours, busy, () => false);
  if (dst && ours.length) {
    renameCuesIn(dst.elements, aside, docOf);
    for (const s of dst.camera) if (s.cue && aside[s.cue]) s.cue = aside[s.cue];
    dst.cues = Object.fromEntries(Object.entries(dst.cues).map(([c, v]) => [aside[c] ?? c, v]));
  }
  const cues = arrivingNames(dst, ids, before, docOf);
  const lifted = renameArriving(from.blocks, cues, ownLine);
  const mine = { elements: new Set(dst?.elements.map((e) => e.id)), camera: new Set(dst?.camera.map((x) => x.id)) };
  // What waited on their names is said once the seam is in: only what is still on screen there plays.
  const waited = cues.filter((c) => timedTo(dst, c.as, docOf)).map((c) => c.as);
  // Staging in the scene before timed to a cue the scene after this one places, as a split leaves what stayed when a
  // second split took that cue on (merged back the other way round). Only that scene, as the shelf labels the scene
  // before's cues (shelfSides): a name further on is likelier another scene's own. One it comes on or moves the camera
  // at is its own too.
  const ahead = dst ? [...stagingCues(dst, docOf)].filter((c) => after.includes(c) && !before.includes(c) && !ids.includes(c) && !startsAt(dst, c)) : [];
  // Either way it was built to play on through what comes in, unless this scene has something on from its start or a
  // camera shot there: a split never leaves it those, so it was staged since as a frame of its own, and gets a clear one.
  const through = (waited.length > 0 || ahead.length > 0) && !!src && !src.elements.some((e) => !e.enter?.cue) && !src.camera.some((s) => !s.cue);
  // What its staging waits on (its shelf): a name the scene before's VO places is a cue of that scene's own, and one on
  // both shelves is one cue only if the scene after's VO places it. Those that aren't one cue get a name of their own.
  const shelf = src ? [...stagingCues(src, docOf)].filter((c) => !cues.some((x) => x.id === c)) : [];
  const waits = dst ? stagingCues(dst, docOf) : new Set<string>();
  const theirs = shelf.filter((c) => before.includes(c));
  const both = shelf.filter((c) => !before.includes(c) && waits.has(c));
  const shared = both.filter((c) => after.includes(c) && !startsAt(src, c) && !startsAt(dst, c));
  const apart = both.filter((c) => !shared.includes(c));
  const taken = new Set([...before, ...after, ...waits, ...cues.flatMap((c) => [c.id, c.as]), ...Object.keys(dst?.cues ?? {}), ...shelf, ...Object.keys(src?.cues ?? {})]);
  const own = freeCueNames([...theirs, ...apart], taken, () => false);
  const had = Object.keys(dst?.cues ?? {});
  // An entry of a cue the scene before's VO places stays as it is: nothing that came in is that cue.
  const kept = Object.fromEntries(before.flatMap((c) => (dst?.cues[c] ? [[c, { ...dst.cues[c] }]] : [])));
  const start = to.blocks.length;
  to.blocks.push(...from.blocks.map((b) => ({ ...b })));
  mergeRaw(to, from);
  d.script.sections = d.script.sections.filter((x) => !(x.kind === 'scene' && x.id === id));
  const held = renumber(d.script, k, keepHeading);
  const renames = { ...Object.fromEntries(cues.filter((c) => c.as !== c.id).map((c) => [c.id, c.as])), ...own };
  const placed = new Set([...cues.map((c) => c.as), ...shelf.map((c) => own[c] ?? c)]);
  const staging = src ? moveStaging(d, id, to.id, { renames, placed, ownLine, through, seam: () => seamCue(d, to.id, start, ownLine) }) : null;
  if (dst && src) {
    // A name on its shelf that came in placed takes the entry that came with it: that offset is the one that played.
    for (const c of cues) if (had.includes(c.as) && !before.includes(c.as) && src.cues[c.id]) dst.cues[c.as] = { ...src.cues[c.id] };
    Object.assign(dst.cues, kept);
    dst.cues = voOrder(dst.cues, had, cueIdsIn(sceneVO(to)));
  }
  // One cue the scene after places isn't one to drag onto words: the flash says so (below).
  if (staging) staging.waiting = staging.waiting.filter((c) => !shared.includes(c));
  const found = seenOn(d, to.id, waited, mine);
  const name = shortName(to.heading);
  const it = (cs: string[]) => one(cs.length, 'it', 'them');
  const ownText = (cs: string[], whose: string) =>
    cs.length ? `${name}'s ${whose} ${cueList(cs)}, so what came in waiting on ${it(cs)} waits on ${cueList(cs.map((c) => own[c]))} now.` : '';
  const arrived =
    [
      arrivedText(undefined, cues, docOf),
      liftedText(lifted),
      found.length ? `What waited on ${cueList(found)} plays on ${it(found)} now.` : '',
      through && (staging?.elements || staging?.shots) && (mine.elements.size || mine.camera.size)
        ? waited.length
          ? `What ${name} shows stays on through what came in, which its staging waited on.`
          : `What ${name} shows stays on through what came in: its staging waits on ${cueList(ahead)}, in the next scene's VO.`
        : '',
      ours.length
        ? `What ${name}'s staging waited on as ${cueList(ours)}, on its shelf, waits on ${cueList(ours.map((c) => aside[c]))} now, apart from what came in. ` +
          `Drag ${listed(ours.map((c) => `@${aside[c]} onto @${c}'s word`), Infinity)} ${one(ours.length, 'if they are the same cue', 'where they are the same cue')}.`
        : '',
      ownText(theirs, 'VO has its own'),
      ownText(apart, 'staging waits on its own'),
      shared.length && next
        ? `What came in and ${name}'s own staging both wait on ${cueList(shared)} now, one cue${shared.length > 1 ? ' each' : ''} that the VO of “${next.heading}” places.`
        : '',
    ]
      .filter(Boolean)
      .join(' ') || null;
  return { into: to.id, cues, arrived, staging, held };
};

/* -------------------------------------------------------------- split */

export interface Split {
  id: string;
  /** The cues that went with the paragraphs. */
  cues: string[];
  elements: number;
  shots: number;
  /** Cues the new scene's staging waits on that stayed behind, and what waits on each: on its shelf. */
  strays: { cue: string; waits: string }[];
  /**
   * What stayed and does something at a cue that went (`past`): it leaves, moves or pulses there, or a part of it
   * lands (a table's row, a layout instance's cue). The old scene ends before those cues now, so it stays as it is to
   * the end, and those cues wait on its shelf until a merge back. As the layers list names them.
   */
  after: string[];
  past: string[];
  /** The old scene had a take, which still holds the lines that went. */
  take: boolean;
  /** Headings after it the locked editor keeps, whose numbers stay as they were. */
  held: string[];
}

/**
 * Where a split at block `i` starts: at the visual notes and paragraphs with no words (emptied, or cues only) right
 * above it. The notes describe the beat that goes, and those paragraphs' cues land on its first word. Unless that
 * would leave no spoken VO behind.
 */
export const splitFrom = (blocks: ScriptBlock[], i: number): number => {
  const bare = (b: ScriptBlock) => b.kind === 'note' || (b.kind === 'vo' && !hasWords(b.text));
  let s = i;
  while (s > 0 && bare(blocks[s - 1])) s--;
  return blocks.slice(0, s).some((b) => b.kind === 'vo' && hasWords(b.text)) ? s : i;
};

/**
 * A new scene after scene `id`, headed as + Scene heads one, holding block
 * `i` and the blocks after it, and the visual notes and paragraphs with no
 * words just above it (splitFrom), unless no spoken VO would stay behind. A cue after the last word
 * left behind lands on the first word that went, so it goes too. Staging
 * follows the entrances: an element that comes on at a cue that went goes with
 * it, camera shots at those cues too, and the rest stays. What stays and is
 * timed to a cue that went (it leaves, moves or pulses there, or a part of it
 * lands there, a table's row) would do that after the old scene ends now, so
 * it doesn't: it stays as it is to the end, and those cues wait on the old
 * scene's shelf (shelfSides labels them). What went and is timed to a cue that
 * stayed waits on the new scene's shelf. Merge into previous places both again
 * (mergeIntoPrevious). Null if `i` would leave no block behind or take none. A
 * heading after it that `keepHeading` keeps keeps its number.
 */
export const splitScene = (d: Docs, id: string, i: number, nu: { id: string; title: string }, ownLine: OwnLine = () => false, keepHeading: KeepHeading = () => false): Split | null => {
  if (!d.script) return null;
  const all = scenesOf(d.script);
  const k = all.findIndex((s) => s.id === id);
  const from = all[k];
  if (!from || i <= 0 || i >= from.blocks.length) return null;
  i = splitFrom(from.blocks, i);
  const tail = from.blocks.splice(i).map((b) => ({ ...b }));
  // From the last paragraph with words on: one emptied or of cues only after it lands its cues on the next word too. They
  // go in front of the first paragraph that went, ahead of its cues, so they stay in order.
  const vo = from.blocks.filter((b) => b.kind === 'vo');
  const ends = vo.slice(Math.max(0, vo.findLastIndex((b) => hasWords(b.text))));
  const first = tail.some((b) => b.kind === 'vo' && hasWords(b.text)) ? tail.find((b) => b.kind === 'vo') : undefined;
  let markers = '';
  for (const b of first ? ends : []) {
    const t = splitTrailing(b.text);
    if (!t) continue;
    b.text = t.text;
    markers += t.markers;
  }
  if (first && markers) first.text = prependCues(first.text, markers, ownLine(first));
  const at = d.script.sections.findIndex((x) => x.kind === 'scene' && x.id === id);
  // It carries its id in its marker from the first save: the sync mustn't take it for a heading typed in the file.
  d.script.sections.splice(at + 1, 0, { kind: 'scene', id: nu.id, heading: `S0 · ${nu.title}`, blocks: tail, hadMarker: true });
  const held = renumber(d.script, k + 1, keepHeading);
  // A cue the old scene still places stays, with what it times: its first marker wins, and a second one went.
  const stays = new Set(cueIdsIn(sceneVO(from)));
  const went = new Set(tail.flatMap((b) => (b.kind === 'vo' ? voCues(b.text) : [])).filter((c) => !stays.has(c)));
  const out: Split = { id: nu.id, cues: [...went], elements: 0, shots: 0, strays: [], after: [], past: [], take: false, held };
  const src = d.lesson?.scenes[id];
  if (!d.lesson || !src) return out;
  const dst: SceneDoc = { ...emptyScene(nu.title), background: grab(src.background) };
  if (src.wpm) dst.wpm = src.wpm;
  if (src.tail !== undefined) dst.tail = src.tail;
  const goes = (e: DocElement) => !!e.enter?.cue && went.has(e.enter.cue);
  const shotGoes = (s: CameraShot) => !!s.cue && went.has(s.cue);
  dst.elements = src.elements.filter(goes).map(grab);
  dst.camera = src.camera.filter(shotGoes).map(grab);
  src.elements = src.elements.filter((e) => !goes(e));
  src.camera = src.camera.filter((s) => !shotGoes(s));
  for (const c of went) if (src.cues[c]) dst.cues[c] = { ...src.cues[c] };
  // What went but is timed to a cue that stayed waits on the new scene's shelf.
  const docOf = docsIn(d.library);
  for (const [c, w] of waitsOn(dst, docOf))
    if (!went.has(c)) {
      dst.cues[c] = { ...(src.cues[c] ?? {}) };
      out.strays.push({ cue: c, waits: waitsLabel(w) });
    }
  d.lesson.scenes[nu.id] = dst;
  // What stayed and does something at a cue that went (leaves, moves, pulses, or a part of it lands): the scene ends
  // before that now, so it stays as it is to the end, and the cue waits on this scene's shelf for a merge back.
  const names = layerNames(src.elements, d.library);
  const past = new Set<string>();
  for (const e of src.elements) {
    const at = [...cuesUsed([e], docOf)].filter((c) => went.has(c));
    if (!at.length) continue;
    for (const c of at) past.add(c);
    out.after.push(names.get(e.id) ?? e.id);
  }
  out.past = [...went].filter((c) => past.has(c));
  const keeps = stagingCues(src, docOf);
  for (const c of went) if (!keeps.has(c)) delete src.cues[c];
  return { ...out, elements: dst.elements.length, shots: dst.camera.length, take: !!src.audio };
};

/**
 * Scene `id`'s shelf cues grouped by what their names are to the scenes around it, as Merge into previous goes by them
 * (mergeIntoPrevious): those the next scene's VO places (a split leaves the old scene's staging timed to them, and
 * staging pasted from there brings them), which Merge into previous on that scene would place here; those the scene
 * after that places (a split inside the part that went), which Merge into previous on both would place here; those
 * the scene before's VO places (what went with a split and is timed to a cue that stayed), which a merge leaves on the
 * shelf as a cue of its own, so the label says only where the name is; then the rest. One its staging (`sc`) comes on or moves the camera at is the scene's own
 * (startsAt), which no merge places, so it is with the rest. A label only, by name: a name that isn't the same cue at
 * worst gets the wrong label, and nothing changes what plays.
 */
export const shelfSides = (
  script: ScriptDoc | null | undefined,
  id: string,
  shelf: string[],
  sc: Pick<SceneDoc, 'elements' | 'camera'> | undefined,
): { cues: string[]; where: string; why: string | null }[] => {
  const all = script ? scenesOf(script) : [];
  const k = all.findIndex((s) => s.id === id);
  const [prev, next, then] = k >= 0 ? [all[k - 1], all[k + 1], all[k + 2]] : [];
  const [earlier, later, beyond] = [placedIn(prev), placedIn(next), placedIn(then)];
  const sided = shelf.filter((c) => !startsAt(sc, c));
  const after = sided.filter((c) => later.has(c));
  const ahead = sided.filter((c) => !later.has(c) && beyond.has(c));
  const before = sided.filter((c) => !later.has(c) && !beyond.has(c) && earlier.has(c));
  const it = (cs: string[]) => one(cs.length, 'it', 'them');
  return [
    { cues: shelf.filter((c) => !after.includes(c) && !ahead.includes(c) && !before.includes(c)), where: '', why: null },
    next ? { cues: after, where: `In ${shortName(next.heading)}'s VO, after this scene ends:`, why: `nothing here plays at ${it(after)}, and ${mergeWhere(shortName(next.heading))} would place ${it(after)} here.` } : null,
    next && then
      ? { cues: ahead, where: `In ${shortName(then.heading)}'s VO, two scenes on:`, why: `nothing here plays at ${it(ahead)}, and ${mergeWhere(shortName(next.heading), true)} would place ${it(ahead)} here.` }
      : null,
    prev ? { cues: before, where: `In ${shortName(prev.heading)}'s VO, before this scene starts:`, why: `nothing here plays at ${it(before)}.` } : null,
  ].filter((g): g is { cues: string[]; where: string; why: string | null } => !!g && g.cues.length > 0);
};

/**
 * Where shelf cue `cue` of scene `id` is, in the shelf's words (shelfSides) for a cue list's option or a flash: "in
 * S2's VO, before this scene starts" for one a scene either side places, else "on the shelf, not in the VO".
 */
export const shelfLabel = (script: ScriptDoc | null | undefined, id: string, cue: string, sc: Pick<SceneDoc, 'elements' | 'camera'> | undefined): string => {
  const where = shelfSides(script, id, [cue], sc).find((g) => g.where)?.where;
  return where ? where.replace(/^In /, 'in ').replace(/:$/, '') : 'on the shelf, not in the VO';
};

/** What a flash says after a split: what went, and what waits on which shelf until a merge back. */
export const splitText = (r: Split, oldName: string, newName: string): string => {
  // A merge back places the cues on the old scene's shelf again, not those on the new one's: the old scene's VO has them.
  const shelved = r.after.length ? r.past.length : 0;
  return [
    `From here on is ${newName} now${r.cues.length ? `, with ${cueList(r.cues)}` : ''}.`,
    r.elements || r.shots ? `${stagedText(r)} that ${one(r.elements + r.shots, 'comes', 'come')} on at ${one(r.cues.length, 'it', 'them')} went too.` : '',
    r.after.length
      ? `${oldName} ends before ${cueList(r.past)} now, so what ${listed(r.after)} ${one(r.after.length, 'does', 'do')} there doesn't play: ` +
        `${one(r.after.length, 'it stays as it is', 'they stay as they are')} to the end of ${oldName}, and ${cueList(r.past)} ${one(r.past.length, 'waits', 'wait')} on ${oldName}'s shelf.`
      : '',
    shelved ? `${mergeWhere(newName)} brings ${one(shelved, 'it', 'them')} back, so ${one(shelved, "it doesn't", "they don't")} need deleting.` : '',
    r.strays.length ? `On ${newName}'s shelf: ${listed(r.strays.map((x) => `@${x.cue} (${x.waits})`))}, which stayed in ${oldName}.` : '',
    r.take ? `${oldName}'s take still has the lines that went: record it again.` : '',
    heldText(r.held),
  ]
    .filter(Boolean)
    .join(' ');
};

/** What a flash says of headings whose numbers stayed out of order because the locked editor keeps them. */
export const heldText = (held: string[]): string =>
  held.length ? `${listed(held.map((h) => `“${h}”`))} ${one(held.length, 'keeps its number', 'keep their numbers')}: the locked editor can't change ${one(held.length, 'that heading', 'those headings')}.` : '';

/* -------------------------------------------- on the store, one undo step each */

const st = () => useStore.getState();
/** A paragraph the locked editor may not change: a cue added to it goes on a line of its own. */
/** A heading the locked editor may not change: renumbering leaves it as it is. */
export const keepsHeading = (s: SceneSection) => st().locked && keptHeading(st().approvals, s.heading);
/** Why the locked editor can't change scene `s`'s heading (its title field and S-number turn off), or null. */
export const headingKeptWhy = (s: SceneSection): string | null =>
  keepsHeading(s) ? `“${s.heading}” is a protected line (approved by the author, or not written by this editor): the locked editor can't change it.` : null;

/** An edit that numbers the scenes again (`renumber` returns the headings it kept): a kept one out of order is flashed. */
const renumbering = (fn: (script: ScriptDoc, d: Docs) => string[]) => {
  let held: string[] = [];
  st().edit((d) => void (held = d.script ? fn(d.script, d) : []));
  if (held.length) st().flash(heldText(held));
};

/** Where a scene at the end goes: after the last scene, above what follows it (Open flags, and the rule over it). */
const sceneEnd = (secs: Section[]): number => {
  const last = secs.findLastIndex((x) => x.kind === 'scene');
  return last < 0 ? secs.length : last + 1;
};

/**
 * The rule the last scene ended in (over Open flags, or at the end of the file) stays at the end when another scene
 * becomes the last one: one added or dragged to the end, the last one dragged up, or the last one deleted. `was` is
 * the last scene before the change: its id, or the scene itself when it is gone. The rule goes to the end of the new
 * last scene, so that scene goes in above it. A scene that ends in a rule of its own already keeps the one it has and
 * takes no other, unless the last scene is gone and its rule was handed to it: that one goes back, so a scene added
 * at the end and deleted again leaves the file as it was. A rule the gone scene was read with goes with it. Blocks
 * with no text under the rule (bare `>` lines) go with it, so they stay under it.
 */
export const ruleStaysLast = (script: ScriptDoc, was: string | SceneSection | undefined) => {
  const all = scenesOf(script);
  const last = all.at(-1);
  const old = typeof was === 'string' ? all.find((x) => x.id === was) : was;
  if (!old || !last || last === old) return;
  const k = endingRule(old);
  if (k < 0 || (endingRule(last) >= 0 && (all.includes(old) || endedIn(old, old.blocks[k].text)))) return;
  last.blocks.push(...old.blocks.splice(k));
};

/** Scene `s` ended in `rule` as read: the last line of its text with more than a bare `>` in it (merged scenes' too). */
const endedIn = (s: SceneSection, rule: string): boolean => {
  const read = [s.raw, ...(s.merged ?? []).map((m) => m.raw)].filter((r) => r !== undefined).at(-1);
  return read?.split('\n').findLast((l) => !/^\s*>?\s*$/.test(l))?.trim() === rule.trim();
};

/** What a new scene opens with: an empty visual note and VO paragraph, neither in the file until something is typed. */
export const blankBlocks = (): ScriptBlock[] => [{ kind: 'note', text: '' }, { kind: 'vo', text: '' }];

/** A new scene after scene `after` (none: at the end), headed `S0 · title` and numbered in order. */
export const insertScene = (after: string | undefined, nu: { id: string; title: string }) =>
  renumbering((script) => {
    const was = scenesOf(script).at(-1)?.id;
    const idx = after ? script.sections.findIndex((x) => x.kind === 'scene' && x.id === after) + 1 : sceneEnd(script.sections);
    script.sections.splice(idx, 0, { kind: 'scene', id: nu.id, heading: `S0 · ${nu.title}`, blocks: blankBlocks() });
    ruleStaysLast(script, was);
    return renumber(script, scenesOf(script).findIndex((x) => x.id === nu.id), keepsHeading);
  });

/** Scene `from`'s section moved to just before scene `to`'s, or just after it (`after`); after the last scene if there is no `to`. */
export const moveSection = (script: ScriptDoc, from: string, to: string, after = false) => {
  const secs = script.sections;
  const i = secs.findIndex((x) => x.kind === 'scene' && x.id === from);
  if (i < 0) return;
  const [m] = secs.splice(i, 1);
  const j = secs.findIndex((x) => x.kind === 'scene' && x.id === to);
  secs.splice(j < 0 ? sceneEnd(secs) : j + (after ? 1 : 0), 0, m);
};

/** `moveSection`, with the rule over Open flags kept at the end (`ruleStaysLast`): what a drag does to the script. */
export const dragSection = (script: ScriptDoc, from: string, to: string, after = false) => {
  const was = scenesOf(script).at(-1)?.id;
  moveSection(script, from, to, after);
  ruleStaysLast(script, was);
};

/** Drag scene `from` to before scene `to`, or after it (`after`); the scenes are numbered again. */
export const reorderScene = (from: string, to: string, after = false) =>
  renumbering((script) => {
    dragSection(script, from, to, after);
    return renumber(script, 0, keepsHeading);
  });

/**
 * Take scene `id` and its VO out of the script; the scenes after are numbered again. Its staging stays, an orphan to
 * move or discard, unless nothing is staged: then it goes with the scene, rather than wait under the scenes with a
 * Discard of its own. Ctrl+Z brings either back.
 */
export const removeScene = (id: string) =>
  renumbering((script, d) => {
    const at = scenesOf(script).findIndex((x) => x.id === id);
    const was = scenesOf(script).at(-1);
    // Its text as read stays till the next save: a paragraph moved out of it first is written there as it was.
    if (at >= 0) goneRaw(script, scenesOf(script)[at]);
    script.sections = script.sections.filter((x) => !(x.kind === 'scene' && x.id === id));
    ruleStaysLast(script, was);
    const sc = d.lesson?.scenes[id];
    if (sc && !sc.elements.length && !sc.camera.length) delete d.lesson!.scenes[id];
    return renumber(script, at, keepsHeading);
  });

/**
 * Take the S-number off scene `id`'s heading (as an Introduction has none), or put one on, and number the scenes from
 * it on again. A heading the locked editor keeps stays as it is, and the flash says so.
 */
export const toggleNumber = (id: string) => {
  const s = st();
  const sec = sceneSection(s.doc.script, id);
  if (!sec) return;
  const why = headingKeptWhy(sec);
  if (why) return s.flash(why);
  const num = sNumber(sec.heading);
  renumbering((script) => {
    const x = sceneSection(script, id);
    if (!x) return [];
    x.heading = num ? x.heading.slice(num.length) : `S0 · ${bareTitle(x.heading)}`;
    return renumber(script, scenesOf(script).indexOf(x), keepsHeading);
  });
};

/**
 * Whether the locked editor would refuse what `op` does to the script: a line it keeps changed or gone (a merged
 * scene's heading the author typed and hasn't committed, say). Tried on a copy first, so an operation the server
 * would refuse never starts, and a flash names the line. `what`: "merge S3 into S2".
 */
const lockRefuses = (what: string, op: (d: Docs) => unknown): boolean => {
  const s = st();
  if (!s.locked || !s.doc.script) return false;
  const next = produce(s.doc, (d) => void op(d as Docs));
  const lost = next.script ? keptChanged(s.approvals, s.doc.script, next.script) : [];
  if (!lost.length) return false;
  s.flash(
    `The locked editor can't ${what}: it would change “${lost[0].slice(0, 90)}”${lost.length > 1 ? ` and ${plural(lost.length - 1, 'other line')}` : ''}, which it must keep (approved by the author, or not written by this editor). Only the author can.`,
  );
  return true;
};
/**
 * A block move, merge or split that would hide or show a word heard (`movedWhy`) doesn't go, and a flash says why
 * (`doing`: "Merging S3 into S2"). Worked out on the doc as it is, staging and all, as the edit would run.
 */
export const heardRefuses = (doing: string, op: (d: Docs) => unknown): boolean => {
  const s = st();
  if (!s.doc.script) return false;
  const next = produce(s.doc, (d) => void op(d as Docs));
  const why = next.script ? movedWhy(s.doc.script, next.script, doing) : null;
  if (why) s.flash(why);
  return !!why;
};
/**
 * The locked editor refused a script edit and nothing has settled it: a merge, split or staging move now would save
 * only with that edit, and its refusal would be blamed on the change that didn't cause it. It doesn't start, and the
 * flash says how to settle the refusal. `what`: "merge S3 into S2"; `op`: "the merge".
 */
export const refusalPending = (what: string, op: string): boolean => {
  const s = st();
  if (s.conflict.script !== 'locked') return false;
  const ways = s.lockedLines.length ? 'Put the protected lines back, or Drop all my script edits' : 'Drop all my script edits';
  s.flash(`Your last script edit was refused: settle it first (${ways}, in the banner), then ${what}. Until then ${op} would only wait with it.`);
  return true;
};
const headingOf = (id: string) => sceneSection(st().doc.script, id)?.heading ?? id;
const sc = (id: string) => st().doc.lesson?.scenes[id];

/**
 * An edit to scene `id`'s section (its VO typed, cut, pasted, joined). A chip it takes out (typed over, cut,
 * Backspaced) goes with its words when nothing waits on it, as ✕ takes a block's; one staging waits on stays on the
 * shelf, and a flash says what waits.
 */
export const editSection = (id: string, fn: (s: SceneSection) => void, coalesce?: string) => {
  const s = st();
  const before = s.doc;
  s.edit((d) => {
    const x = sceneSection(d.script, id);
    if (!x) return;
    const had = placedIn(x);
    fn(x);
    const sc = d.lesson?.scenes[id];
    if (sc) dropUnplaced(sc, had, placedIn(x), docsIn(d.library));
  }, coalesce);
  const msg = leftVOText(st().doc, id, cuesLeft(before, st().doc, id));
  if (msg) s.flash(msg);
};

/** Move a dropped scene's staging into the scene whose VO has its cues now. */
export const moveOrphan = (id: string) => {
  const s = st();
  const o = orphansOf(s.doc).find((x) => x.id === id);
  if (!o?.home) return;
  const to = o.home;
  // A take it had stays in its folder, but no scene plays it now.
  const take = !!sc(id)?.audio;
  const op = (d: Docs) => moveStaging(d, id, to);
  const what = `move ${orphanName(o)}'s staging into ${shortName(headingOf(to))}`;
  if (refusalPending(what, 'the staging move') || lockRefuses(what, op)) return;
  let r: StagingMoved | null = null;
  s.editStructural((d) => {
    r = op(d);
  }, 'the staging move');
  const into = shortName(headingOf(to));
  if (r) s.flash([movedText(r, orphanName(o), into), take ? `Its take is no longer used: ${into} holds its lines now; record ${into} again.` : ''].filter(Boolean).join(' '));
};

/** Delete a dropped scene's staging. */
export const discardOrphan = (id: string) =>
  st().edit((d) => {
    if (d.lesson && !d.lesson.order.includes(id)) delete d.lesson.scenes[id];
  });

/** Merge scene `id` into the scene before it (mergeIntoPrevious). */
export const mergeScene = (id: string) => {
  const s = st();
  const from = sceneSection(s.doc.script, id);
  const all = s.doc.script ? scenesOf(s.doc.script) : [];
  const prev = all[all.findIndex((x) => x.id === id) - 1];
  // A take the scene before had doesn't hold the lines that came in; one this scene had is no scene's now (its files stay).
  const intoTake = !!prev && !!sc(prev.id)?.audio;
  const fromTake = !!sc(id)?.audio;
  const op = (d: Docs) => mergeIntoPrevious(d, id, undefined, keepsHeading);
  const names = from && prev ? `${shortName(from.heading)} into ${shortName(prev.heading)}` : '';
  const what = names && `merge ${names}`;
  if (what && (refusalPending(what, 'the merge') || heardRefuses(`Merging ${names}`, op) || lockRefuses(what, op))) return;
  let r: Merged | null = null;
  s.editStructural((d) => {
    r = op(d);
  }, 'the merge');
  const m = r as Merged | null;
  if (!m || !from) return;
  const into = shortName(headingOf(m.into));
  const was = shortName(from.heading);
  // A merge back can give a take recorded before the split all its lines again: one that says what it read and reads it.
  const audio = sc(m.into)?.audio;
  const sec = sceneSection(st().doc.script, m.into);
  const fits = !!audio?.read && !!sec && !staleTake(audio.read, sceneVO(sec));
  // Its alignment may be one made while the scene had fewer lines (aligned after the split): the words that came back
  // are timed by guess, or the alignment is no longer used, until it is aligned again.
  const rate = sc(m.into)?.timing.matchRate;
  const partial = fits && !!audio?.words && rate !== undefined && rate < 1;
  s.flash(
    [
      `${from.heading} is the end of ${into} now.`,
      m.arrived ?? '',
      m.staging ? movedText(m.staging, `“${bareTitle(from.heading)}”`, into) : '',
      fits
        ? `${into}'s take has all its lines again${fromTake ? `, and ${was}'s is no longer used` : ''}.${partial ? ` Its alignment matches ${Math.floor(rate * 100)}% of its words: Align ${into} again in Voiceover.` : ''}`
        : intoTake && fromTake
          ? `${into}'s take doesn't have all its lines now, and ${was}'s is no longer used: record ${into} again.`
          : intoTake
            ? `Record ${into} again: its take doesn't have all its lines now.`
            : fromTake
              ? `${was}'s take is no longer used: ${into} now holds its lines; record ${into} again.`
              : '',
      heldText(m.held),
    ]
      .filter(Boolean)
      .join(' '),
  );
};

/** Split scene `id` at block `i` into a new scene `nu` (splitScene), which opens. */
export const splitSceneAt = (id: string, i: number, nu: { id: string; title: string }) => {
  const s = st();
  const old = sceneSection(s.doc.script, id);
  const op = (d: Docs) => splitScene(d, id, i, nu, undefined, keepsHeading);
  const name = old ? shortName(old.heading) : '';
  const what = name && `split ${name} here`;
  if (what && (refusalPending(what, 'the split') || heardRefuses(`Splitting ${name} here`, op) || lockRefuses(what, op))) return;
  let r: Split | null = null;
  s.editStructural((d) => {
    r = op(d);
  }, 'the split');
  const x = r as Split | null;
  if (!x || !old) return;
  s.setScene(nu.id);
  s.flash(splitText(x, shortName(headingOf(id)), shortName(headingOf(nu.id))));
};
