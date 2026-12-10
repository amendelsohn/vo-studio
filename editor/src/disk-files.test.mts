// A video's files changing under it while it is open (made unreadable, deleted, put back), against the real store and
// the editor's real server on a scratch project (its own scripts and staging).
// Run:
//   node scripts/test.mjs editor/src/disk-files.test.mts
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { dirname, join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import type { DocElement, LessonDoc } from '../../src/doc/types.ts';
import { scenesOf, type ScriptDoc } from '../shared/script-md.ts';
import { scratchDir } from '../server/test-scratch.ts';

const SCRATCH = scratchDir('disk');
const ROOT = SCRATCH.dir;
const LESSONS = join(ROOT, 'content/videos');
const SCRIPT = join(ROOT, 'scripts/Sandbox/T71 Disk.md');
const SIDECAR = join(LESSONS, 'T71.json');
const MD = `# Disk

## S1 · Pricing a part %%scene:one%%

Here is a %%cue:kit%%kit of four. It %%cue:costs%%costs three.
`;

// The stand-in browser takes fetch away; these calls go to the scratch server.
const realFetch = globalThis.fetch;
await import('./test-browser.ts');
const g = globalThis as Record<string, unknown>;
g.sessionStorage = { getItem: () => null, setItem: () => undefined, removeItem: () => undefined };
// The store looks at the disk on focus: keep the listeners to run them by hand.
const listeners: Record<string, (() => void)[]> = {};
g.addEventListener = (type: string, fn: () => void) => void (listeners[type] ??= []).push(fn);
const S = await import('./store.ts');
const D = await import('./dialog.tsx');
const { api } = await import('./api.ts');
const st = () => S.useStore.getState();

let server: Server;
let at = '';
/** Requests out and not yet answered. */
let open = 0;
/** The next staging save's answer is lost: the server gets it and does it, and the store sees the connection fail. */
let loseNext = false;
/** Runs once the server has done a staging save, before the store has its answer: an edit made while the save is out. */
let whileOut: (() => void) | null = null;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Until every request the store made has its answer, and nothing new went out. */
const idle = async () => {
  for (let quiet = 0; quiet < 3; ) {
    await sleep(15);
    quiet = open ? 0 : quiet + 1;
  }
};
/** The window gets focus: the store looks at the disk. */
const focus = async () => {
  for (const f of listeners.focus ?? []) f();
  await idle();
};
const txt = (id: string, x = 100) => ({ id, type: 'text', text: id, size: 60, x, y: 100, w: 600, h: 100, rotation: 0, scale: 1, opacity: 1 }) as unknown as DocElement;
const add = (id: string, x?: number) => st().edit((d) => void (d.lesson as LessonDoc).scenes.one.elements.push(txt(id, x)));
const here = () => st().doc.lesson?.scenes.one.elements.map((e) => e.id) ?? [];
const onDisk = () => (JSON.parse(readFileSync(SIDECAR, 'utf8')) as LessonDoc).scenes.one.elements.map((e) => e.id);
const addVO = (text: string) => st().edit((d) => void (d.script && scenesOf(d.script).find((x) => x.id === 'one')?.blocks.push({ kind: 'vo', text })));
/** The scene's last VO paragraph reads `text`. */
const retypeVO = (text: string) =>
  st().edit((d) => {
    ((d.script && scenesOf(d.script).find((x) => x.id === 'one')?.blocks.at(-1)) as { text: string }).text = text;
  });
const setX = (id: string, x: number) =>
  st().edit((d) => {
    ((d.lesson as LessonDoc).scenes.one.elements.find((e) => e.id === id) as { x: number }).x = x;
  });
const xOnDisk = (id: string) => ((JSON.parse(readFileSync(SIDECAR, 'utf8')) as LessonDoc).scenes.one.elements.find((e) => e.id === id) as { x: number }).x;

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
    open++;
    try {
      const res = await realFetch(u.startsWith('/') ? at + u : u, init);
      if (init?.method === 'PUT' && u.startsWith('/api/lesson/')) whileOut?.();
      if (loseNext && init?.method === 'PUT' && u.startsWith('/api/lesson/')) {
        loseNext = false;
        await res.text();
        throw new TypeError('Failed to fetch');
      }
      return res;
    } finally {
      open--;
    }
  }) as typeof fetch;
  S.useStore.setState({ flash: () => undefined } as never);
  await st().init();
  await st().openLesson('T71');
  await st().saveNow();
});

after(() => {
  server?.close();
  globalThis.fetch = realFetch;
  SCRATCH.remove();
});

describe('a staging file that is not valid JSON', () => {
  test('idle: the bar says so, and says all is saved once it is back', async () => {
    add('a1');
    await st().saveNow();
    const good = readFileSync(SIDECAR, 'utf8');
    writeFileSync(SIDECAR, good.slice(0, 200));
    await focus();
    assert.equal(st().save, 'error');
    assert.match(st().saveError ?? '', /T71\.json: not valid JSON/);
    assert.deepEqual(here(), ['a1']);
    writeFileSync(SIDECAR, good);
    await focus();
    assert.deepEqual([st().save, st().saveError], ['saved', null]);
  });

  test('a VO edit saved meanwhile writes nothing, and goes in once the file is back, with no clash with itself', async () => {
    const good = readFileSync(SIDECAR, 'utf8');
    const md = readFileSync(SCRIPT, 'utf8');
    writeFileSync(SIDECAR, good.slice(0, 200));
    addVO('Saved while the staging was bad.');
    await st().saveNow();
    assert.equal(st().save, 'error');
    assert.match(st().saveError ?? '', /^Nothing saved: .*T71\.json: not valid JSON/);
    assert.equal(readFileSync(SCRIPT, 'utf8'), md);
    writeFileSync(SIDECAR, good);
    await focus();
    await st().saveNow();
    assert.deepEqual([st().save, st().conflict.script, st().clashes.script], ['saved', null, []]);
    assert.match(readFileSync(SCRIPT, 'utf8'), /Saved while the staging was bad\.\n$/);
    assert.deepEqual(onDisk(), ['a1']);
  });

  test('a save it stopped goes by itself once a look at the disk finds the file readable, not on the retry timer', async () => {
    const good = readFileSync(SIDECAR, 'utf8');
    writeFileSync(SIDECAR, good.slice(0, 200));
    addVO('Typed while the staging was bad.');
    await st().saveNow();
    assert.match(st().saveError ?? '', /^Nothing saved: .*T71\.json: not valid JSON/);
    writeFileSync(SIDECAR, good);
    await focus();
    assert.deepEqual([st().save, st().saveError], ['dirty', null]);
    await sleep(800);
    await idle();
    assert.deepEqual([st().save, st().conflict.script], ['saved', null]);
    assert.match(readFileSync(SCRIPT, 'utf8'), /Typed while the staging was bad\.\n$/);
  });
});

describe('a staging file that is gone', () => {
  test('idle: nothing is taken in or written until the file is back, and then it merges', async () => {
    add('g1');
    add('g2');
    await st().saveNow();
    const good = readFileSync(SIDECAR, 'utf8');
    unlinkSync(SIDECAR);
    await focus();
    assert.deepEqual([st().conflict.sidecar, st().saveError, st().save], ['gone', 'the staging file is gone', 'error']);
    assert.deepEqual(here(), ['a1', 'g1', 'g2']);
    // A staging edit waits; a script edit still saves, and writes no staging.
    add('g3');
    addVO('Said while the staging was gone.');
    await st().saveNow();
    assert.equal(existsSync(SIDECAR), false);
    assert.match(readFileSync(SCRIPT, 'utf8'), /Said while the staging was gone\.\n$/);
    assert.equal(st().conflict.sidecar, 'gone');
    // Put back as it was (`git stash pop`): the hold clears by itself and the edit made meanwhile saves.
    writeFileSync(SIDECAR, good);
    await focus();
    assert.equal(st().conflict.sidecar, false);
    await st().saveNow();
    assert.deepEqual([st().save, onDisk()], ['saved', ['a1', 'g1', 'g2', 'g3']]);
  });

  test('a staging save that finds it gone holds it, and Put it back writes it', async () => {
    add('g4');
    unlinkSync(SIDECAR);
    await st().saveNow();
    assert.equal(existsSync(SIDECAR), false);
    assert.equal(st().conflict.sidecar, 'gone');
    assert.deepEqual(here(), ['a1', 'g1', 'g2', 'g3', 'g4']);
    st().resolveClash('sidecar', '*', 'mine');
    await st().saveNow();
    assert.deepEqual([st().save, st().conflict.sidecar, onDisk()], ['saved', false, ['a1', 'g1', 'g2', 'g3', 'g4']]);
  });

  test('Start the staging empty takes in nothing staged, as one undo step', async () => {
    unlinkSync(SIDECAR);
    await focus();
    assert.equal(st().conflict.sidecar, 'gone');
    st().resolveClash('sidecar', '*', 'theirs');
    await st().saveNow();
    assert.deepEqual([st().save, st().conflict.sidecar, here(), onDisk()], ['saved', false, [], []]);
    st().undo();
    await st().saveNow();
    assert.deepEqual([here(), onDisk()], [['a1', 'g1', 'g2', 'g3', 'g4'], ['a1', 'g1', 'g2', 'g3', 'g4']]);
  });

  test('opened again while it is gone: nothing is written, and with no copy here there is nothing to put back', async () => {
    const good = readFileSync(SIDECAR, 'utf8');
    unlinkSync(SIDECAR);
    await focus();
    assert.deepEqual([st().conflict.sidecar, st().goneNoCopy], ['gone', false]);
    await st().openLesson('T71');
    await sleep(800);
    await idle();
    assert.deepEqual([existsSync(SIDECAR), st().conflict.sidecar, st().goneNoCopy, st().save, here()], [false, 'gone', true, 'error', []]);
    // Put back (`git stash pop`): it merges in, and the hold goes.
    writeFileSync(SIDECAR, good);
    await focus();
    assert.deepEqual([st().conflict.sidecar, here()], [false, ['a1', 'g1', 'g2', 'g3', 'g4']]);
    await st().saveNow();
    assert.deepEqual([st().save, onDisk()], ['saved', ['a1', 'g1', 'g2', 'g3', 'g4']]);
  });
});

describe('a script that goes missing', () => {
  /** The script goes (`out`) and comes back (`back`); an edit made meanwhile saves once a look at the disk finds it. */
  const goneAndBack = async (out: () => void, back: () => void, id: string) => {
    out();
    add(id);
    await st().saveNow();
    assert.deepEqual([st().save, onDisk().includes(id)], ['error', false]);
    assert.match(st().saveError ?? '', /no script for video T71/);
    // Still missing: the look at the disk changes nothing.
    await focus();
    assert.equal(st().save, 'error');
    back();
    await focus();
    assert.equal(st().save, 'dirty');
    // The save waits for a pause in editing, as any does.
    await sleep(800);
    await idle();
    assert.deepEqual([st().save, onDisk().includes(id)], ['saved', true]);
  };

  test('deleted and put back', async () => {
    const md = readFileSync(SCRIPT, 'utf8');
    await goneAndBack(
      () => unlinkSync(SCRIPT),
      () => writeFileSync(SCRIPT, md),
      'm1',
    );
  });

  test('renamed to another video id and back', async () => {
    const other = SCRIPT.replace('T71', 'T72');
    await goneAndBack(
      () => renameSync(SCRIPT, other),
      () => renameSync(other, SCRIPT),
      'm2',
    );
  });

  test('after a save whose answer was lost (a branch switch mid-save): the retry goes again once it is back', async () => {
    const md = readFileSync(SCRIPT, 'utf8');
    loseNext = true;
    add('m3');
    await st().saveNow();
    assert.equal(st().save, 'error');
    // The retry finds the script gone; it names the lost save once it goes again.
    unlinkSync(SCRIPT);
    add('m4');
    await st().saveNow();
    assert.match(st().saveError ?? '', /no script for video T71/);
    writeFileSync(SCRIPT, md);
    await focus();
    assert.equal(st().save, 'dirty');
    await sleep(800);
    await idle();
    assert.deepEqual([st().save, st().conflict.sidecar, onDisk().slice(-2)], ['saved', false, ['m3', 'm4']]);
  });
});

describe('a save whose answer is lost', () => {
  test('the staging: the next save, and a look at the disk before it, take its write as this tab made it', async () => {
    add('r1');
    await st().saveNow();
    loseNext = true;
    setX('r1', 250);
    await st().saveNow();
    assert.deepEqual([st().save, st().saveError, xOnDisk('r1')], ['error', "the editor's server didn't answer. Is `vo-studio editor` still running? Your edits stay here, and save once it's back", 250]);
    setX('r1', 260);
    await focus();
    await st().saveNow();
    assert.deepEqual([st().save, st().conflict.sidecar, st().clashes.sidecar, xOnDisk('r1')], ['saved', false, [], 260]);
  });

  test('the script', async () => {
    loseNext = true;
    addVO('Sent, and its answer lost.');
    await st().saveNow();
    assert.equal(st().save, 'error');
    assert.match(readFileSync(SCRIPT, 'utf8'), /Sent, and its answer lost\.\n$/);
    retypeVO('Sent, and its answer lost, then retyped.');
    await focus();
    await st().saveNow();
    assert.deepEqual([st().save, st().conflict.script, st().clashes.script], ['saved', null, []]);
    assert.match(readFileSync(SCRIPT, 'utf8'), /\n\nSent, and its answer lost, then retyped\.\n$/);
  });

  test('a file changed since by someone else is still theirs: the save clashes as any would', async () => {
    loseNext = true;
    setX('r1', 270);
    await st().saveNow();
    writeFileSync(SIDECAR, readFileSync(SIDECAR, 'utf8').replace('"x": 270', '"x": 280'));
    setX('r1', 290);
    await st().saveNow();
    assert.deepEqual([st().conflict.sidecar, xOnDisk('r1')], [true, 280]);
    st().resolveClash('sidecar', '*', 'mine');
    await st().saveNow();
    assert.deepEqual([st().save, xOnDisk('r1')], ['saved', 290]);
  });

  test('undone, then the file taken in and put back as it left it by someone else: the next save merges that, not writes over it', async () => {
    loseNext = true;
    addVO('Lost, then undone.');
    await st().saveNow();
    assert.equal(st().save, 'error');
    const left = readFileSync(SCRIPT, 'utf8');
    // Undone, nothing waits: a look at the disk takes in the lost save's write, and then someone else's change.
    st().undo();
    await focus();
    writeFileSync(SCRIPT, left.replace('Lost, then undone.', 'Theirs.'));
    await focus();
    assert.equal(st().conflict.script, null);
    // They put the file back as the lost save left it, and an edit saves before a look at the disk sees that.
    writeFileSync(SCRIPT, left);
    addVO('Edited after.');
    await st().saveNow();
    assert.equal(readFileSync(SCRIPT, 'utf8'), left);
    await st().saveNow();
    assert.deepEqual([st().save, readFileSync(SCRIPT, 'utf8')], ['saved', left.replace(/\n$/, '\n\nEdited after.\n')]);
  });

  test('taken in, then the file goes back to before it and on to as it left it: the next save no longer names it', async () => {
    const before = readFileSync(SCRIPT, 'utf8');
    loseNext = true;
    addVO('Lost, taken in, put back.');
    await st().saveNow();
    const left = readFileSync(SCRIPT, 'utf8');
    st().undo();
    await focus();
    // Someone takes the line out (the editor is based on the file it had before the lost save again), then puts it back.
    writeFileSync(SCRIPT, before);
    await focus();
    writeFileSync(SCRIPT, left);
    addVO('Edited after that.');
    await st().saveNow();
    // Their line and this edit are added at the same place: a clash, as with any other writer.
    assert.deepEqual([readFileSync(SCRIPT, 'utf8'), st().conflict.script], [left, 'disk']);
    st().resolveClash('script', '*', 'mine');
    await st().saveNow();
    assert.deepEqual([st().save, readFileSync(SCRIPT, 'utf8')], ['saved', before.replace(/\n$/, '\n\nEdited after that.\n')]);
  });

  test("the server takes a lost save's write for the next save's own only when that is sent from the same base", async () => {
    await st().saveNow();
    const sha = (t: string) => createHash('sha1').update(t).digest('hex');
    const withVO = (text: string) => {
      const d = structuredClone(st().doc.script as ScriptDoc);
      scenesOf(d)
        .find((x) => x.id === 'one')
        ?.blocks.push({ kind: 'vo', text });
      return d;
    };
    const atX = (x: number) => {
      const l = structuredClone(st().doc.lesson as LessonDoc);
      (l.scenes.one.elements.find((e) => e.id === 'r1') as { x: number }).x = x;
      return l;
    };
    const s0 = sha(readFileSync(SCRIPT, 'utf8'));
    const j0 = sha(readFileSync(SIDECAR, 'utf8'));
    // Sent from s0 and j0; its answer lost.
    await api.saveLesson('T71', { script: withVO('First.'), lesson: atX(300), baseHash: s0, baseSidecar: j0, id: 'srv.1' });
    const left = [readFileSync(SCRIPT, 'utf8'), readFileSync(SIDECAR, 'utf8')];
    // From another base (a change taken in since): the files as srv.1 left them are someone else's.
    const other = await api.saveLesson('T71', { script: withVO('Second.'), lesson: atX(310), baseHash: sha('else'), baseSidecar: sha('else'), id: 'srv.2', lost: ['srv.1'] });
    assert.deepEqual([other.scriptStatus, other.sidecarStatus], ['conflict', 'conflict']);
    assert.deepEqual([readFileSync(SCRIPT, 'utf8'), readFileSync(SIDECAR, 'utf8')], left);
    // From the base srv.1 was sent from, as the editor's retry is: srv.1's write is its own.
    const same = await api.saveLesson('T71', { script: withVO('Third.'), lesson: atX(320), baseHash: s0, baseSidecar: j0, id: 'srv.3', lost: ['srv.1'] });
    assert.deepEqual([same.scriptStatus, same.sidecarStatus, xOnDisk('r1')], ['written', 'written', 320]);
    // And so is a retry's that got no answer either, sent from that base too.
    const again = await api.saveLesson('T71', { script: withVO('Fourth.'), lesson: atX(330), baseHash: s0, baseSidecar: j0, id: 'srv.4', lost: ['srv.1', 'srv.3'] });
    assert.deepEqual([again.scriptStatus, again.sidecarStatus, xOnDisk('r1')], ['written', 'written', 330]);
    // The store takes the files in, as from any other writer.
    await focus();
    await st().saveNow();
    assert.deepEqual([st().save, (st().doc.lesson?.scenes.one.elements.find((e) => e.id === 'r1') as { x: number }).x], ['saved', 330]);
  });
});

describe('a scene typed in the file with no marker', () => {
  const PLAIN = SCRIPT.replace('T71 Disk', 'T74 Plain');
  before(() => writeFileSync(PLAIN, '# Plain\n\n## S1 · First\n\nOne line.\n\n## S2 · Second\n\nAnother line.\n'));
  after(async () => {
    await st().openLesson('T71');
    await idle();
  });

  test('staged, its marker goes into the heading, so a new title keeps its staging', async () => {
    await st().openLesson('T74');
    await idle();
    st().edit((d) => void (d.lesson as LessonDoc).scenes.second.elements.push(txt('b1')));
    await st().saveNow();
    await idle();
    assert.equal(readFileSync(PLAIN, 'utf8'), '# Plain\n\n## S1 · First %%scene:first%%\n\nOne line.\n\n## S2 · Second %%scene:second%%\n\nAnother line.\n');
    assert.equal(st().save, 'saved');
    st().edit((d) => void (d.lesson as LessonDoc).scenes.second.elements.push(txt('b2')));
    await st().saveNow();
    // Retitled in the file: the same scene, its staging with it.
    writeFileSync(PLAIN, readFileSync(PLAIN, 'utf8').replace('S2 · Second', 'S2 · The second'));
    await focus();
    assert.deepEqual(st().doc.lesson?.scenes.second.elements.map((e) => e.id), ['b1', 'b2']);
    assert.equal(st().doc.lesson?.scenes.second.title, 'S2 · The second');
  });
});

describe('switching videos with changes not saved', () => {
  const OTHER = SCRIPT.replace('T71 Disk', 'T73 Other');
  before(() => writeFileSync(OTHER, '# Other\n\n## S1 · Elsewhere %%scene:else%%\n\nSomewhere else.\n'));

  /** Pick another video, as the top bar's picker does. The confirm it asks first is answered `ok`; what it said, if it asked. */
  const switchTo = async (id: string, ok = false) => {
    let finished = false;
    const done = st()
      .openLesson(id)
      .finally(() => void (finished = true));
    while (!finished && !D.useDialog.getState().current) await sleep(5);
    const d = D.useDialog.getState().current as { message?: unknown; resolve: (v: boolean) => void } | null;
    D.useDialog.setState({ current: null });
    d?.resolve(ok);
    await done;
    await idle();
    return d ? d.message : null;
  };

  test('a save that failed: the confirm says so, and No stays', async () => {
    const good = readFileSync(SIDECAR, 'utf8');
    writeFileSync(SIDECAR, good.slice(0, 200));
    add('w1');
    await st().saveNow();
    assert.equal(st().save, 'error');
    assert.equal(await switchTo('T73'), 'Some changes could not be saved (see the top bar).');
    assert.equal(st().lessonId, 'T71');
    writeFileSync(SIDECAR, good);
    await focus();
    await st().saveNow();
    assert.deepEqual([st().save, onDisk().includes('w1')], ['saved', true]);
  });

  test('edits still coming in as it saves: the confirm says they are not saved yet, not that a save failed', async () => {
    let n = 0;
    whileOut = () => add(`k${++n}`);
    try {
      add('k0');
      assert.equal(await switchTo('T73'), "Some changes haven't been saved yet.");
      assert.deepEqual([st().lessonId, st().save === 'error'], ['T71', false]);
    } finally {
      whileOut = null;
    }
    await st().saveNow();
    assert.equal(st().save, 'saved');
  });

  test('an edit that lands while the last save is out is saved too, and the switch asks nothing', async () => {
    whileOut = () => {
      whileOut = null;
      add('s2');
    };
    add('s1');
    assert.equal(await switchTo('T73'), null);
    assert.equal(st().lessonId, 'T73');
    assert.deepEqual(onDisk().slice(-2), ['s1', 's2']);
  });
});
