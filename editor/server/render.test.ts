// Render jobs as the server runs them, against a fake remotion: a render stopped part way (Ctrl+C in the editor's
// terminal, a SIGTERM) is an error and leaves the last render and its recorded inputs as they were. The server's code
// runs on a scratch project, with a scratch folder standing in for this package: its Remotion command line and its
// render-video script are the fake, so no browser is needed. Run: node scripts/test.mjs editor/server/render.test
import assert from 'node:assert/strict';
import { spawnSync, type ChildProcess } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { after, before, beforeEach, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { LessonDoc } from '../../src/doc/types';
import { readKey } from '../shared/sync';
import { scratchDir } from './test-scratch';

const HERE = join(dirname(fileURLToPath(import.meta.url)), '../..');
const SCRATCH = scratchDir('render');
/** The project. */
const ROOT = join(SCRATCH.dir, 'project');
/** What the server takes for this package (VO_STUDIO_PKG): the scripts and the Remotion it runs are found there. */
const FAKE_PKG = join(SCRATCH.dir, 'pkg');
const OUT = join(ROOT, 'out');
const REL = 'scripts/T1 Test Video.md';
const SIDECAR = join(ROOT, 'content/videos/T1.json');
const VO = join(ROOT, 'public/vo/T1');
const ONE = '# T1 Test Video\n\n## S1 · Opening %%scene:opening%%\n\nSmall steps add up fast.\n';
const COMP = 'Ed-T1-opening';
const MP4 = join(OUT, `${COMP}.mp4`);
const INPUTS = `${MP4}.inputs`;
/** Where the fake remotion leaves its pid, for a test to signal it. */
const PID = join(SCRATCH.dir, 'fake.pid');
/** What the fake remotion in `wait` waits for before it finishes. */
const GO = join(SCRATCH.dir, 'fake.go');
/** What the fake remotion in `bundle` waits for before it reads the video. */
const BUNDLE = join(SCRATCH.dir, 'fake.bundle');
/** Where the fake remotion in `crash` and `stray` leaves its browser's pid. */
const STRAY = join(SCRATCH.dir, 'fake.stray');
/** Where the fake remotion, with FAKE_TMP set, notes the directory it made in its tmp. */
const TMPF = join(SCRATCH.dir, 'fake.tmp');
/** Where the fake remotion in `full` says it couldn't write a frame. */
const FRAME = join(tmpdir(), 'remotion-fake/element-0.png');

// The project's videos end on an outro, a clip a plugin of its own registers: the master asks before it goes out without it.
const CONFIG = `export default {
  outro: 'test.outro',
  plugins: [{ name: 'test', clips: [{ id: 'test.outro', label: 'Outro', component: () => null, durationInFrames: 90 }] }],
};
`;

/**
 * remotion as the editor runs it (`render <entry> <comp> <file> --config <file>`), and scripts/render-video.ts as it
 * runs that for a whole video (`<comp> <file>`, under tsx), doing what FAKE_REMOTION says:
 * ok: writes the file, names it in its last line and exits 0. wait: the same once the test makes the GO file.
 * encode: every frame rendered, the video a third encoded, then as wait.
 * sigint: waits, and exits 0 on SIGINT having written nothing, as remotion does. cut: the same, stopped in the final
 * mux, which writes straight to the file: part of it is there. hang: writes part of the file and waits (SIGTERM kills
 * it). tidy: the same, exiting 143 on SIGTERM, as a script using scripts/lib/run-dir.mjs does. stubborn: the same,
 * ignoring SIGTERM, as remotion can. bundle: bundles (reads the sidecar) once the test makes the
 * BUNDLE file, as remotion does a few seconds in, then waits for GO and writes what it read as the video.
 * crash: launches a browser in a process group of its own that ignores SIGTERM, and fails a second later leaving it
 * running, as a crashed page can. stray: the same browser, then as hang. full: fails at once, a frame's write over the
 * disk quota. held: starts a process that keeps its output open (as uv leaves python running when it is killed), says
 * it failed, then as hang. late: once the test makes the GO file, writes the file, starts a process that keeps its
 * output open and names the file there a moment later, and exits 0 (the line read after the exit). With FAKE_TMP set, any mode first makes a directory in its tmp with a frame in it, as
 * remotion does, and notes where in TMPF.
 */
const FAKE = `#!/usr/bin/env node
const { existsSync, readFileSync, writeFileSync } = require('node:fs');
// The file to write: the one argument that names an .mp4, wherever the flags come.
const out = process.argv.slice(2).find((a) => a.endsWith('.mp4'));
const mode = process.env.FAKE_REMOTION;
if (process.env.FAKE_TMP) {
  const made = require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'remotion-fake-'));
  writeFileSync(made + '/element-0.png', 'PNG');
  writeFileSync(${JSON.stringify(TMPF)}, made);
}
if (mode === 'sigint' || mode === 'cut') process.on('SIGINT', () => process.exit(0));
if (mode === 'stubborn') process.on('SIGTERM', () => console.log('Received SIGTERM signal. Killing browser process'));
if (mode === 'tidy') process.on('SIGTERM', () => process.exit(143));
if (mode === 'crash' || mode === 'stray') {
  const browser = require('node:child_process').spawn(process.execPath, ['-e', "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)"], { detached: true, stdio: 'ignore' });
  browser.unref();
  writeFileSync(${JSON.stringify(STRAY)}, String(browser.pid));
}
if (mode === 'crash') setTimeout(() => (console.error('Error: Page crashed!'), process.exit(1)), 1200);
if (mode === 'held') {
  const kept = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: ['ignore', 'inherit', 'inherit'] });
  kept.unref();
  writeFileSync(${JSON.stringify(STRAY)}, String(kept.pid));
  console.error('Error: the model failed to load');
}
if (mode === 'full') {
  console.error("Error: EDQUOT: disk quota exceeded, write '" + ${JSON.stringify(FRAME)} + "'");
  console.error('    at async Promise.all (index 0)');
  process.exit(1);
}
if (mode === 'bundle') {
  console.log('Bundling 0%');
  let read = null;
  setInterval(() => {
    if (read === null && existsSync(${JSON.stringify(BUNDLE)})) {
      read = readFileSync(${JSON.stringify(SIDECAR)}, 'utf8');
      console.log('Bundling 100%');
      console.log('Getting composition');
      console.log('Rendered 0/3');
    }
    if (read === null || !existsSync(${JSON.stringify(GO)})) return;
    writeFileSync(out, read);
    console.log('+ ' + out + ' 3 B');
    process.exit(0);
  }, 20);
} else {
  console.log('Bundling 100%');
  console.log('Rendered 1/3');
}
if (mode === 'ok') {
  writeFileSync(out, 'NEW');
  console.log('Encoded 3/3');
  console.log('+ ' + out + ' 3 B');
  process.exit(0);
}
if (mode === 'encode') {
  console.log('Rendered 3/3');
  console.log('Encoded 1/3');
}
if (mode === 'late')
  setInterval(() => {
    if (!existsSync(${JSON.stringify(GO)})) return;
    writeFileSync(out, 'NEW');
    console.log('Encoded 3/3');
    const said = require('node:child_process').spawn(process.execPath, ['-e', "setTimeout(() => console.log('+ ' + process.argv[1] + ' 3 B'), 100); setInterval(() => {}, 1000)", out], { stdio: ['ignore', 'inherit', 'inherit'] });
    said.unref();
    writeFileSync(${JSON.stringify(STRAY)}, String(said.pid));
    process.exit(0);
  }, 20);
if (mode === 'wait' || mode === 'encode')
  setInterval(() => {
    if (!existsSync(${JSON.stringify(GO)})) return;
    writeFileSync(out, 'NEW');
    console.log('+ ' + out + ' 3 B');
    process.exit(0);
  }, 20);
if (mode === 'hang' || mode === 'tidy' || mode === 'stubborn' || mode === 'cut' || mode === 'stray' || mode === 'held') writeFileSync(out, 'PART');
if (mode === 'cut') console.log('Stitching 2/3');
writeFileSync(${JSON.stringify(PID)}, String(process.pid));
if (mode !== 'bundle') setInterval(() => console.log('Rendered 2/3'), 50);
`;

let srv: Server;
let loadLesson: (id: string) => { lesson: LessonDoc };
let writeJson: (file: string, data: unknown) => void;
let overview: (lib: { components: object; layouts: object; templates: object }) => {
  units: { lessons: { id: string; scenes?: { id: string; rendered: string }[]; video?: { preview: string; final: string } }[] }[];
};

/** The script on disk, and its sidecar as the editor saves it (in step), after `edit`. */
const lesson = (md: string, edit: (l: LessonDoc) => void = () => {}) => {
  writeFileSync(join(ROOT, REL), md);
  rmSync(SIDECAR, { force: true });
  const l = loadLesson('T1').lesson;
  edit(l);
  writeJson(SIDECAR, l);
  // Timed again from the takes and words just given it, as a save in the editor would be.
  writeJson(SIDECAR, loadLesson('T1').lesson);
};

const api = async (method: string, path: string, body?: unknown) => {
  const r = await fetch(`http://127.0.0.1:${(srv.address() as { port: number }).port}${path}`, {
    method,
    headers: { 'X-Vo-Studio-Editor': '1', 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, body: await r.json() };
};
type Job = { id: string; status: string; progress: number; error?: string; result?: { file: string }; log: string[]; warnings?: string[] };
const job = async (id: string) => (await api('GET', `/api/jobs/${id}`)).body as Job;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async <T>(f: () => Promise<T | undefined | false> | T | undefined | false, ms = 8000): Promise<T> => {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(20)) {
    const v = await f();
    if (v) return v;
  }
  throw new Error('timed out');
};
const finished = (id: string, ms?: number) => until(async () => ((j) => j.status !== 'running' && j)(await job(id)), ms);
const render = async (mode: string, comp = COMP) => {
  process.env.FAKE_REMOTION = mode;
  for (const f of [PID, GO, BUNDLE, STRAY, TMPF]) rmSync(f, { force: true });
  const r = await api('POST', '/api/render', { comp, anyway: true });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body as Job;
};
/** Fakes started, to be sure none outlives the tests (a test that fails before it stops one). */
const started = new Set<number>();
/** What the fakes made in tmp, gone after the tests however they went. */
const madeInTmp = new Set<string>();
const fakePid = async () => {
  const pid = await until(() => existsSync(PID) && Number(readFileSync(PID, 'utf8')));
  started.add(pid);
  return pid;
};
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
/** The fake's browser, once it has launched it. */
const strayPid = async () => {
  const pid = await until(() => existsSync(STRAY) && Number(readFileSync(STRAY, 'utf8')));
  started.add(pid);
  return pid;
};
/** What a render leaves in out/ besides the render and its inputs: a part it was making. (out/.tmp holds renders' tmp.) */
const parts = () => readdirSync(OUT).filter((f) => f.startsWith('.') && f !== '.tmp');
/** The homepage's word on the video: its master, and each scene's render. */
const status = () => overview({ components: {}, layouts: {}, templates: {} }).units.flatMap((u) => u.lessons).find((l) => l.id === 'T1')!;
const rendered = () => Object.fromEntries(status().scenes!.map((x) => [x.id, x.rendered]));

before(async () => {
  // The stand-in package: the fake where the server looks for Remotion's command line, the real tsx (it runs the
  // video's script under it), this package's import hooks, and the fake as the script a whole video renders through.
  mkdirSync(join(FAKE_PKG, 'node_modules/@remotion/cli'), { recursive: true });
  writeFileSync(join(FAKE_PKG, 'package.json'), '{ "name": "fake-vo-studio" }\n');
  writeFileSync(join(FAKE_PKG, 'node_modules/@remotion/cli/package.json'), '{ "name": "@remotion/cli", "version": "0.0.0" }\n');
  writeFileSync(join(FAKE_PKG, 'node_modules/@remotion/cli/remotion-cli.js'), FAKE);
  symlinkSync(join(HERE, 'node_modules/tsx'), join(FAKE_PKG, 'node_modules/tsx'));
  mkdirSync(join(FAKE_PKG, 'bin'));
  copyFileSync(join(HERE, 'bin/hooks.mjs'), join(FAKE_PKG, 'bin/hooks.mjs'));
  mkdirSync(join(FAKE_PKG, 'scripts'));
  writeFileSync(join(FAKE_PKG, 'scripts/render-video.ts'), FAKE);
  mkdirSync(dirname(join(ROOT, REL)), { recursive: true });
  writeFileSync(join(ROOT, 'vo-studio.config.ts'), CONFIG);
  // The server takes its project and its package when its paths are first imported: named here, before.
  process.env.VO_STUDIO_PROJECT = ROOT;
  process.env.VO_STUDIO_PKG = FAKE_PKG;
  ({ loadLesson } = await import('./lessons'));
  ({ writeJson } = await import('./paths'));
  ({ overview } = (await import('./overview')) as unknown as { overview: typeof overview });
  // The project's config, as the server loads it before it answers anything.
  await (await import('./project')).loadProject();
  const { handle } = await import('./api');
  srv = createServer((q, r) => void handle(q, r).then((ok: boolean) => ok || ((r.statusCode = 404), r.end())));
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
});

after(() => {
  for (const pid of started) if (alive(pid)) process.kill(pid, 'SIGKILL');
  for (const d of madeInTmp) rmSync(d, { recursive: true, force: true });
  srv?.close();
  SCRATCH.remove();
});

beforeEach(() => {
  rmSync(VO, { recursive: true, force: true });
  lesson(ONE);
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  // The last render, made from other inputs.
  writeFileSync(MP4, 'OLD');
  writeFileSync(INPUTS, 'old\n');
});

describe('a render', () => {
  test('that finishes replaces the last one and records what it was made from', async () => {
    const j = await finished((await render('ok')).id);
    assert.equal(j.status, 'done', j.error ?? '');
    assert.equal(j.result?.file, `out/${COMP}.mp4`);
    assert.equal(readFileSync(MP4, 'utf8'), 'NEW');
    assert.notEqual(readFileSync(INPUTS, 'utf8'), 'old\n');
    assert.deepEqual(parts(), []);
  });

  test('saved while it ran (the video may show the save or not) is recorded as made from nothing, so it reads out of date, and says so', async () => {
    const { id } = await render('wait');
    await fakePid();
    lesson(ONE, (l) => void (l.scenes.opening.elements = [{ id: 'p1', type: 'pill', x: 960, y: 540, w: 300, h: 80, rotation: 0, scale: 1, opacity: 1, text: 'CLIMB', tone: 'accent', size: 40 } as never]));
    writeFileSync(GO, '');
    const j = await finished(id);
    assert.equal(j.status, 'done', j.error ?? '');
    assert.equal(readFileSync(MP4, 'utf8'), 'NEW');
    assert.equal(rendered().opening, 'stale');
    assert.deepEqual(j.warnings, ['Edited while it rendered, so it may not show the edit and is not counted as current: render again.']);
    // Rendered again with nothing saved meanwhile: current.
    const again = await finished((await render('ok')).id);
    assert.equal(again.warnings, undefined);
    assert.equal(rendered().opening, 'current');
  });

  test('stopped by SIGINT (Ctrl+C in the editor terminal), which remotion exits 0 on, is an error and changes nothing', async () => {
    const { id } = await render('sigint');
    process.kill(await fakePid(), 'SIGINT');
    const j = await finished(id);
    assert.equal(j.status, 'error');
    assert.equal(j.error, `Stopped before it finished: out/${COMP}.mp4 is as it was.`);
    assert.equal(readFileSync(MP4, 'utf8'), 'OLD');
    assert.equal(readFileSync(INPUTS, 'utf8'), 'old\n');
    assert.deepEqual(parts(), []);
  });

  test('stopped by SIGINT in the final mux, which leaves part of the file and exits 0, is an error and changes nothing', async () => {
    const { id } = await render('cut');
    process.kill(await fakePid(), 'SIGINT');
    const j = await finished(id);
    assert.equal(j.status, 'error');
    assert.equal(j.error, `Stopped before it finished: out/${COMP}.mp4 is as it was.`);
    assert.equal(readFileSync(MP4, 'utf8'), 'OLD');
    assert.equal(readFileSync(INPUTS, 'utf8'), 'old\n');
    assert.deepEqual(parts(), []);
  });

  for (const mode of ['hang', 'tidy'])
    test(`killed by SIGTERM says it was stopped, not where its progress got to, and the part it made goes (${mode})`, async () => {
      const { id } = await render(mode);
      const pid = await fakePid();
      const made = parts();
      process.kill(pid, 'SIGTERM');
      const j = await finished(id);
      assert.equal(j.status, 'error');
      assert.equal(j.error, `Stopped by SIGTERM before it finished: out/${COMP}.mp4 is as it was.`);
      assert.equal(readFileSync(MP4, 'utf8'), 'OLD');
      assert.equal(readFileSync(INPUTS, 'utf8'), 'old\n');
      assert.deepEqual(made, [`.${COMP}.${process.pid}-${id}.mp4`]);
      assert.deepEqual(parts(), []);
    });

  test("a part a stopped render left is cleared by the next render of the composition, if it was this server's or its server is gone", async () => {
    // The server runs in this process. A server gone: a process that has exited. Another editor still running: ours.
    const gone = spawnSync('true').pid!;
    const other = process.ppid;
    const left = [`.${COMP}.${process.pid}-j0.mp4`, `.${COMP}.${gone}-j0.mp4`];
    const kept = [`.${COMP}-other.${gone}-j0.mp4`, `.${COMP}.${other}-j1.mp4`, `.${COMP}.j0.mp4`];
    for (const f of [...left, ...kept]) writeFileSync(join(OUT, f), 'PART');
    const j = await finished((await render('ok')).id);
    assert.equal(j.status, 'done', j.error ?? '');
    assert.deepEqual(parts().sort(), [...kept].sort());
  });

  test('stopped part way with no earlier render says so, not that one is as it was', async () => {
    rmSync(MP4);
    rmSync(INPUTS);
    const { id } = await render('hang');
    await fakePid();
    await api('POST', `/api/jobs/${id}/cancel`);
    await until(() => !parts().length);
    assert.equal((await job(id)).error, `Cancelled: there was no earlier render, so there is no out/${COMP}.mp4.`);
    assert.ok(!existsSync(MP4));
  });

  test('that fails leaves no browser running, though the browser ignores SIGTERM', async () => {
    const { id } = await render('crash');
    const browser = await strayPid();
    const j = await finished(id);
    assert.equal(j.status, 'error');
    assert.match(j.error ?? '', /^Error: Page crashed!/);
    await until(() => !alive(browser));
    assert.ok(j.log.includes('Stopped 1 process it left running.'), j.log.join('\n'));
    assert.equal(readFileSync(MP4, 'utf8'), 'OLD');
  });

  test('killed while a process it started holds its output open ends, and that process goes with it', async () => {
    const { id } = await render('held');
    const kept = await strayPid();
    const pid = await fakePid();
    // It said it failed: what it has running is noted then.
    await until(async () => (await job(id)).log.includes('Error: the model failed to load'));
    process.kill(pid, 'SIGTERM');
    // Over when the fake exits, though its output stays open.
    const j = await finished(id);
    assert.equal(j.status, 'error');
    assert.equal(j.error, `Stopped by SIGTERM before it finished: out/${COMP}.mp4 is as it was.`);
    assert.ok(j.log.includes('Stopped 1 process it left running.'), j.log.join('\n'));
    await until(() => !alive(kept));
    assert.equal(readFileSync(MP4, 'utf8'), 'OLD');
    assert.deepEqual(parts(), []);
  });

  test("reads its last line, which a process it started writes after it exits, though the server's loop stalls past the grace", async () => {
    const { id } = await render('late');
    await fakePid();
    // The server's own handle on the run: busy from its exit until long after the line is written and the grace is up.
    const kid = (globalThis as { __voStudioKids?: Map<string, { child: ChildProcess }> }).__voStudioKids?.get(id)?.child;
    assert.ok(kid);
    kid.on('exit', () => {
      for (const t0 = Date.now(); Date.now() - t0 < 1000; );
    });
    writeFileSync(GO, '');
    const j = await finished(id);
    await strayPid();
    assert.equal(j.status, 'done', j.error ?? '');
    assert.equal(readFileSync(MP4, 'utf8'), 'NEW');
    assert.deepEqual(parts(), []);
  });

  test('keeps what remotion makes in tmp in a directory of its own in out/.tmp, gone once the render ends: done, failed or cancelled', async () => {
    process.env.FAKE_TMP = '1';
    try {
      for (const [mode, end] of [['ok', 'done'], ['full', 'error'], ['hang', 'cancelled']] as const) {
        const { id } = await render(mode);
        const made = await until(() => existsSync(TMPF) && readFileSync(TMPF, 'utf8'));
        madeInTmp.add(made);
        const own = dirname(made);
        // On the disk: Chrome keeps the frames it hands back in tmp, and a /tmp near its quota failed renders.
        assert.equal(dirname(own), join(OUT, '.tmp'), made);
        assert.match(basename(own), /^vo-studio-render-/);
        if (end === 'cancelled') {
          await fakePid();
          await api('POST', `/api/jobs/${id}/cancel`);
        }
        await until(() => !existsSync(own));
        assert.equal((await finished(id)).status, end);
      }
    } finally {
      delete process.env.FAKE_TMP;
    }
  });

  test('that fails over the disk quota says so plainly, then the raw text', async () => {
    const j = await finished((await render('full')).id);
    assert.equal(j.status, 'error');
    const [plain, raw] = (j.error ?? '').split('\n');
    assert.equal(plain, `Over the disk quota in ${tmpdir()}, where a render keeps its frames: free some space and run it again.`);
    assert.equal(raw, `Error: EDQUOT: disk quota exceeded, write '${FRAME}'`);
  });

  test("its progress counts the encode, which goes on after every frame is rendered", async () => {
    const { id } = await render('encode');
    await fakePid();
    const at = await until(async () => ((j) => j.log.includes('Encoded 1/3') && j)(await job(id)));
    assert.ok(at.progress > 0.85 && at.progress < 1, String(at.progress));
    writeFileSync(GO, '');
    assert.equal((await finished(id)).progress, 1);
  });
});

describe('a render edited while it ran', () => {
  const TWO = '# T1 Test Video\n\n## S1 · Opening %%scene:opening%%\n\nSmall steps add up fast.\n\n## S2 · Close %%scene:close%%\n\nGood luck.\n';
  const pill = (id: string) => ({ id, type: 'pill', x: 960, y: 540, w: 300, h: 80, rotation: 0, scale: 1, opacity: 1, text: 'CLIMB', tone: 'accent', size: 40 });
  const editSidecar = (f: (l: LessonDoc) => void) => {
    const l = JSON.parse(readFileSync(SIDECAR, 'utf8')) as LessonDoc;
    f(l);
    writeJson(SIDECAR, l);
  };
  const bundledIt = (id: string) => (writeFileSync(BUNDLE, ''), until(async () => (await job(id)).log.includes('Rendered 0/3')));
  beforeEach(() =>
    lesson(TWO, (l) => {
      l.scenes.opening.elements = [pill('p1') as never];
      l.scenes.close.elements = [pill('p2') as never];
    }),
  );

  test('a save to one scene during the master turns only that scene out of date', async () => {
    const { id } = await render('bundle', 'Ed-T1-Video-master');
    await fakePid();
    await bundledIt(id);
    // After the bundle: the master shows close as it is, and opening as it was.
    editSidecar((l) => void ((l.scenes.opening.elements[0] as { x: number }).x += 40));
    writeFileSync(GO, '');
    const j = await finished(id);
    assert.equal(j.status, 'done', j.error ?? '');
    assert.equal(status().video!.final, 'stale');
    assert.deepEqual(rendered(), { opening: 'stale', close: 'current' });
    assert.deepEqual(j.warnings, ['Edited while it rendered, so it may not show the edit and is not counted as current for scene “S1 · Opening”: render again.']);
  });

  test("a scene the master's save changed is out of date though its own render is current", async () => {
    const own = await finished((await render('ok', 'Ed-T1-opening')).id);
    assert.equal(own.status, 'done', own.error ?? '');
    const { id } = await render('bundle', 'Ed-T1-Video-master');
    await fakePid();
    editSidecar((l) => void ((l.scenes.opening.elements[0] as { text: string }).text = 'TRIED'));
    await bundledIt(id);
    editSidecar((l) => void ((l.scenes.opening.elements[0] as { text: string }).text = 'CLIMB'));
    writeFileSync(GO, '');
    assert.equal((await finished(id)).status, 'done');
    assert.deepEqual(rendered(), { opening: 'stale', close: 'current' });
  });

  test('an edit saved before remotion bundles and undone before it ends is in the video, so the render is out of date', async () => {
    const { id } = await render('bundle');
    await fakePid();
    const was = readFileSync(SIDECAR, 'utf8');
    // The author tries something a second after clicking Render, remotion bundles it, and Ctrl+Z puts it back.
    editSidecar((l) => void ((l.scenes.opening.elements[0] as { text: string }).text = 'TRIED'));
    await bundledIt(id);
    writeFileSync(SIDECAR, was);
    writeFileSync(GO, '');
    const j = await finished(id);
    assert.equal(j.status, 'done', j.error ?? '');
    assert.ok(readFileSync(MP4, 'utf8').includes('TRIED'), 'the video shows the edit');
    assert.equal(rendered().opening, 'stale');
    assert.equal(j.warnings?.length, 1);
  });

  test('with nothing saved while it ran, it is current', async () => {
    const { id } = await render('bundle', 'Ed-T1-Video-master');
    await fakePid();
    await bundledIt(id);
    writeFileSync(GO, '');
    const j = await finished(id);
    assert.equal(j.warnings, undefined);
    assert.equal(status().video!.final, 'current');
    assert.deepEqual(rendered(), { opening: 'current', close: 'current' });
  });
});

describe('Cancel', () => {
  test('stops a running render at once: the part it made goes and nothing is recorded', async () => {
    const { id } = await render('hang');
    const pid = await fakePid();
    const made = parts();
    const r = await api('POST', `/api/jobs/${id}/cancel`);
    assert.equal(r.status, 200);
    assert.equal((r.body as Job).status, 'cancelled');
    await until(() => !alive(pid));
    await until(() => !parts().length);
    const j = await job(id);
    assert.equal(j.status, 'cancelled');
    assert.equal(j.error, `Cancelled: out/${COMP}.mp4 is as it was.`);
    assert.deepEqual(made, [`.${COMP}.${process.pid}-${id}.mp4`]);
    assert.equal(readFileSync(MP4, 'utf8'), 'OLD');
    assert.equal(readFileSync(INPUTS, 'utf8'), 'old\n');
  });

  test('kills a render that hangs on SIGTERM, as remotion can, a few seconds later', async () => {
    const { id } = await render('stubborn');
    const pid = await fakePid();
    await api('POST', `/api/jobs/${id}/cancel`);
    await sleep(500);
    assert.ok(alive(pid), 'still there just after: it was asked first');
    await until(() => !alive(pid), 6000);
    await until(() => !parts().length);
    assert.equal((await job(id)).status, 'cancelled');
    assert.equal(readFileSync(MP4, 'utf8'), 'OLD');
  });

  test('leaves no browser running, though it ignores SIGTERM', async () => {
    const { id } = await render('stray');
    const browser = await strayPid();
    await fakePid();
    await api('POST', `/api/jobs/${id}/cancel`);
    await until(() => !alive(browser));
    await until(() => !parts().length);
    assert.equal((await job(id)).status, 'cancelled');
  });

  test('leaves a finished render as it was', async () => {
    const { id } = await render('ok');
    await finished(id);
    const r = await api('POST', `/api/jobs/${id}/cancel`);
    assert.equal((r.body as Job).status, 'done');
    assert.equal(readFileSync(MP4, 'utf8'), 'NEW');
  });

  test('frees the composition for the next render', async () => {
    const { id } = await render('hang');
    await fakePid();
    await api('POST', `/api/jobs/${id}/cancel`);
    const j = await finished((await render('ok')).id);
    assert.equal(j.status, 'done', j.error ?? '');
    assert.equal(readFileSync(MP4, 'utf8'), 'NEW');
  });
});

describe('the master (Ed-<Video>-Video-master)', () => {
  const MASTER = 'Ed-T1-Video-master';
  const scene = (n: number, id: string, title: string, vo: string) => `## S${n} · ${title} %%scene:${id}%%\n\n${vo}\n\n`;
  const VOS = { opening: 'Small steps add up fast.', ladder: 'Climb the first, then rest on the second.', recap: 'So to recap.', bonus: 'One more thing.', close: 'Good luck.' };
  const pill = { id: 'p1', type: 'pill', x: 960, y: 540, w: 300, h: 80, rotation: 0, scale: 1, opacity: 1, text: 'CLIMB', tone: 'accent', size: 40 };
  /** A take of `id`, with the aligner's words for `said` when given. */
  const take = (l: LessonDoc, id: string, read: string, said?: string) => {
    mkdirSync(VO, { recursive: true });
    writeFileSync(join(VO, `${id}.m4a`), 'take');
    l.scenes[id].audio = { src: `vo/T1/${id}.m4a`, duration: 4, read: readKey(read) };
    if (!said) return;
    const words = said.split(' ').map((w, k) => ({ word: w.replace(/[.,]/g, ''), start: 0.3 + k * 0.4, end: 0.6 + k * 0.4 }));
    writeFileSync(join(VO, `${id}.words.json`), JSON.stringify({ engine: 'qwen', duration: 4, words }));
    l.scenes[id].audio!.words = `vo/T1/${id}.words.json`;
  };
  const master = (anyway?: boolean) => {
    process.env.FAKE_REMOTION = 'ok';
    return api('POST', '/api/render', { comp: MASTER, ...(anyway ? { anyway } : {}) });
  };

  test('that is ready to publish renders without asking', async () => {
    lesson(ONE, (l) => {
      l.scenes.opening.elements = [pill as never];
      take(l, 'opening', VOS.opening, VOS.opening);
    });
    assert.equal(loadLesson('T1').lesson.scenes.opening.timing.source, 'aligned');
    const r = await master();
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal((await finished((r.body as Job).id)).status, 'done');
  });

  test("lists, before it starts, everything a published video shouldn't carry; anyway renders it", async () => {
    const ids = Object.keys(VOS) as (keyof typeof VOS)[];
    const md = `# T1 Test Video\n\n${ids.map((id, i) => scene(i + 1, id, id[0].toUpperCase() + id.slice(1), VOS[id])).join('')}`;
    lesson(md, (l) => {
      for (const id of ['opening', 'ladder', 'bonus', 'close']) l.scenes[id].elements = [{ ...pill, id: `p-${id}` } as never];
      // Recorded when the scene read other words; aligned to those words.
      take(l, 'opening', 'Small steps on your path add up fast.', 'Small steps on your path add up fast.');
      // Aligned to words the scene doesn't have: the alignment isn't used.
      take(l, 'ladder', VOS.ladder, 'Something else entirely was said in this take today.');
      take(l, 'bonus', VOS.bonus);
      take(l, 'close', VOS.close, VOS.close);
      l.video.exclude = ['close'];
      l.video.outro = null;
    });
    assert.equal(loadLesson('T1').lesson.scenes.ladder.timing.source, 'recorded');
    const r = await master();
    assert.equal(r.status, 409);
    assert.deepEqual((r.body as { checks: string[] }).checks, [
      "The outro is off: this project's videos end on test.outro.",
      'Left out of the video: S5 · Close.',
      'Nothing staged: S3 · Recap.',
      'No take: S3 · Recap.',
      'A take recorded for other words than the scene has now: S1 · Opening.',
      "An alignment not used (cues timed by the take's length; Voiceover says why): S2 · Ladder.",
      'A take not aligned (cues timed by its length): S4 · Bonus.',
    ]);
    const jobs = (await api('GET', '/api/jobs')).body as { jobs: { label: string; status: string }[] };
    assert.ok(!jobs.jobs.some((j) => j.label === `Render ${MASTER}` && j.status === 'running'), 'not started');
    // The preview is for checking: it doesn't ask.
    process.env.FAKE_REMOTION = 'ok';
    const preview = await api('POST', '/api/render', { comp: 'Ed-T1-Video' });
    assert.equal(preview.status, 200, JSON.stringify(preview.body));
    await finished((preview.body as Job).id);
    const anyway = await master(true);
    assert.equal(anyway.status, 200, JSON.stringify(anyway.body));
    assert.equal((await finished((anyway.body as Job).id)).status, 'done');
  });

  test("lists the check's warnings too, which Jobs shows after a render", async () => {
    // A pill that comes on at a cue the VO doesn't have: the check warns that nothing plays there.
    lesson(ONE, (l) => {
      l.scenes.opening.elements = [{ ...pill, enter: { cue: 'later', preset: 'pop' } } as never];
      take(l, 'opening', VOS.opening, VOS.opening);
    });
    const waits = 'T1/opening: waits on cue(s) not in the VO yet: @later';
    const r = await master();
    assert.equal(r.status, 409, JSON.stringify(r.body));
    assert.deepEqual((r.body as { checks: string[] }).checks, [waits]);
    const anyway = await master(true);
    assert.equal(anyway.status, 200, JSON.stringify(anyway.body));
    assert.deepEqual((await finished((anyway.body as Job).id)).warnings, [waits]);
  });

  test('of a video with no outro asks nothing of it in a project whose videos have none', async () => {
    const { installProject, projectConfig } = await import('../../src/plugin/registry');
    const config = projectConfig();
    lesson(ONE, (l) => {
      l.scenes.opening.elements = [pill as never];
      take(l, 'opening', VOS.opening, VOS.opening);
      l.video.outro = null;
    });
    assert.deepEqual(((await master()).body as { checks: string[] }).checks, ["The outro is off: this project's videos end on test.outro."]);
    installProject({ ...config, outro: null });
    try {
      const r = await master();
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.equal((await finished((r.body as Job).id)).status, 'done');
    } finally {
      installProject(config);
    }
  });
});

describe('the check before a render', () => {
  /** A pill that waits on a cue its scene's VO doesn't have: the check warns of it, at its scene. */
  const waiting =(id: string) => ({ id: `p-${id}`, type: 'pill', x: 960, y: 540, w: 300, h: 80, rotation: 0, scale: 1, opacity: 1, text: `${id} now`, tone: 'accent', size: 40, enter: { cue: `later-${id}`, preset: 'pop' } });
  const TWO = `${ONE}\n## S2 · Close %%scene:Close%%\n\nGood luck.\n`;
  const warned = async (comp: string) => {
    process.env.FAKE_REMOTION = 'ok';
    const r = await api('POST', '/api/render', { comp, anyway: true });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return ((await finished((r.body as Job).id)).warnings ?? []).map((w) => w.split(':')[0]);
  };

  test("of one scene warns of that scene's problems, not the video's; of the video, of every scene it plays", async () => {
    lesson(TWO, (l) => {
      l.scenes.opening.elements = [waiting('opening') as never];
      l.scenes.Close.elements = [waiting('Close') as never];
    });
    assert.deepEqual(await warned(COMP), ['T1/opening']);
    // A scene id with capitals is checked as any other.
    assert.deepEqual(await warned('Ed-T1-Close'), ['T1/Close']);
    assert.deepEqual(await warned('Ed-T1-Video'), ['T1/opening', 'T1/Close']);
    lesson(TWO, (l) => {
      l.scenes.opening.elements = [waiting('opening') as never];
      l.scenes.Close.elements = [waiting('Close') as never];
      l.video.exclude = ['Close'];
    });
    assert.deepEqual(await warned('Ed-T1-Video'), ['T1/opening']);
  });

  test('refuses scene ids that would register one composition twice, which Remotion refuses every render for', async () => {
    lesson(`${ONE}\n## S2 · Close %%scene:a_b%%\n\nGood luck.\n\n## S3 · Again %%scene:a-b%%\n\nAgain.\n`);
    process.env.FAKE_REMOTION = 'ok';
    const r = await api('POST', '/api/render', { comp: COMP });
    assert.equal(r.status, 422);
    assert.match((r.body as { error: string }).error, /scene ids "a_b" and "a-b" both render as Ed-T1-a-b/);
  });
});

describe('a video whose script is named with a dotted code', () => {
  // A file name's code gives the id with its dots made dashes (T1.L2 is T1-L2), so the id is one a composition takes
  // as it is. Its compositions register as Ed-T1-L2-<scene>, and a render of one is that video's, checked as any
  // other: not T1's, though they start with T1's prefix too.
  const DOTTED = 'scripts/T1.L2 Dotted Video.md';
  const MD = '# T1.L2 Dotted Video\n\n## S1 · Opening %%scene:opening%%\n\nSmall steps add up fast.\n';
  const SIDE = join(ROOT, 'content/videos/T1-L2.json');
  beforeEach(() => {
    writeFileSync(join(ROOT, DOTTED), MD);
    rmSync(SIDE, { force: true });
    writeJson(SIDE, loadLesson('T1-L2').lesson);
  });
  after(() => {
    rmSync(join(ROOT, DOTTED), { force: true });
    rmSync(SIDE, { force: true });
  });

  test('its master asks first, and its staging out of step is refused', async () => {
    process.env.FAKE_REMOTION = 'ok';
    const master = await api('POST', '/api/render', { comp: 'Ed-T1-L2-Video-master' });
    assert.equal(master.status, 409, JSON.stringify(master.body));
    assert.ok((master.body as { checks: string[] }).checks.includes('No take: S1 · Opening.'), JSON.stringify(master.body));
    writeFileSync(join(ROOT, DOTTED), `${MD}\n## S2 · Close %%scene:close%%\n\nGood luck.\n`);
    for (const comp of ['Ed-T1-L2-opening', 'Ed-T1-L2-Video']) {
      const r = await api('POST', '/api/render', { comp, anyway: true });
      assert.equal(r.status, 422, `${comp}: ${JSON.stringify(r.body)}`);
      assert.match((r.body as { error: string }).error, /its staging \(content\/videos\/T1-L2\.json\) is out of step/);
    }
  });
});

describe("two videos, one's id the start of the other's (T2 and T2-L2)", () => {
  // Ed-T2-L2-opening starts with T2's prefix (Ed-T2-) and with T2-L2's (Ed-T2-L2-), and T2 comes first in the list of
  // videos. It is T2-L2's, whose prefix is the longer (comp-id.ts).
  const SCRIPTS: [string, string][] = [
    ['T2', 'scripts/T2 Short Video.md'],
    ['T2-L2', 'scripts/T2-L2 Hyphen Video.md'],
  ];
  const md = (id: string) => `# ${id} Video\n\n## S1 · Opening %%scene:opening%%\n\nSmall steps add up fast.\n`;
  const side = (id: string) => join(ROOT, `content/videos/${id}.json`);
  beforeEach(() => {
    for (const [id, file] of SCRIPTS) {
      writeFileSync(join(ROOT, file), md(id));
      rmSync(side(id), { force: true });
      writeJson(side(id), loadLesson(id).lesson);
    }
  });
  after(() => {
    for (const [id, file] of SCRIPTS) {
      rmSync(join(ROOT, file), { force: true });
      rmSync(side(id), { force: true });
    }
  });

  test("a render of T2-L2's scene is recorded and checked as T2-L2's, not T2's", async () => {
    const r = await render('ok', 'Ed-T2-L2-opening');
    assert.equal((await finished(r.id)).status, 'done');
    // Recorded from T2-L2's scene, so the homepage calls it current.
    const st = overview({ components: {}, layouts: {}, templates: {} }).units.flatMap((u) => u.lessons).find((l) => l.id === 'T2-L2')!;
    assert.equal(st.scenes!.find((x) => x.id === 'opening')!.rendered, 'current');
    // T2-L2's staging out of step is refused, though T2's is in step.
    writeFileSync(join(ROOT, SCRIPTS[1][1]), `${md('T2-L2')}\n## S2 · Close %%scene:close%%\n\nGood luck.\n`);
    const refused = await api('POST', '/api/render', { comp: 'Ed-T2-L2-opening', anyway: true });
    assert.equal(refused.status, 422, JSON.stringify(refused.body));
    assert.match((refused.body as { error: string }).error, /its staging \(content\/videos\/T2-L2\.json\) is out of step/);
  });
});

describe('a sidecar out of step with its script', () => {
  test('is refused for any composition, as the storyboard refuses it', async () => {
    // The script changed on disk (a cue and a scene added outside the editor) and nothing synced the sidecar.
    writeFileSync(join(ROOT, REL), `${ONE.replace('fast', '%%cue:three%%fast')}\n## S2 · Close %%scene:close%%\n\nGood luck.\n`);
    process.env.FAKE_REMOTION = 'ok';
    for (const comp of [COMP, 'Ed-T1-Video', 'Ed-T1-Video-master']) {
      const r = await api('POST', '/api/render', { comp, anyway: true });
      assert.equal(r.status, 422, comp);
      assert.equal(
        (r.body as { error: string }).error,
        [
          `Not rendering ${comp}: its staging (content/videos/T1.json) is out of step with ${REL}, so it would not show the script as it is:`,
          '  scene opening: @three in the script, not in the sidecar',
          '  scene close: in the script, not in the sidecar',
          'Open the video in the editor, or run `vo-studio sync T1`, then render again.',
        ].join('\n'),
      );
    }
    assert.equal(readFileSync(MP4, 'utf8'), 'OLD');
  });

  test('is not one whose script only had a heading retitled: no render draws a heading', async () => {
    writeFileSync(join(ROOT, REL), ONE.replace('S1 · Opening', 'S1 · Every step counts'));
    process.env.FAKE_REMOTION = 'ok';
    for (const comp of [COMP, 'Ed-T1-Video', 'Ed-T1-Video-master']) {
      const r = await api('POST', '/api/render', { comp, anyway: true });
      assert.equal(r.status, 200, `${comp}: ${JSON.stringify(r.body)}`);
      assert.equal((await finished((r.body as Job).id)).status, 'done', comp);
    }
  });
});
