import { create } from 'zustand';
import type { DocElement, LessonDoc, Library } from '../../src/doc/types';
import type { LibraryUse } from './api';

/**
 * Where a layout or component is used, counted one way everywhere (the list's row, the doc's "used in" chip, the flash
 * when its master gains a cue): each scene, other library doc or template that places it, directly or nested. "Here"
 * is the open video and the library, as this page has them, saved or not; "in all" adds every other video, as the
 * server last read them.
 */

/** Whether `els` place library doc `ref`, directly or inside another doc. */
export const placesIn =(els: DocElement[], ref: string, lib: Library, seen = new Set<string>()): boolean =>
  els.some(
    (e) =>
      e.type === 'instance' &&
      (e.ref === ref || (!seen.has(e.ref) && placesIn((lib.layouts[e.ref] ?? lib.components[e.ref])?.elements ?? [], ref, lib, new Set([...seen, e.ref])))),
  );

/** The instances among `els` that place `ref`, itself or a doc that holds it. */
export const instancesUsing = (els: DocElement[], ref: string, lib: Library): string[] => els.filter((e) => placesIn([e], ref, lib)).map((e) => e.id);

/** Uses in the open video and the library, labelled as the server labels them. */
export const usesHere = (ref: string, lesson: LessonDoc | null | undefined, lib: Library): LibraryUse[] => {
  const out: LibraryUse[] = [];
  if (lesson)
    for (const id of lesson.order.filter((x) => lesson.scenes[x]).concat(Object.keys(lesson.scenes).filter((x) => !lesson.order.includes(x)))) {
      const sc = lesson.scenes[id];
      if (!placesIn(sc.elements, ref, lib)) continue;
      const names = sc.elements.flatMap((e) => (e.type === 'instance' && e.ref === ref && e.name ? [e.name] : []));
      out.push({ label: `${lesson.id} “${sc.title || id}”`, lesson: lesson.id, scene: id, ...(names.length ? { names } : {}) });
    }
  for (const d of [...Object.values(lib.layouts), ...Object.values(lib.components)])
    if (d.id !== ref && placesIn(d.elements, ref, lib)) out.push({ label: `${d.kind} "${d.name}"`, doc: { kind: d.kind, id: d.id } });
  for (const t of Object.values(lib.templates)) if (placesIn(t.elements, ref, lib)) out.push({ label: `template "${t.name}"` });
  return out;
};

/** Every use: those here, then other videos' from the server's list (`fetched`, null before it answers). */
export const allUses = (ref: string, lesson: LessonDoc | null | undefined, lib: Library, fetched: LibraryUse[] | null): LibraryUse[] => [
  ...usesHere(ref, lesson, lib),
  ...(fetched ?? []).filter((u) => u.lesson && u.lesson !== lesson?.id),
];

/** The doc's "used in" menu, opened from elsewhere too (a flash that points at it). */
export const useUsesMenu = create<{ open: boolean }>(() => ({ open: false }));
