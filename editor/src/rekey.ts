import type { CueRef, DocElement, Library, LibraryDoc } from '../../src/doc/types';
import { findLibraryDoc, withOverride } from '../../src/doc/types';
import { mapRevealCues, revealCues } from '../../src/doc/reveal';
import { docsIn, slotClocks, type DocOf } from '../../src/doc/cues';
import { cuesUsed, editOverride, renameCueIn, renameSlotIn, slotsIn } from './doc-ops';

/**
 * A slot or internal cue of library doc `ref` renamed, or removed (`to` null). Every use of the doc holds things under
 * the old name (a fill, a cue mapping, what an override names), wherever it is saved: the open video and the library,
 * which the editor rewrites, and every other video, which the server does (server/rekey.ts). Pure, for both.
 */
export type Rekey = { ref: string; kind: 'slot' | 'cue'; from: string; to: string | null };

/**
 * What holds a use's fills and cue map: an instance, or an override of one inside another instance, whose `args`,
 * `cueMap` and `overrides` replace the instance's own.
 */
export type Use = { ref?: string; args?: Record<string, unknown>; cueMap?: Record<string, CueRef>; overrides?: Record<string, Partial<DocElement>> };

/** `o` with key `from` called `to`; if `to` is already there, it keeps its own value. `to` null: `from` goes. */
export const renameKey = <V>(o: Record<string, V> | undefined, from: string, to: string | null): Record<string, V> | undefined => {
  if (!o || !(from in o)) return o;
  if (to === null || to in o) return Object.fromEntries(Object.entries(o).filter(([k]) => k !== from));
  return Object.fromEntries(Object.entries(o).map(([k, v]) => [k === from ? to : k, v]));
};

/**
 * Every use in `els`, of the doc `of`, with the ids that reach it: the instance's, then the doc child each override on
 * the way is for. Overrides of overrides too, as deep as the renderer draws.
 */
const eachUse = (els: DocElement[], lib: Library, fn: (use: Use, of: string, path: string[]) => void) => {
  const visit = (u: Use, of: string, path: string[]) => {
    fn(u, of, path);
    if (path.length > 8) return;
    const doc = findLibraryDoc(lib, of);
    for (const [id, ov] of Object.entries(u.overrides ?? {})) {
      const c = doc?.elements.find((x) => x.id === id);
      if (c?.type === 'instance' && ov) visit(ov as Use, (ov as Use).ref ?? c.ref, [...path, id]);
    }
  };
  for (const e of els) if (e.type === 'instance') visit(e, e.ref, [e.id]);
};

/** Every use of library doc `ref` in `els` (eachUse). */
export const usesIn = (els: DocElement[], lib: Library, ref: string): { use: Use; path: string[] }[] => {
  const out: { use: Use; path: string[] }[] = [];
  eachUse(els, lib, (use, of, path) => of === ref && out.push({ use, path }));
  return out;
};

/**
 * Every use in `els` of another doc that passes a slot on to library doc `ref` (`{ $param }`, slotClocks), as deep as
 * the renderer draws: `ref` draws its words, so a mark in them can name `ref`'s cue (marksOn).
 */
export const passingIn = (els: DocElement[], lib: Library, ref: string): { use: Use; of: string; path: string[] }[] => {
  const out: { use: Use; of: string; path: string[] }[] = [];
  const docOf = docsIn(lib);
  eachUse(els, lib, (use, of, path) => {
    if (of !== ref && Object.keys(use.args ?? {}).some((k) => slotClocks(of, use, k, docOf).some((at) => at.some((l) => l.ref === ref)))) out.push({ use, of, path });
  });
  return out;
};

/**
 * The slots use `u` of doc `of` fills with words holding a mark doc `ref` clocks for its cue `cue`: drawn inside `ref`
 * (slotClocks), with no doc nearer the words keeping a cue of that name, as the renderer clocks them (instanceCue).
 */
export const marksOn = (u: Use, of: string, ref: string, cue: string, docOf: DocOf): string[] =>
  Object.entries(u.args ?? {}).flatMap(([k, v]) =>
    typeof v === 'string' && revealCues(v).includes(cue) && slotClocks(of, u, k, docOf).some((at) => at.find((l) => l.ref === ref || l.own.has(cue))?.ref === ref) ? [k] : [],
  );

/** A cue of `r.ref` renamed: the marks it clocks in the words use `u` of doc `of` fills its slots with follow (marksOn). True if any did. */
export const rekeyMarks = (u: Use, of: string, r: Rekey, docOf: DocOf): boolean => {
  const to = r.to;
  if (r.kind !== 'cue' || to === null) return false;
  const ks = marksOn(u, of, r.ref, r.from, docOf);
  for (const k of ks) u.args = { ...u.args, [k]: mapRevealCues(u.args?.[k] as string, (c) => (c === r.from ? to : c)) };
  return ks.length > 0;
};

/**
 * Rewrite one use of `doc` for `r` (mutates): its fill or mapping under the old name, and what its overrides of the
 * doc's elements name (the slots of a plugin's element, a row's cue). Only what changes is assigned, so an override it
 * doesn't reach keeps its identity. True if anything changed. `docOf`: an instance among the doc's elements keeps a
 * mark in its words naming a cue of its own doc (cuesUsed).
 */
export const rekeyUse = (u: Use, doc: LibraryDoc | undefined, r: Rekey, docOf: DocOf): boolean => {
  let changed = false;
  const field = r.kind === 'slot' ? 'args' : 'cueMap';
  const m = u[field] as Record<string, never> | undefined;
  if (m && r.from in m) {
    (u as Record<string, unknown>)[field] = renameKey(m, r.from, r.to);
    changed = true;
  }
  const to = r.to;
  // A reveal mark in the words it fills a slot with names the doc's own cue where the doc clocks them: it follows.
  if (rekeyMarks(u, r.ref, r, docOf)) changed = true;
  if (to !== null && doc)
    for (const [id, ov] of Object.entries(u.overrides ?? {})) {
      const master = doc.elements.find((e) => e.id === id);
      if (!master || !ov) continue;
      const was = JSON.stringify(ov);
      editOverride(master, ov, (e) => (r.kind === 'slot' ? renameSlotIn(e, r.from, to) : renameCueIn([e], r.from, to, docOf)));
      if (JSON.stringify(ov) !== was) changed = true;
    }
  return changed;
};

/** Whether a use passing a slot on to `r.ref` (passingIn) holds `r`'s old name: a mark there that rekeyMarks rewrites. */
export const passHolds = (u: Use, of: string, r: Rekey, docOf: DocOf): boolean => r.kind === 'cue' && r.to !== null && marksOn(u, of, r.ref, r.from, docOf).length > 0;

/** Whether a use holds anything under `r`'s old name: what `rekeyUse` would change, worked out on a copy. */
export const holds = (u: Use, doc: LibraryDoc | undefined, r: Rekey, docOf: DocOf): boolean =>
  rekeyUse(JSON.parse(JSON.stringify({ args: u.args, cueMap: u.cueMap, overrides: u.overrides })) as Use, doc, r, docOf);

/**
 * What a use fills or maps under a name its doc doesn't have: a slot or cue renamed or deleted while its video wasn't
 * open, kept by "Keep mine" in a tab that had it. It does nothing; server/lint.ts warns of the same.
 */
export const deadKeys = (u: Use, doc: LibraryDoc): { fills: string[]; maps: string[] } => {
  const slots = new Set([...doc.params.map((p) => p.name), ...slotsIn(doc.elements).map((x) => x.name)]);
  return { fills: Object.keys(u.args ?? {}).filter((k) => !slots.has(k)), maps: Object.keys(u.cueMap ?? {}).filter((k) => !doc.cues.includes(k)) };
};


/** Whether a use's overrides of `doc`'s elements time anything to `doc`'s cue `cue` (a row, a block, an entrance). */
export const timedTo = (u: Use, doc: LibraryDoc, cue: string, docOf: DocOf): boolean =>
  Object.entries(u.overrides ?? {}).some(([id, ov]) => {
    const master = doc.elements.find((x) => x.id === id);
    return !!master && !!ov && cuesUsed([withOverride(master, ov)], docOf).has(cue);
  });
