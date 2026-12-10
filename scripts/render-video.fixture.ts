// What the tests of the chunked render (scripts/render-video*.test.ts) share: a scratch project, and a fake Remotion
// that makes each chunk with ffmpeg, a tiny h264 MPEG-TS stream and a WAV of silence, so the join, its frame count and
// its sound are real. Importing it sets the project up for the test file (before, beforeEach, after): each file runs
// in a process of its own, so the files run at once. Needs ffmpeg, and no browser. Tests only.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { after, before, beforeEach } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { LessonDoc } from '../src/doc/types';
import { scratchDir } from '../editor/server/test-scratch';

export const PKG = join(dirname(fileURLToPath(import.meta.url)), '..');
export const SCRATCH = scratchDir('render-video');
// The project is one folder of the scratch, the fake Remotion and its notes beside it: nothing of the test is in the project.
export const ROOT = join(SCRATCH.dir, "the team's project");
export const OUT = join(ROOT, 'out');
export const REL = 'scripts/T1 Test Video.md';
const SIDECAR = join(ROOT, 'content/videos/T1.json');
export const COMP = 'Ed-T1-Video';
export const MP4 = join(OUT, `${COMP}.mp4`);
export const CHUNKS = join(OUT, '.chunks', COMP);
export const FAKE = join(SCRATCH.dir, 'fake');
/** What the fake did, a JSON line a call: each browser it opened and each chunk it was asked for. */
export const CALLS = join(SCRATCH.dir, 'fake.calls');
const HUNG = join(SCRATCH.dir, 'fake.hung');
/** A file in public/ that no scene draws: a render can't tell, so a change to it renders every chunk again. */
export const ASSET = 'images/logo.png';

// Opening is long enough to split; its words at 150 a minute run past two PIECEs.
export const SCRIPT = `# T1 Test Video

## S1 · Opening %%scene:opening%%

${'Every step you take is about three. '.repeat(70).trim()}

## S2 · Close %%scene:close%%

Climb the first, then rest on the second.
`;

// The project's videos end on an outro a plugin of its own registers: the last clip of the running order.
export const CONFIG = `export default {
  outro: 'test.outro',
  plugins: [{ name: 'test', clips: [{ id: 'test.outro', label: 'Outro', component: () => null, durationInFrames: 240 }] }],
};
`;

/**
 * @remotion/bundler and @remotion/renderer as render-video.ts uses them. The composition is the sidecar on disk, as the
 * bundle has it. renderMedia makes the frames asked for (their colour from the first) and their sound, exactly 1600
 * samples a frame, and notes the call. FAKE_FAIL="<from>:<n>" fails the chunk from that frame its first n tries, as
 * Chrome does; FAKE_SHORT=<from> cuts its sound short once; FAKE_HANG=<from> writes part of it and never finishes.
 */
const REMOTION = `const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const note = (o) => fs.appendFileSync(${JSON.stringify(CALLS)}, JSON.stringify(o) + '\\n');
const tries = {};
// A bundle of the renderer's entry point, the project's config and its videos, and FAKE_BUNDLED's files (a JSON list),
// listed beside it as the bundle's webpack override does.
exports.bundle = async ({ outDir, webpackOverride }) => {
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'bundle.js'), '// the bundle');
  const files = [${JSON.stringify(join(PKG, 'src/index.ts'))}, ${JSON.stringify(join(ROOT, 'vo-studio.config.ts'))}, ${JSON.stringify(SIDECAR)}, ...JSON.parse(process.env.FAKE_BUNDLED || '[]')];
  const { plugins } = webpackOverride({});
  const hooks = { afterEmit: { tap: (_, fn) => fn({ outputOptions: { path: outDir }, fileDependencies: new Set(files) }) }, compilation: { tap: () => {} } };
  for (const p of plugins) p.apply({ hooks });
  return outDir;
};
exports.openBrowser = async () => (note({ browser: true }), { close: async () => {} });
exports.ensureBrowser = async () => ({ type: 'local-puppeteer-browser', path: '' });
exports.makeCancelSignal = () => ({ cancelSignal: () => {}, cancel: () => {} });
exports.selectComposition = async ({ id }) => {
  const lesson = JSON.parse(fs.readFileSync(${JSON.stringify(SIDECAR)}, 'utf8'));
  const { videoDuration } = require(${JSON.stringify(join(PKG, 'src/doc/flow.ts'))});
  const hi = id.endsWith('-master');
  return { id, width: hi ? 2560 : 1920, height: hi ? 1440 : 1080, fps: lesson.fps, durationInFrames: videoDuration(lesson), props: { lesson, library: { components: {}, layouts: {}, templates: {} } } };
};
exports.renderMedia = async ({ composition, frameRange, outputLocation, separateAudioTo, concurrency, onProgress }) => {
  // A scene's composition renders whole, to an mp4 with its sound in it.
  const [a, b] = frameRange ?? [0, composition.durationInFrames - 1];
  const n = b - a + 1;
  note({ from: a, to: b + 1, concurrency });
  tries[a] = (tries[a] ?? 0) + 1;
  const [failAt, times] = (process.env.FAKE_FAIL ?? '').split(':').map(Number);
  if (failAt === a && tries[a] <= times) throw new Error('Could not take a screenshot because Google Chrome ran out of memory or disk space. Decrease the concurrency to use less RAM.');
  const color = (a * 2654435761 % 0xffffff).toString(16).padStart(6, '0');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x' + color + ':s=64x36:r=30', '-frames:v', String(n), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-output_ts_offset', String(a / 30), '-f', frameRange ? 'mpegts' : 'mp4', '-y', outputLocation]);
  if (Number(process.env.FAKE_HANG) === a) {
    fs.writeFileSync(${JSON.stringify(HUNG)}, String(process.pid));
    await new Promise(() => setInterval(() => {}, 1000));
  }
  const short = Number(process.env.FAKE_SHORT) === a && tries[a] === 1;
  if (separateAudioTo) execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-af', 'atrim=end_sample=' + (1600 * n - (short ? 800 : 0)), '-c:a', 'pcm_s16le', '-y', separateAudioTo]);
  // A scene's render, as Remotion's: encoding while it draws.
  if (!frameRange) onProgress?.({ renderedFrames: Math.floor(n / 2), encodedFrames: Math.floor(n / 3) }), await new Promise((r) => setTimeout(r, 300));
  onProgress?.({ renderedFrames: n, encodedFrames: n });
};
`;

let loadLesson: (id: string) => { lesson: LessonDoc };
let writeJson: (file: string, data: unknown) => void;
let planChunks: typeof import('./lib/chunks').planChunks;
/** The flags that run one of the package's scripts as TypeScript (`NODE_TS`), as the command line and the editor run this one. */
export let nodeTs: string[] = [];

/** The script on disk, and its sidecar as the editor saves it (in step), after `edit`. */
export const lesson = (edit: (l: LessonDoc) => void = () => {}) => {
  writeFileSync(join(ROOT, REL), SCRIPT);
  rmSync(SIDECAR, { force: true });
  const l = loadLesson('T1').lesson;
  edit(l);
  writeJson(SIDECAR, l);
  writeJson(SIDECAR, loadLesson('T1').lesson);
};
/** The chunks the planner cuts the sidecar on disk into. */
export const plan = () =>
  planChunks({ lesson: JSON.parse(readFileSync(SIDECAR, 'utf8')), library: { components: {}, layouts: {}, templates: {} }, width: 1920, height: 1080, code: '', takes: {} });

type Calls = { browsers: number; chunks: { from: number; to: number; concurrency: number }[] };
export const calls = (): Calls => {
  const all = existsSync(CALLS) ? readFileSync(CALLS, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  return { browsers: all.filter((c) => c.browser).length, chunks: all.filter((c) => !c.browser) };
};

/** A run of the script, of the video unless told which composition; with `stop`, sent SIGTERM once the fake hangs in a chunk. */
export const run = (args: string[] = [], env: Record<string, string> = {}, stop = false, comp = COMP) =>
  new Promise<{ code: number | null; out: string; calls: Calls }>((done) => {
    rmSync(CALLS, { force: true });
    rmSync(HUNG, { force: true });
    const argv = ['--import', pathToFileURL(join(FAKE, 'register.mjs')).href, ...nodeTs, join(PKG, 'scripts/render-video.ts'), comp, ...args];
    // One browser of six tabs to start with, whatever this machine's cores would give it.
    const child = spawn(process.execPath, argv, { cwd: PKG, env: { ...process.env, VO_STUDIO_PKG: PKG, VO_STUDIO_PROJECT: ROOT, VO_STUDIO_CONCURRENCY: '6', VO_STUDIO_BROWSERS: '1', ...env } });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    const t = setInterval(() => {
      if (!stop || !existsSync(HUNG)) return;
      clearInterval(t);
      child.kill('SIGTERM');
    }, 20);
    child.on('close', (code) => (clearInterval(t), done({ code, out, calls: calls() })));
  });

/** Frames and seconds of sound in a video. */
export const probe = (file: string) => {
  const r = spawnSync('ffprobe', ['-v', 'error', '-count_packets', '-show_entries', 'stream=codec_type,nb_read_packets,duration', '-of', 'json', file], { encoding: 'utf8' });
  const s: { codec_type: string; nb_read_packets: string; duration: string }[] = JSON.parse(r.stdout).streams;
  return { frames: Number(s.find((x) => x.codec_type === 'video')?.nb_read_packets), sound: Number(s.find((x) => x.codec_type === 'audio')?.duration) };
};
export const kept = () => readdirSync(CHUNKS).filter((f) => /^[0-9a-f]{64}\.(ts|wav)$/.test(f)).sort();
/** The encoded sound kept beside the chunks, with when it was written. */
export const sounds = () => readdirSync(CHUNKS).filter((f) => /^[0-9a-f]{64}\.m4a$/.test(f)).map((f) => `${f} ${statSync(join(CHUNKS, f)).mtimeMs}`);
/** A string as a pattern that matches it. */
export const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Anything a render leaves in the chunks' directory besides chunks and the asset stamps: a part of one, its lock. */
export const leftovers = () => readdirSync(CHUNKS).filter((f) => f.startsWith('.'));

before(async () => {
  mkdirSync(dirname(join(ROOT, 'public', ASSET)), { recursive: true });
  writeFileSync(join(ROOT, 'public', ASSET), 'PNG');
  mkdirSync(dirname(join(ROOT, REL)), { recursive: true });
  mkdirSync(dirname(SIDECAR), { recursive: true });
  writeFileSync(join(ROOT, 'vo-studio.config.ts'), CONFIG);
  mkdirSync(FAKE);
  writeFileSync(join(FAKE, 'remotion.cjs'), REMOTION);
  writeFileSync(
    join(FAKE, 'register.mjs'),
    `import { registerHooks } from 'node:module';
const fake = new URL('./remotion.cjs', import.meta.url).href;
registerHooks({ resolve: (spec, ctx, next) => (spec === '@remotion/bundler' || spec === '@remotion/renderer' ? { url: fake, shortCircuit: true } : next(spec, ctx)) });
`,
  );
  // The server's code takes its project when its paths are first imported: named here, before. The project's config
  // is loaded as every command loads it, so this process plans with the outro the render will play.
  process.env.VO_STUDIO_PROJECT = ROOT;
  ({ loadLesson } = await import('../editor/server/lessons'));
  ({ writeJson, NODE_TS: nodeTs } = await import('../editor/server/paths'));
  ({ planChunks } = await import('./lib/chunks'));
  await (await import('../editor/server/project')).loadProject();
});

after(() => SCRATCH.remove());

beforeEach(() => {
  lesson();
  rmSync(OUT, { recursive: true, force: true });
});
