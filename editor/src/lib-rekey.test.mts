// A slot or internal cue renamed in a library doc, against the real store and the editor's real server on a scratch
// project (its own library and staging): what reaches the videos that aren't open.
// Run:
//   node scripts/test.mjs editor/src/lib-rekey.test.mts
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { after, before, beforeEach, describe, test } from 'node:test';
import type { DocElement, ImageEl, InstanceEl, LessonDoc, LibraryDoc, SceneDoc } from '../../src/doc/types.ts';
import { scratchDir } from '../server/test-scratch.ts';

const SCRATCH = scratchDir('lib-rekey');
const ROOT = SCRATCH.dir;
const LESSONS = join(ROOT, 'content/videos');
const LIB = join(ROOT, 'content/library');

// The stand-in browser takes fetch away; these calls go to the scratch server.
const realFetch = globalThis.fetch;
await import('./test-browser.ts');
const A = await import('./actions.ts');
const S = await import('./store.ts');
const D = await import('./dialog.tsx');

const base = { rotation: 0, scale: 1, opacity: 1 };
// A picture whose file a use fills: an element with a slot.
const pic = (id: string, slot: string): ImageEl => ({ id, type: 'image', x: 150, y: 200, w: 200, h: 279, ...base, src: '', slot }) as ImageEl;
const PAIR: LibraryDoc = {
  version: 1, id: 'cp-zz-pair-price', kind: 'component', name: 'zz Pair Price', size: { w: 600, h: 400 }, cues: ['c1', 'c2', 'c3'],
  params: [{ name: 'pic1', kind: 'text' }, { name: 'pic2', kind: 'text' }],
  elements: [pic('k1', 'pic1'), pic('k2', 'pic2'), { id: 'price', type: 'pill', x: 300, y: 350, w: 200, h: 60, ...base, text: 'PRICE', enter: { cue: 'c3', preset: 'pop' } } as DocElement],
};
const inst = (id: string, args: Record<string, unknown>, extra: Partial<InstanceEl> = {}): InstanceEl =>
  ({ id, type: 'instance', ref: PAIR.id, x: 960, y: 540, w: 600, h: 400, ...base, args, ...extra }) as InstanceEl;
const scene = (title: string, elements: DocElement[]): SceneDoc =>
  ({ title, background: { kind: 'color' }, camera: [], cues: { c3: {} }, elements, timing: { source: 'clock', frames: { c3: 60 }, end: 300, words: 0 } }) as unknown as SceneDoc;
const lesson = (id: string, scenes: Record<string, SceneDoc>): LessonDoc =>
  ({ version: 2, id, title: id, script: `scripts/Sandbox/${id} Demo.md`, fps: 30, width: 1920, height: 1080, wpm: 150, scenes, order: Object.keys(scenes), video: { defaultTransition: { kind: 'cut' }, transitions: {}, exclude: [], outro: null, inserts: [], endsFade: 0 } }) as unknown as LessonDoc;

const write = (file: string, data: unknown) => writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
const readLesson = (id: string) => JSON.parse(readFileSync(join(LESSONS, `${id}.json`), 'utf8')) as LessonDoc;
const S1 = (id: string) => readLesson(id).scenes.s1.elements[0] as InstanceEl;

let server: Server;
let lockedServer: Server;
/** Where the store's calls go: the author's editor, or the locked one. */
let at = '';
let unlockedAt = '';
let lockedAt = '';
let flash = '';

/** Lands the scratch files as the scout had them: T57 open here, T58 closed, filling pic2 and mapping @c3. */
const reset = () => {
  write(join(LIB, 'components', `${PAIR.id}.json`), PAIR);
  write(join(LESSONS, 'T57.json'), lesson('T57', { s1: scene('S1', [inst('i', { pic1: 'A' })]) }));
  write(join(LESSONS, 'T58.json'), lesson('T58', { s1: scene('S1', [inst('i', { pic2: 'B' }, { cueMap: { c3: 'c3' } })]) }));
};

/** T57 open in Components on the doc, as Edit master leaves it. */
const open = async () => {
  const library = (await (await globalThis.fetch('/api/library', { headers: { 'X-Vo-Studio-Editor': '1' } })).json()) as Record<string, unknown>;
  delete library.hashes;
  delete library.refs;
  S.useStore.setState({ parked: null } as never);
  S.useStore.setState({
    doc: { lesson: readLesson('T57'), script: null, library },
    mode: 'components',
    libSel: { layout: null, component: PAIR.id },
    sceneId: 's1',
    lessonId: 'T57',
    frame: 0,
    parked: null,
    baseEdit: false,
    selection: [],
    past: [],
    future: [],
    flash: (m: string) => void (flash = m),
  } as never);
};

/** Until `ok` holds, or a second has passed: the flash after a rename waits on the server. */
const until = async (ok: () => boolean) => {
  for (let i = 0; i < 100 && !ok(); i++) await new Promise((r) => setTimeout(r, 10));
};
const rename = (from: string, to: string) => A.renameSlot(from, to, (els) => void ((els.find((e) => (e as ImageEl).slot === from) as ImageEl).slot = to));

before(async () => {
  for (const d of ['components', 'layouts', 'templates']) mkdirSync(join(LIB, d), { recursive: true });
  mkdirSync(LESSONS, { recursive: true });
  mkdirSync(join(ROOT, 'public'), { recursive: true });
  mkdirSync(join(ROOT, 'scripts'), { recursive: true });
  type Handle = (q: IncomingMessage, s: ServerResponse) => Promise<boolean>;
  const serve = async (handle: Handle) => {
    const srv = createServer((q, s) => void handle(q, s).then((ok) => ok || ((s.statusCode = 404), s.end())));
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    return srv;
  };
  // Two copies of the server on the one scratch project (VO_STUDIO_PROJECT, read as its paths are first imported): each
  // reads VO_STUDIO_LOCKED as it loads.
  process.env.VO_STUDIO_PROJECT = ROOT;
  const api = new URL('../server/api.ts', import.meta.url).href;
  delete process.env.VO_STUDIO_LOCKED;
  server = await serve(((await import(api)) as { handle: Handle }).handle);
  process.env.VO_STUDIO_LOCKED = '1';
  lockedServer = await serve(((await import(`${api}?locked`)) as { handle: Handle }).handle);
  delete process.env.VO_STUDIO_LOCKED;
  unlockedAt = at = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  lockedAt = `http://127.0.0.1:${(lockedServer.address() as { port: number }).port}`;
  // The store's calls are relative, as from the editor page. Its autosave stays out of the files the tests read: the
  // library and staging it would write are the ones reset() lays down.
  globalThis.fetch = (async (u: string, init?: RequestInit) => {
    if (init?.method === 'PUT' || init?.method === 'DELETE') return new Response(JSON.stringify({ error: 'no saves in this test' }), { status: 400 });
    return realFetch(u.startsWith('/') ? at + u : u, init);
  }) as typeof fetch;
});

after(() => {
  server?.close();
  lockedServer?.close();
  globalThis.fetch = realFetch;
  SCRATCH.remove();
});

beforeEach(() => {
  flash = '';
  at = unlockedAt;
  reset();
});

describe('a rename names only the videosit concerns', () => {
  test('a slot no other video fills: nothing to check elsewhere', async () => {
    await open();
    rename('pic1', 'left');
    await new Promise((r) => setTimeout(r, 300));
    assert.doesNotMatch(flash, /T58/);
  });
  test('a slot T58 fills: T58 and its scene are named', async () => {
    await open();
    rename('pic2', 'right');
    await until(() => /T58/.test(flash));
    assert.match(flash, /T58 \(“S1”\)/);
  });
  test('internal cues the same: only a videothat maps the cue', async () => {
    await open();
    A.renameLibCue('c1', 'first');
    await new Promise((r) => setTimeout(r, 300));
    assert.doesNotMatch(flash, /T58/);
    A.renameLibCue('c3', 'price');
    await until(() => /T58/.test(flash));
    assert.match(flash, /T58 \(“S1”\)/);
  });
});

describe('a rename reaches the videosthat are not open', () => {
  test("T58's fill and cue map follow, as one step that undo and redo take back and forth", async () => {
    await open();
    await rename('pic2', 'right');
    await A.renameLibCue('c3', 'price');
    assert.deepEqual(S1('T58').args, { right: 'B' });
    assert.deepEqual(S1('T58').cueMap, { price: 'c3' });
    assert.match(flash, /^@c3 is @price now, in T58 \(“S1”\) too\.$/);
    const pair = () => S.useStore.getState().doc.library.components[PAIR.id];
    // Undo the cue, then the slot: each puts T58 back too.
    S.useStore.getState().undo();
    await until(() => !!S1('T58').cueMap?.c3);
    assert.deepEqual(S1('T58').cueMap, { c3: 'c3' });
    S.useStore.getState().undo();
    await until(() => 'pic2' in S1('T58').args);
    assert.deepEqual(S1('T58').args, { pic2: 'B' });
    assert.deepEqual(pair().params.map((p) => p.name), ['pic1', 'pic2']);
    // Redone: renamed there again.
    S.useStore.getState().redo();
    await until(() => 'right' in S1('T58').args);
    assert.deepEqual(S1('T58').args, { right: 'B' });
    assert.deepEqual(pair().params.map((p) => p.name), ['pic1', 'right']);
  });

  test('a videothat only places the doc, or the open one, is not written', async () => {
    const was = readFileSync(join(LESSONS, 'T57.json'), 'utf8');
    await open();
    await rename('pic1', 'left');
    // T57 is open: the editor has it, renamed in its own copy, and saves it itself.
    assert.equal(readFileSync(join(LESSONS, 'T57.json'), 'utf8'), was);
    assert.deepEqual((S.useStore.getState().doc.lesson!.scenes.s1.elements[0] as InstanceEl).args, { left: 'A' });
    assert.deepEqual(S1('T58').args, { pic2: 'B' });
  });
});

describe('the locked editor', () => {
  test("refuses a rename that would rewrite a videoit didn't make, and changes nothing", async () => {
    at = lockedAt;
    const was = readFileSync(join(LESSONS, 'T58.json'), 'utf8');
    await open();
    const before = S.useStore.getState().doc;
    await rename('pic2', 'right');
    assert.equal(flash, 'Slot “pic2” isn\'t renamed. Rename it in the unlocked editor: T58 uses it.');
    assert.equal(readFileSync(join(LESSONS, 'T58.json'), 'utf8'), was);
    assert.equal(S.useStore.getState().doc, before);
    // The open video counts too: T57 fills pic1, and the locked editor didn't make it.
    await rename('pic1', 'left');
    assert.equal(flash, 'Slot “pic1” isn\'t renamed. Rename it in the unlocked editor: T57 uses it.');
    assert.equal(S.useStore.getState().doc, before);
  });

  test('renames in a videoit made', async () => {
    at = lockedAt;
    const made = await (await globalThis.fetch('/api/lessons', { method: 'POST', headers: { 'X-Vo-Studio-Editor': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'T60', title: 'Made', dir: 'Sandbox' }) })).json();
    assert.equal(made.id, 'T60');
    write(join(LESSONS, 'T60.json'), lesson('T60', { s1: scene('S1', [inst('i', { pic2: 'C' })]) }));
    // T58 no longer fills pic2: only the video it made has it to rewrite.
    write(join(LESSONS, 'T58.json'), lesson('T58', { s1: scene('S1', [inst('i', {})]) }));
    await open();
    await rename('pic2', 'right');
    assert.equal(flash, 'Slot “pic2” is “right” now, in T60 (“S1”) too.');
    assert.deepEqual(S1('T60').args, { right: 'C' });
    rmSync(join(LESSONS, 'T60.json'));
  });
});

describe('renames one after another', () => {
  /** The Slot field of master element `id`, showing `shown`, committed as `to`: it sets that element's slot. */
  const field = (id: string, shown: string, to: string) =>
    A.renameSlot(shown, to, (els) => {
      const e = els.find((x) => x.id === id);
      if (e) e.slot = to;
    });
  const pair = () => S.useStore.getState().doc.library.components[PAIR.id];

  test('a second slot rename typed while the first is on its way applies to what the first made', async () => {
    write(join(LIB, 'components', `${PAIR.id}.json`), { ...PAIR, params: [PAIR.params[0], { name: 'pic2', kind: 'text', default: 'DEF' }] });
    await open();
    // The field still shows pic2 when the second is typed: the first hasn't landed.
    const first = field('k2', 'pic2', 'd2');
    const second = field('k2', 'pic2', 'd3');
    await Promise.all([first, second]);
    assert.deepEqual(pair().params, [{ name: 'pic1', kind: 'text' }, { name: 'd3', kind: 'text', default: 'DEF' }]);
    assert.equal((pair().elements.find((e) => e.id === 'k2') as ImageEl).slot, 'd3');
    assert.deepEqual(S1('T58').args, { d3: 'B' });
    assert.equal(flash, 'Slot “d2” is “d3” now, in T58 (“S1”) too.');
  });

  test('two cue renames the same: the second renames what the first made', async () => {
    await open();
    await Promise.all([A.renameLibCue('c3', 'p1'), A.renameLibCue('c3', 'p2')]);
    assert.deepEqual(pair().cues, ['c1', 'c2', 'p2']);
    assert.deepEqual(S1('T58').cueMap, { p2: 'c3' });
    assert.equal(flash, '@p1 is @p2 now, in T58 (“S1”) too.');
  });

  test("a slot renamed onto one the doc has already is refused, and nothing changes anywhere", async () => {
    await open();
    const was = readFileSync(join(LESSONS, 'T58.json'), 'utf8');
    const before = S.useStore.getState().doc;
    await field('k2', 'pic2', 'pic1');
    assert.equal(flash, '“pic1” is already one of its slots: pick another name.');
    assert.equal(S.useStore.getState().doc, before);
    assert.equal(readFileSync(join(LESSONS, 'T58.json'), 'utf8'), was);
    // Queued behind a rename that makes the name: refused too.
    flash = '';
    await Promise.all([field('k1', 'pic1', 'left'), field('k2', 'pic2', 'left')]);
    assert.equal(flash, '“left” is already one of its slots: pick another name.');
    assert.deepEqual(pair().params.map((p) => p.name), ['left', 'pic2']);
    assert.deepEqual(S1('T58').args, { pic2: 'B' });
  });

  test('the Slot field hears whether its name took: a refused one goes back to the name it had', async () => {
    await open();
    assert.equal(await field('k2', 'pic2', 'pic1'), false);
    assert.equal(await field('k2', 'pic2', 'right'), true);
    // Declined, as a deletion asked about.
    const going = field('k2', 'right', '');
    await answer(false);
    assert.equal(await going, false);
    // The locked editor refusing it.
    at = lockedAt;
    assert.equal(await field('k2', 'right', 'left'), false);
  });

  test('a cue renamed onto one it has is refused', async () => {
    await open();
    const before = S.useStore.getState().doc;
    await A.renameLibCue('c3', 'c1');
    assert.equal(flash, '@c1 is already one of its cues');
    assert.equal(S.useStore.getState().doc, before);
  });
});

/** Answer the dialog the action is waiting on, as a click would; what it asked. */
const answer = async (yes: boolean) => {
  await until(() => !!D.useDialog.getState().current);
  const d = D.useDialog.getState().current as { title: string; message?: unknown; resolve: (v: boolean) => void } | null;
  assert.ok(d, 'it asks first');
  D.useDialog.setState({ current: null });
  d.resolve(yes);
  return d;
};

describe('deleting a slot', () => {
  /** Clear a slot's name in the master, as the inspector's Slot field does when emptied. */
  const clear = (slot: string) => A.renameSlot(slot, undefined, (els) => void ((els.find((e) => (e as ImageEl).slot === slot) as ImageEl).slot = undefined));
  const T58 = join(LESSONS, 'T58.json');

  test('asks first, naming the uses that fill it; declined, nothing changes', async () => {
    await open();
    const was = readFileSync(T58, 'utf8');
    const before = S.useStore.getState().doc;
    const going = clear('pic2');
    const d = await answer(false);
    await going;
    assert.equal(d.title, 'Delete slot “pic2”?');
    assert.equal(d.message, 'T58 “S1” fills it. That fill goes with it; Ctrl+Z brings it back.');
    assert.equal(S.useStore.getState().doc, before);
    assert.equal(readFileSync(T58, 'utf8'), was);
  });

  test('deleted: its fills go here and in every other video, and Ctrl+Z brings them back', async () => {
    write(join(LESSONS, 'T57.json'), lesson('T57', { s1: scene('S1', [inst('i', { pic1: 'A', pic2: 'Z' })]) }));
    await open();
    const going = clear('pic2');
    const d = await answer(true);
    await going;
    assert.equal(d.message, 'T57 “S1”, T58 “S1” fill it. Those fills go with it; Ctrl+Z brings them back.');
    const here = () => (S.useStore.getState().doc.lesson!.scenes.s1.elements[0] as InstanceEl).args;
    const params = () => S.useStore.getState().doc.library.components[PAIR.id].params.map((p) => p.name);
    assert.deepEqual(here(), { pic1: 'A' });
    assert.deepEqual(S1('T58').args, {});
    assert.deepEqual(params(), ['pic1']);
    assert.equal(flash, 'Slot “pic2” is gone, and its 2 fills with it.');
    S.useStore.getState().undo();
    await until(() => 'pic2' in S1('T58').args);
    assert.deepEqual(S1('T58').args, { pic2: 'B' });
    assert.deepEqual(here(), { pic1: 'A', pic2: 'Z' });
    assert.deepEqual(params(), ['pic1', 'pic2']);
  });

  test('one nothing fills goes without asking', async () => {
    write(join(LESSONS, 'T58.json'), lesson('T58', { s1: scene('S1', [inst('i', { pic1: 'B' })]) }));
    await open();
    await clear('pic2');
    assert.equal(D.useDialog.getState().current, null);
    assert.deepEqual(S.useStore.getState().doc.library.components[PAIR.id].params.map((p) => p.name), ['pic1']);
  });

  test("the locked editor won't, where a videoit didn't make fills it", async () => {
    at = lockedAt;
    await open();
    const before = S.useStore.getState().doc;
    await clear('pic2');
    assert.equal(D.useDialog.getState().current, null);
    assert.equal(flash, 'Slot “pic2” isn\'t deleted. Delete it in the unlocked editor: T58 uses it.');
    assert.equal(S.useStore.getState().doc, before);
  });
});

describe('every other way a slot goes is a slot deleted', () => {
  const pair = () => S.useStore.getState().doc.library.components[PAIR.id];
  /** Delete the master's elements `ids`, as Delete on the stage does. */
  const del = (...ids: string[]) => {
    S.useStore.setState({ selection: ids } as never);
    A.deleteSelection();
  };

  test('Delete on the slotted picture asks first, naming the uses that fill it; declined, nothing changes', async () => {
    await open();
    const was = readFileSync(join(LESSONS, 'T58.json'), 'utf8');
    const before = S.useStore.getState().doc;
    del('k2');
    const d = await answer(false);
    assert.equal(d.title, 'Delete slot “pic2”?');
    assert.equal(d.message, 'T58 “S1” fills it. That fill goes with it; Ctrl+Z brings it back.');
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(S.useStore.getState().doc, before);
    assert.equal(readFileSync(join(LESSONS, 'T58.json'), 'utf8'), was);
  });

  test('confirmed: the picture, the slot and every fill of it go as one step, which Ctrl+Z puts back everywhere', async () => {
    await open();
    del('k2');
    await answer(true);
    await until(() => !pair().elements.some((e) => e.id === 'k2'));
    assert.deepEqual(pair().elements.map((e) => e.id), ['k1', 'price']);
    assert.deepEqual(pair().params.map((p) => p.name), ['pic1']);
    assert.deepEqual(S1('T58').args, {});
    assert.equal(flash, 'Slot “pic2” is gone, and its fill with it.');
    S.useStore.getState().undo();
    await until(() => 'pic2' in S1('T58').args);
    assert.deepEqual(S1('T58').args, { pic2: 'B' });
    assert.deepEqual(pair().elements.map((e) => e.id), ['k1', 'k2', 'price']);
  });

  test('a slot nothing fills goes without asking, the picture with it', async () => {
    write(join(LESSONS, 'T58.json'), lesson('T58', { s1: scene('S1', [inst('i', { pic1: 'B' })]) }));
    await open();
    del('k2');
    await until(() => !pair().elements.some((e) => e.id === 'k2'));
    assert.equal(D.useDialog.getState().current, null);
    assert.deepEqual(pair().params.map((p) => p.name), ['pic1']);
  });

  test("the locked editor won't, where a videoit didn't make fills it", async () => {
    at = lockedAt;
    await open();
    const before = S.useStore.getState().doc;
    del('k2');
    await until(() => !!flash);
    assert.equal(D.useDialog.getState().current, null);
    assert.equal(flash, 'Slot “pic2” isn\'t deleted. Delete it in the unlocked editor: T58 uses it.');
    assert.equal(S.useStore.getState().doc, before);
  });

  describe("a layout's slot that passed only to the one deleted", () => {
    // zz Wrap passes its own slot "outer" through to its zz Pair's pic2: with pic2 gone, "outer" fills nothing.
    const WRAP: LibraryDoc = {
      version: 1, id: 'ly-zz-wrap', kind: 'layout', name: 'zz Wrap', size: { w: 1920, h: 1080 }, cues: [],
      params: [{ name: 'outer', kind: 'text', default: 'D' }, { name: 'left', kind: 'text' }],
      elements: [{ ...inst('pp', { pic1: { $param: 'left' }, pic2: { $param: 'outer' } }), x: 960 } as DocElement],
    };
    const wrap = () => S.useStore.getState().doc.library.layouts[WRAP.id];
    const wrapUse = (args: Record<string, unknown>): InstanceEl => ({ ...inst('w', {}), ref: WRAP.id, args }) as InstanceEl;
    beforeEach(() => write(join(LIB, 'layouts', `${WRAP.id}.json`), WRAP));
    after(() => rmSync(join(LIB, 'layouts', `${WRAP.id}.json`), { force: true }));

    test('nothing fills it: it goes in the same step, and the flash says so', async () => {
      await open();
      del('k2');
      await answer(true);
      await until(() => !pair().elements.some((e) => e.id === 'k2'));
      assert.deepEqual(wrap().params.map((p) => p.name), ['left']);
      assert.deepEqual((wrap().elements[0] as InstanceEl).args, { pic1: { $param: 'left' } });
      assert.match(flash, /zz Wrap's slot “outer” passed only to it, so it went too\.$/);
      // One step: undone, both are back.
      S.useStore.getState().undo();
      assert.deepEqual(wrap().params.map((p) => p.name), ['outer', 'left']);
      assert.deepEqual(pair().params.map((p) => p.name), ['pic1', 'pic2']);
    });

    test('a use fills it: the flash says so and it is offered, its fills going with it', async () => {
      write(join(LESSONS, 'T59.json'), lesson('T59', { s1: scene('S1', [wrapUse({ outer: 'Q', left: 'L' })]) }));
      await open();
      del('k2');
      await answer(true);
      const offer = await answer(true);
      assert.equal(offer.title, 'Delete zz Wrap\'s slot “outer” too?');
      assert.equal(offer.message, 'It passed only to zz Pair Price\'s “pic2”, so filling it does nothing now. T59 “S1” fills it. That fill goes with it; Ctrl+Z brings it back.');
      await until(() => !wrap().params.some((p) => p.name === 'outer'));
      const T59 = () => readLesson('T59').scenes.s1.elements[0] as InstanceEl;
      await until(() => !('outer' in T59().args));
      assert.deepEqual(T59().args, { left: 'L' });
      rmSync(join(LESSONS, 'T59.json'));
    });

    test('offered and taken, it is part of the same Delete: one undo puts both slots back, and their fills everywhere', async () => {
      write(join(LESSONS, 'T59.json'), lesson('T59', { s1: scene('S1', [wrapUse({ outer: 'Q', left: 'L' })]) }));
      await open();
      del('k2');
      await answer(true);
      await answer(true);
      await until(() => !wrap().params.some((p) => p.name === 'outer'));
      const T59 = () => readLesson('T59').scenes.s1.elements[0] as InstanceEl;
      await until(() => !('outer' in T59().args));
      assert.equal(S.useStore.getState().past.length, 1);
      S.useStore.getState().undo();
      assert.deepEqual([wrap().params.map((p) => p.name), pair().params.map((p) => p.name)], [['outer', 'left'], ['pic1', 'pic2']]);
      await until(() => 'outer' in T59().args && 'pic2' in S1('T58').args);
      assert.deepEqual([T59().args, S1('T58').args], [{ outer: 'Q', left: 'L' }, { pic2: 'B' }]);
      // Redone, both go again, everywhere.
      S.useStore.getState().redo();
      await until(() => !('outer' in T59().args) && !('pic2' in S1('T58').args));
      assert.deepEqual([T59().args, S1('T58').args, pair().params.map((p) => p.name)], [{ left: 'L' }, {}, ['pic1']]);
      rmSync(join(LESSONS, 'T59.json'));
    });

    test("fill here on the layout's pass-through deletes the slot it was the last of, asking first", async () => {
      write(join(LESSONS, 'T59.json'), lesson('T59', { s1: scene('S1', [wrapUse({ outer: 'Q', left: 'L' })]) }));
      await open();
      S.useStore.setState({ mode: 'layouts', libSel: { layout: WRAP.id, component: null } } as never);
      // As the nested pair's inspector does it in the master: its pic2 filled here, no longer from "outer".
      const going = A.patchBase('pp', (e) => void ((e as InstanceEl).args = { ...(e as InstanceEl).args, pic2: null }));
      const d = await answer(true);
      await going;
      assert.equal(d.title, 'Delete slot “outer”?');
      assert.equal(d.message, 'T59 “S1” fills it. That fill goes with it; Ctrl+Z brings it back.');
      await until(() => !wrap().params.some((p) => p.name === 'outer'));
      assert.deepEqual((wrap().elements[0] as InstanceEl).args, { pic1: { $param: 'left' }, pic2: null });
      await until(() => !('outer' in (readLesson('T59').scenes.s1.elements[0] as InstanceEl).args));
      rmSync(join(LESSONS, 'T59.json'));
    });

    test('declined, it stays as it is, and the flash says it fills nothing now', async () => {
      write(join(LESSONS, 'T59.json'), lesson('T59', { s1: scene('S1', [wrapUse({ outer: 'Q' })]) }));
      await open();
      del('k2');
      await answer(true);
      await answer(false);
      await until(() => !pair().elements.some((e) => e.id === 'k2'));
      assert.deepEqual(wrap().params.map((p) => p.name), ['outer', 'left']);
      assert.match(flash, /zz Wrap's slot “outer” passed only to it, so it fills nothing now\.$/);
      rmSync(join(LESSONS, 'T59.json'));
    });
  });

  test('Sync slots dropping a parameter a use fills asks too, and its fills go with it', async () => {
    write(join(LIB, 'components', `${PAIR.id}.json`), { ...PAIR, params: [...PAIR.params, { name: 'spare', kind: 'text' }] });
    write(join(LESSONS, 'T58.json'), lesson('T58', { s1: scene('S1', [inst('i', { pic2: 'B', spare: 'W' })]) }));
    await open();
    const going = A.syncParameters(PAIR.id);
    const d = await answer(true);
    await going;
    assert.equal(d.title, 'Delete slot “spare”?');
    assert.deepEqual(pair().params.map((p) => p.name), ['pic1', 'pic2']);
    assert.deepEqual(S1('T58').args, { pic2: 'B' });
  });
});
