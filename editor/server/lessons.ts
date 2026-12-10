import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { readTranscript, type TranscriptWord } from '../../src/doc/align';
import { migrateLesson, migrateLibraryDoc } from '../../src/doc/migrate';
import type { LessonDoc, LibraryDoc } from '../../src/doc/types';
import { lessonFromFileName, lessonOrder, parseScript, type ScriptDoc } from '../shared/script-md';
import { newLesson, syncLesson as syncPure } from '../shared/sync';
import { CONTENT, LESSONS_DIR, PROJECT, PUBLIC, SCRIPTS_DIR, findScripts, fromRepo, listJson, readJson, repoRel } from './paths';

export interface LessonMeta {
  id: string;
  title: string;
  /** The script's path, from the repository (or the project, when it is in none). */
  script: string;
  /** The folder the script is in under the scripts folder: '' at its top. */
  dir: string;
  staged: boolean;
}

export const sha = (s: string) => createHash('sha1').update(s).digest('hex');

/** Every video that has a script, in order of id (`lessonOrder`). */
export const listLessons = (): LessonMeta[] =>
  findScripts()
    .map((file) => {
      const named = lessonFromFileName(basename(file));
      const { id } = named;
      // A file named for its title alone may spell it better in its first heading (`# How Bond Yields Work`).
      const title = /\d/.test(id) && named.title !== basename(file, '.md') ? named.title : (headingOf(file) ?? named.title);
      return { id, title, script: repoRel(file), dir: relative(SCRIPTS_DIR, dirname(file)), staged: existsSync(join(LESSONS_DIR, `${id}.json`)) };
    })
    .sort((a, b) => lessonOrder(a.id, b.id));

/** A script's first `# ` heading, if it opens with one (before any scene). */
const headingOf = (file: string): string | undefined => {
  try {
    const head = readFileSync(file, 'utf8').replace(/^\uFEFF/, '').slice(0, 2000);
    return /^#\s+(.+?)\s*$/m.exec(head.split(/^##\s/m)[0])?.[1];
  } catch {
    return undefined;
  }
};

export const sidecarPath = (id: string) => join(LESSONS_DIR, `${id}.json`);

/**
 * Every JSON file under content/ a render's bundle takes in that doesn't parse, a line each, as `check` names them.
 * The bundle reads them all, so one failed it in twenty lines of webpack's: a render, storyboard or specimens run says
 * these first.
 */
export const unreadableContent = (): string[] =>
  ['videos', 'library/components', 'library/layouts', 'library/templates'].flatMap((d) =>
    listJson(join(CONTENT, d)).flatMap((f) => {
      try {
        JSON.parse(readFileSync(f, 'utf8'));
        return [];
      } catch (e) {
        return [`${relative(PROJECT, f)}: not valid JSON (${(e as Error).message}). Fix it, or move it out of content/, to render.`];
      }
    }),
  );

/**
 * Why video `id` has no sidecar, for the command line: it has a script but no staging yet, and what makes it; or no
 * script is that video, and the ones there are.
 */
export const noSidecar = (id: string): string => {
  const all = listLessons();
  if (all.some((l) => l.id === id)) return `${id} has no staging yet (content/videos/${id}.json): open it in the editor once, or run \`vo-studio sync ${id}\`.`;
  const ids = [...new Set(all.map((l) => l.id))].sort();
  return `No video ${id}: no script in ${relative(PROJECT, SCRIPTS_DIR)} has that id. ${ids.length ? `Videos: ${ids.join(', ')}.` : 'It has no scripts.'}`;
};

/** A scene's aligner output (`public/<words>`), parsed; or why it can't be read. Undefined if there's none. */
export const loadTranscript = (publicRel: string | undefined): TranscriptWord[] | string | undefined => {
  if (!publicRel) return undefined;
  const file = join(PUBLIC, publicRel);
  const why = `the take's word timings (public/${publicRel}) are`;
  if (!existsSync(file)) return `${why} missing: timed by the take's length instead. Align the take again.`;
  try {
    return readTranscript(JSON.parse(readFileSync(file, 'utf8')));
  } catch {
    return `${why} unreadable: timed by the take's length instead. Align the take again.`;
  }
};

/** The components and layouts, migrated as the editor and renders read them. One that can't be read is skipped, as they skip it. */
export const loadLibDocs = (): { docs: Record<string, LibraryDoc>; broken: string[] } => {
  const docs: Record<string, LibraryDoc> = {};
  const broken: string[] = [];
  for (const k of ['components', 'layouts'])
    for (const f of listJson(join(CONTENT, 'library', k)))
      try {
        const d = migrateLibraryDoc<LibraryDoc>(readJson(f));
        docs[d.id] = d;
      } catch (e) {
        broken.push(`library/${k}/${basename(f)}: ${(e as Error).message}; the editor and renders leave it out`);
      }
  return { docs, broken };
};

/** The pure sync with the scenes' aligned words and the library, read only if a cue the VO lost needs it. */
export const syncLesson = (lesson: LessonDoc, script: ScriptDoc) => {
  let docs: Record<string, LibraryDoc> | undefined;
  return syncPure(
    lesson,
    script,
    (id) => loadTranscript(lesson.scenes[id]?.audio?.words),
    (ref) => (docs ??= loadLibDocs().docs)[ref],
  );
};

/**
 * The page that asks for an alignment is the one that puts it on the scene. Closed or reloaded before the aligner
 * finished, it never did: the files have the alignment, the sidecar has the take in use without `words`, and the scene
 * stayed timed by the take's length, its take marked "alignment not used". Words beside the audio in use are that
 * audio's (putting a take in use copies its words there or removes them; an alignment writes them only while its take
 * is in use), so a readable file there is taken up as the page would have.
 */
const adoptAlignments = (lesson: LessonDoc) => {
  for (const sc of Object.values(lesson.scenes)) {
    const a = sc.audio;
    if (!a?.src.endsWith('.m4a') || a.words) continue;
    const words = a.src.replace(/\.m4a$/, '.words.json');
    if (Array.isArray(loadTranscript(words))) a.words = words;
  }
};

export interface LoadedLesson {
  lesson: LessonDoc;
  script: ScriptDoc;
  scriptHash: string;
  scriptPath: string;
  orphans: string[];
}

/** A sidecar as every reader takes it, migrated; one that isn't JSON says which file it is. */
export const readSidecar = (file: string): LessonDoc => {
  let raw: unknown;
  try {
    raw = readJson(file);
  } catch (e) {
    throw new Error(`${relative(PROJECT, file)}: not valid JSON (${(e as Error).message})`);
  }
  return migrateLesson(raw);
};

export const loadLesson = (id: string): LoadedLesson => {
  const metas = listLessons().filter((l) => l.id === id);
  const side = sidecarPath(id);
  let lesson: LessonDoc;
  if (existsSync(side)) lesson = readSidecar(side);
  else if (metas.length) lesson = newLesson(metas[0]);
  else throw new Error(`no video ${id}`);
  // Two scripts with this id (a draft copy beside it): the one the sidecar names, not whichever sorts first.
  const meta = metas.find((m) => m.script === lesson.script) ?? metas[0];
  // The script is wherever the scripts folder has it now (renamed or moved outside the editor), not where the sidecar last saw it;
  // and the title is its file's (or its first heading's, for a file named for its title alone).
  if (meta && (lesson.script !== meta.script || lesson.title !== meta.title)) {
    lesson.script = meta.script;
    lesson.title = meta.title;
  }
  const scriptPath = fromRepo(lesson.script);
  if (!existsSync(scriptPath)) throw new Error(`script not found: ${lesson.script}`);
  const md = readFileSync(scriptPath, 'utf8');
  // Left mid-merge: both sides would be staged as VO, read twice in the render. A `=======` alone can be a heading's
  // underline; `<<<<<<<` then `>>>>>>>` can only be git's.
  const lines = md.split(/\r?\n/);
  const conflict = lines.findIndex((l) => /^<{7}(?: |$)/.test(l));
  if (conflict >= 0 && lines.slice(conflict).some((l) => /^>{7}(?: |$)/.test(l)))
    throw new Error(`${lesson.script} has an unresolved merge conflict from line ${conflict + 1}: keep the lines you want, and delete the <<<<<<<, ======= and >>>>>>> lines`);
  const script = parseScript(md);
  adoptAlignments(lesson);
  const { orphans } = syncLesson(lesson, script);
  return { lesson, script, scriptHash: sha(md), scriptPath, orphans };
};
