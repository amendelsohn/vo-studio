// The chunked render of a video (scripts/render-video.ts), of a scratch project, against a fake Remotion that makes
// each chunk with ffmpeg: a tiny h264 MPEG-TS stream and a WAV of silence, so the join, its frame count and its sound
// are real. Needs ffmpeg, and no browser. Run: node scripts/test.mjs scripts/render-video
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { after, before, beforeEach, describe, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { LessonDoc } from '../src/doc/types';
import { scratchDir } from '../editor/server/test-scratch';

const PKG = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCRATCH = scratchDir('render-video');
// The project is one folder of the scratch, the fake Remotion and its notes beside it: nothing of the test is in the project.
const ROOT = join(SCRATCH.dir, 'project');
const OUT = join(ROOT, 'out');
const REL = 'scripts/T1 Test Video.md';
const SIDECAR = join(ROOT, 'content/videos/T1.json');
const COMP = 'Ed-T1-Video';
const MP4 = join(OUT, `${COMP}.mp4`);
const CHUNKS = join(OUT, '.chunks', COMP);
const FAKE = join(SCRATCH.dir, 'fake');
/** What the fake did, a JSON line a call: each browser it opened and each chunk it was asked for. */
const CALLS = join(SCRATCH.dir, 'fake.calls');
const HUNG = join(SCRATCH.dir, 'fake.hung');
/** A file in public/ that no scene draws: a render can't tell, so a change to it renders every chunk again. */
const ASSET = 'images/logo.png';

// Opening is long enough to split; its words at 150 a minute run past two PIECEs.
const SCRIPT = `# T1 Test Video

## S1 · Opening %%scene:opening%%

${'Every step you take is about three. '.repeat(70).trim()}

## S2 · Close %%scene:close%%

Climb the first, then rest on the second.
`;

// The project's videos end on an outro a plugin of its own registers: the last clip of the running order.
const CONFIG = `export default {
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
  for (const p of plugins) p.apply({ hooks: { afterEmit: { tap: (_, fn) => fn({ outputOptions: { path: outDir }, fileDependencies: new Set(files) }) } } });
  return outDir;
};
exports.openBrowser = async () => (note({ browser: true }), { close: async () => {} });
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
let nodeTs: string[] = [];

/** The script on disk, and its sidecar as the editor saves it (in step), after `edit`. */
const lesson = (edit: (l: LessonDoc) => void = () => {}) => {
  writeFileSync(join(ROOT, REL), SCRIPT);
  rmSync(SIDECAR, { force: true });
  const l = loadLesson('T1').lesson;
  edit(l);
  writeJson(SIDECAR, l);
  writeJson(SIDECAR, loadLesson('T1').lesson);
};
/** The chunks the planner cuts the sidecar on disk into. */
const plan = () =>
  planChunks({ lesson: JSON.parse(readFileSync(SIDECAR, 'utf8')), library: { components: {}, layouts: {}, templates: {} }, width: 1920, height: 1080, code: '', takes: {} });

type Calls = { browsers: number; chunks: { from: number; to: number; concurrency: number }[] };
const calls = (): Calls => {
  const all = existsSync(CALLS) ? readFileSync(CALLS, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  return { browsers: all.filter((c) => c.browser).length, chunks: all.filter((c) => !c.browser) };
};

/** A run of the script, of the video unless told which composition; with `stop`, sent SIGTERM once the fake hangs in a chunk. */
const run = (args: string[] = [], env: Record<string, string> = {}, stop = false, comp = COMP) =>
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
const probe = (file: string) => {
  const r = spawnSync('ffprobe', ['-v', 'error', '-count_packets', '-show_entries', 'stream=codec_type,nb_read_packets,duration', '-of', 'json', file], { encoding: 'utf8' });
  const s: { codec_type: string; nb_read_packets: string; duration: string }[] = JSON.parse(r.stdout).streams;
  return { frames: Number(s.find((x) => x.codec_type === 'video')?.nb_read_packets), sound: Number(s.find((x) => x.codec_type === 'audio')?.duration) };
};
const kept = () => readdirSync(CHUNKS).filter((f) => /^[0-9a-f]{64}\.(ts|wav)$/.test(f)).sort();
/** The encoded sound kept beside the chunks, with when it was written. */
const sounds = () => readdirSync(CHUNKS).filter((f) => /^[0-9a-f]{64}\.m4a$/.test(f)).map((f) => `${f} ${statSync(join(CHUNKS, f)).mtimeMs}`);
/** A string as a pattern that matches it. */
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Anything a render leaves in the chunks' directory besides chunks and the asset stamps: a part of one, its lock. */
const leftovers = () => readdirSync(CHUNKS).filter((f) => f.startsWith('.'));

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

describe('a chunked render', () => {
  test('renders every chunk, joins them into the whole video, frames and sound, and keeps them', async () => {
    const { total, chunks } = plan();
    assert.ok(chunks.length >= 5, `${chunks.length} chunks`);
    const r = await run();
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(
      r.calls.chunks.map((c) => [c.from, c.to]),
      chunks.map((c) => [c.from, c.to]),
    );
    assert.deepEqual(probe(MP4).frames, total);
    assert.ok(Math.abs(probe(MP4).sound - total / 30) < 0.05, String(probe(MP4).sound));
    assert.equal(kept().length, 2 * chunks.length);
    assert.equal(sounds().length, 1);
    assert.deepEqual(leftovers(), []);
    assert.match(r.out, new RegExp(`^Rendered ${total}/${total}$`, 'm'));
    assert.match(r.out, new RegExp(`^Encoded ${total}/${total}$`, 'm'));
    // The last line names the file where it is: the editor's job reads it to know it is whole.
    assert.match(r.out, new RegExp(`^\\+ ${esc(MP4)} [\\d.]+ MB$`, 'm'));
    // Its tmp went with it.
    assert.deepEqual(readdirSync(join(OUT, '.tmp')), []);
  });

  test('told where to write it (as the editor does, to a part it renames once whole), it writes there and keeps its chunks where they were', async () => {
    const part = join(OUT, `.${COMP}.123-j1.mp4`);
    const r = await run([part]);
    assert.equal(r.code, 0, r.out);
    assert.equal(probe(part).frames, plan().total);
    assert.equal(existsSync(MP4), false);
    assert.match(r.out, new RegExp(`^\\+ ${esc(part)} [\\d.]+ MB$`, 'm'));
    assert.equal(kept().length, 2 * plan().chunks.length);
  });

  test('again, unchanged, renders nothing and joins the same video', async () => {
    await run();
    const before = kept();
    const r = await run();
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(r.calls.chunks, []);
    assert.match(r.out, new RegExp(`^${plan().chunks.length} chunks: ${plan().chunks.length} kept from earlier renders`, 'm'));
    assert.equal(probe(MP4).frames, plan().total);
    assert.deepEqual(kept(), before);
  });

  test("after an edit to one scene, renders that scene's chunks and the transition into it, and drops the chunks it replaced", async () => {
    await run();
    const before = kept();
    const sound = sounds();
    lesson((l) => (l.scenes.close.background = { kind: 'color', color: '#123456' }));
    const r = await run();
    assert.equal(r.code, 0, r.out);
    const want = plan().chunks.filter((c) => c.scenes.includes('close'));
    assert.deepEqual([want.length, want[0].label, want[2].label], [3, 'opening → close', 'close → comp:test.outro']);
    assert.deepEqual(
      r.calls.chunks.map((c) => [c.from, c.to]),
      want.map((c) => [c.from, c.to]),
    );
    assert.equal(probe(MP4).frames, plan().total);
    // Three chunks replaced, none added beside them.
    assert.equal(kept().length, before.length);
    assert.equal(kept().filter((f) => !before.includes(f)).length, 6);
    // It sounds the same, so its sound wasn't encoded again.
    assert.deepEqual(sounds(), sound);
  });

  test('tries a chunk that fails again with a new browser and half the tabs, and keeps the fewer tabs after it', async () => {
    const { chunks } = plan();
    const r = await run([], { FAKE_FAIL: `${chunks[1].from}:1` });
    assert.equal(r.code, 0, r.out);
    assert.match(
      r.out,
      new RegExp(`^Chunk 2 of ${chunks.length} \\(${chunks[1].label}\\) failed: Could not take a screenshot because Google Chrome ran out of memory or disk space\\. Decrease the concurrency to use less RAM\\. Trying it again with a new browser and 3 tabs \\(try 2 of 3\\)\\.$`, 'm'),
    );
    assert.deepEqual(
      r.calls.chunks.map((c) => [c.from, c.concurrency]),
      [[chunks[0].from, 6], [chunks[1].from, 6], ...chunks.slice(1).map((c) => [c.from, 3])],
    );
    assert.equal(r.calls.browsers, 2);
    assert.equal(probe(MP4).frames, plan().total);
  });

  test('with two browsers, draws every chunk once between them and joins them in order', async () => {
    const r = await run([], { VO_STUDIO_BROWSERS: '2' });
    assert.equal(r.code, 0, r.out);
    assert.equal(r.calls.browsers, 2);
    assert.deepEqual(r.calls.chunks.map((c) => c.from).sort((a, b) => a - b), plan().chunks.map((c) => c.from));
    assert.equal(probe(MP4).frames, plan().total);
    assert.match(r.out, new RegExp(`^Rendered ${plan().total}/${plan().total}$`, 'm'));
  });

  test('with two browsers and one long chunk to draw, draws it in two parts at once, and it joins as drawn whole', async () => {
    await run();
    const sound = sounds();
    // The longest chunk's files go: its sound is the largest.
    const [key] = kept()
      .filter((f) => f.endsWith('.wav'))
      .sort((a, b) => statSync(join(CHUNKS, b)).size - statSync(join(CHUNKS, a)).size)[0]
      .split('.');
    for (const ext of ['ts', 'wav']) rmSync(join(CHUNKS, `${key}.${ext}`));
    const r = await run([], { VO_STUDIO_BROWSERS: '2' });
    assert.equal(r.code, 0, r.out);
    assert.equal(r.calls.chunks.length, 2);
    const [a, b] = r.calls.chunks.map((c) => [c.from, c.to]).sort((x, y) => x[0] - y[0]);
    const long = plan().chunks.find((c) => c.from === a[0])!;
    assert.ok(long.to - long.from >= 600, `${long.to - long.from} frames`);
    const mid = long.from + Math.round((long.to - long.from) / 2);
    assert.deepEqual([a, b], [[long.from, mid], [mid, long.to]]);
    assert.equal(r.calls.browsers, 2);
    assert.equal(kept().length, 2 * plan().chunks.length);
    assert.deepEqual(leftovers(), []);
    assert.equal(probe(MP4).frames, plan().total);
    assert.ok(Math.abs(probe(MP4).sound - plan().total / 30) < 0.05, String(probe(MP4).sound));
    // Its sound is the same, so it wasn't encoded again.
    assert.deepEqual(sounds(), sound);
    assert.match(r.out, new RegExp(`^Rendered ${plan().total}/${plan().total}$`, 'm'));
  });

  test('with two browsers, a chunk that fails for good fails the render, keeping what the other finished', async () => {
    const { chunks } = plan();
    const r = await run([], { VO_STUDIO_BROWSERS: '2', FAKE_FAIL: `${chunks[1].from}:3` });
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, new RegExp(`^Error: Chunk 2 of ${chunks.length} \\(${chunks[1].label}\\) failed 3 times`, 'm'));
    assert.equal(existsSync(MP4), false);
    assert.deepEqual(leftovers(), []);
    const kept0 = r.calls.chunks.map((c) => c.from).filter((f) => f !== chunks[1].from);
    const again = await run([], { VO_STUDIO_BROWSERS: '2' });
    assert.equal(again.code, 0, again.out);
    assert.ok(!again.calls.chunks.some((c) => kept0.includes(c.from)), 'a chunk the failed render finished was drawn again');
    assert.equal(probe(MP4).frames, plan().total);
  });

  test('fails after three tries, keeping the chunks before it, and the next render starts there', async () => {
    const { chunks } = plan();
    const r = await run([], { FAKE_FAIL: `${chunks[2].from}:3` });
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, new RegExp(`^Error: Chunk 3 of ${chunks.length} \\(${chunks[2].label}\\) failed 3 times: Could not take a screenshot`, 'm'));
    assert.deepEqual(
      r.calls.chunks.map((c) => c.concurrency),
      [6, 6, 6, 3, 1],
    );
    assert.equal(existsSync(MP4), false);
    assert.equal(kept().length, 4);
    assert.deepEqual(leftovers(), []);
    const again = await run();
    assert.equal(again.code, 0, again.out);
    assert.deepEqual(
      again.calls.chunks.map((c) => c.from),
      chunks.slice(2).map((c) => c.from),
    );
    assert.match(again.out, new RegExp(`^${chunks.length} chunks: 2 kept from earlier renders \\(${chunks[1].to} frames\\)`, 'm'));
    assert.match(again.out, new RegExp(`^Rendered ${chunks[1].to}/${plan().total}$`, 'm'));
    assert.equal(probe(MP4).frames, plan().total);
  });

  test('a chunk whose sound is short is not kept: it would put the sound after it out of step', async () => {
    const { chunks } = plan();
    const r = await run([], { FAKE_SHORT: String(chunks[1].from) });
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /failed: its sound is \d+ samples, not \d+: it would put the sound after it out of step\. Trying it again/);
    assert.ok(Math.abs(probe(MP4).sound - plan().total / 30) < 0.05);
  });

  test('stopped part way (Cancel), leaves the chunks it finished and no part of the one it was on, nor its lock', async () => {
    const { chunks } = plan();
    const r = await run([], { FAKE_HANG: String(chunks[1].from) }, true);
    assert.equal(r.code, 143, r.out);
    assert.equal(kept().length, 2);
    assert.deepEqual(leftovers(), []);
    assert.deepEqual(readdirSync(join(OUT, '.tmp')), []);
  });

  test('--fresh renders every chunk again', async () => {
    await run();
    const r = await run(['--fresh']);
    assert.equal(r.code, 0, r.out);
    assert.equal(r.calls.chunks.length, plan().chunks.length);
  });

  test('a file in public/ changed since the last render renders every chunk again, and says which', async () => {
    await run();
    utimesSync(join(ROOT, 'public', ASSET), new Date(), new Date(Date.now() + 5000));
    const r = await run();
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, new RegExp(`^public/${esc(ASSET)} changed since the last render, so every chunk renders again\\.$`, 'm'));
    assert.equal(r.calls.chunks.length, plan().chunks.length);
    // A file added since changes nothing rendered. Nor does a take: a scene that plays one has it in its chunks' keys.
    writeFileSync(join(ROOT, 'public/images/new.png'), 'PNG');
    mkdirSync(join(ROOT, 'public/vo/T1'), { recursive: true });
    writeFileSync(join(ROOT, 'public/vo/T1/unused.m4a'), 'take');
    assert.deepEqual((await run()).calls.chunks, []);
    utimesSync(join(ROOT, 'public/vo/T1/unused.m4a'), new Date(), new Date(Date.now() + 9000));
    assert.deepEqual((await run()).calls.chunks, []);
  });

  test("a change to the project's own code (its config) renders every chunk again: what it draws differently can't be told from the files", async () => {
    await run();
    writeFileSync(join(ROOT, 'vo-studio.config.ts'), `${CONFIG}// A comment: the same project, another file.\n`);
    try {
      const r = await run();
      assert.equal(r.code, 0, r.out);
      assert.equal(r.calls.chunks.length, plan().chunks.length);
      // Said, as a change in public/ is: otherwise a render that draws everything again looks like a bug.
      assert.match(r.out, /The code the video draws with changed since the last render \(the config, a plugin or what they import\), so every chunk renders again\./);
      assert.doesNotMatch((await run()).out, /The code the video draws with changed/);
    } finally {
      writeFileSync(join(ROOT, 'vo-studio.config.ts'), CONFIG);
    }
  });
  test("a change to a plugin the bundle takes in renders every chunk again; to the project's other code, nothing", async () => {
    mkdirSync(join(ROOT, 'plugins'), { recursive: true });
    mkdirSync(join(ROOT, 'scripts'), { recursive: true });
    writeFileSync(join(ROOT, 'plugins/local.tsx'), 'export const drawn = 1;\n');
    writeFileSync(join(ROOT, 'plugins/data.json'), '{ "bars": 1 }\n');
    writeFileSync(join(ROOT, 'plugins/server.ts'), 'export const served = 1;\n');
    writeFileSync(join(ROOT, 'scripts/tool.mjs'), 'console.log(1);\n');
    const env = { FAKE_BUNDLED: JSON.stringify([join(ROOT, 'plugins/local.tsx'), join(ROOT, 'plugins/data.json')]) };
    try {
      await run([], env);
      const kept = await run([], env);
      assert.equal(kept.calls.chunks.length, 0, 'nothing changed: every chunk is kept');
      // A server half and a script: no render draws with them.
      writeFileSync(join(ROOT, 'plugins/server.ts'), 'export const served = 2;\n');
      writeFileSync(join(ROOT, 'scripts/tool.mjs'), 'console.log(2);\n');
      assert.deepEqual((await run([], env)).calls.chunks, []);
      writeFileSync(join(ROOT, 'plugins/local.tsx'), 'export const drawn = 2;\n');
      const r = await run([], env);
      assert.equal(r.code, 0, r.out);
      assert.equal(r.calls.chunks.length, plan().chunks.length);
      // Data it imports is code the render draws with too.
      writeFileSync(join(ROOT, 'plugins/data.json'), '{ "bars": 2 }\n');
      assert.equal((await run([], env)).calls.chunks.length, plan().chunks.length);
      // A package.json webpack read to resolve an import, by what resolves it: not a version, script or dependency.
      const pkg = join(ROOT, 'plugins/package.json');
      const withPkg = { FAKE_BUNDLED: JSON.stringify([...JSON.parse(env.FAKE_BUNDLED), pkg]) };
      writeFileSync(pkg, JSON.stringify({ name: 'local', version: '1.0.0', exports: './local.tsx' }));
      await run([], withPkg);
      writeFileSync(pkg, JSON.stringify({ name: 'local', version: '1.0.1', exports: './local.tsx', scripts: { x: 'y' }, dependencies: { a: '1' } }));
      assert.deepEqual((await run([], withPkg)).calls.chunks, []);
      writeFileSync(pkg, JSON.stringify({ name: 'local', version: '1.0.1', exports: './other.tsx' }));
      assert.equal((await run([], withPkg)).calls.chunks.length, plan().chunks.length);
      // A file in public/ webpack read (a manifest require.context found) is code too, from the run it is added in.
      const manifest = join(ROOT, 'public/cards/manifest.json');
      mkdirSync(dirname(manifest), { recursive: true });
      writeFileSync(manifest, '{}');
      assert.equal((await run([], { FAKE_BUNDLED: JSON.stringify([...JSON.parse(withPkg.FAKE_BUNDLED), manifest]) })).calls.chunks.length, plan().chunks.length);
    } finally {
      rmSync(join(ROOT, 'plugins'), { recursive: true, force: true });
      rmSync(join(ROOT, 'public/cards'), { recursive: true, force: true });
      rmSync(join(ROOT, 'scripts/tool.mjs'), { force: true });
    }
  });

  test('a project named through a link to it keeps its chunks: webpack lists the files by where they really are', async () => {
    await run();
    const link = join(SCRATCH.dir, 'linked');
    rmSync(link, { force: true });
    symlinkSync(ROOT, link);
    const r = await run([], { VO_STUDIO_PROJECT: link });
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(r.calls.chunks, []);
  });

  test('one render of a video at a time: refused while another runs, and a lock whose render is gone is taken', async () => {
    mkdirSync(CHUNKS, { recursive: true });
    writeFileSync(join(CHUNKS, '.lock'), String(process.pid));
    const r = await run();
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, new RegExp(`^Error: Another render of ${COMP} is running \\(pid ${process.pid}\\): wait for it to finish\\.$`, 'm'));
    assert.equal(readFileSync(join(CHUNKS, '.lock'), 'utf8'), String(process.pid));
    const gone = spawnSync(process.execPath, ['-e', 'console.log(process.pid)'], { encoding: 'utf8' }).stdout.trim();
    writeFileSync(join(CHUNKS, '.lock'), gone);
    const ok = await run();
    assert.equal(ok.code, 0, ok.out);
    assert.deepEqual(leftovers(), []);
  });

  test("refuses what is not a video's composition or a scene's, and a video out of step with its script or with a render error", async () => {
    const env = { ...process.env, VO_STUDIO_PKG: PKG, VO_STUDIO_PROJECT: ROOT };
    for (const comp of ['Ed-T1-nope', 'Ed-NOPE-Video', 'T1']) {
      const wrong = spawnSync(process.execPath, [...nodeTs, join(PKG, 'scripts/render-video.ts'), comp], { cwd: PKG, encoding: 'utf8', env });
      assert.equal(wrong.status, 2, comp);
      assert.match(wrong.stderr, new RegExp(`^render-video: ${comp} is not a video's composition \\(Ed-<Video>-Video or Ed-<Video>-Video-master\\) or a scene's \\(Ed-<Video>-<scene>\\) \\(usage: vo-studio render `), comp);
    }
    // A picture whose file is missing would fail the render part way: refused before a chunk is drawn.
    lesson((l) => (l.scenes.close.elements = [{ id: 'p', type: 'image', x: 960, y: 540, w: 300, h: 200, rotation: 0, scale: 1, opacity: 1, src: 'images/gone.png' }]));
    const bad = await run();
    assert.equal(bad.code, 1, bad.out);
    assert.match(bad.out, new RegExp(`^Error: Not rendering ${COMP}: T1/close: image gone shows public/images/gone\\.png, which is missing$`, 'm'));
    assert.deepEqual(bad.calls.chunks, []);
    lesson();
    writeFileSync(join(ROOT, REL), SCRIPT.replace('## S2 · Close %%scene:close%%', '## S2 · Close %%scene:close%%\n\nA new line.\n\n## S3 · More %%scene:more%%'));
    const r = await run();
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, new RegExp(`^Error: T1: its staging is out of step with ${esc(REL)}:$`, 'm'));
    assert.match(r.out, /^Run `vo-studio sync T1` or open it in the editor, then render again\.$/m);
    assert.deepEqual(r.calls.chunks, []);
  });

  test("a scene's composition, on one browser, renders whole, straight to the file, keeping no chunks", async () => {
    const file = join(OUT, 'Ed-T1-close.mp4');
    const r = await run([], {}, false, 'Ed-T1-close');
    assert.equal(r.code, 0, r.out);
    const [call, ...more] = r.calls.chunks;
    assert.deepEqual(more, []);
    assert.equal(call.from, 0);
    assert.equal(probe(file).frames, call.to);
    assert.match(r.out, new RegExp(`^Rendered ${call.to}/${call.to}$`, 'm'));
    // Said once every frame is drawn, so the editor's progress bar doesn't jump ahead and back.
    assert.ok(r.out.lastIndexOf('Rendered') < r.out.indexOf('Encoded'), r.out);
    assert.match(r.out, new RegExp(`^\\+ ${esc(file)} [\\d.]+ MB$`, 'm'));
    assert.equal(existsSync(CHUNKS), false);
    assert.deepEqual(readdirSync(join(OUT, '.tmp')), []);
  });

  test("a scene's composition, on two browsers, is drawn in two halves at once and joined, keeping no chunks", async () => {
    const file = join(OUT, 'Ed-T1-opening.mp4');
    const r = await run([], { VO_STUDIO_BROWSERS: '2' }, false, 'Ed-T1-opening');
    assert.equal(r.code, 0, r.out);
    const [a, b, ...more] = r.calls.chunks.sort((x, y) => x.from - y.from);
    assert.deepEqual(more, []);
    assert.equal(a.from, 0);
    assert.equal(b.from, a.to);
    assert.ok(Math.abs(a.to - a.from - (b.to - b.from)) <= 1, JSON.stringify([a, b]));
    const got = probe(file);
    assert.equal(got.frames, b.to);
    assert.ok(Math.abs(got.sound - b.to / 30) < 0.05, `${got.sound}s of sound for ${b.to} frames`);
    assert.match(r.out, new RegExp(`^Rendered ${b.to}/${b.to}$`, 'm'));
    assert.ok(r.out.lastIndexOf('Rendered') < r.out.indexOf('Encoded'), r.out);
    assert.match(r.out, new RegExp(`^Encoded ${b.to}/${b.to}$`, 'm'));
    assert.match(r.out, new RegExp(`^\\+ ${esc(file)} [\\d.]+ MB$`, 'm'));
    assert.equal(existsSync(CHUNKS), false);
    assert.deepEqual(readdirSync(join(OUT, '.tmp')), []);
  });

  test('the master is the same video at 4/3 the frame size, with chunks of its own', async () => {
    const master = `${COMP}-master`;
    await run();
    rmSync(CALLS, { force: true });
    const argv = ['--import', pathToFileURL(join(FAKE, 'register.mjs')).href, ...nodeTs, join(PKG, 'scripts/render-video.ts'), master];
    const r = spawnSync(process.execPath, argv, { cwd: PKG, encoding: 'utf8', env: { ...process.env, VO_STUDIO_PKG: PKG, VO_STUDIO_PROJECT: ROOT, VO_STUDIO_CONCURRENCY: '6', VO_STUDIO_BROWSERS: '1' } });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    // None of the preview's chunks is the master's: the frame size is in every key.
    assert.equal(calls().chunks.length, plan().chunks.length);
    assert.equal(probe(join(OUT, `${master}.mp4`)).frames, plan().total);
    assert.equal(readdirSync(join(OUT, '.chunks', master)).filter((f) => /\.ts$/.test(f)).length, plan().chunks.length);
    assert.equal(kept().length, 2 * plan().chunks.length);
  });
});
