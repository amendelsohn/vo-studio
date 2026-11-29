// Editor actions against the real store: group moves, what an element draws, boxes that grow with their words. Run from the package folder:
//   node scripts/test.mjs actions-size
import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';
import type { DocElement, InstanceEl, LibraryDoc } from '../../src/doc/types.ts';
import { A, O, S, base, doc, drawnAs, lesson, opener, poster, posterHeight, rack, sc, scene, type PosterEl } from './actions-fixtures.ts';

let flash = '';
const open = opener((m) => void (flash = m));

beforeEach(() => {
  flash = '';
});

describe('group move and scale', () => {
  const comp: LibraryDoc = { version: 1, id: 'cp-g', kind: 'component', name: 'G', size: { w: 600, h: 300 }, cues: [], params: [], elements: [{ id: 'p', type: 'pill', x: 300, y: 150, w: 300, h: 80, ...base, text: 'Hi', tone: 'good' } as DocElement] };
  const els = (): DocElement[] => [
    poster('c', 400, 300, 'x', { h: (200 * 762) / 546 }),
    { id: 'tx', type: 'text', x: 1400, y: 200, w: 400, h: 100, ...base, text: 'Board', size: 60 } as DocElement,
    rack('h', Array.from({ length: 4 }, (_, i) => ({ pic: `k${i}` })), { x: 600, w: 300, h: 200 }),
    { id: 'i', type: 'instance', ref: 'cp-g', x: 1500, y: 600, w: 600, h: 300, ...base, args: {} } as InstanceEl,
    poster('lk', 100, 100, 'y', { locked: true }),
  ];
  const setup = (at: Record<string, unknown>) => open(lesson({ s1: scene(els(), { a: 10 }) }), at, { components: { 'cp-g': comp } });
  const group = () => {
    const s = S.useStore.getState();
    const t = S.canvasTarget(s)!;
    return A.groupOf(t, ['c', 'tx', 'h', 'i', 'lk', 'i/p'], S.activeCue(s, t))!;
  };
  const el = (id: string) => sc('s1').elements.find((e) => e.id === id)!;

  test('an element and a part of an instance make no group: the box would go round the element alone', () => {
    setup({ baseEdit: true });
    assert.equal(A.groupOf(S.canvasTarget(S.useStore.getState())!, ['tx', 'i/p'], null), null);
  });

  test('takes the top-level elements that are not locked, round what each draws', () => {
    setup({ baseEdit: true });
    const g = group();
    assert.deepEqual(g.items.map((x) => x.id), ['c', 'tx', 'h', 'i']);
    // The rack's four posters (788 across, 304 tall) spill past its box (450 to 750, down to 900) and the poster's left
    // edge at 300; the component's pill, what it draws (300 wide), not its 600-wide frame, sets the right.
    assert.deepEqual([g.box.x0, g.box.y1], [600 - 394, 800 + posterHeight(218) / 2]);
    assert.equal(g.box.x1, 1650);
  });

  test('scales about a corner: sizes by width and height or by scale, an instance keeping its aspect', () => {
    setup({ baseEdit: true });
    const g = group();
    const { x0, y0 } = g.box;
    A.transformGroup(g, { f: 0.5, ax: x0, ay: y0 }, 'resize-1');
    const c = el('c') as unknown as PosterEl;
    assert.deepEqual([c.x, c.y, c.w, c.h], [Math.round(x0 + (400 - x0) / 2), Math.round(y0 + (300 - y0) / 2), 100, (100 * 762) / 546]);
    assert.deepEqual([el('tx').scale, el('tx').w, el('h').scale], [0.5, 400, 0.5]);
    assert.deepEqual([el('i').w, el('i').h, el('i').x], [300, 150, Math.round(x0 + (1500 - x0) / 2)]);
    assert.deepEqual([el('lk').x, el('lk').w], [100, 200]);
    // The box shrank about its corner.
    const after = group().box;
    assert.ok(Math.abs(after.x0 - x0) <= 1 && Math.abs(after.y0 - y0) <= 1 && Math.abs(after.x1 - (x0 + (g.box.x1 - x0) / 2)) <= 1, JSON.stringify(after));
  });

  test('a drag is one undo step, works from where it started, and puts sizes back when it comes back', () => {
    setup({ baseEdit: true });
    const g = group();
    const past = S.useStore.getState().past.length;
    for (const f of [0.8, 0.5, 1.2]) A.transformGroup(g, { f, ax: g.box.x1, ay: g.box.y1 }, 'resize-2');
    assert.equal(S.useStore.getState().past.length, past + 1);
    assert.equal(el('c').w, 240);
    A.transformGroup(g, { f: 1, ax: g.box.x1, ay: g.box.y1 }, 'resize-2');
    assert.deepEqual(sc('s1').elements, els());
    A.transformGroup(g, { f: 0.5, ax: g.box.x1, ay: g.box.y1 }, 'resize-2');
    S.useStore.getState().undo();
    assert.deepEqual(sc('s1').elements, els());
  });

  test('parked, it records moves at the cue and leaves the base alone', () => {
    setup({ frame: 60, parked: 'a' });
    const g = group();
    A.transformGroup(g, { f: 0.5, ax: 960, ay: 540, dx: 100 }, 'resize-3');
    assert.deepEqual([el('c').x, el('c').w], [400, 200]);
    assert.deepEqual(el('c').steps!.map((x) => [x.cue, x.set.x, x.set.w]), [['a', 780, 100]]);
    assert.equal(el('h').steps![0].set.scale, 0.5);
    assert.equal(el('i').steps![0].set.h, 150);
    assert.equal(el('lk').steps, undefined);
  });

  test('a plain move shifts by exactly that much and leaves sizes as they were', () => {
    open(lesson({ s1: scene([poster('c', 400.5, 300, 'x', { h: 280 }), poster('d', 900, 300, 'y')]) }), { baseEdit: true });
    const g = A.groupOf(S.canvasTarget(S.useStore.getState())!, ['c', 'd'], null)!;
    A.transformGroup(g, { dx: 10, dy: -5 });
    assert.deepEqual([el('c').x, el('c').y, el('c').h, el('d').x], [410.5, 295, 280, 910]);
  });
});

describe('a pill, an element that draws at its own size, or a component is what it draws, whatever its w and h', () => {
  const pill = (id: string, x: number, w: number) => ({ id, type: 'pill', x, y: 300, w, h: 120, ...base, text: id }) as DocElement;
  const at = (id: string) => {
    const e = sc('s1').elements.find((x) => x.id === id)!;
    return { x: e.x, y: e.y, w: e.w, h: e.h, scale: e.scale };
  };
  test('fill frame grows a pill by its scale until what its words draw fills the frame; its w and h stay', () => {
    const p = pill('p', 960, 700);
    open(lesson({ s1: scene([p]) }), { baseEdit: true });
    // Drawn 420 by 62 in a 700 by 120 box: 90% of the frame is 1728 wide, 4.11 times 420. By its box it would be 2.47.
    drawnAs({ p: { w: 420, h: 62 } }, [p], () => A.fillFrame(['p']));
    assert.deepEqual(at('p'), { x: 960, y: 540, w: 700, h: 120, scale: 4.11 });
  });
  test('fill frame grows one whose definition says what it draws by its scale, until that fills the frame', () => {
    const d = { id: 'd', type: 'test.puff', x: 960, y: 540, w: 400, h: 300, ...base, amount: 12 } as DocElement;
    open(lesson({ s1: scene([d]) }), { baseEdit: true });
    // A puff of 12 draws 123 wide and 77 tall, rising 80: 157 tall, 972 / 157 = 6.19 times, centred where it draws (50 up).
    A.fillFrame(['d']);
    assert.deepEqual(at('d'), { x: 960, y: 850, w: 400, h: 300, scale: 6.19 });
  });
  test('lining up and the group box go by the edges of what each pill draws', () => {
    const ps = [pill('a', 500, 700), pill('b', 1300, 900)];
    const drawn = { a: { w: 420, h: 62 }, b: { w: 300, h: 62 } };
    open(lesson({ s1: scene(ps) }), { baseEdit: true, selection: ['a', 'b'] });
    // a draws 290 to 710, b 1150 to 1450: by their boxes it would be 150 and 1750.
    const g = drawnAs(drawn, ps, () => A.groupOf(S.canvasTarget(S.useStore.getState())!, ['a', 'b'], null)!);
    assert.deepEqual([g.box.x0, g.box.x1], [290, 1450]);
    drawnAs(drawn, ps, () => A.alignMany(['a', 'b'], 'l'));
    assert.equal(at('b').x, 440);
    open(lesson({ s1: scene(ps) }), { baseEdit: true, selection: ['a', 'b'] });
    drawnAs(drawn, ps, () => A.alignMany(['a', 'b'], 'r'));
    assert.equal(at('a').x, 1240);
  });
  test("fill frame grows a component's instance until its parts fill the frame, not its box", () => {
    const v = { id: 'v', type: 'pill', x: 300, y: 75, w: 500, h: 100, ...base, text: 'BAD' } as DocElement;
    const comp: LibraryDoc = { version: 1, id: 'cp-v', kind: 'component', name: 'V', size: { w: 600, h: 150 }, cues: [], params: [], elements: [v] };
    const i = { id: 'i', type: 'instance', ref: 'cp-v', x: 960, y: 540, w: 600, h: 150, ...base, args: {} } as InstanceEl;
    open(lesson({ s1: scene([i]) }), { baseEdit: true }, { components: { 'cp-v': comp } });
    // Its pill draws 700 by 80, past the component's 600: 1728 / 700 = 2.469 times, where its box would take 2.88.
    drawnAs({ 'i/v': { w: 700, h: 80 } }, [{ ...v, id: 'i/v' }], () => A.fillFrame(['i']));
    const e = at('i');
    assert.ok(Math.abs(e.w - 600 * 2.469) < 1, JSON.stringify(e));
    assert.ok(Math.abs(e.h - 150 * 2.469) < 1, JSON.stringify(e));
  });
  test('a pill whose slot the use set Empty draws nothing, so it counts no more than a part the use hides', () => {
    // A 1000 by 150 component: a slot pill on the left, a fixed one on the right.
    const part = (id: string, x: number, extra: Record<string, unknown> = {}) => ({ id, type: 'pill', x, y: 75, w: 300, h: 100, ...base, text: 'X', ...extra }) as DocElement;
    const two: LibraryDoc = { version: 1, id: 'cp-two', kind: 'component', name: 'Two', size: { w: 1000, h: 150 }, cues: [], params: [{ name: 'text', kind: 'text', default: 'X' }], elements: [part('v', 200, { slot: 'text' }), part('w', 800)] };
    // One that holds it and passes its own slot through to it.
    const held = { id: 'in', type: 'instance', ref: 'cp-two', x: 500, y: 75, w: 1000, h: 150, ...base, args: { text: { $param: 't' } } } as InstanceEl;
    const outer: LibraryDoc = { version: 1, id: 'cp-outer', kind: 'component', name: 'Outer', size: { w: 1000, h: 150 }, cues: [], params: [{ name: 't', kind: 'text' }], elements: [held] };
    const lib = { components: { 'cp-two': two, 'cp-outer': outer }, layouts: {}, templates: {} };
    const use = (ref: string, extra: Record<string, unknown>) => ({ id: 'i', type: 'instance', ref, x: 960, y: 540, w: 1000, h: 150, ...base, args: {}, ...extra }) as InstanceEl;
    const pose = { tf: { x: 960, y: 540, w: 1000, h: 150, ...base }, props: {} };
    const right = { cx: 1260, cy: 540, hw: 150, hh: 50 };
    assert.deepEqual(A.placedBox(use('cp-two', { overrides: { v: { hidden: true } } }), pose, lib), right);
    assert.deepEqual(A.placedBox(use('cp-two', { args: { text: '' } }), pose, lib), right);
    assert.deepEqual(A.placedBox(use('cp-outer', { args: { t: '' } }), pose, lib), right);
    // Filled, or left to its default, it counts.
    assert.deepEqual(A.placedBox(use('cp-two', { args: { text: 'Y' } }), pose, lib), { cx: 960, cy: 540, hw: 450, hh: 50 });
    assert.deepEqual(A.placedBox(use('cp-outer', {}), pose, lib), { cx: 960, cy: 540, hw: 450, hh: 50 });
  });
  test('a component in a layout leaves out a pill whose slot the layout use set Empty and passed down, as a scene use does', () => {
    const one: LibraryDoc = { version: 1, id: 'cp-one', kind: 'component', name: 'One', size: { w: 700, h: 150 }, cues: [], params: [{ name: 'text', kind: 'text', default: 'BAD' }], elements: [{ id: 'pill', type: 'pill', x: 350, y: 75, w: 300, h: 100, ...base, text: 'BAD', slot: 'text' } as DocElement] };
    const lay: LibraryDoc = { version: 1, id: 'ly-v', kind: 'layout', name: 'V', size: { w: 1920, h: 1080 }, cues: [], params: [{ name: 'verdict', kind: 'text', default: 'BAD' }], elements: [{ id: 'v', type: 'instance', ref: 'cp-one', x: 510, y: 885, w: 620, h: 132.86, ...base, args: { text: { $param: 'verdict' } } } as InstanceEl] };
    const lib = { components: { 'cp-one': one }, layouts: { 'ly-v': lay }, templates: {} };
    const drawn = (verdict: string) => {
      open(lesson({ s1: scene([{ id: 'L', type: 'instance', ref: 'ly-v', x: 960, y: 540, w: 1920, h: 1080, ...base, args: { verdict } } as InstanceEl]) }), {}, lib);
      const t = S.canvasTarget(S.useStore.getState())!;
      const part = O.resolvePath(t.elements, 'L/v', lib)!;
      const frame = A.partFrame(t.elements, 'L/v', lib, null, t)!;
      return A.ownDrawn(part, { x: part.x, y: part.y, w: part.w, h: part.h, ...base }, 'L/v', lib, frame.fills);
    };
    // A scene use of the component with the slot set Empty draws nothing: its box, 620 wide.
    const own = { x0: -310, y0: -66.43, x1: 310, y1: 66.43 };
    const use = { id: 'V1', type: 'instance', ref: 'cp-one', x: 510, y: 885, w: 620, h: 132.86, ...base, args: { text: '' } } as InstanceEl;
    assert.deepEqual(A.ownDrawn(use, { x: 510, y: 885, w: 620, h: 132.86, ...base }, 'V1', lib), own);
    // The same in the layout, the Empty passed down from the layout's use: the same.
    assert.deepEqual(drawn(''), own);
    // Filled, its pill counts: 300 by 100 of the component's 700, at 620.
    const r = (b: Record<string, number> | null) => b && Object.values(b).map((v) => Math.round(v * 10) / 10);
    assert.deepEqual(r(drawn('X')), [-132.9, -44.3, 132.9, 44.3]);
  });
  test('Frame it on a component in a layout frames what a scene use frames when the layout use set its slot Empty', () => {
    const one: LibraryDoc = { version: 1, id: 'cp-one', kind: 'component', name: 'One', size: { w: 700, h: 150 }, cues: [], params: [{ name: 'text', kind: 'text', default: 'BAD' }], elements: [{ id: 'pill', type: 'pill', x: 350, y: 75, w: 300, h: 100, ...base, text: 'BAD', slot: 'text' } as DocElement] };
    const lay: LibraryDoc = { version: 1, id: 'ly-v', kind: 'layout', name: 'V', size: { w: 1920, h: 1080 }, cues: [], params: [{ name: 'verdict', kind: 'text', default: 'BAD' }], elements: [{ id: 'v', type: 'instance', ref: 'cp-one', x: 510, y: 885, w: 620, h: 132.86, ...base, args: { text: { $param: 'verdict' } } } as InstanceEl] };
    const lib = { components: { 'cp-one': one }, layouts: { 'ly-v': lay } };
    const shot = (el: DocElement, path: string) => {
      open(lesson({ s1: scene([el]) }), {}, lib);
      A.addCameraShot([path]);
      return sc('s1').camera.at(-1)!;
    };
    const use = shot({ id: 'V1', type: 'instance', ref: 'cp-one', x: 510, y: 885, w: 620, h: 132.86, ...base, args: { text: '' } } as InstanceEl, 'V1');
    const layout = (verdict: string) => shot({ id: 'L', type: 'instance', ref: 'ly-v', x: 960, y: 540, w: 1920, h: 1080, ...base, args: { verdict } } as InstanceEl, 'L/v');
    assert.equal(use.zoom, 2.48);
    const empty = layout('');
    assert.deepEqual(empty, { ...use, id: empty.id });
    // Filled, its pill is what it frames: closer in.
    assert.ok(layout('X').zoom > 5, JSON.stringify(layout('X')));
  });
  test('a part two instances deep is scaled and turned by both, with their overrides, as the stage draws it', () => {
    const inner: LibraryDoc = { version: 1, id: 'cp-in', kind: 'component', name: 'In', size: { w: 700, h: 150 }, cues: [], params: [], elements: [{ id: 'pill', type: 'pill', x: 350, y: 75, w: 300, h: 100, ...base, text: 'X' } as DocElement] };
    const lay: LibraryDoc = { version: 1, id: 'ly-m', kind: 'layout', name: 'M', size: { w: 1920, h: 1080 }, cues: [], params: [], elements: [{ id: 'mid', type: 'instance', ref: 'cp-in', x: 510, y: 885, w: 620, h: 132.86, ...base, rotation: 10, args: {} } as InstanceEl] };
    const lib = { components: { 'cp-in': inner }, layouts: { 'ly-m': lay }, templates: {} };
    const L = { id: 'L', type: 'instance', ref: 'ly-m', x: 960, y: 540, w: 960, h: 540, ...base, rotation: 5, args: {} } as InstanceEl;
    const frame = (path: string, ov?: InstanceEl['overrides']) => {
      open(lesson({ s1: scene([{ ...L, overrides: ov }]) }), {}, lib);
      const t = S.canvasTarget(S.useStore.getState())!;
      const f = A.partFrame(t.elements, path, lib, null, t);
      return f && [Math.round(f.k * 1e4) / 1e4, f.turn];
    };
    assert.deepEqual(frame('L/mid'), [0.5, 5]);
    assert.deepEqual(frame('L/mid/pill'), [Math.round(((0.5 * 620) / 700) * 1e4) / 1e4, 15]);
    assert.deepEqual(frame('L/mid/pill', { mid: { scale: 2, rotation: 30 } }), [Math.round(((620 / 700) * 1e4)) / 1e4, 35]);
    assert.equal(frame('L'), null);
  });
  test('one measure of the stage reads each pill once, though a part of a component is reached twice, and the next reads again', () => {
    const part = (id: string, x: number) => ({ id, type: 'pill', x, y: 75, w: 300, h: 100, ...base, text: 'X' }) as DocElement;
    const two: LibraryDoc = { version: 1, id: 'cp-two', kind: 'component', name: 'Two', size: { w: 1000, h: 150 }, cues: [], params: [], elements: [part('v', 200), part('w', 800)] };
    const lib = { components: { 'cp-two': two }, layouts: {}, templates: {} };
    const p = { ...part('p', 400), y: 200 } as DocElement;
    const i = { id: 'i', type: 'instance', ref: 'cp-two', x: 960, y: 540, w: 1000, h: 150, ...base, args: {} } as InstanceEl;
    // The stage's nodes, each pill drawn w by h about its box's centre, as drawnAs draws them.
    const drawing: Record<string, { w: number; h: number }> = { p: { w: 220, h: 60 }, 'i/v': { w: 340, h: 90 }, 'i/w': { w: 260, h: 70 } };
    const node = (path: string, e: DocElement) => ({ dataset: { el: path, type: e.type }, offsetWidth: e.w, offsetHeight: e.h, firstElementChild: drawing[path] && { offsetLeft: e.w / 2, offsetTop: e.h / 2, offsetWidth: drawing[path].w, offsetHeight: drawing[path].h, k: drawing[path] } });
    const nodes = () => [node('p', p), node('i', i), node('i/v', two.elements[0]), node('i/w', two.elements[1])];
    const reads = { one: 0, all: 0, style: 0 };
    const g = globalThis as Record<string, unknown>;
    const d = g.document as Record<string, unknown>;
    d.querySelector = (sel: string) => (reads.one++, nodes().find((n) => n.dataset.el === /data-el="([^"]+)"/.exec(sel)?.[1]) ?? null);
    d.querySelectorAll = (sel: string) => (reads.all++, assert.equal(sel, '.stagebox [data-el]'), nodes());
    g.getComputedStyle = (c: { k: { w: number; h: number } }) => (reads.style++, { transform: `matrix(1, 0, 0, 1, ${-c.k.w / 2}, ${-c.k.h / 2})`, transformOrigin: `${c.k.w / 2}px ${c.k.h / 2}px` });
    const tf = (e: DocElement) => ({ x: e.x, y: e.y, w: e.w, h: e.h, ...base });
    // What the canvas's measure loop asks for: each pill for itself, and the component, whose drawing is its pills'.
    const measure = () => [A.ownDrawn(p, tf(p), 'p', lib), A.ownDrawn(two.elements[0], tf(two.elements[0]), 'i/v', lib), A.ownDrawn(two.elements[1], tf(two.elements[1]), 'i/w', lib), A.ownDrawn(i, tf(i), 'i', lib)];
    try {
      const one = measure();
      assert.deepEqual(reads, { one: 5, all: 0, style: 5 });
      assert.deepEqual(one[0], { x0: -110, y0: -30, x1: 110, y1: 30 });
      assert.deepEqual(one[3], { x0: -470, y0: -45, x1: 430, y1: 45 });
      Object.assign(reads, { one: 0, all: 0, style: 0 });
      assert.deepEqual(A.measurePass(measure), one);
      assert.deepEqual(reads, { one: 0, all: 1, style: 3 });
      // A pass keeps nothing: what the stage draws next is read afresh.
      drawing.p = { w: 300, h: 60 };
      assert.deepEqual(A.measurePass(measure)[0], { x0: -150, y0: -30, x1: 150, y1: 30 });
      assert.deepEqual(A.ownDrawn(p, tf(p), 'p', lib), { x0: -150, y0: -30, x1: 150, y1: 30 });
    } finally {
      delete d.querySelector;
      delete d.querySelectorAll;
      delete g.getComputedStyle;
    }
  });
  test('w and h with several selected leave out a pill and an element only its scale sizes, which they would not size', () => {
    const d = { id: 'd', type: 'test.puff', x: 960, y: 700, w: 400, h: 300, ...base, amount: 3 } as DocElement;
    open(lesson({ s1: scene([pill('a', 500, 700), d, poster('c', 1500, 500, 'x')]) }), { baseEdit: true });
    const s = S.useStore.getState();
    const t = S.canvasTarget(s)!;
    assert.deepEqual(A.sizesOf(t, ['a', 'd', 'c'], 'w', S.activeCue(s, t)).map((x) => x.id), ['c']);
    assert.deepEqual(A.sizesOf(t, ['a', 'd', 'c'], 'h', S.activeCue(s, t)).map((x) => x.id), []);
  });
});

describe('several sized at once (w and h with several selected)', () => {
  const comp: LibraryDoc = { version: 1, id: 'cp-s', kind: 'component', name: 'S', size: { w: 600, h: 300 }, cues: [], params: [], elements: [] };
  const els = (): DocElement[] => [
    poster('c', 400, 300, 'x', { h: posterHeight(200) }),
    poster('d', 900, 300, 'y', { w: 300, h: posterHeight(300) }),
    { id: 'tx', type: 'text', x: 1400, y: 200, w: 400, h: 100, ...base, text: 'Board', size: 60 } as DocElement,
    { id: 'i', type: 'instance', ref: 'cp-s', x: 1500, y: 600, w: 600, h: 300, ...base, args: {} } as InstanceEl,
    poster('lk', 100, 100, 'z', { locked: true, h: posterHeight(200) }),
  ];
  const setup = (at: Record<string, unknown>) => open(lesson({ s1: scene(els(), { a: 10 }) }), at, { components: { 'cp-s': comp } });
  const el = (id: string) => sc('s1').elements.find((e) => e.id === id)!;
  const sizes = (k: 'w' | 'h', ids: string[]) => {
    const s = S.useStore.getState();
    const t = S.canvasTarget(s)!;
    return A.sizesOf(t, ids, k, S.activeCue(s, t)).map((x) => [x.id, x.v]);
  };

  test('reads each one as its own inspector does, leaving out a locked one, and a poster for h', () => {
    setup({ baseEdit: true });
    assert.deepEqual(sizes('w', ['c', 'd', 'tx', 'i', 'lk', 'i/p']), [['c', 200], ['d', 300], ['tx', 400], ['i', 600]]);
    assert.deepEqual(sizes('h', ['c', 'd', 'tx', 'i', 'lk']), [['tx', 100], ['i', 300]]);
  });

  test('w gives each the width, about its own centre, a poster its height to match; the keystrokes are one undo step', () => {
    setup({ baseEdit: true });
    const past = S.useStore.getState().past.length;
    for (const v of [2, 25, 250]) A.sizeMany(['c', 'd', 'lk'], 'w', v, 'resize-1');
    assert.deepEqual(['c', 'd'].map((id) => [el(id).x, el(id).y, el(id).w, el(id).h]), [[400, 300, 250, posterHeight(250)], [900, 300, 250, posterHeight(250)]]);
    assert.deepEqual(el('lk'), els()[4]);
    assert.equal(S.useStore.getState().past.length, past + 1);
    S.useStore.getState().undo();
    assert.deepEqual(sc('s1').elements, els());
  });

  test('a step in the field reading mixed takes each from its own width, to 1 at least, and the steps are one undo step', () => {
    setup({ baseEdit: true });
    const past = S.useStore.getState().past.length;
    A.sizeMany(['c', 'd', 'lk'], 'w', { by: 1 }, 'resize-5');
    assert.deepEqual(['c', 'd'].map((id) => [el(id).x, el(id).w, el(id).h]), [[400, 201, posterHeight(201)], [900, 301, posterHeight(301)]]);
    A.sizeMany(['c', 'd', 'lk'], 'w', { by: 10 }, 'resize-5');
    assert.deepEqual([el('c').w, el('d').w, el('lk').w], [211, 311, 200]);
    assert.equal(S.useStore.getState().past.length, past + 1);
    A.sizeMany(['c', 'd'], 'w', { by: -250 }, 'resize-5');
    assert.deepEqual([el('c').w, el('d').w], [1, 61]);
    S.useStore.getState().undo();
    assert.deepEqual(sc('s1').elements, els());
  });

  test('h sets the height of each that has its own, an instance keeping its aspect, and leaves posters alone', () => {
    setup({ baseEdit: true });
    A.sizeMany(['c', 'tx', 'i'], 'h', 150, 'resize-2');
    assert.deepEqual([el('tx').x, el('tx').y, el('tx').w, el('tx').h], [1400, 200, 400, 150]);
    assert.deepEqual([el('i').w, el('i').h, el('i').x], [300, 150, 1500]);
    assert.deepEqual(el('c'), els()[0]);
  });

  test('parked, it records a move at the cue for each and leaves the base alone', () => {
    setup({ frame: 60, parked: 'a' });
    A.sizeMany(['c', 'd', 'tx'], 'w', 320, 'resize-3');
    assert.deepEqual(['c', 'd', 'tx'].map((id) => [el(id).w, el(id).steps!.map((x) => [x.cue, x.set])]), [
      [200, [['a', { w: 320 }]]],
      [300, [['a', { w: 320 }]]],
      [400, [['a', { w: 320 }]]],
    ]);
    // Read back at the cue as the inspector shows them: all the same.
    assert.deepEqual(sizes('w', ['c', 'd', 'tx']), [['c', 320], ['d', 320], ['tx', 320]]);
  });

  test('all of them locked: nothing changes, and a flash says why', () => {
    open(lesson({ s1: scene([poster('l1', 100, 100, 'x', { locked: true }), poster('l2', 500, 100, 'y', { locked: true })]) }), { baseEdit: true });
    const before = sc('s1').elements;
    A.sizeMany(['l1', 'l2'], 'w', 300);
    assert.equal(sc('s1').elements, before);
    assert.match(flash, /are locked, so they stay as they are: unlock them in Layers to resize them\.$/);
  });
});

describe('a text whose words wrap onto another line grows to hold them', () => {
  const s = () => S.useStore.getState();
  const text = (id: string, extra: Record<string, unknown> = {}) => ({ id, type: 'text', x: 960, y: 300, w: 400, h: 90, ...base, text: 'Board', size: 60, ...extra }) as DocElement;
  const el = (id: string) => sc('s1').elements.find((e) => e.id === id)! as DocElement & { h: number; text: string };
  /** The stage as Canvas measures it: each text's box as drawn now (`h`), and its words (`words`) inside it. */
  const stage = (drawn: Record<string, { h: number; words: number }>) =>
    ({
      querySelector: (sel: string) => {
        const d = drawn[/data-el="([^"]+)"/.exec(sel)?.[1] ?? ''];
        return d ? { offsetHeight: d.h, querySelector: (q: string) => (q === ':scope > div > div' ? { offsetHeight: d.words } : null) } : null;
      },
    }) as unknown as ParentNode;
  // What the last test left watched has run out.
  const setup = (els: DocElement[] = [text('tx')]) => (A.growWrapped(stage({}), Date.now() + 2 * A.WRAP_WATCH_MS), open(lesson({ s1: scene(els, { a: 10, b: 40 }) })));

  test('typed past its box, it grows to its words in the same undo step, and back down as they come off the line, to no less than it was', () => {
    setup();
    A.patchElement('tx', { props: { text: 'Board state matters' } }, 'prop-tx-text');
    A.growWrapped(stage({ tx: { h: 90, words: 143.5 } }));
    assert.equal(el('tx').h, 144);
    A.patchElement('tx', { props: { text: 'Board' } }, 'prop-tx-text');
    A.growWrapped(stage({ tx: { h: 144, words: 72 } }));
    assert.equal(el('tx').h, 90);
    A.patchElement('tx', { props: { text: 'Board state matters' } }, 'prop-tx-text');
    A.growWrapped(stage({ tx: { h: 90, words: 144 } }));
    s().undo();
    assert.deepEqual([el('tx').text, el('tx').h], ['Board', 90]);
  });

  test('a box its words fill follows them back down: widened, a wrapped text drops to one line; a box left taller keeps its height', () => {
    // Drawn as tall as its one line, wrapped onto a second by its words, and grown to hold them: the box is as tall as
    // its two lines.
    setup([text('tx', { h: 67, size: 56 })]);
    A.growWrapped(stage({ tx: { h: 67, words: 67 } }));
    A.patchElement('tx', { props: { text: 'Every poster you hold is about three' } }, 'prop-tx-text');
    A.growWrapped(stage({ tx: { h: 67, words: 134 } }));
    assert.equal(el('tx').h, 134);
    s().endCoalesce();
    // Widened later, from its side handle or the w field: its words take one line again, and the box follows them. The
    // stage is measured as drawn before each edit, as the canvas measures it every frame.
    A.growWrapped(stage({ tx: { h: 134, words: 134 } }));
    A.patchElement('tx', { tf: { w: 1400 } }, 'resize-1');
    A.growWrapped(stage({ tx: { h: 134, words: 67 } }));
    assert.equal(el('tx').h, 67);
    s().endCoalesce();
    // Narrowed again, then its size cut: still fitted, it goes up and down with its words, in the edit's own undo step.
    A.growWrapped(stage({ tx: { h: 67, words: 67 } }));
    A.patchElement('tx', { tf: { w: 400 } }, 'resize-2');
    A.growWrapped(stage({ tx: { h: 67, words: 134 } }));
    assert.equal(el('tx').h, 134);
    s().endCoalesce();
    A.growWrapped(stage({ tx: { h: 134, words: 134 } }));
    A.patchElement('tx', { props: { size: 40 } }, 'prop-tx-size');
    A.growWrapped(stage({ tx: { h: 134, words: 96 } }));
    assert.equal(el('tx').h, 96);
    s().undo();
    assert.deepEqual([el('tx').h, (el('tx') as unknown as { size: number }).size], [134, 56]);
    // A box set taller than its words by its author (a corner dragged, the h field) is the author's: it never shrinks.
    setup([text('tall', { h: 300 })]);
    A.growWrapped(stage({ tall: { h: 300, words: 134 } }));
    A.patchElement('tall', { tf: { w: 1400 } }, 'resize-3');
    A.growWrapped(stage({ tall: { h: 300, words: 67 } }));
    assert.equal(el('tall').h, 300);
    // Nor does one whose words were all taken out: an empty text keeps its box, to be clicked.
    setup([text('gone', { h: 67 })]);
    A.growWrapped(stage({ gone: { h: 67, words: 67 } }));
    A.patchElement('gone', { props: { text: '' } }, 'prop-gone-text');
    A.growWrapped(stage({ gone: { h: 67, words: 0 } }));
    assert.equal(el('gone').h, 67);
  });

  test("a box set taller than its words keeps that height as its floor from one run of edits to the next: grown past it, it comes back to it, not below", () => {
    setup([text('own', { h: 300, size: 56 })]);
    /** One run of edits: the stage as drawn before it (a check past WRAP_WATCH_MS ends the run before), the edit, the stage after. */
    const run = (h: number, words: [number, number], patch: Parameters<typeof A.patchElement>[1], key: string) => {
      A.growWrapped(stage({ own: { h, words: words[0] } }), Date.now() + A.WRAP_WATCH_MS + 100);
      A.patchElement('own', patch, key);
      A.growWrapped(stage({ own: { h, words: words[1] } }));
      return el('own').h;
    };
    // Drawn at the author's 300 with one line, typed to six lines: it grows to hold them.
    assert.equal(run(300, [67, 402], { props: { text: 'Six lines of words' } }, 'prop-own-text'), 402);
    // A pause (inside the undo window), then the words cut back to one line: the box the editor grew goes back to the
    // author's 300, not down to the line.
    assert.equal(run(402, [402, 67], { props: { text: 'Board' } }, 'prop-own-text'), 300);
    s().endCoalesce();
    // Typed long again, and widened back to one line: still the author's 300.
    assert.equal(run(300, [67, 402], { props: { text: 'Six lines of words' } }, 'prop-own-text'), 402);
    assert.equal(run(402, [402, 67], { tf: { w: 1400 } }, 'resize-own'), 300);
    s().endCoalesce();
    // A height the author sets by its author is the new floor: 200 set, grown past it, and cut back, it comes back to 200.
    A.patchElement('own', { tf: { h: 200 } }, 'resize-own-h');
    s().endCoalesce();
    assert.equal(run(200, [67, 402], { props: { text: 'Six more lines of words' } }, 'prop-own-text'), 402);
    assert.equal(run(402, [402, 67], { props: { text: 'Board' } }, 'prop-own-text'), 200);
    s().endCoalesce();
    // One the editor fitted to its words follows them both ways still: set by its author to just hold its line, then grown and cut back.
    A.patchElement('own', { tf: { h: 67 } }, 'resize-own-h');
    s().endCoalesce();
    assert.equal(run(67, [67, 402], { props: { text: 'Six lines of words' } }, 'prop-own-text'), 402);
    assert.equal(run(402, [402, 134], { props: { text: 'Two lines' } }, 'prop-own-text'), 134);
  });

  describe('the height a box had before the editor grew it is kept in the doc (minH) until it is back at it', () => {
    const minH = (id = 'own') => (el(id) as { minH?: number }).minH;
    /** The stage as drawn now, the box at the height the doc gives it, `words` tall inside it (none: not drawn). */
    const drawn = (words?: number, id = 'own') => stage(words === undefined ? {} : { [id]: { h: el(id).h, words } });
    /** One run of edits: the stage as drawn before it (a check past WRAP_WATCH_MS ends the run before), the edit, the stage after. */
    const run = (words: [number | undefined, number], patch: Parameters<typeof A.patchElement>[1], key: string, id = 'own') => {
      A.growWrapped(drawn(words[0], id), Date.now() + A.WRAP_WATCH_MS + 100);
      A.patchElement(id, patch, key);
      A.growWrapped(drawn(words[1], id));
      s().endCoalesce();
      return el(id).h;
    };
    /** The height set by its author, in the h field, with its words drawn `words` tall (none: the box not drawn). */
    const typed = (h: number, words?: number) => {
      A.growWrapped(drawn(words), Date.now() + A.WRAP_WATCH_MS + 100);
      A.patchElement('own', { tf: { h } }, 'tf-own-h');
      s().endCoalesce();
    };
    const long = { props: { text: 'Six lines of words' } };
    const five = { props: { text: 'Five lines of words' } };
    const cut = { props: { text: 'Board' } };

    test('grown, it keeps the height it had; cut back, it comes back to it and forgets it, through an undo, a reload and a run begun with the box not drawn', () => {
      setup([text('own', { h: 300, size: 56 })]);
      assert.equal(minH(), undefined);
      assert.deepEqual([run([67, 402], long, 'prop-own-text'), minH()], [402, 300]);
      assert.deepEqual([run([402, 67], cut, 'prop-own-text'), minH()], [300, undefined]);
      // The cut undone, and cut again: back to 300, not down to the line.
      s().undo();
      assert.deepEqual([el('own').h, minH()], [402, 300]);
      assert.deepEqual([run([402, 67], cut, 'prop-own-text'), minH()], [300, undefined]);
      s().undo();
      // Cut to fewer lines that still need more than 300: down to them, and 300 still kept.
      assert.deepEqual([run([402, 335], five, 'prop-own-text'), minH()], [335, 300]);
      // Saved and opened again: it is in the doc.
      open(JSON.parse(JSON.stringify(doc().lesson)));
      assert.deepEqual([el('own').h, minH()], [335, 300]);
      // A run begun while the box isn't drawn (before its entrance, another scene's stage up): measured once it is, it
      // comes back to 300.
      assert.deepEqual([run([undefined, 67], cut, 'prop-own-text'), minH()], [300, undefined]);
    });

    test('a height set by its author forgets it: the box belongs to the author, and the editor never takes it below that', () => {
      setup([text('own', { size: 56 })]);
      assert.deepEqual([run([67, 402], long, 'prop-own-text'), minH()], [402, 90]);
      typed(500, 402);
      assert.deepEqual([el('own').h, minH()], [500, undefined]);
      assert.equal(run([402, 67], cut, 'prop-own-text'), 500);
      // Undone, the height and what it was before the editor grew it come back together.
      s().undo();
      s().undo();
      assert.deepEqual([el('own').h, minH()], [402, 90]);
      s().redo();
      assert.deepEqual([el('own').h, minH()], [500, undefined]);
      // Grown past that height, it comes back to it.
      assert.deepEqual([run([67, 670], { props: { text: 'Ten lines of words' } }, 'prop-own-text'), minH()], [670, 500]);
      assert.deepEqual([run([670, 67], cut, 'prop-own-text'), minH()], [500, undefined]);
      // A corner dragged sets it too, and so does a height below the words.
      run([67, 402], long, 'prop-own-text');
      A.patchElement('own', { tf: { w: 600, h: 450 } }, 'resize-own');
      s().endCoalesce();
      assert.deepEqual([el('own').h, minH()], [450, undefined]);
      assert.equal(run([402, 67], cut, 'prop-own-text'), 450);
      typed(100, 67);
      assert.deepEqual([run([67, 134], { props: { text: 'Two lines' } }, 'prop-own-text'), minH()], [134, 100]);
      assert.deepEqual([run([134, 67], cut, 'prop-own-text'), minH()], [100, undefined]);
    });

    test('several sized at once forget it; a group scaled, which scales a text, leaves it', () => {
      setup([text('own', { size: 56 }), text('two', { x: 200, size: 56 })]);
      run([67, 402], long, 'prop-own-text');
      run([67, 402], long, 'prop-two-text', 'two');
      assert.deepEqual([minH(), minH('two')], [90, 90]);
      const g = A.groupOf(S.canvasTarget(s())!, ['own', 'two'], null)!;
      A.transformGroup(g, { f: 0.5, ax: 960, ay: 540 }, 'grp');
      s().endCoalesce();
      assert.deepEqual([el('own').h, el('own').scale, minH(), minH('two')], [402, 0.5, 90, 90]);
      A.growWrapped(stage({ own: { h: 402, words: 67 }, two: { h: 402, words: 67 } }), Date.now() + A.WRAP_WATCH_MS + 100);
      A.sizeMany(['own', 'two'], 'h', 250, 'resize-x');
      s().endCoalesce();
      assert.deepEqual([el('own').h, minH(), el('two').h, minH('two')], [250, undefined, 250, undefined]);
    });

    test("one taller than its words that the editor didn't grow keeps its height: a size cut, a word edit", () => {
      setup([text('own', { size: 56 })]);
      typed(300, 67);
      assert.deepEqual([run([67, 34], { props: { size: 28 } }, 'prop-own-size'), minH()], [300, undefined]);
      s().undo();
      assert.deepEqual([el('own').h, minH()], [300, undefined]);
      s().redo();
      assert.deepEqual([el('own').h, minH()], [300, undefined]);
      // A layout's title, sized by its author before the editor kept a minH: two lines at 48 are 115.2 tall in its 211
      // box. A word edit in Layouts mode leaves the box, and so every use of the layout, as it was.
      const title = { id: 'te5gzq7i', type: 'text', x: 960, y: 240, w: 815, h: 211, rotation: 0, scale: 1.76, opacity: 1, text: 'Welcome\nPart 1', size: 48, weight: 800, tone: 'text', align: 'center', uppercase: false, plate: false, letterSpacing: 1, slot: 'title' } as DocElement;
      const lay: LibraryDoc = { version: 1, id: 'ly-title', kind: 'layout', name: 'Title', size: { w: 1920, h: 1080 }, cues: [], params: [{ name: 'title', kind: 'text' }], elements: [title] };
      A.growWrapped(stage({}), Date.now() + 2 * A.WRAP_WATCH_MS);
      open(lesson({ s1: scene([]) }), { mode: 'layouts', libSel: { layout: 'ly-title', component: null } }, { layouts: { 'ly-title': lay } });
      const te = () => doc().library.layouts['ly-title'].elements[0] as DocElement & { minH?: number };
      A.growWrapped(stage({ te5gzq7i: { h: 211, words: 115.2 } }), Date.now() + A.WRAP_WATCH_MS + 100);
      A.patchElement('te5gzq7i', { props: { text: 'Welcome\nPart 2' } }, 'prop-te5gzq7i-text');
      A.growWrapped(stage({ te5gzq7i: { h: 211, words: 115.2 } }));
      assert.deepEqual([te().h, te().minH], [211, undefined]);
      // A height typed there is the author's too.
      A.patchElement('te5gzq7i', { tf: { h: 200 } }, 'tf-te5gzq7i-h');
      s().endCoalesce();
      A.growWrapped(stage({ te5gzq7i: { h: 200, words: 115.2 } }), Date.now() + A.WRAP_WATCH_MS + 100);
      A.patchElement('te5gzq7i', { props: { text: 'Welcome' } }, 'prop-te5gzq7i-text');
      A.growWrapped(stage({ te5gzq7i: { h: 200, words: 57.6 } }));
      assert.deepEqual([te().h, te().minH], [200, undefined]);
    });

    test("a minH that isn't a height is ignored, never written into h", () => {
      for (const bad of ['abc', -50, '300', null, Infinity]) {
        setup([text('own', { size: 56, minH: bad })]);
        assert.equal(run([67, 67], { props: { text: 'Bored' } }, 'prop-own-text'), 90, `minH ${String(bad)}`);
        // Grown, the height before is put in its place.
        assert.deepEqual([run([67, 134], { props: { text: 'Two lines' } }, 'prop-own-text'), minH()], [134, 90], `minH ${String(bad)}`);
      }
    });

    test("at a cue a move's height only grows, and the base's minH is not touched there", () => {
      const cueH = () => el('own').steps?.find((x) => x.cue === 'b')?.set.h;
      const base = () => S.useStore.setState({ parked: null, frame: 0 } as never);
      // A height set by its author at a cue goes in its move: back at the base, the box there still follows the base's rule.
      setup([text('own', { h: 67, size: 56 })]);
      s().park('b');
      typed(300, 67);
      assert.deepEqual([el('own').h, cueH(), minH()], [67, 300, undefined]);
      base();
      assert.deepEqual([run([67, 67], { props: { text: 'Bored' } }, 'prop-own-text'), minH()], [67, undefined]);
      // The base's own 300, set by its author there; one set at the cue below the words leaves it.
      setup([text('own', { size: 56 })]);
      typed(300, 67);
      s().park('b');
      typed(67, 67);
      assert.deepEqual([el('own').h, cueH(), minH()], [300, 67, undefined]);
      base();
      assert.deepEqual([run([67, 67], { props: { text: 'Bored' } }, 'prop-own-text'), minH()], [300, undefined]);
      // Grown at the base (minH 90), then grown further at the cue and cut back there: the move comes back to where the
      // run began, never below, and the base keeps its height and its minH.
      setup([text('own', { size: 56 })]);
      run([67, 402], long, 'prop-own-text');
      assert.deepEqual([el('own').h, minH()], [402, 90]);
      s().park('b');
      A.growWrapped(stage({ own: { h: 402, words: 402 } }), Date.now() + A.WRAP_WATCH_MS + 100);
      A.patchElement('own', { props: { size: 80 } }, 'prop-own-size');
      A.growWrapped(stage({ own: { h: 402, words: 574 } }));
      assert.deepEqual([el('own').h, cueH(), minH()], [402, 574, 90]);
      A.patchElement('own', { props: { size: 40 } }, 'prop-own-size');
      A.growWrapped(stage({ own: { h: 574, words: 287 } }));
      assert.deepEqual([el('own').h, cueH(), minH()], [402, undefined, 90]);
      s().endCoalesce();
      // A later edit there that takes lines off leaves the move's height as it is.
      A.patchElement('own', { props: { size: 90 } }, 'prop-own-size');
      A.growWrapped(stage({ own: { h: 402, words: 646 } }));
      s().endCoalesce();
      A.growWrapped(stage({ own: { h: 646, words: 646 } }), Date.now() + A.WRAP_WATCH_MS + 100);
      A.patchElement('own', { props: { size: 40 } }, 'prop-own-size');
      A.growWrapped(stage({ own: { h: 646, words: 287 } }));
      assert.deepEqual([el('own').h, cueH(), minH()], [402, 646, 90]);
    });

    test('a corner dragged only sideways sets no height (Canvas sends none): the box keeps minH and follows its words, and one let go where it began makes no step', () => {
      const corner = (w: number, words: number) => {
        const o = el('own');
        A.patchElement('own', { tf: { x: o.x, y: o.y, w } }, 'resize-own');
        A.growWrapped(drawn(words));
      };
      setup([text('own', { size: 56 })]);
      run([67, 134], { props: { text: 'Two lines' } }, 'prop-own-text');
      assert.deepEqual([el('own').h, minH()], [134, 90]);
      const steps = s().past.length;
      A.growWrapped(drawn(134), Date.now() + A.WRAP_WATCH_MS + 100);
      corner(400, 134);
      s().endCoalesce();
      assert.deepEqual([el('own').h, minH(), s().past.length], [134, 90, steps]);
      // Wider over several moves: the words come off a line and the box comes back down with them, to where it began.
      for (const [w, words] of [[500, 134], [650, 134], [800, 67]]) corner(w, words);
      s().endCoalesce();
      assert.deepEqual([el('own').h, minH()], [90, undefined]);
      // Narrower over several moves: it grows to its words once and keeps the height it had before.
      setup([text('own', { size: 56 })]);
      run([67, 134], { props: { text: 'Two lines' } }, 'prop-own-text');
      for (const w of [380, 300, 250]) corner(w, 201);
      s().endCoalesce();
      assert.deepEqual([el('own').h, minH()], [201, 90]);
      // A height set by its author is the author's, even the one it has, and the box no longer follows its words.
      assert.deepEqual([run([201, 201], { tf: { h: 201 } }, 'tf-own-h'), minH()], [201, undefined]);
      assert.deepEqual([run([201, 67], cut, 'prop-own-text'), minH()], [201, undefined]);
    });

    test('a field set to what it already is wraps nothing anew: an overflowing box made before minH keeps its height', () => {
      setup([text('own', { h: 90, size: 56, weight: 800 })]);
      A.growWrapped(drawn(134), Date.now() + A.WRAP_WATCH_MS + 100);
      A.patchElement('own', { props: { weight: 800 } }, 'prop-own-weight');
      A.growWrapped(drawn(134));
      s().endCoalesce();
      assert.deepEqual([el('own').h, minH(), s().past.length], [90, undefined, 0]);
    });

    test("detached, a part whose use set its words, face, width or height draws its own height: the master's minH is not its", async () => {
      const note = (minH?: number) => ({
        version: 1, id: 'ly-note', kind: 'layout' as const, name: 'Note', size: { w: 1920, h: 1080 }, cues: [],
        params: [{ name: 'say', kind: 'text' as const, default: 'Two lines here' }],
        elements: [text('tx', { h: 134, ...(minH === undefined ? {} : { minH }), text: 'Two lines here', slot: 'say' })],
      });
      const use = (more: Record<string, unknown>) => ({ id: 'i', type: 'instance', ref: 'ly-note', x: 960, y: 540, w: 1920, h: 1080, rotation: 0, scale: 1, opacity: 1, ...more });
      for (const [more, kept] of [
        [{}, 90],
        [{ overrides: { tx: { x: 400 } } }, 90],
        [{ overrides: { tx: { text: 'One' } } }, undefined],
        [{ overrides: { tx: { size: 40 } } }, undefined],
        [{ overrides: { tx: { w: 900 } } }, undefined],
        [{ overrides: { tx: { h: 200 } } }, undefined],
        [{ args: { say: 'One' } }, undefined],
      ] as [Record<string, unknown>, number | undefined][]) {
        A.growWrapped(stage({}), Date.now() + 2 * A.WRAP_WATCH_MS);
        open(lesson({ s1: scene([use(more) as unknown as DocElement]) }), {}, { layouts: { 'ly-note': note(90) } });
        await A.detachInstance('i');
        const tx = sc('s1').elements[0] as DocElement & { minH?: number };
        assert.equal(tx.minH, kept, JSON.stringify(more));
        if (kept === undefined) assert.equal(run([67, 67], { props: { text: 'Uno' } }, `prop-${tx.id}-text`, tx.id), tx.h, JSON.stringify(more));
      }
    });
  });

  test('a new text from the palette: typed onto a second line, then widened back to one, it ends at the height it began at', () => {
    const tx = { ...O.makeElement('text', 960, 540), id: 'tx' } as DocElement & { h: number; size: number; minH?: number };
    assert.deepEqual([tx.h, tx.size, tx.minH], [90, 56, undefined]);
    setup([tx]);
    A.growWrapped(stage({ tx: { h: 90, words: 67 } }));
    A.patchElement('tx', { props: { text: 'Turns until the stock runs out' } }, 'prop-tx-text');
    A.growWrapped(stage({ tx: { h: 90, words: 134 } }));
    assert.deepEqual([el('tx').h, (el('tx') as { minH?: number }).minH], [134, 90]);
    s().endCoalesce();
    A.growWrapped(stage({ tx: { h: 134, words: 134 } }), Date.now() + A.WRAP_WATCH_MS + 100);
    A.patchElement('tx', { tf: { w: 1400 } }, 'resize-1');
    A.growWrapped(stage({ tx: { h: 134, words: 67 } }));
    assert.deepEqual([el('tx').h, (el('tx') as { minH?: number }).minH], [90, undefined]);
  });

  test('a narrower box from its side handle grows it too; a corner, which sets the height, is left alone', () => {
    setup();
    A.patchElement('tx', { tf: { w: 200, x: 860 } }, 'resize-1');
    A.growWrapped(stage({ tx: { h: 90, words: 144 } }));
    assert.equal(el('tx').h, 144);
    s().endCoalesce();
    A.patchElement('tx', { tf: { w: 150, h: 60 } }, 'resize-2');
    A.growWrapped(stage({ tx: { h: 60, words: 216 } }));
    assert.equal(el('tx').h, 60);
  });

  test("its tone, a text shrunk to fit and a check long after the edit don't grow it", () => {
    setup([text('tx'), text('fit', { fit: true })]);
    A.patchElement('tx', { props: { tone: 'gold' } }, 'prop-tx-tone');
    A.patchElement('fit', { props: { text: 'Board state matters' } }, 'prop-fit-text');
    A.growWrapped(stage({ tx: { h: 90, words: 144 }, fit: { h: 90, words: 144 } }));
    assert.deepEqual([el('tx').h, el('fit').h], [90, 90]);
    A.patchElement('tx', { props: { size: 90 } }, 'prop-tx-size');
    A.growWrapped(stage({ tx: { h: 90, words: 216 } }), Date.now() + A.WRAP_WATCH_MS + 100);
    assert.equal(el('tx').h, 90);
  });

  test('edited in one scene, a text of the same id in the scene opened next is not grown for it', () => {
    A.growWrapped(stage({}), Date.now() + 2 * A.WRAP_WATCH_MS);
    open(lesson({ s1: scene([text('tx')], { a: 10 }), s2: scene([text('tx')], { a: 10 }) }));
    A.patchElement('tx', { props: { text: 'Board state matters' } }, 'prop-tx-text');
    S.useStore.setState({ sceneId: 's2' } as never);
    A.growWrapped(stage({ tx: { h: 90, words: 144 } }));
    assert.equal(sc('s2').elements[0].h, 90, "scene two's text grew for scene one's edit");
    // Back in scene one within the time, its own text still grows.
    S.useStore.setState({ sceneId: 's1' } as never);
    A.patchElement('tx', { props: { text: 'Board state matters most' } }, 'prop-tx-text');
    A.growWrapped(stage({ tx: { h: 90, words: 144 } }));
    assert.equal(sc('s1').elements[0].h, 144);
  });

  test('parked on a cue, it grows there, as a move at that cue', () => {
    setup();
    s().park('b');
    A.patchElement('tx', { props: { size: 90 } }, 'prop-tx-size');
    A.growWrapped(stage({ tx: { h: 90, words: 216 } }));
    assert.equal(el('tx').h, 90);
    assert.equal(el('tx').steps?.find((x) => x.cue === 'b')?.set.h, 216);
  });
});

describe("a table's box grows to hold its rows", () => {
  const s = () => S.useStore.getState();
  const tbl = (id: string, extra: Record<string, unknown> = {}) => ({ ...O.makeElement('table', 960, 540), id, ...extra }) as DocElement & { h: number; rows: { cells: string[] }[]; header?: string[]; size: number };
  const el = (id: string) => sc('s1').elements.find((e) => e.id === id)! as ReturnType<typeof tbl>;
  const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ cells: [`Line ${i + 1}`, '*0*'] }));

  test("a new one is at the body size, 44, its box as high as its header and three rows draw", () => {
    const t = tbl('t');
    assert.equal(t.size, 44);
    assert.equal(t.rows.length, 3);
    // Header 33 (Inter's line at 0.62 of 44, as Chrome draws it), rows of 84, 12 apart: 33 + 3 x 84 + 3 x 12.
    assert.equal(t.h, 321);
    assert.equal(O.tableHeight(t), t.h);
  });

  test('five rows typed in: it grows about its centre to hold them, in the same undo step, and never shrinks', () => {
    open(lesson({ s1: scene([tbl('t')], { a: 10 }) }));
    const depth = s().past.length;
    A.patchBase('t', (e) => void (e.type === 'table' && (e.rows = rows(5))));
    assert.equal(el('t').h, 33 + 5 * 84 + 5 * 12);
    assert.equal(el('t').y, 540);
    assert.equal(s().past.length, depth + 1);
    s().undo();
    assert.deepEqual([el('t').rows.length, el('t').h], [3, 321]);
    // Rows taken out leave the box as it was: a box left taller is the author's.
    A.patchBase('t', (e) => void (e.type === 'table' && (e.rows = rows(6))));
    A.patchBase('t', (e) => void (e.type === 'table' && (e.rows = rows(2))));
    assert.equal(el('t').h, 33 + 6 * 84 + 6 * 12);
  });

  test('a header put in, or a bigger size, grows it too; a cell typed over, a box set by its author or a table nothing changed is left as it is', () => {
    open(lesson({ s1: scene([tbl('t', { header: undefined, h: 200 }), tbl('u', { h: 100 })], { a: 10 }) }));
    A.patchBase('t', (e) => void (e.type === 'table' && (e.rows[0].cells = ['Other', '*3*'])));
    assert.equal(el('t').h, 200);
    A.patchElement('t', { tf: { h: 150 } }, 'resize-1');
    assert.equal(el('t').h, 150);
    A.patchBase('t', (e) => void (e.type === 'table' && (e.header = ['A', 'B'])));
    assert.equal(el('t').h, 321);
    A.patchElement('t', { props: { size: 60 } }, 'prop-t-size');
    assert.equal(el('t').h, O.tableHeight(el('t')));
    assert.ok(el('t').h > 321);
    assert.equal(el('u').h, 100, 'a table the edit left alone keeps its box');
  });

  test("parked on a cue it is on screen before, rows typed in grow its base box, the rows being the whole scene's; a move that sets its height grows too", () => {
    open(lesson({ s1: scene([tbl('t', { steps: [{ id: 'st1', cue: 'b', set: { h: 300 } }] })], { a: 10, b: 40 }) }), { frame: 40, parked: 'b' });
    A.patchBase('t', (e) => void (e.type === 'table' && (e.rows = rows(5))));
    const want = 33 + 5 * 84 + 5 * 12;
    assert.equal(el('t').h, want);
    assert.deepEqual(el('t').steps?.map((x) => x.set.h), [want]);
    // A move that sizes the rows up at a cue holds them there.
    A.patchElement('t', { props: { size: 60 } }, 'prop-t-size');
    assert.equal(el('t').size, 44);
    assert.equal(el('t').steps?.[0].set.h, O.tableHeight(el('t'), 60));
  });

  test('a box too small from before, dragged or moved at a cue, is left as it is: only rows, a header or a size set grow it', () => {
    // A table made before boxes grew, its five rows taller than its box. A drag while parked makes a move, sizing nothing.
    open(lesson({ s1: scene([tbl('t', { rows: rows(5), h: 300, size: 40 })], { a: 10, b: 40 }) }), { frame: 40, parked: 'b' });
    A.patchElement('t', { tf: { x: 1000 } });
    assert.equal(el('t').steps?.length, 1);
    assert.equal(el('t').h, 300);
    // Taking the move away again sizes nothing either.
    A.patchBase('t', (e) => void (e.steps = []));
    assert.equal(el('t').h, 300);
    // A move that sets a size does, at its cue: the base box stays.
    A.patchElement('t', { props: { size: 30 } }, 'prop-t-size');
    assert.deepEqual([el('t').h, el('t').steps?.[0].set.h], [300, Math.max(300, O.tableHeight(el('t'), 30))]);
  });

  test('a size set at a cue grows a later move that sets the box and draws at that size, not one with a size of its own', () => {
    // @b sizes the rows to 44, @c sets the box to 200, @d sets size 30 and a box too small for it from before.
    const steps = [
      { id: 'm1', cue: 'b', set: {}, props: { size: 44 } },
      { id: 'm2', cue: 'c', set: { h: 200 } },
      { id: 'm3', cue: 'd', set: { h: 100 }, props: { size: 30 } },
    ];
    open(lesson({ s1: scene([tbl('t', { rows: rows(5), h: 600, size: 40, steps })], { a: 10, b: 40, c: 80, d: 120 }) }), { frame: 40, parked: 'b' });
    A.patchElement('t', { props: { size: 60 } }, 'prop-t-size');
    const need = O.tableHeight(el('t'), 60);
    assert.ok(need > 600);
    // @c draws its rows at 60 too, so its box holds them; @d draws at its own 30, which this edit left as it was.
    assert.deepEqual(el('t').steps?.map((x) => x.set.h), [need, need, 100]);
    assert.equal(el('t').h, 600);
  });

  test("a table that is a part of a layout's instance is left to the layout's box", () => {
    const ly = { id: 'ly', kind: 'layout', name: 'Ly', description: '', size: { w: 1920, h: 1080 }, cues: [], params: [], elements: [tbl('t')] } as unknown as LibraryDoc;
    const inst = { id: 'i', type: 'instance', ref: 'ly', x: 960, y: 540, w: 1920, h: 1080, ...base } as unknown as DocElement;
    open(lesson({ s1: scene([inst], { a: 10 }) }), {}, { layouts: { ly } });
    A.patchBase('i/t', (e) => void (e.type === 'table' && (e.rows = rows(5))));
    const ov = (sc('s1').elements[0] as InstanceEl).overrides?.t as { rows?: unknown[]; h?: number } | undefined;
    assert.equal(ov?.rows?.length, 5);
    assert.equal(ov?.h, undefined);
  });
});

