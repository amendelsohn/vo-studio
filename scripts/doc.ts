/**
 * The project's videos from the command line.
 *
 *   vo-studio check [video]    exit 1 if a staging is out of step with its script
 *   vo-studio sync [video]     bring sidecars in step and write them (a video named
 *                            with a script and no sidecar yet gets one)
 *   vo-studio list             videos, scenes, cue counts, lengths
 *
 * Every mode exits 1 when it printed an error (a sidecar that can't be read,
 * two scripts claiming one video), so an agent that runs it after editing a
 * script can go by the exit code. Warnings don't change it.
 *
 * A sidecar (content/videos/<video>.json) holds the cue frames the renders
 * use, derived from the script's VO, the recordings and their alignments. The
 * editor re-derives them on every save; a script changed somewhere else (an
 * agent's revision, an edit in another editor) leaves them stale until the editor
 * opens it or `vo-studio sync` runs.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { listLessons, loadLesson, noSidecar, sidecarPath } from '../editor/server/lessons';
import { CONTENT, GIT_ROOT, LESSONS_DIR, PROJECT, REPO, listJson, repoRel, writeAtomic, writeJson } from '../editor/server/paths';
import { loadProject } from '../editor/server/project';
import { whyOutOfStep } from '../editor/server/storyboard';
import { badMarkers, pairedApart, serializeScript } from '../editor/shared/script-md';
import { migrateLesson } from '../src/doc/migrate';

import { lint, lintLibrary, lintVideos } from '../editor/server/lint';

const argv = process.argv.slice(2);
const tracked = argv.includes('--tracked');
const [mode = 'check', only] = argv.filter((a) => a !== '--tracked');
if (!['check', 'sync', 'list'].includes(mode)) {
  console.error('usage: vo-studio check|sync|list [video]');
  process.exit(2);
}
// --tracked (for a check that runs in CI): only sidecars in git, so a scratch video on one machine can't fail a check.
// The project's plugins, before any document is read: reading one runs their migrations, checking one asks their elements.
await loadProject();
if (tracked && !GIT_ROOT) {
  console.error(`vo-studio ${mode}: --tracked checks the videos whose staging is in git, and this project is not in a git repository.`);
  process.exit(1);
}
const inGit = new Set(
  (spawnSync('git', ['ls-files', '--', repoRel(LESSONS_DIR)], { cwd: REPO, encoding: 'utf8' }).stdout ?? '')
    .split('\n')
    .filter(Boolean)
    .map((f) => f.replace(/^.*\//, '').replace(/\.json$/, '')),
);
const all = listLessons();
// Two scripts with one video id (a draft copy kept beside it): the editor and the sync would pick one by name.
const codes = new Map<string, string[]>();
for (const l of all) codes.set(l.id, [...(codes.get(l.id) ?? []), l.script]);
const twice = [...codes].filter(([id, files]) => files.length > 1 && (!only || id === only));
const staged = all.filter((l, i) => l.staged && all.findIndex((x) => x.id === l.id) === i && (!only || l.id === only) && (!tracked || inGit.has(l.id)));

// Every JSON under content/ the bundle reads must parse: one broken file breaks the whole Remotion bundle. check also
// reads the VO effects settings, which every recording and Apply read.
const broken = new Set<string>();
const sound = join(CONTENT, 'vo-chain.json');
for (const f of [...['videos', 'library/components', 'library/layouts', 'library/templates'].flatMap((d) => listJson(join(CONTENT, d))), ...(mode === 'check' && existsSync(sound) ? [sound] : [])])
  try {
    JSON.parse(readFileSync(f, 'utf8'));
  } catch (e) {
    broken.add(f);
    console.error(`  error   ${relative(PROJECT, f)}: not valid JSON (${(e as Error).message})`);
  }
if (only && !staged.length) {
  const named = all.find((l) => l.id === only);
  if (named?.staged) {
    console.error(`${only}: content/videos/${only}.json is not in git, and --tracked reads only those.`);
    process.exit(2);
  }
  // A script with no staging yet: a sync named to it makes the sidecar, as opening it in the editor would.
  if (named && mode === 'sync') staged.push(named);
  else {
    console.error(noSidecar(only));
    // A video with no staging yet is the project's state, not a mistake on the command line.
    process.exit(named ? 1 : 2);
  }
}
let stale = 0;
let markedScripts = 0;
let errorCount = 0;
// In every mode: a list or a sync read one of the two, and which one can change under it.
for (const [id, files] of twice) console.error(`  error   ${id}: ${files.length} scripts claim it (${files.join(', ')}). Rename or move all but one.`);
errorCount += twice.length;
if (mode !== 'list') {
  // A sidecar no script names (its script renamed to another id, or deleted): Remotion still builds its scenes.
  if (!only)
    for (const f of listJson(LESSONS_DIR)) {
      const id = f.replace(/^.*\//, '').replace(/\.json$/, '');
      if (!codes.has(id) && (!tracked || inGit.has(id))) console.warn(`  warning content/videos/${id}.json: no script is video ${id} (renamed to another id, or deleted?)`);
    }
}
// A script written outside the editor has no staging until it is opened or synced, and can't render until then.
const unstaged = mode === 'check' && !only && !tracked ? [...new Set(all.filter((l) => !l.staged).map((l) => l.id))] : [];
for (const id of unstaged) console.warn(`  warning ${id}: no staging yet, so it can't render: open it in the editor once, or run \`vo-studio sync ${id}\``);
for (const meta of staged) {
  const file = sidecarPath(meta.id);
  // Reported above, and counted.
  if (broken.has(file)) continue;
  const before = existsSync(file) ? readFileSync(file, 'utf8') : '';
  let loaded: ReturnType<typeof loadLesson>;
  try {
    loaded = loadLesson(meta.id);
  } catch (e) {
    // One video that can't be read (a broken sidecar, a newer version) doesn't stop the rest being checked.
    console.error(`  error   ${meta.id}: ${(e as Error).message}`);
    errorCount++;
    continue;
  }
  const { lesson, orphans } = loaded;
  const after = JSON.stringify(lesson, null, 2) + '\n';
  if (mode === 'list') {
    // The title of the script it read: the one the sidecar names, when two claim the video.
    console.log(`${meta.id} ${lesson.title}`);
    for (const id of lesson.order) {
      const sc = lesson.scenes[id];
      const cues = Object.keys(sc.timing.frames).length;
      const els = sc.elements.length;
      console.log(`  ${id.padEnd(32)} ${String(cues).padStart(3)} ${cues === 1 ? 'cue ' : 'cues'}  ${(sc.timing.end / lesson.fps).toFixed(1).padStart(6)}s  ${sc.timing.source}  ${els} element${els === 1 ? '' : 's'}`);
    }
    if (orphans.length) console.log(`  (staging kept for scenes no longer in the script: ${orphans.join(', ')})`);
    continue;
  }
  // A marker the parser passes over says nothing of itself: the heading or the cue just doesn't take.
  for (const w of badMarkers(loaded.script)) console.warn(`  warning ${meta.id} ${w}`);
  // Nor does a paragraph Obsidian would pair otherwise (for scripts that are read there): the clock times words Obsidian hides, or the other way round.
  for (const w of pairedApart(readFileSync(loaded.scriptPath, 'utf8'))) console.warn(`  warning ${meta.id} ${w}`);
  // Staging for a scene whose heading went (deleted, or retitled without its marker): no render plays it, and only the
  // editor's Script tab lists it. One with nothing staged is only cue settings.
  for (const id of orphans) {
    const sc = lesson.scenes[id];
    const n = (k: number, w: string) => (k ? `${k} ${w}${k === 1 ? '' : 's'}` : '');
    const what = [n(sc.elements.length, 'element'), n(sc.camera?.length ?? 0, 'camera shot')].filter(Boolean).join(' and ');
    if (what)
      console.warn(
        `  warning ${meta.id}/${id}: staging kept for a scene no longer in the script ("${sc.title}": ${what}). If its heading lost its %%scene:${id}%% marker, put the marker back; else open ${meta.id}'s Script tab in the editor and use "Move its staging into…" there, or Discard it.`,
      );
  }
  if (mode === 'check') {
    const { errors, warnings } = lint(lesson);
    for (const id of lesson.order) for (const p of lesson.scenes[id]?.timing.problems ?? []) warnings.push(`${meta.id}/${id}: ${p}`);
    for (const w of warnings) console.warn(`  warning ${w}`);
    for (const e of errors) console.error(`  error   ${e}`);
    errorCount += errors.length;
  }
  // The ids it gave headings with no marker, written into them as the editor writes them on its first save: a heading
  // retitled in a text editor afterwards keeps its scene's staging and takes. Only heading lines change.
  if (mode === 'sync') {
    const md = readFileSync(loaded.scriptPath, 'utf8');
    const marked = serializeScript(loaded.script);
    if (marked !== md) {
      writeAtomic(loaded.scriptPath, marked);
      markedScripts++;
      console.log(`${meta.id}: scene markers written into ${lesson.script}'s headings`);
    }
  }
  if (before === after) continue;
  stale++;
  if (mode === 'sync') {
    writeJson(file, lesson);
    console.log(`synced ${meta.id}${before ? '' : ` (made content/videos/${meta.id}.json)`}`);
  } else
    console.error(
      [
        `${meta.id}: its staging is out of step with ${lesson.script}:`,
        ...whyOutOfStep(migrateLesson(JSON.parse(before)), lesson).map((l) => `  ${l}`),
        `Run \`vo-studio sync ${meta.id}\` or open it in the editor.`,
      ].join('\n'),
    );
}
if (mode === 'check') {
  const lib = lintLibrary();
  for (const w of lib.warnings) console.warn(`  warning ${w}`);
  for (const e of lib.errors) console.error(`  error   ${e}`);
  errorCount += lib.errors.length;
  const videos = lintVideos();
  for (const e of videos) console.error(`  error   ${e}`);
  errorCount += videos.length;
  if (stale || errorCount || broken.size) process.exit(1);
  console.log(`vo-studio check: ${staged.length} ${staged.length === 1 ? 'video' : 'videos'} in step, no render errors${unstaged.length ? `; not staged yet: ${unstaged.join(', ')}` : ''}`);
}
if (errorCount || broken.size) process.exit(1);
// A sync that had nothing to write says so: silence read as nothing having run.
if (mode === 'sync' && !stale && !markedScripts && staged.length) console.log(`vo-studio sync: ${staged.length === 1 ? `${staged[0].id} was` : `all ${staged.length} videos were`} in step already`);
