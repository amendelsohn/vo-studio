// Opening a video, against the real store and the editor's real server on a scratch project (its own scripts and
// staging): what an open writes, and a URL naming a video the project doesn't have.
// Run:
//   node scripts/test.mjs editor/src/open-lesson.test.mts
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { dirname, join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import type { LessonDoc } from '../../src/doc/types.ts';
import { scratchDir } from '../server/test-scratch.ts';

const SCRATCH = scratchDir('open');
const ROOT = SCRATCH.dir;
const LESSONS = join(ROOT, 'content/videos');
const SCRIPT = join(ROOT, 'scripts/Sandbox/T61 Opening.md');
const SIDECAR = join(LESSONS, 'T61.json');
const MD = `# Opening

## S1 · Pricing a part %%scene:one%%

Here is a %%cue:kit%%kit of four. It %%cue:costs%%costs three.
`;

// The stand-in browser takes fetch away; these calls go to the scratch server.
const realFetch = globalThis.fetch;
await import('./test-browser.ts');
const g = globalThis as Record<string, unknown>;
g.sessionStorage = { getItem: () => null, setItem: () => undefined, removeItem: () => undefined };
// The store follows the URL on hashchange: keep the listener to run it by hand.
const listeners: Record<string, (() => void)[]> = {};
g.addEventListener = (type: string, fn: () => void) => void (listeners[type] ??= []).push(fn);
const S = await import('./store.ts');
const st = () => S.useStore.getState();

let server: Server;
let at = '';
/** The requests for a video the store made, as `PUT /api/lesson/T61`. */
const sent: string[] = [];
const flashes: string[] = [];
const sidecar = () => JSON.parse(readFileSync(SIDECAR, 'utf8')) as LessonDoc;
/** Open T61 (or `id`) and let any save it starts go out: the writes it made. */
const open = async (id = 'T61') => {
  sent.length = 0;
  await st().openLesson(id);
  await st().saveNow();
  return sent.filter((r) => r.startsWith('PUT'));
};

before(async () => {
  for (const d of ['components', 'layouts', 'templates']) mkdirSync(join(ROOT, 'content/library', d), { recursive: true });
  mkdirSync(LESSONS, { recursive: true });
  mkdirSync(join(ROOT, 'public'), { recursive: true });
  mkdirSync(dirname(SCRIPT), { recursive: true });
  writeFileSync(SCRIPT, MD);
  type Handle = (q: IncomingMessage, s: ServerResponse) => Promise<boolean>;
  // The server serves the project VO_STUDIO_PROJECT names as its paths are first imported, unlocked.
  process.env.VO_STUDIO_PROJECT = ROOT;
  delete process.env.VO_STUDIO_LOCKED;
  const { handle } = (await import('../server/api.ts')) as { handle: Handle };
  server = createServer((q, s) => void handle(q, s).then((ok) => ok || ((s.statusCode = 404), s.end())));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  at = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  // The store's calls are relative, as from the editor page.
  globalThis.fetch = (async (u: string, init?: RequestInit) => {
    const path = u.split('?')[0];
    if (path.startsWith('/api/lesson/')) sent.push(`${init?.method ?? 'GET'} ${path}`);
    return realFetch(u.startsWith('/') ? at + u : u, init);
  }) as typeof fetch;
  S.useStore.setState({ flash: (m: string) => void flashes.push(m) } as never);
  await st().init();
});

after(() => {
  server?.close();
  globalThis.fetch = realFetch;
  SCRATCH.remove();
});

/** The address bar showing `hash`. */
const goTo = (hash: string) => Object.assign(location, { hash, href: `http://x/${hash}` });

describe('a URL naming a video the project lacks', () => {
  test('loads the homepage, saying so, and no other video opens or is written in its place', async () => {
    // The last video open in this browser, and the first the project lists: neither stands in for it.
    localStorage.setItem('vo-studio.lesson', 'T61');
    goTo('#T99/stage/one');
    sent.length = 0;
    S.useStore.setState({ ready: false, home: false } as never);
    await st().init();
    assert.deepEqual([st().home, st().ready, st().lessonId], [true, true, null]);
    assert.deepEqual(flashes, ['No video T99 here.']);
    assert.deepEqual(sent, []);
    // Typed in the address bar later: the same, and the editor stays where it was.
    goTo('#T98/script');
    for (const f of listeners.hashchange ?? []) f();
    // It asks the server for the videos again first.
    for (const t0 = Date.now(); flashes.length < 2 && Date.now() - t0 < 5000; ) await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(flashes, ['No video T99 here.', 'No video T98 here.']);
    assert.deepEqual([st().home, st().lessonId, sent], [true, null, []]);
    goTo('');
  });
});

describe('what opening a video writes', () => {
  test('a video with no sidecar yet: the first open writes it', async () => {
    assert.ok(!existsSync(SIDECAR));
    assert.deepEqual(await open(), ['PUT /api/lesson/T61']);
    assert.deepEqual(Object.keys(sidecar().scenes.one.timing.frames), ['kit', 'costs']);
  });

  test('a sidecar in step with its script: opening it again writes nothing', async () => {
    const was = readFileSync(SIDECAR, 'utf8');
    const mtime = statSync(SIDECAR).mtimeMs;
    assert.deepEqual(await open(), []);
    assert.equal(readFileSync(SIDECAR, 'utf8'), was);
    assert.equal(statSync(SIDECAR).mtimeMs, mtime);
    assert.equal(st().save, 'saved');
  });

  test('a script changed outside the editor: the open writes the staging re-timed to it, once', async () => {
    const was = sidecar().scenes.one.timing.frames.costs;
    // Another editor: words before @costs, and a new cue.
    writeFileSync(SCRIPT, MD.replace('It %%cue:costs%%costs three.', 'It is a pretty normal kit, and it %%cue:costs%%costs three. %%cue:done%%Done.'));
    assert.deepEqual(await open(), ['PUT /api/lesson/T61']);
    const frames = sidecar().scenes.one.timing.frames;
    assert.ok(frames.costs > was);
    assert.ok('done' in frames);
    // Written, it is in step: the next open writes nothing.
    assert.deepEqual(await open(), []);
  });
});

describe('a URL naming a video this tab has not listed', () => {
  const typed = async (hash: string, done: () => boolean) => {
    goTo(hash);
    for (const f of listeners.hashchange ?? []) f();
    for (const t0 = Date.now(); !done() && Date.now() - t0 < 5000; ) await new Promise((r) => setTimeout(r, 10));
  };

  test('made in another tab since: listed again and opened, not called missing', async () => {
    flashes.length = 0;
    const made = await realFetch(`${at}/api/lessons`, {
      method: 'POST',
      headers: { 'X-Vo-Studio-Editor': '1', 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'T62', title: 'Made Elsewhere', dir: 'Sandbox' }),
    });
    assert.equal(made.status, 200);
    // The file ends at its scene's heading: a scene added after it has one blank line above it, not two.
    assert.equal(readFileSync(join(ROOT, 'scripts/Sandbox/T62 Made Elsewhere.md'), 'utf8'), '# Made Elsewhere\n\n## S1 · Opening %%scene:opening%%\n');
    assert.ok(!st().lessons.some((l) => l.id === 'T62'));
    await typed('#T62/script', () => st().lessonId === 'T62');
    assert.equal(st().lessonId, 'T62');
    assert.ok(st().lessons.some((l) => l.id === 'T62'));
    assert.deepEqual(flashes, []);
    await st().saveNow();
    goTo('');
  });

  test('one the project lacks still: the editor stays where it was, breadcrumbs and all', async () => {
    flashes.length = 0;
    const trail = [
      { mode: 'script', sceneId: 'opening', label: 'S1 · Opening' },
      { mode: 'layouts', sceneId: 'opening', lib: { kind: 'layout', id: 'ly-x' }, label: 'X' },
    ];
    S.useStore.setState({ trail } as never);
    const was = st().lessonId;
    await typed('#T97/script', () => flashes.length > 0);
    assert.deepEqual(flashes, ['No video T97 here.']);
    assert.equal(st().lessonId, was);
    assert.deepEqual(st().trail, trail);
    goTo('');
  });
});

describe('a URL naming no mode', () => {
  const MODES = "a URL's modes are script, stage, layouts, components, voice and video.";

  test('on load: the video and scene open in the last mode used, and a flash lists the modes', async () => {
    flashes.length = 0;
    localStorage.setItem('vo-studio.mode', 'script');
    goTo('#T61/voiceover/one');
    S.useStore.setState({ ready: false, home: false } as never);
    await st().init();
    assert.deepEqual([st().lessonId, st().mode, st().sceneId, st().ready], ['T61', 'script', 'one', true]);
    assert.deepEqual(flashes, [`No mode voiceover: ${MODES}`]);
    await st().saveNow();
  });

  test('a mode the URL names on load is the last one used: a URL with none, in a new tab, opens it', async () => {
    flashes.length = 0;
    localStorage.setItem('vo-studio.mode', 'script');
    goTo('#T61/stage/one');
    S.useStore.setState({ ready: false, home: false } as never);
    await st().init();
    assert.equal(st().mode, 'stage');
    assert.equal(localStorage.getItem('vo-studio.mode'), 'stage');
    goTo('#T61/voiceover/one');
    S.useStore.setState({ ready: false, home: false, mode: 'script' } as never);
    await st().init();
    assert.equal(st().mode, 'stage');
    assert.deepEqual(flashes, [`No mode voiceover: ${MODES}`]);
    await st().saveNow();
  });

  test('typed later: the editor stays in the mode it is in, and says the same; a mode there is still followed', async () => {
    flashes.length = 0;
    S.useStore.setState({ mode: 'stage' } as never);
    goTo('#T61/vo/one');
    for (const f of listeners.hashchange ?? []) f();
    for (const t0 = Date.now(); !flashes.length && Date.now() - t0 < 5000; ) await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(flashes, [`No mode vo: ${MODES}`]);
    assert.equal(st().mode, 'stage');
    goTo('#T61/voice/one');
    for (const f of listeners.hashchange ?? []) f();
    for (const t0 = Date.now(); st().mode !== 'voice' && Date.now() - t0 < 5000; ) await new Promise((r) => setTimeout(r, 10));
    assert.equal(st().mode, 'voice');
    assert.equal(flashes.length, 1);
    await st().saveNow();
    goTo('');
  });
});

describe('a video whose staging file is gone when it opens (a reload while it was)', () => {
  const git = (...args: string[]) => {
    const r = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  /** A video's script in the scratch project, and its staging file. */
  const lesson = (id: string) => {
    writeFileSync(SCRIPT.replace('T61 Opening', `${id} Opening`), MD);
    return join(LESSONS, `${id}.json`);
  };

  test('one this server wrote: the open writes nothing, and Start the staging empty writes it', async () => {
    assert.deepEqual(await open(), []);
    unlinkSync(SIDECAR);
    assert.deepEqual(await open(), []);
    assert.deepEqual([existsSync(SIDECAR), st().conflict.sidecar, st().goneNoCopy, st().save], [false, 'gone', true, 'error']);
    st().resolveClash('sidecar', '*', 'theirs');
    await st().saveNow();
    assert.deepEqual([existsSync(SIDECAR), st().conflict.sidecar, st().save], [true, false, 'saved']);
    assert.deepEqual(sidecar().scenes.one.elements, []);
  });

  test('one git has on another branch (a branch switch while the editor was closed): the same', async () => {
    const side = lesson('T63');
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 'Author');
    git('config', 'user.email', 'author@example.com');
    git('config', 'commit.gpgsign', 'false');
    git('commit', '-q', '--allow-empty', '-m', 'start');
    git('switch', '-q', '-c', 'staged');
    writeFileSync(side, readFileSync(SIDECAR, 'utf8').replaceAll('T61', 'T63'));
    git('add', '--', side);
    git('commit', '-q', '-m', 'T63 staging');
    git('switch', '-q', 'main');
    assert.ok(!existsSync(side));
    assert.deepEqual(await open('T63'), []);
    assert.deepEqual([existsSync(side), st().conflict.sidecar, st().goneNoCopy], [false, 'gone', true]);
  });

  test('a new video that never had one: the open writes it, as before', async () => {
    const side = lesson('T64');
    assert.deepEqual(await open('T64'), ['PUT /api/lesson/T64']);
    assert.deepEqual([existsSync(side), st().conflict.sidecar, st().save], [true, false, 'saved']);
  });
});
