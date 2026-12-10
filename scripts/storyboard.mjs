#!/usr/bin/env node
/**
 * The storyboard for a video: one still per cue
 * (and a scene's opening), in the order the cues come, with the VO said while it is up and the visual
 * notes above that VO, on one HTML page. A cue's still is where its moves have
 * settled, the frame Stage parks on; --settle is how far into the scene its
 * opening still is, unless the first cue comes sooner. A word goes under the
 * last still to come before it is said, so a lag or a lead on a cue moves
 * words between it and the still before. A scene with no VO said before its
 * first cue, and that cue at --settle frames or sooner, has no opening still:
 * its notes go on that cue's. Two cues that settle on the same frame are one
 * still. No note is left off: each goes on the still its paragraph's first
 * word is said under.
 *
 *   vo-studio storyboard <video> [--settle 24] [--width 960]
 *
 * Writes out/storyboard/<video>.html, self-contained (stills embedded as JPEG,
 * shown in columns 480 wide; a click on one opens it full size),
 * so it can be opened, approved and passed around without the project. This is
 * the review page: what is on frame at each beat, and the words said while it
 * is up.
 *
 * Reads the video sidecar (content/videos/<video>.json) and its script,
 * found as the editor finds it, and renders the `Ed-<Video>-<scene>`
 * compositions. Those draw the sidecar as saved, so a sidecar out of step with
 * the script is refused: save in the editor, or `vo-studio sync <video>`, first.
 * So is a video with render errors (an asset or library doc that isn't there),
 * as the editor's renders refuse it. The lint's warnings (something still
 * playing as its scene ends, say) go at the top of the page, and each prints as
 * a `storyboard: warning:` line, which the editor's job lists.
 *
 * Stills are kept in out/.storyboard/<video>/ by what they draw (a scene's staging and the library docs it draws
 * through, the frame, the size and the code the bundle was built from), so the next run draws only the scenes that
 * changed. A file in public/ changed or removed draws them all again, as it renders every chunk again.
 * Runs under tsx, for the editor's server code.
 */
import { bundle } from '@remotion/bundler';
import { renderFrames, selectComposition } from '@remotion/renderer';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { scenesOf } from '../editor/shared/script-md.ts';
import { sceneComp, videoComp } from '../src/doc/comp-id.ts';
import { beatsOf, captions, esc, madeAt, shown, STILL_WIDTH, stillHtml, stillsCss, stillsJs, storyboardLesson, warningsHtml } from '../editor/server/storyboard.ts';
import { runDir } from './lib/run-dir.mjs';
import { bundleCodeHash, bundleOptions } from './lib/bundler.ts';
import { assetStamps, changedAssets, libraryOf, sha256 } from './lib/chunks.ts';
import { CONCURRENCY, GL, browserOptions, openChrome } from '../render-settings.ts';
import { ensureProjectDirs, loadProject } from '../editor/server/project.ts';
import { drawnScene } from '../editor/server/overview.ts';
import { OUT, PUBLIC } from '../editor/server/paths.ts';
import { unreadableContent } from '../editor/server/lessons.ts';

// The project's plugins, before any document is read.
await loadProject();
ensureProjectDirs();

// Flags are checked before anything is read or bundled: a bad one is a line saying which, and exit 2.
const usage = (why) => {
  console.error(`storyboard: ${why} (usage: vo-studio storyboard <video> [--settle 24] [--width ${STILL_WIDTH}])`);
  process.exit(2);
};
const opts = { settle: '24', width: String(STILL_WIDTH) };
const pos = [];
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (!a.startsWith('--')) {
    pos.push(a);
    continue;
  }
  const [name, inline] = a.slice(2).split(/=(.*)/s);
  if (!Object.hasOwn(opts, name)) usage(`unknown flag ${a}`);
  const v = inline ?? process.argv[++i];
  if (v === undefined || v.startsWith('--')) usage(`--${name} needs a value`);
  opts[name] = v;
}
if (pos.length !== 1) usage(pos.length ? `one video at a time, not ${pos.join(', ')}` : 'which video?');
const lessonId = pos[0];
/** A whole number from `min` (to `max`), or the run stops saying so. */
const whole = (name, what, min, max = Infinity) => {
  const n = Number(opts[name]);
  if (!/^\d+$/.test(opts[name]) || n < min || n > max) usage(`--${name} is ${what}, a whole number ${max < Infinity ? `from ${min} to ${max}` : `of ${min} or more`}, not "${opts[name]}"`);
  return n;
};
// Past the scene's end, the opening still is its last frame.
const settle = whole('settle', 'how many frames into a scene its opening still is', 0);
const width = whole('width', "each still's width in pixels", 64, 3840);
let loaded;
try {
  loaded = storyboardLesson(lessonId);
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
const { lesson, script, warnings } = loaded;
// The render lint's warnings, a line each: the editor's job lists them (in Jobs), and the page says them at the top.
for (const w of warnings) console.log(`storyboard: warning: ${w}`);

// Stills kept from earlier runs: all of them gone if a file they may have drawn changed since (the stamps are written
// once this run is done, so a file changed while it runs draws them again next time).
const kept = join(OUT, '.storyboard', lessonId);
mkdirSync(kept, { recursive: true });
const stampsFile = join(kept, 'assets.json');
const stamps = assetStamps(PUBLIC);
const still = /^[0-9a-f]{64}\.jpg$/;
const changed = changedAssets(existsSync(stampsFile) ? JSON.parse(readFileSync(stampsFile, 'utf8')) : {}, stamps);
if (changed.length) {
  console.log(`public/${changed[0]}${changed.length > 1 ? ` and ${changed.length - 1} more` : ''} changed since the last storyboard, so every still is drawn again.`);
  for (const f of readdirSync(kept)) if (still.test(f)) rmSync(join(kept, f), { force: true });
}
const used = new Set();
let reused = 0;

const unreadable = unreadableContent();
if (unreadable.length) {
  for (const u of unreadable) console.error(u);
  process.exit(1);
}
console.log('bundling…');
// The bundle, in this run's directory in tmp: gone however the run ends (lib/run-dir.mjs).
const run = runDir('storyboard');
const sections = [];
let done = 0;
let browser = null;
const secs = scenesOf(script);
try {
  const serveUrl = await bundle({ ...bundleOptions(), outDir: join(run.dir, 'bundle') });
  const code = bundleCodeHash(join(run.dir, 'bundle'));
  browser = await openChrome();
  // The video's composition, and each scene's made from it as src/doc/compositions.tsx makes them (one for each scene
  // of its order, its props the scene, the library and the stage). Asked for one by one, each scene's loaded the bundle
  // in a page of its own: 30 ms a scene. getCompositions would hand back every composition in the project, each with its
  // props (the library again in each), over a second on a big project.
  let video;
  try {
    video = await selectComposition({ serveUrl, id: videoComp(lesson.id), inputProps: {}, puppeteerInstance: browser });
  } catch (e) {
    if (!/Could not find composition with ID /.test(e.message)) throw e;
  }
  // The library as the bundle draws it: a scene's instances settle on their docs' own beats too.
  const library = video?.props.library;
  const comps = new Map();
  for (const sec of secs) {
    const scene = video?.props.lesson.order.includes(sec.id) ? video.props.lesson.scenes[sec.id] : undefined;
    if (!scene) continue;
    const props = { scene, library, stage: { w: video.width, h: video.height } };
    comps.set(sec.id, { ...video, id: sceneComp(lesson.id, sec.id), durationInFrames: Math.max(1, scene.timing.end), props, defaultProps: props });
  }
  const total = secs.reduce((n, s) => n + beatsOf(s, lesson.scenes[s.id], settle, library).length, 0);
  let said = 0;
  const got = (p, buffer, frame) => {
    p.stills.set(frame, buffer);
    const beat = p.beats.find((b) => b.frame === frame);
    console.log(`  ${++said}/${total} ${p.sec.id} ${beat?.cue ?? 'scene start'}`);
  };
  // Each scene's beats, and its stills kept from earlier runs.
  const plans = secs.flatMap((sec) => {
    const comp = comps.get(sec.id);
    if (!comp) {
      console.error(`  ${sec.id}: no composition (save the video in the editor), skipped`);
      return [];
    }
    const p = { sec, comp, beats: beatsOf(sec, lesson.scenes[sec.id], settle, library), stills: new Map() };
    // Each still by what it draws: the scene as the bundle has it, whatever is saved meanwhile.
    const drawn = comp.props.scene;
    const draws = { scene: drawnScene(drawn), lib: libraryOf(drawn, library) };
    p.fileOf = (frame) => join(kept, `${sha256(JSON.stringify({ ...draws, frame, fps: comp.fps, size: [comp.width, comp.height, width], jpeg: 82, code, ...(GL ? { gl: GL } : {}) }))}.jpg`);
    p.frames = [...new Set(p.beats.map((b) => b.frame))].sort((a, b) => a - b);
    for (const f of p.frames) {
      used.add(p.fileOf(f));
      try {
        got(p, readFileSync(p.fileOf(f)), f);
        reused++;
      } catch {
        // Not kept (or removed by another run meanwhile): drawn below.
      }
    }
    return [p];
  });
  // The rest, each scene's in one go, drawn in several tabs at once: one page load a tab, not a server and a page a
  // still. Two scenes at once, so one's pages load while the other's draw.
  const todo = plans.filter((p) => p.frames.some((f) => !p.stills.has(f)));
  let drawing = 0;
  const draw = async () => {
    for (let p; (p = todo[drawing++]); )
      await renderFrames({
        ...browserOptions(),
        composition: p.comp,
        serveUrl,
        inputProps: {},
        frames: p.frames.filter((f) => !p.stills.has(f)),
        imageFormat: 'jpeg',
        jpegQuality: 82,
        scale: width / p.comp.width,
        concurrency: CONCURRENCY,
        puppeteerInstance: browser,
        muted: true,
        outputDir: null,
        onStart: () => {},
        onFrameUpdate: () => {},
        onFrameBuffer: (buffer, frame) => {
          const file = p.fileOf(frame);
          // Whole or not there: written to a part first, which another run's prune leaves alone while it is new.
          const part = join(kept, `.${basename(file, '.jpg')}.${process.pid}.part`);
          writeFileSync(part, buffer);
          renameSync(part, file);
          got(p, buffer, frame);
        },
      });
  };
  await Promise.all(Array.from({ length: Math.min(2, todo.length) }, draw));
  for (const { sec, comp, beats, stills } of plans) {
    const scene = lesson.scenes[sec.id];
    const caps = captions(beats, lesson.fps);
    const tiles = beats.map((beat, i) => {
      const name = `${shown(sec.heading)}, ${beat.cue ? [...beat.also, beat.cue].map((c) => `@${c}`).join(', ') : 'scene start'}`;
      return stillHtml(`still-${done + i + 1}`, stills.get(beat.frame).toString('base64'), width, Math.round((width * comp.height) / comp.width), caps[i], name);
    });
    done += beats.length;
    sections.push(`
      <section>
        <h2>${esc(shown(sec.heading))} <span class="dim">${(scene.timing.end / lesson.fps).toFixed(1)}s · ${scene.timing.source === 'aligned' ? 'aligned to the recording' : scene.audio ? 'recording length' : 'word clock'}</span></h2>
        <div class="grid">${tiles.join('')}</div>
      </section>`);
  }
} finally {
  if (browser) await browser.close({ silent: true }).catch(() => {});
  run.remove();
}
// Stills this run didn't use are an earlier version of the video: gone, so the folder stays one storyboard's size. So is
// a part a run stopped part way left.
for (const f of readdirSync(kept)) {
  const p = join(kept, f);
  const stale = f.endsWith('.part') && Date.now() - (statSync(p, { throwIfNoEntry: false })?.mtimeMs ?? Date.now()) > 600_000;
  if ((still.test(f) && !used.has(p)) || stale) rmSync(p, { force: true });
}
writeFileSync(stampsFile, JSON.stringify(stamps));

const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${esc(lesson.id)} storyboard</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  body { margin: 0; padding: 24px; background: #0f1218; color: #e8e4d8; font: 14px/1.5 Inter, system-ui, sans-serif; }
  h1 { margin: 0 0 4px; font-size: 22px; }
  h2 { font-size: 17px; margin: 34px 0 12px; border-bottom: 1px solid #2a3342; padding-bottom: 6px; }
  .dim { color: #9aa3b5; font-weight: 400; font-size: 13px; }
  figure { margin: 0; background: #161b24; border: 1px solid #2a3342; border-radius: 8px; overflow: hidden; }${stillsCss(width)}
  figcaption { padding: 8px 10px 10px; }
  .cue { color: #b48cff; font-weight: 700; font-size: 12px; }
  .note { color: #d7cba8; border-left: 3px solid #e0a83c; padding-left: 8px; margin: 6px 0; font-size: 13px; }
  .note strong { color: #f0e6c8; }
  .note code { font: 12px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace; background: #232a36; border-radius: 3px; padding: 0 3px; }
  .vo { font-size: 14px; }
  .warn { margin: 14px 0 0; padding: 8px 12px; background: #2a2416; border: 1px solid #e0a83c; border-radius: 8px; color: #f0e6c8; font-size: 13px; }
  .warn ul { margin: 4px 0 0; padding-left: 20px; }
</style></head><body>
<h1>${esc(lesson.id)} ${esc(lesson.title)}: storyboard</h1>
<div class="dim">One still per moment (each cue, and a scene's opening), where its moves have settled, with the VO said while it is up. Generated ${madeAt(new Date())} from ${esc(lesson.script)}.</div>
${warningsHtml(warnings)}
${sections.join('\n')}
<script>${stillsJs}</script>
</body></html>
`;
const outDir = join(OUT, 'storyboard');
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, `${lessonId}.html`), html);
console.log(`storyboard: out/storyboard/${lessonId}.html (${done} stills${reused ? `, ${reused} kept from earlier runs` : ''}${warnings.length ? `, ${warnings.length} warning${warnings.length === 1 ? '' : 's'} at the top` : ''})`);
