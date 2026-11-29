import { basename } from 'node:path';
import type { DocElement, Library } from '../../src/doc/types';
import { findLibraryDoc } from '../../src/doc/types';
import { docsIn } from '../../src/doc/cues';
import { marksOn, passingIn, rekeyMarks, rekeyUse, timedTo, usesIn, type Rekey, type Use } from '../src/rekey';
import { LESSONS_DIR, listJson, readJson, writeJson } from './paths';

/**
 * A slot or internal cue renamed or removed in a library doc reaches every saved video that uses the doc, not only
 * the one open in the editor: this rewrites them, in one request, and keeps what it changed so an undo in the editor
 * can put it back. The editor rewrites its open video and the library itself, in the same undo step.
 */

/** A video whose saved scenes hold a renamed slot's or cue's old name, and those scenes, by title. */
export type RekeyLesson = { id: string; scenes: string[] };

type Raw = { id?: string; scenes?: Record<string, { title?: string; elements?: DocElement[] }> };
type Fields = Pick<Use, 'args' | 'cueMap' | 'overrides'>;
const FIELDS = ['args', 'cueMap', 'overrides'] as const;
/** One use rewritten: where it is (the scene, then the ids that reach it) and its fields before and after. */
type Change = { scene: string; title: string; path: string[]; before: Fields; after: Fields };
type Found = RekeyLesson & { file: string; json: Raw; changes: Change[]; timed: string[] };

const fields = (u: Use): Fields => JSON.parse(JSON.stringify({ args: u.args, cueMap: u.cueMap, overrides: u.overrides })) as Fields;
const titles = (cs: { title: string }[]) => [...new Set(cs.map((c) => c.title))];

/**
 * The saved videos, but `skip` (the one open in the editor asking: it has its own copy), whose uses of `r.ref` hold
 * `r.from`, each with its JSON rewritten (not written yet) and what changed. A video that only places the doc has
 * nothing to rewrite. `timed`: for a cue removed, the scenes whose overrides or slot words still time something to it.
 */
export const rekeyLessons = (lib: Library, r: Rekey, skip?: string, dir = LESSONS_DIR): Found[] => {
  const doc = findLibraryDoc(lib, r.ref);
  const out: Found[] = [];
  for (const file of listJson(dir)) {
    let json: Raw;
    try {
      json = readJson<Raw>(file);
    } catch {
      continue; // reported by `vo-studio check`
    }
    const id = json.id ?? basename(file, '.json');
    if (id === skip) continue;
    const changes: Change[] = [];
    const timed: string[] = [];
    const docOf = docsIn(lib);
    for (const [scene, sc] of Object.entries(json.scenes ?? {})) {
      const title = sc.title || scene;
      for (const { use, path } of usesIn(sc.elements ?? [], lib, r.ref)) {
        if (r.kind === 'cue' && r.to === null && doc && (timedTo(use, doc, r.from, docOf) || marksOn(use, r.ref, r.ref, r.from, docOf).length)) timed.push(title);
        const before = fields(use);
        if (rekeyUse(use, doc, r, docOf)) changes.push({ scene, title, path, before, after: fields(use) });
      }
      // A use of a doc that passes a slot on to this one: a mark this one clocks in its words.
      if (r.kind === 'cue')
        for (const { use, of, path } of passingIn(sc.elements ?? [], lib, r.ref)) {
          if (r.to === null && marksOn(use, of, r.ref, r.from, docOf).length) timed.push(title);
          const before = fields(use);
          if (rekeyMarks(use, of, r, docOf)) changes.push({ scene, title, path, before, after: fields(use) });
        }
    }
    if (changes.length || timed.length) out.push({ id, scenes: titles(changes), file, json, changes, timed: [...new Set(timed)] });
  }
  return out;
};

type Journal = { lessons: { id: string; file: string; changes: Change[] }[] };
const g = globalThis as unknown as { __voStudioRekeys?: Map<string, Journal>; __voStudioRekeySeq?: number };
/** What each rename rewrote, by op id, for its undo. In memory: after a restart an undo here says it can't. */
const journal = (g.__voStudioRekeys ??= new Map<string, Journal>());

/** Write what `rekeyLessons` found, and keep it for `undoRekey`. The op's id, or null when there was nothing to write. */
export const writeRekeys = (found: Found[]): string | null => {
  const writes = found.filter((l) => l.changes.length);
  if (!writes.length) return null;
  for (const l of writes) writeJson(l.file, l.json);
  g.__voStudioRekeySeq = (g.__voStudioRekeySeq ?? 0) + 1;
  const op = `rk${g.__voStudioRekeySeq}`;
  journal.set(op, { lessons: writes.map(({ id, file, changes }) => ({ id, file, changes })) });
  // An undo that far back has been overtaken by edits anyway.
  while (journal.size > 100) journal.delete(journal.keys().next().value as string);
  return op;
};

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Put one use's fields back as they were before the rename, where they are still as it left them. A field edited
 * since goes back by parts: the fill or mapping it moved from the old name to the new (both names at once: half a
 * rename back would fill the slot twice), and each override, if nobody has changed them since. False if any of that
 * was edited since and stays.
 */
const restore = (u: Use, c: Change): boolean => {
  let all = true;
  const set = (f: (typeof FIELDS)[number], v: unknown) => {
    if (v === undefined) delete u[f];
    else (u as Record<string, unknown>)[f] = v;
  };
  for (const f of FIELDS) {
    const was = c.before[f] as Record<string, unknown> | undefined;
    const left = c.after[f] as Record<string, unknown> | undefined;
    const now = u[f] as Record<string, unknown> | undefined;
    if (same(was, left)) continue;
    if (same(now, left)) {
      set(f, was);
      continue;
    }
    const touched = [...new Set([...Object.keys(was ?? {}), ...Object.keys(left ?? {})])].filter((k) => !same(was?.[k], left?.[k]));
    const parts = f === 'overrides' ? touched.map((k) => [k]) : [touched];
    const out = { ...(now ?? {}) };
    for (const keys of parts) {
      if (!keys.every((k) => same(now?.[k], left?.[k]))) {
        all = false;
        continue;
      }
      for (const k of keys) {
        if (was?.[k] === undefined) delete out[k];
        else out[k] = was[k];
      }
    }
    set(f, Object.keys(out).length || now !== undefined ? out : undefined);
  }
  return all;
};

/**
 * Undo rename `op` in the videos it rewrote. `lessons`: where it went back; `kept`: scenes edited since, where some of
 * it stays. Null for an op this server has no record of (it restarted).
 */
export const undoRekey = (op: string): { lessons: RekeyLesson[]; kept: RekeyLesson[] } | null => {
  const j = journal.get(op);
  if (!j) return null;
  journal.delete(op);
  const lessons: RekeyLesson[] = [];
  const kept: RekeyLesson[] = [];
  for (const l of j.lessons) {
    let json: Raw;
    try {
      json = readJson<Raw>(l.file);
    } catch {
      kept.push({ id: l.id, scenes: titles(l.changes) });
      continue;
    }
    const was = JSON.stringify(json);
    const back: Change[] = [];
    const stay: Change[] = [];
    for (const c of l.changes) {
      let u: Use | undefined = json.scenes?.[c.scene]?.elements?.find((e) => e.id === c.path[0]) as Use | undefined;
      for (const id of c.path.slice(1)) u = u?.overrides?.[id] as Use | undefined;
      (u && restore(u, c) ? back : stay).push(c);
    }
    if (JSON.stringify(json) !== was) writeJson(l.file, json);
    if (back.length) lessons.push({ id: l.id, scenes: titles(back) });
    if (stay.length) kept.push({ id: l.id, scenes: titles(stay) });
  }
  return { lessons, kept };
};
