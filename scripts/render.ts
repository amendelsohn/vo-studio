/**
 * `vo-studio render <video> [--master] [--scene <id>] [--out file.mp4] [--fresh]`
 *
 * A video's stitched cut renders in cached chunks (render-video.ts): only what changed since the last render is drawn
 * again. `--master` is the publish render, at 4/3 the frame size. `--scene` renders one scene's composition straight.
 */
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { sceneComp, videoComp } from '../src/doc/comp-id';
import { NODE_TS, OUT, PKG, PROJECT, REMOTION } from '../editor/server/paths';
import { listLessons, loadLesson } from '../editor/server/lessons';
import { loadProject } from '../editor/server/project';

const args = process.argv.slice(2);
const take = (name: string) => {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const v = args[i + 1];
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
if (!id || extra.length) {
  console.error('usage: vo-studio render <video> [--master] [--scene <id>] [--out file.mp4] [--fresh]');
  process.exit(2);
}
await loadProject();
if (!listLessons().some((l) => l.id === id)) {
  console.error(`No video ${id}. Videos: ${listLessons().map((l) => l.id).join(', ') || 'none yet'}.`);
  process.exit(1);
}
if (scene) {
  const scenes = Object.keys(loadLesson(id).lesson.scenes);
  if (!scenes.includes(scene)) {
    console.error(`No scene ${scene} in ${id}. Scenes: ${scenes.join(', ') || 'none yet'}.`);
    process.exit(1);
  }
}
// Where the command was run: a relative --out is from there, not from this package's folder.
const from = process.env.VO_STUDIO_CWD ?? process.cwd();
const env = { ...process.env, VO_STUDIO_PKG: PKG, VO_STUDIO_PROJECT: PROJECT };
const comp = scene ? sceneComp(id, scene) : videoComp(id, master);
const file = out ? resolve(from, out) : join(OUT, `${comp}.mp4`);
const r = scene
  ? spawnSync(process.execPath, [REMOTION, 'render', join(PKG, 'src/index.ts'), comp, file, '--config', join(PKG, 'remotion.config.ts')], { cwd: PKG, stdio: 'inherit', env })
  : spawnSync(process.execPath, [...NODE_TS, join(PKG, 'scripts/render-video.ts'), comp, file, ...(fresh ? ['--fresh'] : [])], { cwd: PKG, stdio: 'inherit', env });
process.exit(r.status ?? 1);
