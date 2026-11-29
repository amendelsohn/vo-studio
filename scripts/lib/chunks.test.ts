// How a video is cut into chunks, and which edits change which chunks' keys. Run: node scripts/test.mjs scripts/lib/chunks
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { installProject } from '../../src/plugin/registry';
import type { LessonDoc, Library, SceneDoc } from '../../src/doc/types';
import { MIN_PIECE, PIECE, libraryOf, planChunks, type Chunk } from './chunks';

// The outro is a clip a plugin registers: its length is the registered one.
const OUTRO = 'test.outro';
installProject({ plugins: [{ name: 'test', clips: [{ id: OUTRO, label: 'Outro', component: () => null, durationInFrames: 240 }] }] });

const scene = (end: number, more: Partial<SceneDoc> = {}): SceneDoc =>
  ({ title: 'T', background: { kind: 'color', color: '#000' }, camera: [], cues: {}, elements: [], timing: { source: 'clock', frames: {}, end, words: 0 }, ...more }) as SceneDoc;

/** Three scenes, dipped between, then the outro (240 frames): a is long enough to split. */
const lesson = (edit: (l: LessonDoc) => void = () => {}): LessonDoc => {
  const l = {
    version: 3,
    id: 'T1',
    title: 'Test',
    script: 'x.md',
    fps: 30,
    width: 1920,
    height: 1080,
    wpm: 150,
    scenes: { a: scene(2000), b: scene(500), c: scene(300) },
    order: ['a', 'b', 'c'],
    video: { defaultTransition: { kind: 'dip', dur: 24 }, transitions: {}, exclude: [], outro: OUTRO, inserts: [], endsFade: 12 },
  } as unknown as LessonDoc;
  edit(l);
  return l;
};
const LIB: Library = { components: {}, layouts: {}, templates: {} };
const plan = (l = lesson(), more: Partial<Parameters<typeof planChunks>[0]> = {}) =>
  planChunks({ lesson: l, library: LIB, width: 1920, height: 1080, code: 'code', takes: {}, ...more });
const span = (c: Chunk) => [c.from, c.to];
/** The chunks of `after` whose keys `before` didn't have. */
const fresh = (before: Chunk[], after: Chunk[]) => after.filter((c) => !before.some((b) => b.key === c.key)).map((c) => c.label);

describe('cutting a video into chunks', () => {
  test('cuts at every clip edge, so a transition is a chunk of its own, and splits a long stretch every PIECE frames from its clip', () => {
    const { total, chunks } = plan();
    // 2000 + 500 + 300 + 240, less three dips of 24.
    assert.equal(total, 2968);
    assert.deepEqual(chunks.map(span), [
      [0, PIECE],
      [PIECE, 2 * PIECE],
      [2 * PIECE, 1976],
      [1976, 2000],
      [2000, 2452],
      [2452, 2476],
      [2476, 2728],
      [2728, 2752],
      [2752, 2968],
    ]);
    assert.deepEqual(
      chunks.map((c) => c.label),
      ['a 0–900', 'a 900–1800', 'a 1800–1976', 'a → b', 'b 24–476', 'b → c', 'c 24–276', 'c → comp:test.outro', 'comp:test.outro 24–240'],
    );
    assert.deepEqual(chunks[3].scenes, ['a', 'b']);
    assert.deepEqual(chunks[7].scenes, ['c']);
  });

  test("doesn't leave a sliver: a PIECE cut within MIN_PIECE of a clip's edge isn't made", () => {
    // a's second PIECE cut would fall 10 frames before the dip into b.
    const { chunks } = plan(lesson((l) => (l.scenes.a.timing.end = 2 * PIECE + 34)));
    assert.deepEqual(chunks.slice(0, 3).map(span), [
      [0, PIECE],
      [PIECE, 2 * PIECE + 10],
      [2 * PIECE + 10, 2 * PIECE + 34],
    ]);
    assert.ok(chunks.every((c) => c.to - c.from >= Math.min(24, MIN_PIECE)));
  });

  test('a cut instead of a transition joins two scenes with no chunk between', () => {
    const { total, chunks } = plan(lesson((l) => (l.video.transitions.b = { kind: 'cut', dur: 0 })));
    assert.equal(total, 2992);
    assert.deepEqual(chunks.slice(2, 4).map(span), [
      [2 * PIECE, 2000],
      [2000, 2476],
    ]);
  });

  test('a video with no outro ends on its last scene', () => {
    const { total, chunks } = plan(lesson((l) => (l.video.outro = null)));
    // 2000 + 500 + 300, less two dips of 24.
    assert.equal(total, 2752);
    assert.equal(chunks.at(-1)?.label, 'c 24–300');
    assert.ok(chunks.every((c) => !c.label.includes('comp:')));
  });

  test("an outro no plugin registers still takes its place, 150 frames long, so the seams don't move when its plugin is installed", () => {
    const { total, chunks } = plan(lesson((l) => (l.video.outro = 'gone.outro')));
    assert.equal(total, 2000 + 500 + 300 + 150 - 3 * 24);
    assert.deepEqual(
      chunks.slice(-2).map((c) => c.label),
      ['c → comp:gone.outro', 'comp:gone.outro 24–150'],
    );
  });
});

describe("a chunk's key", () => {
  test('an edit to one scene renders its chunks and the transitions either side, nothing else', () => {
    const before = plan().chunks;
    const after = plan(lesson((l) => (l.scenes.b.background = { kind: 'color', color: '#fff' }))).chunks;
    assert.deepEqual(fresh(before, after), ['a → b', 'b 24–476', 'b → c']);
  });

  test("a scene's heading and its cue settings aren't drawn: changing them renders nothing", () => {
    const before = plan().chunks;
    const after = plan(lesson((l) => ((l.scenes.b.title = 'New'), (l.scenes.b.cues = { x: { offset: 3 } } as unknown as SceneDoc['cues'])))).chunks;
    assert.deepEqual(fresh(before, after), []);
  });

  test('a scene made longer renders its own chunks again and moves the ones after it, which keep their keys', () => {
    const before = plan().chunks;
    const after = plan(lesson((l) => (l.scenes.b.timing.end = 650))).chunks;
    assert.deepEqual(fresh(before, after), ['a → b', 'b 24–626', 'b → c']);
    // The edit moved them 150 frames on.
    const moved = after.filter((c) => c.label === 'c 24–276')[0];
    assert.deepEqual(span(moved), [2626, 2878]);
  });

  test('the ends fade is in the first and last chunks only', () => {
    const before = plan().chunks;
    const after = plan(lesson((l) => (l.video.endsFade = 20))).chunks;
    assert.deepEqual(fresh(before, after), ['a 0–900', 'comp:test.outro 24–240']);
  });

  test("a new take for a scene renders that scene's chunks and the transitions either side", () => {
    const withTake = lesson((l) => (l.scenes.c.audio = { src: 'vo/T1/c.m4a', duration: 9 }));
    const before = plan(withTake, { takes: { 'vo/T1/c.m4a': 'one' } }).chunks;
    const after = plan(withTake, { takes: { 'vo/T1/c.m4a': 'two' } }).chunks;
    assert.deepEqual(fresh(before, after), ['b → c', 'c 24–276', 'c → comp:test.outro']);
  });

  test("a transition's own settings are in the chunk it plays in", () => {
    const before = plan().chunks;
    const after = plan(lesson((l) => (l.video.transitions.c = { kind: 'slide', dur: 24, direction: 'from-left' }))).chunks;
    assert.deepEqual(fresh(before, after), ['b → c']);
  });

  test("the frame size and the renderer's code are in every key", () => {
    const before = plan().chunks;
    assert.equal(fresh(before, plan(lesson(), { code: 'other' }).chunks).length, before.length);
    assert.equal(fresh(before, plan(lesson(), { width: 2560, height: 1440 }).chunks).length, before.length);
  });

  test('two chunks that draw the same frames of the same clips share a key, wherever they sit', () => {
    // Scenes a and b alike: their stretches past the dip into b are the same frames.
    const { chunks } = plan(lesson((l) => (l.scenes.b = scene(2000))));
    const key = (label: string) => chunks.find((c) => c.label === label)?.key;
    assert.equal(key('b 900–1800'), key('a 900–1800'));
    assert.equal(key('b 1800–1976'), key('a 1800–1976'));
    // a's first frames are under the fade up, b's under the dip into it.
    assert.notEqual(key('b 24–900'), key('a 0–900'));
  });
});

describe('the library docs a scene draws', () => {
  const lib = {
    components: {
      badge: { id: 'badge', name: 'Badge', description: 'a badge', elements: [{ ref: 'dot' }] },
      dot: { id: 'dot', name: 'Dot', elements: [] },
      unused: { id: 'unused', name: 'Unused', elements: [] },
    },
    layouts: {},
    templates: {},
  } as unknown as Library;

  test('are the ones it places and the ones they place, with their names and notes left out', () => {
    const got = libraryOf({ elements: [{ type: 'instance', ref: 'badge' }] }, lib);
    assert.deepEqual(Object.keys(got), ['badge', 'dot']);
    assert.equal((got.badge as { name?: string }).name, undefined);
  });

  test("count a doc a slot or an override names, wherever in the scene it is", () => {
    assert.deepEqual(Object.keys(libraryOf({ elements: [{ type: 'instance', ref: 'x', args: { slot: { ref: 'dot' } } }] }, lib)), ['dot']);
  });

  test("a renamed doc keeps a scene's chunks; a redrawn one renders them again", () => {
    const placed = lesson((l) => (l.scenes.b.elements = [{ type: 'instance', ref: 'badge' }] as unknown as SceneDoc['elements']));
    const before = planChunks({ lesson: placed, library: lib, width: 1920, height: 1080, code: 'code', takes: {} }).chunks;
    const renamed = structuredClone(lib);
    (renamed.components.dot as { name: string }).name = 'Spot';
    assert.deepEqual(fresh(before, planChunks({ lesson: placed, library: renamed, width: 1920, height: 1080, code: 'code', takes: {} }).chunks), []);
    const redrawn = structuredClone(lib);
    (redrawn.components.dot as unknown as { elements: unknown[] }).elements = [{ type: 'text' }];
    assert.deepEqual(fresh(before, planChunks({ lesson: placed, library: redrawn, width: 1920, height: 1080, code: 'code', takes: {} }).chunks), ['a → b', 'b 24–476', 'b → c']);
  });
});
