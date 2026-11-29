// Editor actions against the real store: continue from the scene before. Run from the package folder:
//   node scripts/test.mjs actions-continue
import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';
import type { DocElement, InstanceEl, LibraryDoc } from '../../src/doc/types.ts';
import { A, BLANK, RACK_RAISE, S, base, lesson, opener, poster, posterHeight, rack, rackPlace, sc, scene, type PosterEl } from './actions-fixtures.ts';

let flash = '';
const open = opener((m) => void (flash = m));

beforeEach(() => {
  flash = '';
});

describe('continue from last scene', () => {
  const pill = { id: 'p1', type: 'pill', x: 400, y: 300, w: 300, h: 80, ...base, text: 'Go ahead', tone: 'good' } as DocElement;
  test('says when the seam into the scene would hide the match', () => {
    const copy = { ...pill, id: 'p2', x: 900 } as DocElement;
    open(lesson({ a: scene([pill]), b: scene([copy]) }, ['a', 'b'], { defaultTransition: { kind: 'dip', dur: 12 } }), { sceneId: 'b' });
    A.continueFromPrevious('p2');
    assert.match(flash, /seam into this scene is a dip/);
  });
  test('says nothing of a seam that plays as a cut, or of a scene left out of the video', () => {
    const copy = { ...pill, id: 'p2', x: 900 } as DocElement;
    // The scene before holds no tail to dip under: the seam is clamped to a cut.
    open(lesson({ a: { ...scene([pill]), tail: 1 }, b: scene([copy]) }, ['a', 'b'], { defaultTransition: { kind: 'dip', dur: 12 } }), { sceneId: 'b' });
    A.continueFromPrevious('p2');
    assert.doesNotMatch(flash, /seam/);
    open(lesson({ a: scene([pill]), b: scene([copy]) }, ['a', 'b'], { defaultTransition: { kind: 'dip', dur: 12 }, exclude: ['b'] }), { sceneId: 'b' });
    A.continueFromPrevious('p2');
    assert.match(flash, /^Starts as it ended/);
    assert.doesNotMatch(flash, /seam/);
  });
  test("keeps a poster's size to the decimal, and a shape's, unless a zoom between the shots resizes it", () => {
    const big = poster('k', 1420, 420, 'K', { w: 400, h: posterHeight(400) });
    open(lesson({ a: scene([big]), b: scene([{ ...big, x: 900, w: 200, h: 279 }]) }, ['a', 'b']), { sceneId: 'b' });
    A.continueFromPrevious('k');
    const e = sc('b').elements[0];
    assert.deepEqual([e.x, e.y, e.w, e.h], [1420, 420, 400, posterHeight(400)]);
    assert.notEqual(e.h, 558);
    const box = { id: 'r', type: 'shape', x: 600, y: 400, w: 300.5, h: 120.25, ...base, shape: 'rect' } as DocElement;
    open(lesson({ a: scene([box]), b: scene([{ ...box, w: 100, h: 100 }]) }, ['a', 'b']), { sceneId: 'b' });
    A.continueFromPrevious('r');
    assert.deepEqual([sc('b').elements[0].w, sc('b').elements[0].h], [300.5, 120.25]);
    // The scene before pushed in at 2: the poster shows twice as big at the cut, rounded to whole pixels, its height its width's.
    open(lesson({ a: scene([big], {}, { camera: [{ id: 'c', cue: null, x: 1420, y: 420, zoom: 2 }] }), b: scene([{ ...big, w: 200 }]) }, ['a', 'b']), { sceneId: 'b' });
    A.continueFromPrevious('k');
    assert.deepEqual([sc('b').elements[0].w, sc('b').elements[0].h], [800, posterHeight(800)]);
  });
  test('skips a scene left out of the video and matches a pasted copy', () => {
    open(lesson({ a: scene([{ ...pill, x: 1500, y: 900 }]), x: scene([{ ...pill, x: 100, y: 100 }]), b: scene([{ ...pill, id: 'p9', x: 960, y: 540, enter: { cue: null, preset: 'fade' } }]) }, ['a', 'x', 'b'], { exclude: ['x'] }), { sceneId: 'b' });
    A.continueFromPrevious('p9');
    const e = sc('b').elements[0];
    assert.deepEqual([e.x, e.y, e.enter], [1500, 900, undefined]);
  });
  test("a text's minH goes with its height, which is its own: not compared, and neither carried over nor dropped", () => {
    const text = (id: string, extra: Record<string, unknown>) => ({ id, type: 'text', x: 400, y: 300, w: 400, h: 300, ...base, text: 'Board', size: 56, ...extra }) as DocElement;
    // A pasted copy, one grown from 90 and one not: still the same text.
    open(lesson({ a: scene([text('t1', { minH: 90 })]), b: scene([text('t2', { x: 900 })]) }, ['a', 'b']), { sceneId: 'b' });
    A.continueFromPrevious('t2');
    assert.equal(sc('b').elements[0].x, 400);
    // The same text at another height: it keeps its own, and the minH that goes with it.
    const minH = () => (sc('b').elements[0] as { minH?: number }).minH;
    open(lesson({ a: scene([text('t1', { minH: 90 })]), b: scene([text('t1', { x: 900, h: 67 })]) }, ['a', 'b']), { sceneId: 'b' });
    A.continueFromPrevious('t1');
    assert.deepEqual([sc('b').elements[0].x, sc('b').elements[0].h, minH()], [400, 67, undefined]);
    open(lesson({ a: scene([text('t1', {})]), b: scene([text('t1', { x: 900, h: 134, minH: 67 })]) }, ['a', 'b']), { sceneId: 'b' });
    A.continueFromPrevious('t1');
    assert.deepEqual([sc('b').elements[0].x, sc('b').elements[0].h, minH()], [400, 134, 67]);
  });
  test('drops an entrance on a cue too', () => {
    open(lesson({ a: scene([poster('c', 500, 500, 'x')]), b: scene([poster('c', 0, 0, 'x', { enter: { cue: 'add', preset: 'fade' } })], { add: 30 }) }), { sceneId: 'b' });
    A.continueFromPrevious('c');
    assert.equal(sc('b').elements[0].enter, undefined);
  });
  test('a shelf cue only its entrance waited on goes with the entrance; one something else waits on, or the VO places, stays', () => {
    // Pasted with its entrance on a cue this scene's VO doesn't have: the paste put the cue on the shelf.
    const copy = { ...pill, id: 'p2', x: 900, enter: { cue: 'cast', preset: 'fade' } } as DocElement;
    const other = { ...pill, id: 'q', text: 'Q', enter: { cue: 'later', preset: 'fade' } } as DocElement;
    open(lesson({ a: scene([pill]), b: scene([copy, other], { add: 30 }, { cues: { add: {}, cast: {}, later: {} } }) }), { sceneId: 'b' });
    A.continueFromPrevious('p2');
    assert.equal(sc('b').elements[0].enter, undefined);
    assert.deepEqual(Object.keys(sc('b').cues).sort(), ['add', 'later']);
    // One undo brings the entrance and its cue back.
    S.useStore.getState().undo();
    assert.deepEqual(Object.keys(sc('b').cues).sort(), ['add', 'cast', 'later']);
    // On a cue the VO places, the cue stays where it is.
    open(lesson({ a: scene([pill]), b: scene([{ ...copy, enter: { cue: 'add', preset: 'fade' } } as DocElement], { add: 30 }) }), { sceneId: 'b' });
    A.continueFromPrevious('p2');
    assert.deepEqual(Object.keys(sc('b').cues), ['add']);
  });
  test('carries what its moves changed, and refuses one that has left', () => {
    const c0 = poster('c', 500, 500, 'x', { steps: [{ id: 'st', cue: 'm', set: { x: 700 }, props: { pic: 'y', dim: 0.5 } }] });
    const gone = poster('g', 100, 100, 'q', { exit: { cue: 'm', preset: 'fade' } });
    open(lesson({ a: scene([c0, gone], { m: 10 }), b: scene([poster('c', 0, 0, 'x'), poster('g', 0, 0, 'q')]) }), { sceneId: 'b' });
    A.continueFromPrevious('c');
    const e = sc('b').elements[0] as unknown as PosterEl;
    assert.deepEqual([e.x, e.pic, e.dim], [700, 'y', 0.5]);
    A.continueFromPrevious('g');
    assert.match(flash, /left/);
    assert.equal(sc('b').elements[1].x, 0);
  });
  test('a poster a layout shows through its slots, two deep, turned and scaled with it', () => {
    const holder: LibraryDoc = { version: 1, id: 'cp-z', kind: 'component', name: 'Z', size: { w: 400, h: 600 }, cues: [], params: [{ name: 'pic', kind: 'test.print' }], elements: [poster('p', 200, 330, null, { w: 300, h: 419, slot: 'pic' })] };
    const holderUse = { id: 'side', type: 'instance', ref: 'cp-z', x: 1580, y: 540, w: 400, h: 600, ...base, args: { pic: { $param: 'side' } } } as unknown as InstanceEl;
    const lay: LibraryDoc = { version: 1, id: 'ly-ha', kind: 'layout', name: 'HA', size: { w: 1920, h: 1080 }, cues: [], params: [{ name: 'side', kind: 'test.print', default: BLANK }], elements: [holderUse] };
    const inst = (extra: Partial<InstanceEl> = {}) => ({ id: 'L', type: 'instance', ref: 'ly-ha', x: 960, y: 540, w: 960, h: 540, ...base, args: { side: 'fig' }, ...extra }) as InstanceEl;
    const lib = { components: { 'cp-z': holder }, layouts: { 'ly-ha': lay } };
    open(lesson({ a: scene([inst()]), b: scene([poster('k', 0, 0, 'fig', { w: 440, h: 614 })]) }), { sceneId: 'b' }, lib);
    A.continueFromPrevious('k');
    // (200, 330) in the component is (1580, 570) in the layout, which the half-size instance puts at (1270, 555), 150 wide.
    let e = sc('b').elements[0] as unknown as PosterEl;
    // As tall as 150 makes a poster, as any poster is stored, not rounded.
    assert.deepEqual([e.x, e.y, e.w, e.h, e.rotation, e.scale], [1270, 555, 150, posterHeight(150), 0, 1]);
    assert.match(flash, /^Starts as it ended/);
    // Turned a quarter and at 0.8, it lands turned and scaled with it.
    open(lesson({ a: scene([inst({ rotation: 90, scale: 0.8 })]), b: scene([poster('k', 0, 0, 'fig', { w: 440, h: 614 })]) }), { sceneId: 'b' }, lib);
    A.continueFromPrevious('k');
    e = sc('b').elements[0] as unknown as PosterEl;
    assert.deepEqual([e.x, e.y, e.w, e.rotation], [960 - 15 * 0.8, 540 + 310 * 0.8, 120, 90]);
    // The slot's default, a blank, is no fig.
    open(lesson({ a: scene([inst({ args: {} })]), b: scene([poster('k', 0, 0, 'fig')]) }), { sceneId: 'b' }, lib);
    A.continueFromPrevious('k');
    assert.match(flash, /^Nothing on screen/);
  });
  test("a poster an element draws inside itself, a layout's slot filling it, where that element draws it", () => {
    // A rack whose first poster is the layout's slot, 300 wide.
    const row = rack('rk', [{ pic: null, slot: 'side' }, { pic: 'x' }], { y: 540, posterWidth: 300 });
    const lay: LibraryDoc = { version: 1, id: 'ly-rk', kind: 'layout', name: 'RK', size: { w: 1920, h: 1080 }, cues: [], params: [{ name: 'side', kind: 'test.print' }], elements: [row] };
    const inst = { id: 'L', type: 'instance', ref: 'ly-rk', x: 960, y: 540, w: 960, h: 540, ...base, args: { side: 'oak' } } as InstanceEl;
    open(lesson({ a: scene([inst]), b: scene([poster('k', 0, 0, 'oak', { w: 440, h: 614 })]) }), { sceneId: 'b' }, { layouts: { 'ly-rk': lay } });
    A.continueFromPrevious('k');
    // Where the rack draws its first poster, in the layout the half-size instance draws: half as far from the middle, 150 wide.
    const e = sc('b').elements[0] as PosterEl;
    assert.deepEqual([e.x, e.y, e.w], [Math.round(960 + rackPlace(row, 0).x / 2), 540, 150]);
    assert.match(flash, /^Starts as it ended/);
  });
  test('a blank poster continues from a blank place of the element that draws it', () => {
    const row = rack('h', [{ pic: 'x' }, { pic: BLANK }], { h: 400, posterWidth: 300 });
    open(lesson({ a: scene([row]), b: scene([poster('k', 0, 0, BLANK)]) }), { sceneId: 'b' });
    A.continueFromPrevious('k');
    assert.match(flash, /^Starts as it ended/);
    const e = sc('b').elements[0] as PosterEl;
    assert.deepEqual([e.x, e.w, e.pic], [Math.round(960 + rackPlace(row, 1).x), 300, BLANK]);
  });
  test('a poster another element draws inside itself, where it is drawn there: raised with it', () => {
    const row = rack('h', [{ pic: 'x' }, { pic: 'fig', raise: 1 }, { pic: 'y' }], { h: 400, posterWidth: 300 });
    open(lesson({ a: scene([row]), b: scene([poster('k', 0, 0, 'fig')]) }), { sceneId: 'b' });
    A.continueFromPrevious('k');
    const at = rackPlace(row, 1);
    const e = sc('b').elements[0] as PosterEl;
    assert.deepEqual([e.x, e.y, e.w, e.rotation], [Math.round(960 + at.x), Math.round(800 - RACK_RAISE * (300 / 218)), 300, 0]);
  });
  test("a look the match doesn't draw goes: a dim and tags the element that draws it doesn't give it", () => {
    const row = rack('h', [{ pic: 'oak' }], { h: 400, posterWidth: 300 });
    open(lesson({ a: scene([row]), b: scene([poster('k', 0, 0, 'oak', { dim: 0.5, tags: ['sw'] })]) }), { sceneId: 'b' });
    A.continueFromPrevious('k');
    const e = sc('b').elements[0] as PosterEl;
    assert.match(flash, /^Starts as it ended/);
    assert.deepEqual(['dim' in e, 'tags' in e, e.pic], [false, false, 'oak']);
    // One the rack dims stays dimmed.
    open(lesson({ a: scene([{ ...row, posters: [{ pic: 'oak', dim: 0.6 }] }]), b: scene([poster('k', 0, 0, 'oak')]) }), { sceneId: 'b' });
    A.continueFromPrevious('k');
    assert.equal((sc('b').elements[0] as PosterEl).dim, 0.6);
  });
  test("a slot on its default matches one set to the same, either way round", () => {
    const step: LibraryDoc = { version: 1, id: 'cp-n', kind: 'component', name: 'N', size: { w: 100, h: 100 }, cues: [], params: [{ name: 'n', kind: 'text', default: '1' }], elements: [{ id: 't', type: 'text', x: 50, y: 50, w: 100, h: 100, ...base, text: '1', size: 40, slot: 'n' } as DocElement] };
    const use = (id: string, x: number, args: Record<string, string>) => ({ id, type: 'instance', ref: 'cp-n', x, y: 700, w: 100, h: 100, ...base, args }) as InstanceEl;
    for (const [was, now] of [[{ n: '1' }, {}], [{}, { n: '1' }]] as Record<string, string>[][]) {
      open(lesson({ a: scene([use('o', 290, was)]), b: scene([use('k', 0, now)]) }), { sceneId: 'b' }, { components: { 'cp-n': step } });
      A.continueFromPrevious('k');
      assert.match(flash, /^Starts as it ended/);
      assert.equal(sc('b').elements[0].x, 290);
    }
    // A different number is someone else.
    open(lesson({ a: scene([use('o', 290, { n: '2' })]), b: scene([use('k', 0, {})]) }), { sceneId: 'b' }, { components: { 'cp-n': step } });
    A.continueFromPrevious('k');
    assert.match(flash, /^Nothing on screen/);
  });
  test("a slot that shows the same keeps this one's fill, set on purpose or left on the default", () => {
    const holder: LibraryDoc = { version: 1, id: 'cp-z', kind: 'component', name: 'Z', size: { w: 400, h: 600 }, cues: [], params: [{ name: 'pic', kind: 'test.print' }], elements: [poster('p', 200, 330, null, { w: 300, h: 419, slot: 'pic' })] };
    const holderUse = { id: 'ars', type: 'instance', ref: 'cp-z', x: 1580, y: 540, w: 400, h: 600, ...base, args: { pic: { $param: 'side' } } } as unknown as InstanceEl;
    const lay: LibraryDoc = {
      version: 1,
      id: 'ly-ha',
      kind: 'layout',
      name: 'HA',
      size: { w: 1920, h: 1080 },
      cues: [],
      params: [
        { name: 'side', kind: 'test.print', default: BLANK },
        { name: 'main', kind: 'test.print', default: 'x' },
      ],
      elements: [holderUse, { ...holderUse, id: 'h', x: 300, args: { pic: { $param: 'main' } } } as unknown as InstanceEl],
    };
    const inst = (id: string, x: number, args: Record<string, unknown>) => ({ id, type: 'instance', ref: 'ly-ha', x, y: 540, w: 960, h: 540, ...base, args }) as InstanceEl;
    const args = () => (sc('b').elements[0] as InstanceEl).args;
    // A blank set here on purpose, the default a blank there: it stays set.
    open(lesson({ a: scene([inst('S4', 700, {})]), b: scene([inst('S5', 0, { side: BLANK })]) }), { sceneId: 'b' }, { layouts: { 'ly-ha': lay } });
    A.continueFromPrevious('S5');
    assert.match(flash, /^Starts as it ended/);
    assert.deepEqual([sc('b').elements[0].x, args()], [700, { side: BLANK }]);
    // The other way round: on the default here, set there. It stays on the default.
    open(lesson({ a: scene([inst('S4', 700, { side: BLANK })]), b: scene([inst('S5', 0, {})]) }), { sceneId: 'b' }, { layouts: { 'ly-ha': lay } });
    A.continueFromPrevious('S5');
    assert.deepEqual(args(), {});
    // The same element, a slot showing another poster there: that slot takes the match's fill, the other keeps its own.
    open(lesson({ a: scene([inst('L', 700, { main: 'y' })]), b: scene([inst('L', 0, { side: BLANK })]) }), { sceneId: 'b' }, { layouts: { 'ly-ha': lay } });
    A.continueFromPrevious('L');
    assert.deepEqual(args(), { side: BLANK, main: 'y' });
  });
  test("a pasted copy's moves and pulses on the scene before's cues played there: they go, and a shelf cue only they waited on", () => {
    const moved = { ...pill, steps: [{ id: 's1', cue: 'take', set: { x: 700 } }], pulses: [{ id: 'u1', cue: 'take', kind: 'pop' }] } as unknown as DocElement;
    // Pasted with them: S4's @take sits on this scene's shelf. A move on this scene's own cue, and one on a cue
    // nothing places, stay.
    const copy = {
      ...pill,
      id: 'p2',
      x: 100,
      steps: [
        { id: 's1', cue: 'take', set: { x: 700 } },
        { id: 's2', cue: 'add', set: { y: 500 } },
        { id: 's3', cue: 'soon', set: { y: 600 } },
      ],
      pulses: [{ id: 'u1', cue: 'take', kind: 'pop' }],
    } as unknown as DocElement;
    open(lesson({ a: scene([moved], { take: 10 }), b: scene([copy], { add: 30 }, { cues: { add: {}, take: {}, soon: {} } }) }), { sceneId: 'b' });
    A.continueFromPrevious('p2');
    const e = sc('b').elements[0];
    assert.deepEqual([e.x, e.steps?.map((m) => m.cue), e.pulses], [700, ['add', 'soon'], undefined]);
    assert.deepEqual(Object.keys(sc('b').cues).sort(), ['add', 'soon']);
    assert.match(flash, /its move and pulse on @take played there, so they are dropped/);
    // One undo brings them back, with the cue.
    S.useStore.getState().undo();
    assert.deepEqual(sc('b').elements[0].steps?.map((m) => m.cue), ['take', 'add', 'soon']);
    assert.deepEqual(Object.keys(sc('b').cues).sort(), ['add', 'soon', 'take']);
    // A cue this scene places too is its own: the move stays.
    open(lesson({ a: scene([moved], { take: 10 }), b: scene([copy], { add: 30, take: 60 }) }), { sceneId: 'b' });
    A.continueFromPrevious('p2');
    assert.deepEqual(sc('b').elements[0].steps?.map((m) => m.cue), ['take', 'add', 'soon']);
    assert.doesNotMatch(flash, /played there/);
  });
  test("a pasted pill's words a mark held back for the scene before's cue showed at the cut: the mark goes, and the shelf cue only it waited on", () => {
    const marked = { ...pill, text: 'Go {@take}ahead' } as DocElement;
    // Pasted from a: the paste put @take on b's shelf. A mark on b's own cue, which a places after its end, stays.
    const copy = { ...pill, id: 'p2', x: 100, text: 'Go {@take}ahead {@add}now' } as DocElement;
    open(lesson({ a: scene([{ ...marked, text: 'Go {@take}ahead {@add}now' } as DocElement], { take: 10, add: 400 }), b: scene([copy], { add: 30 }, { cues: { add: {}, take: {} } }) }), { sceneId: 'b' });
    A.continueFromPrevious('p2');
    // "ahead" shows from the start, with "Go", as it showed at the cut; "now" waits on b's @add.
    assert.equal((sc('b').elements[0] as { text: string }).text, 'Go ahead {@add}now');
    assert.deepEqual(Object.keys(sc('b').cues).sort(), ['add']);
    assert.match(flash, /what came in on @take shows from the cut/);
    assert.doesNotMatch(flash, /played there/);
    // One undo brings the mark back, with the cue.
    S.useStore.getState().undo();
    assert.equal((sc('b').elements[0] as { text: string }).text, 'Go {@take}ahead {@add}now');
    assert.deepEqual(Object.keys(sc('b').cues).sort(), ['add', 'take']);
    // On a cue b places too, later than its start, what showed at the cut would wait: the mark goes all the same
    //. One b places at its start shows from the cut as it is: it stays.
    open(lesson({ a: scene([marked], { take: 10 }), b: scene([{ ...marked, id: 'p2', x: 100 } as DocElement], { take: 60 }) }), { sceneId: 'b' });
    A.continueFromPrevious('p2');
    assert.equal((sc('b').elements[0] as { text: string }).text, 'Go ahead');
    assert.deepEqual(Object.keys(sc('b').cues), ['take']);
    assert.match(flash, /what came in on @take shows from the cut/);
    open(lesson({ a: scene([marked], { take: 10 }), b: scene([{ ...marked, id: 'p2', x: 100 } as DocElement], { take: 0 }) }), { sceneId: 'b' });
    A.continueFromPrevious('p2');
    assert.equal((sc('b').elements[0] as { text: string }).text, 'Go {@take}ahead');
    assert.doesNotMatch(flash, /came in/);
  });
  test("a table's rows on the scene before's cues are on from the cut, landed; one on this scene's cue keeps it but where it had come in there", () => {
    const table = { id: 't1', type: 'table', x: 960, y: 540, w: 800, h: 300, ...base, cols: 1, enter: { cue: 'r1', preset: 'fade' }, rows: [{ cells: ['a'], cue: 'r1' }, { cells: ['b'], cue: 'r2' }, { cells: ['c'], cue: 'add' }] } as unknown as DocElement;
    const rows = () => (sc('b').elements[0] as unknown as { rows: { cue?: string }[] }).rows.map((r) => ('cue' in r ? r.cue : '-'));
    open(lesson({ a: scene([table], { r1: 10, r2: 40 }), b: scene([{ ...table, x: 100 } as DocElement], { add: 30 }) }), { sceneId: 'b' });
    A.continueFromPrevious('t1');
    // No entrance and no cue: the renderer draws such a row there, landed, from its first frame (not coming on at 0).
    assert.deepEqual([(sc('b').elements[0] as { enter?: unknown }).enter, rows()], [undefined, ['-', '-', 'add']]);
    assert.match(flash, /what came in on @r1, @r2 shows from the cut/);
    // The row on @add had come in there by the end too: waiting here for @add, it would go at the cut.
    open(lesson({ a: scene([table], { r1: 10, r2: 40, add: 50 }), b: scene([{ ...table, x: 100 } as DocElement], { add: 30 }) }), { sceneId: 'b' });
    A.continueFromPrevious('t1');
    assert.deepEqual(rows(), ['-', '-', '-']);
    assert.match(flash, /what came in on @r1, @r2, @add shows from the cut/);
  });
  test("an instance's slot words a mark held back for the scene before's cue: the mark goes, one on a cue its doc keeps stays", () => {
    const stamp: LibraryDoc = { version: 1, id: 'cp-stamp', kind: 'component', name: 'Stamp', size: { w: 400, h: 120 }, cues: ['pop'], params: [{ name: 'label', kind: 'text', default: 'x3' }], elements: [{ id: 'p', type: 'pill', x: 200, y: 60, w: 300, h: 80, ...base, text: 'x3', slot: 'label' } as DocElement] };
    const use = (id: string, x: number) => ({ id, type: 'instance', ref: 'cp-stamp', x, y: 400, w: 400, h: 120, ...base, args: { label: 'Go {@pop}now {@take}ahead' } }) as InstanceEl;
    // a places a cue named pop too: the mark is the stamp's own all the same.
    open(lesson({ a: scene([use('u1', 600)], { pop: 5, take: 10 }), b: scene([use('u2', 100)], { add: 30 }, { cues: { add: {}, take: {} } }) }), { sceneId: 'b' }, { components: { 'cp-stamp': stamp } });
    A.continueFromPrevious('u2');
    assert.match(flash, /^Starts as it ended/);
    assert.deepEqual((sc('b').elements[0] as InstanceEl).args, { label: 'Go {@pop}now ahead' });
    assert.deepEqual(Object.keys(sc('b').cues).sort(), ['add']);
    assert.match(flash, /what came in on @take shows from the cut/);
  });
  test("a layout's instance timed to each scene's cues matches: its clock carries on from there, and it keeps this scene's cues but where one would hide what showed there", () => {
    const row: LibraryDoc = {
      version: 1,
      id: 'ly-row',
      kind: 'layout',
      name: 'Row',
      size: { w: 1920, h: 1080 },
      cues: ['c1', 'c2'],
      params: [
        { name: 'k1', kind: 'test.print', default: 'x' },
        { name: 'k2', kind: 'test.print', default: 'y' },
      ],
      elements: [poster('a', 600, 540, 'x', { slot: 'k1', enter: { cue: 'c1', preset: 'fade' } }), poster('b', 1300, 540, 'y', { slot: 'k2', enter: { cue: 'c2', preset: 'fade' } })],
    };
    const inst = (id: string, x: number, extra: Partial<InstanceEl>) => ({ id, type: 'instance', ref: 'ly-row', x, y: 540, w: 1920, h: 1080, ...base, args: { k2: 'z' }, ...extra }) as InstanceEl;
    const was = inst('S1', 960, { cueMap: { c1: 'red', c2: 'gold' }, clockFrom: { cue: 'red' } });
    // Mapped to this scene's own cue, or not at all: either way it shows what S1 showed at the cut. Its layout's clock
    // carries on from where it was there (from 0 there, so 299 f before the cut): a's auto beat lands before the start.
    // Both posters had come in there; b would wait for @bars (178) here, so it takes the start.
    for (const own of [{ cueMap: { c2: 'bars' }, clockFrom: { cue: null, delay: 4 } }, {}] as Partial<InstanceEl>[]) {
      open(lesson({ a: scene([was], { red: 13, gold: 103 }), b: scene([inst('S2', 0, own)], { bars: 178 }) }), { sceneId: 'b' }, { layouts: { 'ly-row': row } });
      A.continueFromPrevious('S2');
      assert.match(flash, /^Starts as it ended/);
      const e = sc('b').elements[0] as InstanceEl;
      assert.deepEqual([e.x, e.cueMap, e.clockFrom], [960, own.cueMap && { c2: null }, { cue: null, delay: -299 }]);
      if (own.cueMap) assert.match(flash, /its layout's @c2 has played by the cut; its layout's clock carries on from the scene before: it started 299 f before this scene, not at the start \+ 4 f\./);
      else assert.doesNotMatch(flash, /played by the cut|clock/);
      S.useStore.getState().undo();
      assert.deepEqual([(sc('b').elements[0] as InstanceEl).cueMap, (sc('b').elements[0] as InstanceEl).clockFrom], [own.cueMap, own.clockFrom]);
    }
    // Come on late there, its clock started 9 f before the end: a poster mapped there to an early cue had come in, but its
    // auto beat here lands after the cut. It takes the start; the one still to come there keeps its beat.
    open(lesson({ a: scene([inst('S1', 960, { enter: { cue: 'in', preset: 'fade' }, cueMap: { c1: 'red' } })], { red: 13, in: 290 }), b: scene([inst('S2', 0, {})], { bars: 178 }) }), { sceneId: 'b' }, { layouts: { 'ly-row': row } });
    A.continueFromPrevious('S2');
    assert.deepEqual([(sc('b').elements[0] as InstanceEl).cueMap, (sc('b').elements[0] as InstanceEl).clockFrom], [{ c1: null }, { cue: null, delay: -9 }]);
    assert.match(flash, /its layout's @c1 has played by the cut/);
    // One mapped to a cue this scene places at its start, and one that hadn't come in there by the end, keep theirs.
    const late = inst('S1', 960, { cueMap: { c1: 'red', c2: 'gold' } });
    open(lesson({ a: scene([late], { red: 13, gold: 400 }), b: scene([inst('S2', 0, { cueMap: { c1: 'now', c2: 'bars' } })], { now: 0, bars: 178 }) }), { sceneId: 'b' }, { layouts: { 'ly-row': row } });
    A.continueFromPrevious('S2');
    assert.deepEqual((sc('b').elements[0] as InstanceEl).cueMap, { c1: 'now', c2: 'bars' });
    assert.doesNotMatch(flash, /played by the cut/);
  });
  test("a layout's cue that only pulses a part keeps this scene's beat; one that takes a part off, moves it or brings its words has played by the cut", () => {
    const text = (id: string, extra: Record<string, unknown>) => ({ id, type: 'text', x: 400, y: 300, w: 400, h: 100, ...base, text: id, size: 40, ...extra }) as DocElement;
    const beat: LibraryDoc = { version: 1, id: 'ly-beat', kind: 'layout', name: 'Beat', size: { w: 1920, h: 1080 }, cues: ['c1', 'c2', 'c3', 'c4'], params: [], elements: [text('t', { pulses: [{ cue: 'c1', kind: 'pop' }] }), text('u', { y: 600, exit: { cue: 'c2', preset: 'fade' } }), text('v', { y: 900, text: 'v {@c3}w' }), text('w', { y: 200, steps: [{ id: 's', cue: 'c4', set: { x: 1200 } }] })] };
    const inst = (id: string, cueMap: Record<string, string>) => ({ id, type: 'instance', ref: 'ly-beat', x: 960, y: 540, w: 1920, h: 1080, ...base, args: {}, cueMap }) as InstanceEl;
    open(lesson({ a: scene([inst('S1', { c1: 'red', c2: 'gold', c3: 'blue', c4: 'green' })], { red: 13, gold: 40, blue: 50, green: 60 }), b: scene([inst('S2', { c1: 'bars', c2: 'later', c3: 'last', c4: 'end' })], { bars: 178, later: 220, last: 250, end: 280 }) }), { sceneId: 'b' }, { layouts: { 'ly-beat': beat } });
    A.continueFromPrevious('S2');
    // u had gone, w had moved and v's words had come in there: those take the start, before the cut on the clock that
    // carries on (r4: an exit kept its beat in r3, and u was back on at the cut). A pulse leaves nothing changed.
    assert.deepEqual((sc('b').elements[0] as InstanceEl).cueMap, { c1: 'bars', c2: null, c3: null, c4: null });
    assert.match(flash, /its layout's @c2, @c3, @c4 have played by the cut/);
    // The pulse keeps its beat and isn't named; nor is anything said to have come in.
    assert.doesNotMatch(flash, /@bars|@c1|came in|dropped/);
  });
  test("pasted from the scene before, a layout's cues mapped onto its cues are said to have played by the cut, each by the layout's own name; one both scenes place that only pulses isn't named", () => {
    const text = (id: string, extra: Record<string, unknown>) => ({ id, type: 'text', x: 400, y: 300, w: 400, h: 100, ...base, text: id, size: 40, ...extra }) as DocElement;
    const beat: LibraryDoc = { version: 1, id: 'ly-beat', kind: 'layout', name: 'Beat', size: { w: 1920, h: 1080 }, cues: ['c1', 'c2', 'c3', 'c4', 'c5'], params: [], elements: [text('t', { pulses: [{ cue: 'c1', kind: 'pop' }] }), text('u', { y: 600, exit: { cue: 'c2', preset: 'fade' } }), text('v', { y: 900, text: 'v {@c3}w' }), text('w', { y: 200, steps: [{ id: 's', cue: 'c4', set: { x: 1200 } }] }), text('x', { y: 100, pulses: [{ cue: 'c5', kind: 'nod' }] })] };
    const map = { c1: 'delta', c2: 'charlie', c3: 'echo', c4: 'golf', c5: 'oscar' };
    const inst = (id: string) => ({ id, type: 'instance', ref: 'ly-beat', x: 960, y: 540, w: 1920, h: 1080, ...base, args: {}, cueMap: map }) as InstanceEl;
    // The paste put a's cues on b's shelf, but for @oscar, which b's VO places later too.
    open(lesson({ a: scene([inst('S1')], { delta: 13, charlie: 40, echo: 50, golf: 60, oscar: 70 }), b: scene([inst('S2')], { oscar: 200 }, { cues: { delta: {}, charlie: {}, echo: {}, golf: {}, oscar: {} } }) }), { sceneId: 'b' }, { layouts: { 'ly-beat': beat } });
    A.continueFromPrevious('S2');
    assert.deepEqual((sc('b').elements[0] as InstanceEl).cueMap, { c1: null, c2: null, c3: null, c4: null, c5: 'oscar' });
    assert.equal(flash, 'Starts as it ended in "T"; its layout\'s @c1, @c2, @c3, @c4 have played by the cut.');
    assert.doesNotMatch(flash, /came in|dropped|oscar|c5/);
  });
  test('it stacks as it did there: under the picture it was tucked under, over what it covered', () => {
    const cover = (id: string, extra: Record<string, unknown> = {}) => ({ id, type: 'image', x: 510, y: 420, w: 360, h: 500, ...base, src: 'images/cover.png', ...extra }) as unknown as DocElement;
    const mat = { id: 'z', type: 'shape', x: 510, y: 470, w: 900, h: 700, ...base, shape: 'rect' } as unknown as DocElement;
    const tucked = poster('c', 510, 470, 'x', { w: 360, h: 502 });
    const ids = () => sc('b').elements.map((e) => e.id);
    // The cover copied over (its id), the poster added on top: the poster goes under it, and over the mat it covered.
    open(lesson({ a: scene([mat, tucked, cover('d')]), b: scene([{ ...mat, id: 'z2' }, cover('d'), poster('k', 0, 0, 'x')]) }), { sceneId: 'b' });
    A.continueFromPrevious('k');
    assert.deepEqual(ids(), ['z2', 'k', 'd']);
    assert.match(flash, /it stacks as it did there/);
    // Already on its side of each: it stays where it is.
    open(lesson({ a: scene([tucked, cover('d')]), b: scene([poster('k', 0, 0, 'x'), { ...mat, id: 'n' }, cover('d2')]) }), { sceneId: 'b' });
    A.continueFromPrevious('k');
    assert.deepEqual(ids(), ['k', 'n', 'd2']);
    assert.doesNotMatch(flash, /stacks/);
    // A cover a layout draws at the same place, its picture not the same: the poster goes under the layout's instance.
    const lay: LibraryDoc = { version: 1, id: 'ly-2', kind: 'layout', name: 'Two covers', size: { w: 1920, h: 1080 }, cues: [], params: [], elements: [cover('coverA'), cover('coverB', { x: 1410 })] };
    const inst = { id: 'L', type: 'instance', ref: 'ly-2', x: 960, y: 540, w: 1920, h: 1080, ...base, args: {} } as InstanceEl;
    open(lesson({ a: scene([tucked, cover('d', { src: 'images/other.png' })]), b: scene([inst, poster('k', 0, 0, 'x')]) }), { sceneId: 'b' }, { layouts: { 'ly-2': lay } });
    A.continueFromPrevious('k');
    assert.deepEqual(ids(), ['k', 'L']);
    // Under a full-stage layout there, over another one here: the two only share a box, and it stays where it is. Under
    // the same layout here, it goes under it.
    const plate = { id: 'p', type: 'shape', x: 960, y: 540, w: 1600, h: 900, ...base, shape: 'rect' } as unknown as DocElement;
    const layouts = { 'ly-a': { ...lay, id: 'ly-a', elements: [] }, 'ly-b': { ...lay, id: 'ly-b', elements: [plate] } };
    const use = (id: string, ref: string) => ({ ...inst, id, ref }) as InstanceEl;
    open(lesson({ a: scene([tucked, use('LA', 'ly-a')]), b: scene([use('LB', 'ly-b'), poster('k', 0, 0, 'x')]) }), { sceneId: 'b' }, { layouts });
    A.continueFromPrevious('k');
    assert.deepEqual(ids(), ['LB', 'k']);
    assert.doesNotMatch(flash, /stacks/);
    open(lesson({ a: scene([tucked, use('LA', 'ly-a')]), b: scene([use('LA2', 'ly-a'), poster('k', 0, 0, 'x')]) }), { sceneId: 'b' }, { layouts });
    A.continueFromPrevious('k');
    assert.deepEqual(ids(), ['k', 'LA2']);
    // Three posters, each in turn: the order they had among themselves.
    const three = [poster('c1', 400, 470, 'x'), poster('c2', 510, 470, 'y'), poster('c3', 620, 470, 'q')];
    open(lesson({ a: scene(three), b: scene([poster('k3', 0, 0, 'q'), poster('k2', 0, 0, 'y'), poster('k1', 0, 0, 'x')]) }), { sceneId: 'b' });
    for (const id of ['k3', 'k2', 'k1']) A.continueFromPrevious(id);
    assert.deepEqual(ids(), ['k1', 'k2', 'k3']);
    // One undo step each: k1 was on its side already, k2 went under k3.
    S.useStore.getState().undo();
    S.useStore.getState().undo();
    assert.deepEqual(ids(), ['k2', 'k1', 'k3']);
  });
});

