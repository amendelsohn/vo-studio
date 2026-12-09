import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { compName, edPrefix, lessonOfComp, sceneComp, videoComp } from '../../src/doc/comp-id';
import { migrateLesson } from '../../src/doc/migrate';
import { flowOf } from '../../src/doc/flow';
import type { DocElement, LessonDoc, Library, SceneDoc } from '../../src/doc/types';
import { cueIdsIn, heardText } from '../../src/doc/vo';
import { docsIn } from '../../src/doc/cues';
import { lessonOrder, parseScript, sNumber, sceneVO, scenesOf, type SceneSection, type ScriptDoc } from '../shared/script-md';
import { projectConfig } from '../../src/plugin/registry';
import { staleTake, startsAt, waitsOn } from '../shared/sync';
import { listLessons, sha, sidecarPath, type LessonMeta } from './lessons';
import { LESSONS_DIR, OUT, PUBLIC, SCRIPTS_DIR, fromRepo, listJson, readJson, repoRel, writeAtomic } from './paths';

/**
 * The homepage: every video in the project, and for each video
 * with a script, where each scene is in the pipeline (written, staged, voiced,
 * rendered).
 */


/** A render is current while the inputs it was made from haven't changed. */
export type RenderState = 'none' | 'current' | 'stale';

export interface SceneStatus {
  id: string;
  title: string;
  /** The scene has spoken VO. */
  written: boolean;
  /** Something is on its stage. */
  staged: boolean;
  /** Cues its staging waits on that its VO doesn't have (the shelf): nothing timed to them plays. */
  waiting?: string[];
  /** Of `waiting`, the scene's own (startsAt): something comes on or a camera shot moves at each, so it wants placing. */
  starting?: string[];
  /**
   * Of the rest, those a scene after places, as the shelf groups them (shelfSides): in the next scene's VO, or with
   * `twice` the one after's. Merge into previous on the next scene, `scene` ("S3"), places them, twice for the one after.
   */
  later?: { cues: string[]; scene: string; twice?: true }[];
  /** `stale`: the take in use was recorded for other words than the scene has now. */
  voiced: 'none' | 'take' | 'aligned' | 'stale';
  /** By its picture in the 1440p master; by its own render where the master doesn't play it. */
  rendered: RenderState;
}

export interface LessonStatus {
  id: string;
  title: string;
  /** The script's path, from the repository (or the project, when it is in none). */
  script?: string;
  scenes?: SceneStatus[];
  video?: { preview: RenderState; final: RenderState };
  /** The folder its script is in under the scripts folder. */
  dir?: string;
  error?: string;
}

/** A folder of scripts (a series), or the scripts at the top of the scripts folder. */
export interface UnitStatus {
  id: string;
  name: string;
  lessons: LessonStatus[];
}

const stamp = (rel: string | undefined) => {
  if (!rel) return null;
  const f = join(PUBLIC, rel);
  if (!existsSync(f)) return null;
  const st = statSync(f);
  return `${st.size}:${Math.round(st.mtimeMs)}`;
};

/** Every library doc a list of elements places, nested ones too, by id. */
const libDeps = (els: DocElement[], lib: Library, out = new Map<string, unknown>()) => {
  for (const e of els) {
    if (e.type !== 'instance' || out.has(e.ref)) continue;
    const d = lib.layouts[e.ref] ?? lib.components[e.ref];
    out.set(e.ref, d ?? null);
    if (d) libDeps(d.elements, lib, out);
  }
  return out;
};

/**
 * A scene as a render draws it: what the sync writes that no render reads (DocScene, DocVideo, flow, render/*) left
 * out. That is its heading, its cue settings (their offsets are in the frames) and the timing's bookkeeping (the word
 * count, each word's frame, how it was timed, how well the take matched, what went wrong).
 */
export const drawnScene = (sc: SceneDoc) => ({
  ...sc,
  title: undefined,
  cues: undefined,
  timing: { ...sc.timing, source: undefined, words: undefined, wordFrames: undefined, matchRate: undefined, problems: undefined },
});

const sceneInputs = (lesson: LessonDoc, script: ScriptDoc, id: string, lib: Library) => {
  const sc = lesson.scenes[id];
  const sec = scenesOf(script).find((s) => s.id === id);
  // A doc's name, notes and folder don't change what it draws.
  const deps = Object.fromEntries(
    [...libDeps(sc?.elements ?? [], lib)].map(([k, d]) => [k, d && { ...(d as object), name: undefined, description: undefined, tags: undefined, folder: undefined }]),
  );
  return {
    // What a render draws of it: not its heading, so a scene retitled or renumbered keeps its renders current.
    scene: sc ? drawnScene(sc) : null,
    vo: sec ? sceneVO(sec) : null,
    frame: [lesson.fps, lesson.width, lesson.height, lesson.wpm],
    into: lesson.video.transitions[id] ?? lesson.video.defaultTransition,
    audio: [stamp(sc?.audio?.src), stamp(sc?.audio?.words)],
    lib: deps,
  };
};

const sceneHash = (lesson: LessonDoc, script: ScriptDoc, id: string, lib: Library) => sha(JSON.stringify(sceneInputs(lesson, script, id, lib)));
const videoHash = (lesson: LessonDoc, script: ScriptDoc, comp: 'Video' | 'Video-master', lib: Library) =>
  sha(JSON.stringify({ video: lesson.video, comp, scenes: lesson.order.map((id) => sceneInputs(lesson, script, id, lib)) }));

/**
 * What a render of `comp` is made from, hashed: the scene's staging, VO, take
 * and the library docs it uses (or every scene's, for the whole video). Saved
 * beside the render; the homepage compares it to call a render out of date.
 * A video render's goes on with a line per scene it plays, `<scene> <hash>`,
 * so a change to one scene leaves the master's picture of the others current.
 */
export const renderInputs = (comp: string, lib: Library): string | null => {
  const metas = listLessons();
  const of = lessonOfComp(comp, metas.map((m) => m.id));
  const meta = metas.find((m) => m.id === of);
  if (!meta) return null;
  const loaded = readLesson(meta);
  if (!loaded) return null;
  const { lesson, script } = loaded;
  const rest = comp.slice(edPrefix(meta.id).length);
  if (rest === 'Video' || rest === 'Video-master')
    return [
      videoHash(lesson, script, rest, lib),
      ...flowOf(lesson)
        .filter((c) => lesson.scenes[c.ref])
        .map((c) => `${c.ref} ${sceneHash(lesson, script, c.ref, lib)}`),
    ].join('\n');
  const id = lesson.order.find((s) => compName(s) === rest);
  return id ? sceneHash(lesson, script, id, lib) : null;
};

/** The scenes a composition of `lesson` draws: its own scene's, or every scene the stitched video plays. */
export const compScenes = (lesson: LessonDoc, comp: string): string[] => {
  const rest = comp.slice(edPrefix(lesson.id).length);
  if (rest === 'Video' || rest === 'Video-master') return flowOf(lesson).filter((c) => lesson.scenes[c.ref]).map((c) => c.ref);
  return lesson.order.filter((id) => lesson.scenes[id] && compName(id) === rest);
};

const inputsFile = (comp: string) => join(OUT, `${comp}.mp4.inputs`);

/** After a render finishes: what it was made from. */
export const recordRender = (comp: string, inputs: string | null) => {
  if (inputs) writeAtomic(inputsFile(comp), inputs + '\n');
};

/** Inputs as `renderInputs` gives them: the hash, and a video render's `<scene> <hash>` lines by scene. */
const parseInputs = (text: string) => {
  const [hash, ...lines] = text.trim().split('\n');
  return { hash, scenes: new Map(lines.map((l) => [l.slice(0, l.lastIndexOf(' ')), l.slice(l.lastIndexOf(' ') + 1)])) };
};

/** A hash no inputs have: recorded for what changed while a render ran, so that it never reads current. */
const EDITED = 'edited-while-it-rendered';

/**
 * What a render is recorded as made from, given its inputs (`renderInputs`) as it started, as remotion bundled them
 * and as it ended. Where they differ it may show an edit or not, or one undone since (made before the bundle and undone
 * after), so the hash is one that never matches. A video render keeps the line of each scene whose hash held
 * throughout, so the master's picture of the scenes nobody touched stays current; a scene that changed gets a line that
 * never matches, rather than none, which would leave it to its own render's record. `edited`: the scenes that
 * changed (none listed for a change elsewhere, or a scene render), null when nothing did.
 */
export const madeFrom = (takes: (string | null)[]): { inputs: string | null; edited: string[] | null } => {
  if (takes.every((t) => t === takes[0])) return { inputs: takes[0], edited: null };
  const parsed = takes.map((t) => (t === null ? null : parseInputs(t)));
  const ids = [...new Set(parsed.flatMap((p) => [...(p?.scenes.keys() ?? [])]))];
  const held = (id: string) => parsed.every((p) => p !== null && p.scenes.get(id) === parsed[0]?.scenes.get(id));
  return {
    inputs: [EDITED, ...ids.map((id) => `${id} ${held(id) ? parsed[0]!.scenes.get(id) : EDITED}`)].join('\n'),
    edited: ids.filter((id) => !held(id)),
  };
};

/** A render's recorded inputs: its hash, and a video render's scenes (none from before they were recorded). */
const recorded = (comp: string) => {
  const f = inputsFile(comp);
  return existsSync(f) ? parseInputs(readFileSync(f, 'utf8')) : null;
};

const renderState = (comp: string, inputs: () => string | null): RenderState => {
  if (!existsSync(join(OUT, `${comp}.mp4`))) return 'none';
  // A render from before inputs were recorded: assume it's out of date rather than claim it isn't.
  return recorded(comp)?.hash === inputs() ? 'current' : 'stale';
};

const readLesson = (meta: LessonMeta): { lesson: LessonDoc; script: ScriptDoc } | null => {
  const file = fromRepo(meta.script);
  if (!existsSync(file) || !existsSync(sidecarPath(meta.id))) return null;
  return { lesson: migrateLesson(readJson(sidecarPath(meta.id))), script: parseScript(readFileSync(file, 'utf8')) };
};

const spoken = (s: string) => /\w/.test(heardText(s));

const voicedOf = (sc: SceneDoc | undefined, vo: string): SceneStatus['voiced'] => {
  if (!sc?.audio?.src || !stamp(sc.audio.src)) return 'none';
  if (staleTake(sc.audio.read, vo)) return 'stale';
  // An alignment that isn't used (it doesn't match the script) leaves the scene timed by the take's length.
  return sc.audio.words && sc.timing?.source === 'aligned' && stamp(sc.audio.words) ? 'aligned' : 'take';
};

/**
 * What the publish render (the 1440p master) would carry that a published video shouldn't, a line per kind naming the
 * scenes; empty when nothing applies. The editor lists them in one confirm before the master starts.
 */
export const publishChecks = (lesson: LessonDoc, script: ScriptDoc): string[] => {
  const secs = new Map(scenesOf(script).map((s) => [s.id, s]));
  const scripted = lesson.order.filter((id) => lesson.scenes[id] && secs.has(id));
  const played = new Set(flowOf(lesson).map((c) => c.ref));
  const shown = scripted.filter((id) => played.has(id));
  const voiced = new Map(shown.map((id) => [id, voicedOf(lesson.scenes[id], sceneVO(secs.get(id)!))]));
  const take = (id: string) => voiced.get(id) === 'take';
  const kinds: [string, string[]][] = [
    ['Left out of the video', scripted.filter((id) => !played.has(id))],
    ['Nothing staged', shown.filter((id) => !lesson.scenes[id].elements.length)],
    ['No take', shown.filter((id) => voiced.get(id) === 'none')],
    ['A take recorded for other words than the scene has now', shown.filter((id) => voiced.get(id) === 'stale')],
    ["An alignment not used (cues timed by the take's length; Voiceover says why)", shown.filter((id) => take(id) && lesson.scenes[id].audio?.words)],
    ["A take not aligned (cues timed by its length)", shown.filter((id) => take(id) && !lesson.scenes[id].audio?.words)],
  ];
  return [
    // A project that names an outro for its videos means every one to carry it.
    ...(projectConfig().outro && !lesson.video.outro ? [`The outro is off: this project's videos end on ${projectConfig().outro}.`] : []),
    ...kinds.filter(([, ids]) => ids.length).map(([what, ids]) => `${what}: ${ids.map((id) => secs.get(id)!.heading).join(', ')}.`),
  ];
};

const lessonStatus = (meta: LessonMeta, lib: Library): Pick<LessonStatus, 'scenes' | 'video' | 'error'> => {
  try {
    const script = parseScript(readFileSync(fromRepo(meta.script), 'utf8'));
    const lesson = existsSync(sidecarPath(meta.id)) ? migrateLesson(readJson(sidecarPath(meta.id))) : null;
    const video = (comp: 'Video' | 'Video-master'): RenderState =>
      lesson ? renderState(edPrefix(meta.id) + comp, () => videoHash(lesson, script, comp, lib)) : 'none';
    const preview = video('Video');
    const final = video('Video-master');
    // A scene is judged by its picture in the master, the video that is published (the preview is for checking): current
    // while the hash the master recorded for it holds, whatever else changed since. Null where the master doesn't play it.
    const rec = final === 'stale' ? recorded(videoComp(meta.id, true)) : null;
    const played = new Set(lesson ? flowOf(lesson).map((c) => c.ref) : []);
    const inMaster = (id: string): RenderState | null => {
      if (!lesson || final === 'none') return null;
      if (final === 'current') return played.has(id) ? 'current' : null;
      const h = rec?.scenes.get(id);
      if (h) return h === sceneHash(lesson, script, id, lib) ? 'current' : 'stale';
      // A master from before scenes' hashes were recorded can't say which it shows as they are: out of date.
      return !rec?.scenes.size && played.has(id) ? 'stale' : null;
    };
    const vo = (sec: SceneSection | undefined) => new Set(sec ? cueIdsIn(sceneVO(sec)) : []);
    const scenes = scenesOf(script).map((sec, i, all): SceneStatus => {
      const sc = lesson?.scenes[sec.id];
      const placed = vo(sec);
      const waiting = sc ? [...waitsOn(sc, docsIn(lib)).keys()].filter((c) => !placed.has(c)) : [];
      const starting = waiting.filter((c) => startsAt(sc, c));
      // The rest as the shelf groups them (shelfSides), the next scene named as its flashes name it ("S3").
      const [next, then] = [vo(all[i + 1]), vo(all[i + 2])];
      const sided = waiting.filter((c) => !starting.includes(c));
      const name = all[i + 1] ? (/^S\d+/.exec(sNumber(all[i + 1].heading) ?? '')?.[0] ?? `“${all[i + 1].heading}”`) : '';
      const later = [
        { cues: sided.filter((c) => next.has(c)), scene: name },
        { cues: sided.filter((c) => !next.has(c) && then.has(c)), scene: name, twice: true as const },
      ].filter((g) => g.cues.length);
      return {
        id: sec.id,
        title: sec.heading,
        written: spoken(sceneVO(sec)),
        staged: !!sc?.elements.length,
        ...(waiting.length ? { waiting } : {}),
        ...(starting.length ? { starting } : {}),
        ...(later.length ? { later } : {}),
        voiced: voicedOf(sc, sceneVO(sec)),
        rendered: !lesson ? 'none' : (inMaster(sec.id) ?? renderState(sceneComp(meta.id, sec.id), () => sceneHash(lesson, script, sec.id, lib))),
      };
    });
    return { scenes, video: { preview, final } };
  } catch (e) {
    return { error: (e as Error).message };
  }
};

/**
 * Every video in the project, each with its status, grouped by the folder its script is in under the scripts folder:
 * a folder is a series, and the scripts at the top are on their own. `vault`: the Obsidian vault the project names, for
 * the links that open a script there.
 */
export const overview = (lib: Library): { vault: string | null; units: UnitStatus[]; left: LeftBehind[] } => {
  const metas = listLessons();
  const scripts = repoRel(SCRIPTS_DIR);
  const dirOf = (m: LessonMeta) => {
    const rel = scripts && m.script.startsWith(`${scripts}/`) ? m.script.slice(scripts.length + 1) : m.script;
    return rel.split('/').slice(0, -1).join('/');
  };
  const groups = new Map<string, LessonMeta[]>();
  for (const m of metas) groups.set(dirOf(m), [...(groups.get(dirOf(m)) ?? []), m]);
  const units: UnitStatus[] = [...groups]
    .sort(([a], [b]) => (a === '' ? -1 : b === '' ? 1 : a.localeCompare(b, undefined, { numeric: true })))
    .map(([dir, ms]) => ({
      id: dir || 'videos',
      name: dir || 'Videos',
      lessons: ms.sort((a, b) => lessonOrder(a.id, b.id)).map((m) => ({ id: m.id, title: m.title, script: m.script, dir, ...lessonStatus(m, lib) })),
    }));
  const v = projectConfig().obsidianVault;
  return { vault: v ? (typeof v === 'string' ? v : v.name) : null, units, left: leftBehind(metas) };
};

/** Staging no script claims, with the script it was made for and whether takes were left with it. */
export type LeftBehind = { id: string; script?: string; takes: boolean };

/**
 * Sidecars whose script was renamed to another id, or deleted: Home lists only scripts, so their staging and takes
 * would look gone. `vo-studio check` warns of the same.
 */
const leftBehind = (metas: LessonMeta[]): LeftBehind[] => {
  const ids = new Set(metas.map((m) => m.id));
  return listJson(LESSONS_DIR).flatMap((f) => {
    const id = basename(f, '.json');
    if (ids.has(id)) return [];
    let script: string | undefined;
    try {
      script = readJson<{ script?: string }>(f).script;
    } catch {
      // Unreadable: still left behind, the script it was for unknown.
    }
    return [{ id, ...(script ? { script } : {}), takes: existsSync(join(PUBLIC, 'vo', id)) }];
  });
};
