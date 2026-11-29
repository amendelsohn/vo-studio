import { clipId } from '../../src/doc/flow';
import { clipDef } from '../../src/plugin/registry';
import type { DocElement, LessonDoc, SceneDoc } from '../../src/doc/types';
import { sameBlocks, type SceneSection } from '../shared/script-md';
import type { Docs } from './store';
import { placesIn } from './lib-uses';
import { layerName } from './names';

/**
 * What is on screen: the scene open in Stage, Script or Voiceover, or the library doc open in Layouts or Components;
 * and with either, the library docs it places.
 */
export type OnScreen = { scene?: string | null; lib?: { kind: 'layout' | 'component'; id: string } | null };

type Place = { label: string; scene?: string; lib?: { kind: 'layout' | 'component' | 'template'; id: string }; was: DocElement[]; made: DocElement[]; note?: string; script?: boolean; rename?: { from: string; to: string } };

const KINDS = [
  ['layouts', 'layout'],
  ['components', 'component'],
  ['templates', 'template'],
] as const;

/** Two docs the same but for `skip` (a library doc's folder, which the list on screen shows). */
const sameBut = (a: object | undefined, b: object | undefined, skip: string) => {
  if (a === b) return true;
  if (!a || !b) return false;
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].every((k) => k === skip || x[k] === y[k]);
};

/**
 * Two scene sections of the script that read the same: heading and blocks. A save puts a fresh parse of the file in
 * (line numbers, original text), every scene a new object, so an undo past it would take every scene for changed.
 */
const sameScene = (a: SceneSection | undefined, b: SceneSection | undefined) => a === b || (!!a && !!b && a.heading === b.heading && sameBlocks(a.blocks, b.blocks));

/** What waits on a cue in a scene's staging, by where: an element's entrance, exit, each move and pulse, each camera shot. */
const waits = (sc: SceneDoc): Map<string, string | null> => {
  const out = new Map<string, string | null>();
  for (const e of sc.elements) {
    if (e.enter) out.set(`${e.id} enter`, e.enter.cue);
    if (e.exit) out.set(`${e.id} exit`, e.exit.cue);
    e.steps?.forEach((x) => out.set(`${e.id} step ${x.id}`, x.cue));
    e.pulses?.forEach((x, i) => out.set(`${e.id} pulse ${i}`, x.cue));
  }
  sc.camera.forEach((c) => out.set(`camera ${c.id}`, c.cue ?? null));
  return out;
};

/**
 * A cue the step renamed in a scene (Rename everywhere, a double-click on a chip, a shelf cue dropped on one): one cue
 * gone from the scene and, in its place, a new one whose markers stand where its were, or that what waited on it waits
 * on now; or, merged into a cue the scene had, the one what waited on it waits on now. Null for anything else.
 */
const renamedCue = (was: SceneDoc | undefined, made: SceneDoc | undefined, sa: SceneSection | undefined, sb: SceneSection | undefined): { from: string; to: string } | null => {
  if (!was || !made) return null;
  const gone = Object.keys(was.cues).filter((c) => !(c in made.cues));
  const came = Object.keys(made.cues).filter((c) => !(c in was.cues));
  if (gone.length !== 1 || came.length > 1) return null;
  const [from] = gone;
  const now = waits(made);
  const to = new Set([...waits(was)].filter(([k, c]) => c === from && now.has(k) && now.get(k) !== from).map(([k]) => now.get(k)));
  if (came.length) {
    // Nothing waits on it: its markers say, the same words with the new name in them (one lifted onto a line of its own too).
    const words = (sec: SceneSection | undefined, swap = false) =>
      (sec?.blocks ?? []).map((b) => (swap ? b.text.split(`%%cue:${from}%%`).join(`%%cue:${came[0]}%%`) : b.text).replace(/\s+/g, ' ').trim()).join('\n');
    return (to.size === 1 && to.has(came[0])) || (!!sa && words(sa, true) === words(sb)) ? { from, to: came[0] } : null;
  }
  const [into] = to;
  return to.size === 1 && typeof into === 'string' && into in made.cues ? { from, to: into } : null;
};

/** A list as a flash says it: "a", "a and b", "a, b and 2 more". */
const listed = (xs: string[]) => {
  const shown = xs.length > 3 ? [...xs.slice(0, 2), `${xs.length - 2} more`] : xs;
  return shown.length < 2 ? shown.join('') : `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}`;
};

/**
 * What a step did to the video's running order and seams (Video mode's list), as a flash says it: "leaving S2 · Quick
 * out of the video", "a change to the seam into S3 · Close"; null when it left them as they were.
 */
const videoNote = (was: LessonDoc | null, made: LessonDoc | null): string | null => {
  const a = was?.video;
  const b = made?.video;
  if (!a || !b || a === b) return null;
  const title = (ref: string) => (clipId(ref) !== null ? (clipDef(clipId(ref)!)?.label ?? ref) : (made?.scenes[ref] ?? was?.scenes[ref])?.title || ref);
  const where = (before: string) => (before === 'end' ? 'at the end' : `before ${title(before)}`);
  const said: string[] = [];
  for (const ref of b.exclude) if (!a.exclude.includes(ref)) said.push(`leaving ${title(ref)} out of the video`);
  for (const ref of a.exclude) if (!b.exclude.includes(ref)) said.push(`putting ${title(ref)} back in the video`);
  if (a.outro !== b.outro) said.push(b.outro ? 'setting the outro' : 'taking the outro out of the video');
  for (const ref of new Set([...Object.keys(a.transitions), ...Object.keys(b.transitions)])) {
    if (a.transitions[ref] !== b.transitions[ref]) said.push(`a change to the seam into ${title(ref)}`);
  }
  if (a.defaultTransition !== b.defaultTransition) said.push('a change to the default seam');
  if (a.endsFade !== b.endsFade) said.push('a change to the ends fade');
  const had = new Map(a.inserts.map((x) => [x.id, x]));
  const has = new Map(b.inserts.map((x) => [x.id, x]));
  for (const x of b.inserts) if (!had.has(x.id)) said.push(`adding an insert ${where(x.before)}`);
  for (const x of a.inserts) if (!has.has(x.id)) said.push(`removing the insert ${where(x.before)}`);
  for (const x of b.inserts) if (had.has(x.id) && had.get(x.id) !== x) said.push(`a change to the insert ${where(x.before)}`);
  return said.length ? listed(said) : null;
};

/**
 * What a step that took the docs from `was` to `made` changed where it can't be seen, for the flash when it is undone
 * or redone ("a change to Price tag in S2 · Blocking", "a change to the script in S2 · Blocking", "renaming @a to @b in
 * S2 · Blocking"); null when it changed
 * what is on screen too, or nothing off it. Staging and library docs are compared by reference, scene by scene and doc
 * by doc, so it costs nothing: an edit leaves what it didn't touch as it was. A scene's script section by what it reads
 * (sameScene), since a save makes each one anew.
 */
export const offScreenNote = (made: Docs, was: Docs, shown: OnScreen): string | null => {
  const places: Place[] = [];
  const a = was.lesson?.scenes ?? {};
  const b = made.lesson?.scenes ?? {};
  // A seam or a scene left out moves the first word of the scenes either side (their lead): that is the video's change.
  const video = videoNote(was.lesson, made.lesson);
  if (video) places.push({ label: 'the video', note: video, was: [], made: [] });
  const sections = (d: Docs) => new Map((d.script?.sections ?? []).flatMap((x) => (x.kind === 'scene' ? [[x.id, x] as const] : [])));
  const sa = sections(was);
  const sb = sections(made);
  for (const id of new Set([...Object.keys(a), ...Object.keys(b), ...sa.keys(), ...sb.keys()])) {
    const words = sameScene(sa.get(id), sb.get(id));
    if (a[id] === b[id] && words) continue;
    if (video && words && sameBut(a[id], b[id], 'timing')) continue;
    const label = (b[id] ?? a[id])?.title || sb.get(id)?.heading || sa.get(id)?.heading || id;
    places.push({ label, scene: id, was: a[id]?.elements ?? [], made: b[id]?.elements ?? [], script: !words, rename: renamedCue(a[id], b[id], sa.get(id), sb.get(id)) ?? undefined });
  }
  for (const [key, kind] of KINDS) {
    const x = was.library[key] as Record<string, { name: string; elements: DocElement[] }>;
    const y = made.library[key] as Record<string, { name: string; elements: DocElement[] }>;
    for (const id of new Set([...Object.keys(x), ...Object.keys(y)])) {
      if (sameBut(x[id], y[id], 'folder')) continue;
      places.push({ label: `${kind} "${(y[id] ?? x[id]).name}"`, lib: { kind, id }, was: x[id]?.elements ?? [], made: y[id]?.elements ?? [] });
    }
  }
  // A doc the scene or doc on screen places is drawn there too.
  const drawn = shown.lib ? made.library[shown.lib.kind === 'layout' ? 'layouts' : 'components'][shown.lib.id]?.elements : shown.scene ? made.lesson?.scenes[shown.scene]?.elements : undefined;
  const seen = (p: Place) =>
    (p.scene !== undefined && p.scene === shown.scene) ||
    (!!p.lib && ((p.lib.kind === shown.lib?.kind && p.lib.id === shown.lib?.id) || (p.lib.kind !== 'template' && !!drawn && placesIn(drawn, p.lib.id, made.library))));
  if (!places.length || places.some(seen)) return null;
  if (places.length > 1) return `an edit in ${listed(places.map((p) => p.label))}`;
  // One place: what the step did to the video, or to its elements.
  const [p] = places;
  if (p.note) return p.note;
  // A rename changes the script and the staging both: it is the rename, not a change to what waits on the cue.
  if (p.rename) return `renaming @${p.rename.from} to @${p.rename.to} in ${p.label}`;
  const had = new Map(p.was.map((e) => [e.id, e]));
  const has = new Set(p.made.map((e) => e.id));
  const added = p.made.filter((e) => !had.has(e.id));
  const gone = p.was.filter((e) => !has.has(e.id));
  const changed = p.made.filter((e) => had.has(e.id) && had.get(e.id) !== e);
  // "adding Pill", "deleting Pill", else "a change to" what it touched; "an edit" when that was the cues or camera.
  const touched = [...[...changed, ...added].map((e) => [e, made.library] as const), ...gone.map((e) => [e, was.library] as const)];
  // An instance first, what a Detach or Make component is about; each name once.
  const names = [...new Set([...touched.filter(([e]) => e.type === 'instance'), ...touched.filter(([e]) => e.type !== 'instance')].map(([e, lib]) => layerName(e, lib)))];
  // A VO edit, a note's or a paragraph moved within the scene: its script.
  if (!names.length && p.script) return `a change to the script in ${p.label}`;
  const what = !names.length ? 'an edit' : !gone.length && !changed.length ? 'adding' : !added.length && !changed.length ? 'deleting' : 'a change to';
  return `${what}${names.length ? ` ${listed(names)}` : ''} in ${p.label}`;
};
