/**
 * `vo-studio render <video> [--master] [--scene <id>] [--out file.mp4] [--fresh]`
 *
 * A video's stitched cut renders in cached chunks (render-video.ts): only what changed since the last render is drawn
 * again. `--master` is the publish render, at 4/3 the frame size. `--scene` renders one scene's composition straight.
 */
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { sceneComp, videoComp } from '../src/doc/comp-id';
import { OUT, PKG, PROJECT } from '../editor/server/paths';
import { listLessons, loadLesson, noSidecar, sidecarPath } from '../editor/server/lessons';
import { loadProject } from '../editor/server/project';
import { lint } from '../editor/server/lint';
import { publishChecks } from '../editor/server/overview';
import { lessonInStep } from '../editor/server/storyboard';

const args = process.argv.slice(2);
const take = (name: string) => {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const v = args[i + 1];
  // `--scene` with nothing after it rendered the whole video.
  if (!v || v.startsWith('-')) {
    console.error(`vo-studio render: ${name} needs a value`);
    process.exit(2);
  }
  args.splice(i, 2);
  return v;
};
const has = (name: string) => {
  const i = args.indexOf(name);
  if (i < 0) return false;
  args.splice(i, 1);
  return true;
};
const master = has('--master');
const fresh = has('--fresh');
const scene = take('--scene');
const out = take('--out');
const [id, ...extra] = args;
const unknown = args.filter((a) => a.startsWith('-'));
if (!id || extra.length || unknown.length) {
  if (unknown.length) console.error(`vo-studio render: unknown flag ${unknown.join(', ')}`);
  console.error('usage: vo-studio render <video> [--master] [--scene <id>] [--out file.mp4] [--fresh]');
  process.exit(2);
}
await loadProject();
if (!listLessons().some((l) => l.id === id)) {
  console.error(`No video ${id}. Videos: ${listLessons().map((l) => l.id).join(', ') || 'none yet'}.`);
  process.exit(1);
}
// A scene's composition is made from the staging, as the video's is: without it, Remotion listed every composition.
if (!existsSync(sidecarPath(id))) {
  console.error(noSidecar(id));
  process.exit(1);
}
if (scene) {
  const scenes = Object.keys(loadLesson(id).lesson.scenes);
  if (!scenes.includes(scene)) {
    console.error(`No scene ${scene} in ${id}. Scenes: ${scenes.join(', ') || 'none yet'}.`);
    process.exit(1);
  }
}
// What check says of what it draws, and for the master what the editor asks about first ("Render anyway?"): a command
// line says them and renders. A video that can't render yet is the render's to refuse, and say why.
try {
  const { loaded, off } = lessonInStep(id);
  const { lesson } = loaded;
  const drawn = scene ? [scene] : lesson.order;
  const timing = drawn.flatMap((s) => (lesson.scenes[s]?.timing.problems ?? []).map((p) => `${id}/${s}: ${p}`));
  if (!off.length) for (const w of [...(master && !scene ? publishChecks(lesson, loaded.script) : timing), ...lint(lesson, scene ? [scene] : undefined).warnings]) console.warn(`warning: ${w}`);
} catch {
  // Refused below, by the render.
}
// Where the command was run: a relative --out is from there, not from this package's folder.
const from = process.env.VO_STUDIO_CWD ?? process.cwd();
const comp = scene ? sceneComp(id, scene) : videoComp(id, master);
const file = out ? resolve(from, out) : join(OUT, `${comp}.mp4`);
// The render, in this process, as the editor starts it in its own: the project is loaded once, and a signal that
// stops this command stops the render.
process.env.VO_STUDIO_PKG = PKG;
process.env.VO_STUDIO_PROJECT = PROJECT;
process.argv = [...process.argv.slice(0, 2), comp, file, ...(fresh ? ['--fresh'] : [])];
process.chdir(PKG);
await import('./render-video');
