import { projectConfig } from '../../src/plugin/registry';
import { current, isDraft } from 'immer';
import { unitsOf, type TranscriptWord } from '../../src/doc/align';
import { contentCues, noLibrary, type DocOf } from '../../src/doc/cues';
import { flowOf, transitionLeadFor } from '../../src/doc/flow';
import { LESSON_VERSION, defaultBackground } from '../../src/doc/migrate';
import { computeTiming } from '../../src/doc/timing';
import type { LessonDoc, SceneDoc, SceneTiming } from '../../src/doc/types';
import { cueIdsIn, voTokens } from '../../src/doc/vo';
import { compName } from '../../src/doc/comp-id';
import { inherited, sceneVO, scenesOf, slug, type ScriptDoc } from './script-md';

export const emptyScene = (title: string): SceneDoc => ({
  title,
  background: defaultBackground(),
  camera: [],
  cues: {},
  elements: [],
  timing: { source: 'clock', frames: {}, end: 30, words: 0 },
});

export const newLesson = (meta: { id: string; title: string; script: string }): LessonDoc => ({
  version: LESSON_VERSION,
  id: meta.id,
  title: meta.title,
  script: meta.script,
  fps: projectConfig().frame?.fps ?? 30,
  width: projectConfig().frame?.width ?? 1920,
  height: projectConfig().frame?.height ?? 1080,
  wpm: projectConfig().wpm ?? 150,
  scenes: {},
  order: [],
  video: { defaultTransition: { kind: 'dip', dur: 24 }, transitions: {}, exclude: [], outro: projectConfig().outro ?? null, inserts: [], endsFade: 12 },
});

/**
 * Equal as JSON.stringify writes them (key order included, an undefined field left out, a non-finite number as null),
 * without writing either out: a scene's timing carries a frame for every word, and stringifying it through immer's
 * proxies on each edit was most of a drag's time.
 */
const same = (a: unknown, b: unknown): boolean => {
  const x = typeof a === 'number' && !Number.isFinite(a) ? null : a;
  const y = typeof b === 'number' && !Number.isFinite(b) ? null : b;
  if (x === y) return true;
  if (!x || !y || typeof x !== 'object' || typeof y !== 'object' || Array.isArray(x) !== Array.isArray(y)) return false;
  if (Array.isArray(x)) {
    const ys = y as unknown[];
    // In an array undefined is written as null.
    return x.length === ys.length && x.every((v, i) => same(v ?? null, ys[i] ?? null));
  }
  const kx = Object.keys(x).filter((k) => (x as Record<string, unknown>)[k] !== undefined);
  const ky = Object.keys(y).filter((k) => (y as Record<string, unknown>)[k] !== undefined);
  return kx.length === ky.length && kx.every((k, i) => k === ky[i] && same((x as Record<string, unknown>)[k], (y as Record<string, unknown>)[k]));
};

/**
 * What each timing the sync worked out was worked out from: the same again gives the same timing, so it isn't worked
 * out again. Most edits (a drag, a stat, a keystroke in one scene) leave every other scene's VO, take and seam as they
 * were, and the sync runs on each one. Kept by the timing object, and read only once it is frozen (immer freezes what
 * an edit makes as it lands), so nothing can have changed it since.
 */
const timedFrom = new WeakMap<SceneTiming, unknown[]>();

/**
 * Each cue a scene's staging waits on, and how many elements and camera shots wait on it: an entrance, exit, move or
 * pulse there, or content timed to it (a table's rows, an instance's own cues). A cue on the shelf that isn't here
 * holds nothing back. `docOf`: a reveal mark in an instance's words naming a cue its doc keeps for itself isn't the
 * scene's (visitContentCues).
 */
export const waitsOn = (sc: Pick<SceneDoc, 'elements' | 'camera'>, docOf: DocOf): Map<string, { elements: number; camera: number }> => {
  const out = new Map<string, { elements: number; camera: number }>();
  const at = (c: string) => out.get(c) ?? out.set(c, { elements: 0, camera: 0 }).get(c)!;
  for (const e of sc.elements) {
    const cues = new Set([e.enter?.cue, e.exit?.cue, ...(e.steps ?? []).map((s) => s.cue), ...(e.pulses ?? []).map((p) => p.cue), ...contentCues(e, docOf)]);
    for (const c of cues) if (c) at(c).elements++;
  }
  for (const s of sc.camera) if (s.cue) at(s.cue).camera++;
  return out;
};

/**
 * Whether a scene's staging starts something at cue `c`: an element comes on there, or a camera shot moves there. A
 * split never leaves such a cue on a shelf (what comes on at a cue goes with it), so a shelf cue that starts something
 * is the scene's own, and a merge keeps it apart from another scene's cue of that name.
 */
export const startsAt = (sc: Pick<SceneDoc, 'elements' | 'camera'> | undefined, c: string): boolean =>
  !!sc && (sc.elements.some((e) => e.enter?.cue === c) || sc.camera.some((s) => s.cue === c));

/** readKey's last keys by VO, least recent first: a video's scenes, and the one being typed in, a few times over. */
const keys = new Map<string, string>();

/**
 * What a take reads: how many words its scene has, and a hash of them as the aligner hears them (no cues, no NEW VO
 * tag, and case, punctuation and "3" for "three" don't count). Kept with each take when it is recorded or uploaded,
 * and on the scene with the take in use, so a take whose scene's VO changed since says so.
 */
export const readKey = (vo: string): string => {
  // The sync keys every voiced scene on each edit (a keystroke, a drag's pointermove), and most scenes' VO is as it was.
  const kept = keys.get(vo);
  if (kept !== undefined) {
    keys.delete(vo);
    keys.set(vo, kept);
    return kept;
  }
  const { toks } = voTokens(vo);
  const words = unitsOf(toks)
    .map((u) => u.w)
    .join(' ');
  // cyrb53: short, synchronous, and the same in the browser and on the server.
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < words.length; i++) {
    const c = words.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const key = `${toks.length}-${(4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)}`;
  keys.set(vo, key);
  if (keys.size > 64) keys.delete(keys.keys().next().value as string);
  return key;
};

/**
 * Why a take no longer fits its scene, or null. A take recorded before keys were kept (no `read`) is taken as fitting:
 * nothing says otherwise.
 */
export const staleTake = (read: string | undefined, vo: string): string | null => {
  if (!read) return null;
  // The count is for the message: "pre-game" is one word on the page and two as heard. Whether the scene has another
  // take isn't known here (Voiceover lists them), so the message offers one only if it reads these words.
  const [was, is] = [read, readKey(vo)].map((k) => k.split('-'));
  if (was[1] === is[1]) return null;
  return `the script changed since this take was recorded (it read ${was[0]} words, ${was[0] === is[0] ? 'not all of them these' : `the scene has ${is[0]} now`}): re-record it, or Use another take if one reads these words`;
};

/**
 * Forget the cues an edit took out of a scene's VO (`was` placed them, `now` doesn't) that nothing waits on, as ✕
 * takes a block's: left in, each would sit on the shelf as "nothing waits". A cue on the shelf that wasn't placed
 * stays; the author may have put it there. Elements deleted go the same way, with `was` the cues they waited on and
 * `now` the VO's: a shelf cue whose last user went goes with it. Mutates.
 */
export const dropUnplaced = (sc: SceneDoc, was: Iterable<string>, now: Iterable<string>, docOf: DocOf): void => {
  const placed = new Set(now);
  const waits = waitsOn(sc, docOf);
  for (const c of new Set(was)) if (!placed.has(c) && !waits.has(c)) delete sc.cues[c];
};

/** What waits on a cue, said short: "2 elements", "camera", "nothing waits". */
export const waitsLabel = (w: { elements: number; camera: number } | undefined): string => {
  const parts = [w?.elements ? `${w.elements} element${w.elements > 1 ? 's' : ''}` : '', w?.camera ? 'camera' : ''].filter(Boolean);
  return parts.length ? parts.join(' + ') : 'nothing waits';
};

/**
 * Scene ids the video's flow settings name: left out, a hand-set seam into it, an insert before it. Deleting a scene
 * (or discarding its staging) leaves these, so a new scene given one of the ids would drop out of the video, take the
 * old seam or play after the old insert.
 */
export const videoIds = (lesson: LessonDoc | null | undefined): Set<string> => {
  const v = lesson?.video;
  return new Set(v ? [...v.exclude, ...Object.keys(v.transitions), ...v.inserts.map((i) => i.before)] : []);
};

/**
 * An id for a new scene, from its title. Staging, takes and video settings are
 * filed by scene id, and a scene the script dropped can keep all three, so an
 * id is taken if the script has it, if the video has staging under it or
 * video settings for it, or if `hasTakes` finds recorded takes for it: a new
 * scene given one would inherit them. One whose composition id a scene of the
 * script has (`a-b` beside a typed `a_b`) is taken too.
 */
export const newSceneId = async (title: string, lesson: LessonDoc | null | undefined, script: ScriptDoc, hasTakes: (id: string) => Promise<boolean> = async () => false): Promise<string> => {
  const taken = new Set([...scenesOf(script).map((s) => s.id), ...Object.keys(lesson?.scenes ?? {}), ...videoIds(lesson)]);
  const named = new Set(scenesOf(script).map((s) => compName(s.id)));
  const base = slug(title);
  let id = base;
  for (let n = 2; taken.has(id) || inherited(id) || named.has(compName(id)) || (await hasTakes(id)); n++) id = `${base}-${n}`;
  return id;
};

/**
 * Bring a video sidecar in line with its script (mutates; safe inside an immer
 * draft, since it only writes what actually changed): one staging entry per
 * scene, order and titles from the markdown, a cue entry for every `%%cue%%`
 * (and none for one the VO lost that nothing waits on), and every scene
 * re-timed from its VO, recording, and alignment. Staging for a scene the
 * script no longer has is kept, out of `order`, so nothing is lost.
 */
export const syncLesson = (
  lesson: LessonDoc,
  script: ScriptDoc,
  /** A scene's aligned words; or why they couldn't be read (a missing or broken file), which the timing reports. */
  transcriptFor: (sceneId: string) => TranscriptWord[] | string | undefined,
  /** The library, to tell a doc's own reveal marks in an instance's words from the scene's. */
  docOf: DocOf = noLibrary,
): { orphans: string[] } => {
  const scenes = scenesOf(script);
  // A heading typed outside the editor (no marker) whose slug is a dropped scene's (its staging, or the video settings
  // a deleted scene leaves): a new scene, so it gets an id of its own rather than that scene's staging, take and seams,
  // as newSceneId does for one added here. The same one on the next sync: the id the last sync gave a scene of that
  // title, if it's still free. The id goes on the parsed scene too, so a save from the editor writes its marker.
  const before = new Set(lesson.order);
  const ids = new Set(scenes.map((s) => s.id));
  const named = videoIds(lesson);
  for (const s of scenes) {
    if (s.hadMarker || before.has(s.id) || (!lesson.scenes[s.id] && !named.has(s.id))) continue;
    let id = '';
    for (let n = 2; !id; n++) {
      const c = `${s.id}-${n}`;
      const sc = lesson.scenes[c];
      if (!ids.has(c) && (sc ? before.has(c) && sc.title === s.heading : !named.has(c))) id = c;
    }
    ids.add(id);
    s.id = id;
  }
  const order = scenes.map((s) => s.id);
  if (!same(order, lesson.order)) lesson.order = order;
  for (const s of scenes) if (!lesson.scenes[s.id]) lesson.scenes[s.id] = emptyScene(s.heading);
  // New scenes first, so the running order, worked out once for every scene's lead, has them all. Worked out per scene,
  // it made each edit quadratic in scenes.
  const flow = flowOf(lesson);
  for (const s of scenes) {
    const sc = lesson.scenes[s.id];
    if (sc.title !== s.heading) sc.title = s.heading;
    if (!sc.cues) sc.cues = {};
    if (!sc.camera) sc.camera = [];
    if (!sc.elements) sc.elements = [];
    if (!sc.background) sc.background = defaultBackground();
    const vo = sceneVO(s);
    const placed = cueIdsIn(vo);
    for (const id of placed) if (!sc.cues[id]) sc.cues[id] = {};
    // A cue the last sync placed that the VO no longer has (taken out in another editor, or by an agent) goes when nothing
    // waits on it, as one an edit here takes out does: left in, it would sit on the shelf as "nothing waits". A shelf
    // cue that was never placed stays; the author may have put it there.
    // The server and `vo-studio sync` pass the library as the editor does, so a cue only a doc's own mark names goes on
    // both. With no library, a cue any mark in an instance's words names stays, as it may be the scene's.
    const gone = Object.keys(sc.timing?.frames ?? {}).filter((c) => c in sc.cues && !placed.includes(c));
    if (gone.length) dropUnplaced(sc, gone, placed, docOf);
    const offsets = Object.fromEntries(Object.entries(sc.cues).flatMap(([k, v]) => (v.offset ? [[k, v.offset]] : [])));
    // The first word waits out the transition into the scene, so no VO plays under a seam.
    const lead = Math.max(sc.lead ?? 0, transitionLeadFor(lesson, s.id, flow));
    const got = sc.audio?.words ? transcriptFor(s.id) : undefined;
    // The timing as it stands, out of the draft (unchanged by the edit, it is the frozen object itself).
    const was = isDraft(sc.timing) ? (current(sc.timing) as SceneTiming) : sc.timing;
    const inputs = [vo, lesson.fps, sc.wpm ?? lesson.wpm, sc.tail, lead, JSON.stringify(offsets), sc.audio?.duration, sc.audio?.read, got];
    const kept = was && Object.isFrozen(was) ? timedFrom.get(was) : undefined;
    if (kept && kept.length === inputs.length && kept.every((v, i) => v === inputs[i])) continue;
    const t = computeTiming({
      vo,
      fps: lesson.fps,
      wpm: sc.wpm ?? lesson.wpm,
      tail: sc.tail,
      lead,
      offsets,
      audioDuration: sc.audio?.duration,
      transcript: Array.isArray(got) ? got : undefined,
    });
    if (typeof got === 'string') t.problems.push(got);
    // The take still plays the words it was recorded with, so it stays timed as it was; only a new take fixes it.
    const stale = sc.audio && staleTake(sc.audio.read, vo);
    if (stale) t.problems.push(stale);
    const timing: SceneTiming = { source: t.source, frames: t.frames, end: t.end, words: t.words, wordFrames: t.wordFrames, lead: t.lead };
    if (t.matchRate !== undefined) timing.matchRate = Math.round(t.matchRate * 1000) / 1000;
    if (t.problems.length) timing.problems = t.problems;
    const now = same(was, timing) ? was : (sc.timing = timing);
    // Kept only from inside an edit (an immer draft), which freezes what it makes as it lands.
    if (isDraft(sc)) timedFrom.set(now, inputs);
  }
  return { orphans: Object.keys(lesson.scenes).filter((id) => !order.includes(id)) };
};

type Files = { script: ScriptDoc | null; lesson: LessonDoc | null };

/**
 * Staging in `now` that fits only its own script, not `file`'s: the scenes (ids, in order) differ, or the staging moved
 * elements or camera shots between scenes, or into or out of an orphan (a scene's staging the script no longer has).
 * Synced to the file's script instead, a merged scene would come back empty and lose its take, and an orphan moved in
 * would be one again, so such staging is written with its script or not at all.
 */
export const restaged = (file: Files, now: Files): boolean => {
  const ids = (s: ScriptDoc | null) => (s ? scenesOf(s).map((x) => x.id).join('\n') : '');
  if (ids(file.script) !== ids(now.script)) return true;
  const a = file.lesson?.scenes ?? {};
  const b = now.lesson?.scenes ?? {};
  // With the scenes the same, staging only one side has is an orphan's, come or gone.
  if (Object.keys(a).length !== Object.keys(b).length || Object.keys(a).some((id) => !b[id])) return true;
  return movedBetween(file.lesson, now.lesson);
};

/** Elements or camera shots `now` has in a scene other than the one `file` has them in. */
const movedBetween = (file: LessonDoc | null, now: LessonDoc | null): boolean => {
  const parts = (sc: SceneDoc) => [...sc.elements, ...(sc.camera ?? [])].map((x) => x.id);
  const was = new Map<string, Set<string>>();
  for (const [id, sc] of Object.entries(file?.scenes ?? {})) for (const x of parts(sc)) was.set(x, (was.get(x) ?? new Set()).add(id));
  return Object.entries(now?.scenes ?? {}).some(([id, sc]) => parts(sc).some((x) => !!was.get(x) && !was.get(x)?.has(id)));
};

/**
 * Staging `now` sits in the file's script as it sits in its own: no scene of the file's script lost the staging the
 * file has for it (a merge, an undone split) and nothing moved between scenes. Staging for a scene the file's script
 * lacks (one added since) is kept, out of its order, as any orphan is.
 */
export const fitsFile = (file: Files, now: LessonDoc | null): boolean =>
  !!now && !(file.script ? scenesOf(file.script) : []).some((s) => file.lesson?.scenes[s.id] && !now.scenes[s.id]) && !movedBetween(file.lesson, now);
