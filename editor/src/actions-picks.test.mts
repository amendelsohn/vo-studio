// Editor actions against the real store: asset picks, the place a tile fills. An element says where it takes assets
// (`ElementDef.picks`); these drive the core's side of that with the stage kit's rack (several places, some of them
// slots) and poster (one place). Run from the package folder:
//   node scripts/test.mjs actions-picks
import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';
import type { DocElement, InstanceEl, LibraryDoc } from '../../src/doc/types.ts';
import { A, BLANK, O, PIC, PK, S, base, doc, lesson, opener, poster, posterHeight, rack, rackPlace, sc, scene, type PosterEl, type RackEl } from './actions-fixtures.ts';

const SL = await import('../../src/doc/render/slots.ts');

let flash = '';
const open = opener((m) => void (flash = m));

beforeEach(() => {
  flash = '';
});

type Pick = NonNullable<ReturnType<typeof S.useStore.getState>['assetPick']>;
const s = () => S.useStore.getState();
const t = () => S.canvasTarget(s())!;
const place = (path: string, key: string): Pick => ({ kind: 'part', asset: PIC, path, key });
const slot = (path: string, param: string): Pick => ({ kind: 'arg', asset: PIC, path, param });
const inst = (ref: string, args: Record<string, unknown> = {}, extra: Partial<InstanceEl> = {}) => ({ id: 'L', type: 'instance', ref, x: 960, y: 540, w: 1920, h: 1080, ...base, args, ...extra }) as InstanceEl;
const layout = (id: string, params: LibraryDoc['params'], elements: DocElement[]): LibraryDoc => ({ version: 1, id, kind: 'layout', name: id, size: { w: 1920, h: 1080 }, cues: [], params, elements });
const prints = (names: string[], more: Record<string, unknown> = {}) => names.map((name) => ({ name, kind: PIC, ...more }));
/** What a rack at `path` shows, place by place, as the renderer fills it: its slots from the fills in scope there. */
const shown = (path: string, scene = 's1') => {
  const at = O.scopeAt(sc(scene).elements, path, doc().library)!;
  return (SL.withSlot(at.el, at.args) as RackEl).posters.map((p) => p.pic);
};
/** What an asset tab does on a click: the tile goes where the pick points, and the pick moves on. Where it went. */
const click = async (key: string) => {
  const was = s().assetPick!;
  assert.ok(await A.dropAsset(PIC, { key }, null, 0, 0));
  if (s().assetPick === was) s().setAssetPick(PK.nextPick(was));
  const now = s().assetPick;
  return !now ? null : now.kind === 'part' ? now.key : now.kind === 'arg' ? now.param : 'element';
};
/** Tiles K1, K2... clicked from `first`, each moving the pick on: where it went after each fill. */
const fillFrom = async (first: Pick) => {
  const went: unknown[] = [];
  s().setAssetPick(first);
  for (let n = 1; s().assetPick && n <= 8; n++) went.push(await click(`K${n}`));
  return went;
};

describe("a place of an element picked in a layout's instance", () => {
  // A rack of four, its fourth poster the layout's own.
  const row4 = [{ pic: null, slot: 'h1' }, { pic: null, slot: 'h2' }, { pic: null, slot: 'h3' }, { pic: null }];
  const lay = layout('ly-4', prints(['h1', 'h2', 'h3']), [rack('row', row4, { y: 820, w: 1200, h: 460 })]);
  const L = () => sc('s1').elements[0] as InstanceEl;
  const pick = (key: string, args: Record<string, unknown> = {}) => open(lesson({ s1: scene([inst('ly-4', args)]) }), { assetPick: place('L/row', key) }, { layouts: { 'ly-4': lay } });

  test('fills the slot of the place picked, not the first empty one', async () => {
    pick('2');
    await A.dropAsset(PIC, { key: 'oak' }, null, 0, 0);
    assert.deepEqual(L().args, { h3: 'oak' });
    assert.equal(flash, 'Poster 3 of the rack is now Oak.');
    // Every slot filled: still that place's, not a new element on the stage.
    pick('1', { h1: 'a', h2: 'b', h3: 'c' });
    await A.dropAsset(PIC, { key: 'oak' }, null, 0, 0);
    assert.deepEqual(L().args, { h1: 'a', h2: 'oak', h3: 'c' });
    assert.equal(sc('s1').elements.length, 1);
  });

  test("one of the layout's own, this use overrides", async () => {
    pick('3');
    await A.dropAsset(PIC, { key: 'oak' }, null, 0, 0);
    assert.deepEqual(L().args, {});
    assert.equal((L().overrides?.row as RackEl).posters[3].pic, 'oak');
    assert.equal(sc('s1').elements.length, 1);
  });

  test('the pick moves on to the next place this use leaves empty', async () => {
    pick('2');
    await A.dropAsset(PIC, { key: 'oak' }, null, 0, 0);
    assert.deepEqual(PK.nextPick(place('L/row', '2')), { ...place('L/row', '3'), done: ['2'] });
    // A slot this use fills is passed over.
    pick('0', { h1: 'a', h2: 'b' });
    assert.deepEqual(PK.nextPick(place('L/row', '0')), { ...place('L/row', '2'), done: ['0'] });
    // Past the last empty place, the pick stops.
    pick('2', { h1: 'a', h2: 'b', h3: 'c' });
    A.patchBase('L', (e) => void (e.type === 'instance' && (e.overrides = { row: { posters: [...row4.slice(0, 3), { pic: 'd' }] } })));
    assert.equal(PK.nextPick(place('L/row', '2')), null);
  });

  test("set from the inspector the same way: a slot's place fills the slot, a special value and Empty too, one undo step each", () => {
    pick('0');
    const depth = s().past.length;
    PK.setPart('L/row', '0', BLANK, PIC);
    assert.deepEqual([L().args, flash, s().past.length], [{ h1: BLANK }, 'Poster 1 of the rack is now blank.', depth + 1]);
    PK.setPart('L/row', '0', null, PIC);
    assert.deepEqual([L().args, flash, s().past.length], [{ h1: null }, 'Poster 1 of the rack is now empty.', depth + 2]);
    // A place with no slot is the use's own, in its override of the rack.
    PK.setPart('L/row', '3', BLANK, PIC);
    assert.deepEqual([L().args, shown('L/row')[3], flash], [{ h1: null }, BLANK, 'Poster 4 of the rack is now blank.']);
    // A key the element has no place for changes nothing.
    const before = doc();
    PK.setPart('L/row', '9', 'oak', PIC);
    assert.equal(doc(), before);
  });
});

describe("a place of an element picked in a component inside a layout's instance", () => {
  // The component's rack: its slots k1 and k2, then a poster of its own.
  const comp: LibraryDoc = { ...layout('cp-hc', prints(['k1', 'k2']), [rack('row', [{ pic: null, slot: 'k1' }, { pic: null, slot: 'k2' }, { pic: null }], { x: 600, y: 230, w: 1200, h: 460 })]), kind: 'component', size: { w: 1200, h: 460 } };
  // The layout passes its slot p through to k2 only: k1 is the component's own slot, not one of the layout's.
  const lay = layout('ly-hc', prints(['p', 'q']), [{ id: 'C', type: 'instance', ref: 'cp-hc', x: 960, y: 800, w: 1200, h: 460, ...base, args: { k2: { $param: 'p' } } } as InstanceEl]);
  const L = () => sc('s1').elements[0] as InstanceEl;
  const at = (key: string) => place('L/C/row', key);
  const pick = (key: string) => open(lesson({ s1: scene([inst('ly-hc')]) }), { assetPick: at(key) }, { layouts: { 'ly-hc': lay }, components: { 'cp-hc': comp } });

  test("fills the component's own slot that place maps to, in this use's override of it, not the layout's first empty slot", async () => {
    pick('0');
    await A.dropAsset(PIC, { key: 'K' }, null, 0, 0);
    assert.deepEqual(L().args, {});
    assert.deepEqual((L().overrides?.C as InstanceEl).args, { k2: { $param: 'p' }, k1: 'K' });
    assert.deepEqual(shown('L/C/row'), ['K', null, null]);
    assert.equal(sc('s1').elements.length, 1);
  });

  test('a place whose slot the layout passes through fills the layout slot it comes from', async () => {
    pick('1');
    await A.dropAsset(PIC, { key: 'K' }, null, 0, 0);
    assert.deepEqual(L().args, { p: 'K' });
    assert.equal(L().overrides, undefined);
    assert.deepEqual(shown('L/C/row'), [null, 'K', null]);
  });

  test("one of the component's own places, this use overrides, in one undo step; the pick moves on to it past the passed-through slot", async () => {
    pick('0');
    await A.dropAsset(PIC, { key: 'K' }, null, 0, 0);
    assert.deepEqual(PK.nextPick(at('0')), { ...at('2'), done: ['0'] });
    pick('2');
    await A.dropAsset(PIC, { key: 'K' }, null, 0, 0);
    assert.deepEqual(L().args, {});
    assert.deepEqual(shown('L/C/row'), [null, null, 'K']);
    // The inspector's row sets it the same way, over what is there.
    PK.setPart('L/C/row', '2', 'J', PIC);
    assert.deepEqual(shown('L/C/row'), [null, null, 'J']);
    s().undo();
    assert.deepEqual(shown('L/C/row'), [null, null, 'K']);
    s().undo();
    assert.equal(L().overrides, undefined);
  });

  test('an element two components deep is out of reach: the pick and the inspector fill no slot of the layout and override nothing', async () => {
    // The layout places C, C places D, and D's rack holds slot k and a poster of its own.
    const D: LibraryDoc = { ...comp, id: 'cp-d', name: 'D', params: prints(['k']), elements: [rack('row', [{ pic: null, slot: 'k' }, { pic: null }], { x: 600, y: 230, w: 1200, h: 460 })] };
    const C: LibraryDoc = { ...comp, id: 'cp-c', name: 'C', params: [], elements: [{ id: 'D', type: 'instance', ref: 'cp-d', x: 600, y: 230, w: 1200, h: 460, ...base, args: {} } as InstanceEl] };
    const deep = layout('ly-deep', [], [{ ...(lay.elements[0] as InstanceEl), ref: 'cp-c', args: {} }]);
    const path = 'L/C/D/row';
    for (const key of ['0', '1']) {
      open(lesson({ s1: scene([inst('ly-deep')]) }), { assetPick: place(path, key) }, { layouts: { 'ly-deep': deep }, components: { 'cp-c': C, 'cp-d': D } });
      await A.dropAsset(PIC, { key: 'K' }, null, 0, 0);
      PK.setPart(path, key, 'J', PIC);
      assert.deepEqual([L().args, L().overrides], [{}, undefined]);
      assert.deepEqual(shown(path), [null, null]);
    }
  });
});

describe("the pick in a layout whose slots have defaults", () => {
  // Four asset slots, each with a sample.
  const ladder = layout('ly-lad', ['c1', 'c2', 'c3', 'c4'].map((name, i) => ({ name, kind: PIC, default: `sample-${i + 1}` })), ['c1', 'c2', 'c3', 'c4'].map((sl, i) => poster(sl, 300 + i * 440, 540, null, { slot: sl })));
  // A rack of three slots with samples, then one of the layout's own.
  const row = layout('ly-hs', prints(['h1', 'h2', 'h3'], { default: 'elm' }), [rack('row', [{ pic: null, slot: 'h1' }, { pic: null, slot: 'h2' }, { pic: null, slot: 'h3' }, { pic: null }], { y: 820, w: 1200, h: 460 })]);
  // A component with samples in a layout: its first slot fixed by the layout, its third passed through.
  const inner: LibraryDoc = { ...layout('cp-s', prints(['k1', 'k2', 'k3', 'k4'], { default: 'elm' }), ['k1', 'k2', 'k3', 'k4'].map((sl, i) => poster(sl, 100 + i * 130, 200, null, { slot: sl }))), kind: 'component', size: { w: 600, h: 400 } };
  const outer = layout('ly-so', prints(['p'], { default: 'elm' }), [{ id: 'n', type: 'instance', ref: 'cp-s', x: 960, y: 540, w: 600, h: 400, ...base, args: { k1: 'fixed', k3: { $param: 'p' } } } as InstanceEl]);
  const L = () => sc('s1').elements[0] as InstanceEl;
  const use = (ref: string, args: Record<string, unknown>, assetPick: Pick) =>
    open(lesson({ s1: scene([inst(ref, args)]) }), { assetPick }, { layouts: { 'ly-lad': ladder, 'ly-hs': row, 'ly-so': outer }, components: { 'cp-s': inner } });

  test('four clicks fill the four slots, past their samples, and then the pick stops', async () => {
    use('ly-lad', {}, slot('L', 'c1'));
    assert.deepEqual([await click('a'), await click('b'), await click('c'), await click('d')], ['c2', 'c3', 'c4', null]);
    assert.deepEqual(L().args, { c1: 'a', c2: 'b', c3: 'c', c4: 'd' });
  });

  test('a slot this use fills is passed over; one it emptied on purpose is not', async () => {
    use('ly-lad', { c2: 'mine', c3: null }, slot('L', 'c1'));
    assert.equal(await click('a'), 'c3');
    use('ly-lad', { c2: 'mine', c3: 'mine', c4: 'mine' }, slot('L', 'c1'));
    assert.equal(await click('a'), null);
  });

  test("an element's places in the layout: the slots past their samples, then the layout's own place", async () => {
    use('ly-hs', { h2: 'mine' }, place('L/row', '0'));
    assert.deepEqual([await click('a'), await click('b'), await click('c')], ['2', '3', null]);
    assert.deepEqual(L().args, { h1: 'a', h2: 'mine', h3: 'b' });
  });

  test("a component's slots in the layout: past its samples, not those the layout fills or passes through", async () => {
    use('ly-so', {}, slot('L/n', 'k2'));
    assert.deepEqual([await click('a'), await click('b')], ['k4', null]);
    assert.deepEqual((L().overrides?.n as InstanceEl).args, { k1: 'fixed', k3: { $param: 'p' }, k2: 'a', k4: 'b' });
  });
});

describe("a place of an element of the scene's own picked on the stage", () => {
  const row = (extra: Partial<RackEl> = {}) => rack('rk', [{ pic: null }, { pic: 'K2' }, { pic: null }], extra);
  const pics = () => (sc('s1').elements[0] as RackEl).posters.map((p) => p.pic);
  /** A click at the middle of the place the rack draws for `i`. */
  const clickAt = (i: number, opts: { open?: boolean; cue?: string | null } = {}) => {
    const el = t().elements[0] as RackEl;
    return PK.pickAt(t(), 'rk', undefined, opts.cue ?? null, el.x + rackPlace(el, i).x, el.y + rackPlace(el, i).y, opts.open);
  };

  test('a click on an empty place picks it; one on a place showing something, or off them all, picks nothing; a click that starts a pick takes any', () => {
    open(lesson({ s1: scene([row()]) }));
    assert.deepEqual(clickAt(0), place('rk', '0'));
    assert.equal(clickAt(1), null);
    assert.equal(PK.pickAt(t(), 'rk', undefined, null, 960, 200), null);
    assert.deepEqual(clickAt(1, { open: true }), place('rk', '1'));
    // The place the stage found under the pointer (a body that stamps its parts) is taken as found.
    assert.deepEqual(PK.pickAt(t(), 'rk', undefined, null, 0, 0, false, '2'), place('rk', '2'));
    // An element that takes another kind of asset, or none, is nothing to pick.
    assert.equal(PK.pickAt(t(), 'rk', 'other.kind', null, 960, 800), null);
    // An element that is one place on its own is picked whole.
    open(lesson({ s1: scene([poster('p', 400, 400, null)]) }));
    assert.deepEqual(PK.pickAt(t(), 'p', PIC, null, 400, 400), { kind: 'element', asset: PIC, path: 'p' });
  });

  test('turned and scaled, and moved at a cue: the place drawn under the pointer where the element stands when parked there', () => {
    open(lesson({ s1: scene([row({ steps: [{ id: 'm1', cue: 'm', set: { x: 500, rotation: 90, scale: 2 } }] })], { m: 30 }) }), { frame: 30, parked: 'm' });
    // A quarter turn puts the row down the stage: its first place 2 x 190 above the middle.
    assert.deepEqual(PK.pickAt(t(), 'rk', PIC, 'm', 500, 800 - 380), place('rk', '0'));
    assert.equal(PK.pickAt(t(), 'rk', PIC, 'm', 960 - 190, 800), null);
    // At the start it stands where its base has it.
    assert.deepEqual(PK.pickAt(t(), 'rk', PIC, null, 960 - 190, 800), place('rk', '0'));
  });

  test("in a layout being edited, a slot's place showing its sample is a place already showing; the pick goes past it", () => {
    // s1 has a sample, s2 none; the third place's slot has none either, so it shows its own; the fourth is the layout's own.
    const lay = layout('ly-pl', [{ name: 's1', kind: PIC, default: 'sample' }, { name: 's2', kind: PIC }, { name: 's3', kind: PIC }], [
      rack('rk', [{ pic: null, slot: 's1' }, { pic: null, slot: 's2' }, { pic: 'K', slot: 's3' }, { pic: null }]),
    ]);
    open(lesson({ s1: scene([]) }), { mode: 'layouts', libSel: { layout: 'ly-pl', component: null } }, { layouts: { 'ly-pl': lay } });
    assert.deepEqual([0, 1, 2, 3].map((i) => clickAt(i)), [null, place('rk', '1'), null, place('rk', '3')]);
    assert.deepEqual([PK.nextPick(place('rk', '0')), PK.nextPick(place('rk', '1'))], [{ ...place('rk', '1'), done: ['0'] }, { ...place('rk', '3'), done: ['1'] }]);
  });

  test('then a tile fills it, not a new element on the stage, and the pick moves on to the next empty one', async () => {
    open(lesson({ s1: scene([row()]) }), { selection: ['rk'], assetPick: place('rk', '0') });
    assert.equal(await click('K1'), '2');
    assert.deepEqual(pics(), ['K1', 'K2', null]);
    assert.equal(sc('s1').elements.length, 1);
    assert.deepEqual(s().assetPick, { ...place('rk', '2'), done: ['0'] });
  });

  test("a fill says which place took it, in the element's own words; a slot's place in a layout being edited sets the slot's default", async () => {
    open(lesson({ s1: scene([row()]) }), { selection: ['rk'], assetPick: place('rk', '2') });
    await A.dropAsset(PIC, { key: 'K3' }, null, 960, 540);
    assert.equal(flash, 'Poster 3 of the rack is now K3.');
    PK.setPart('rk', '0', null, PIC);
    assert.equal(flash, 'Poster 1 of the rack is now empty.');
    const lay = layout('ly-pf', prints(['s2']), [rack('rk', [{ pic: 'K1' }, { pic: null, slot: 's2' }])]);
    open(lesson({ s1: scene([]) }), { mode: 'layouts', libSel: { layout: 'ly-pf', component: null }, assetPick: place('rk', '1') }, { layouts: { 'ly-pf': lay } });
    await A.dropAsset(PIC, { key: BLANK }, null, 960, 540);
    assert.equal(doc().library.layouts['ly-pf'].params[0].default, BLANK);
    assert.equal((doc().library.layouts['ly-pf'].elements[0] as RackEl).posters[1].pic, null);
    assert.equal(flash, 'Poster 2 of the rack is now blank.');
    // A slot that has no parameter yet gets one, of the asset's kind.
    const bare = layout('ly-bare', [], [rack('rk', [{ pic: null, slot: 'lead' }])]);
    open(lesson({ s1: scene([]) }), { mode: 'layouts', libSel: { layout: 'ly-bare', component: null } }, { layouts: { 'ly-bare': bare } });
    PK.setPart('rk', '0', 'oak', PIC);
    assert.deepEqual(doc().library.layouts['ly-bare'].params, [{ name: 'lead', kind: PIC, default: 'oak' }]);
  });

  test('a tile dropped on a place fills that place, whatever it shows; dropped on the element off its places, its first empty one', async () => {
    open(lesson({ s1: scene([row()]) }), { assetPick: null, selection: [] });
    // On the second place, by the key the stage found there.
    assert.ok(await A.dropAsset(PIC, { key: 'K9' }, 'rk', 0, 0, '1'));
    assert.deepEqual(pics(), [null, 'K9', null]);
    // Off every place: the first empty one, as a pick would go.
    assert.ok(await A.dropAsset(PIC, { key: 'K8' }, 'rk', 960, 200));
    assert.deepEqual([pics(), sc('s1').elements.length, s().past.length], [['K8', 'K9', null], 1, 2]);
  });

  test('an element that is one place on its own takes a tile dropped on it, and says nothing of it: it shows the change itself', async () => {
    open(lesson({ s1: scene([poster('p', 400, 400, 'oak')], { a: 10 }) }), { assetPick: null, selection: [] });
    assert.ok(await A.dropAsset(PIC, { key: 'elm' }, 'p', 400, 400));
    assert.deepEqual([(sc('s1').elements[0] as PosterEl).pic, flash, sc('s1').elements.length], ['elm', '', 1]);
    // Parked on a cue it is on screen before, the tile is a move there: its slot's field, set as any prop is.
    S.useStore.setState({ parked: 'a', frame: 40 } as never);
    assert.ok(await A.dropAsset(PIC, { key: 'oak' }, 'p', 400, 400));
    const p = sc('s1').elements[0] as PosterEl;
    assert.deepEqual([p.pic, p.steps?.map((x) => [x.cue, x.props])], ['elm', [['a', { pic: 'oak' }]]]);
  });
});

describe('a pick begun midway comes round to the places it passed', () => {
  const empty4 = () => [0, 1, 2, 3].map(() => ({ pic: null }));
  const pics = () => (sc('s1').elements[0] as RackEl).posters.map((p) => p.pic);

  test('four places, begun on the second: the third, the fourth, then the first, then nothing, and no element left loose', async () => {
    open(lesson({ s1: scene([rack('h', empty4())]) }));
    assert.deepEqual(await fillFrom(place('h', '1')), ['2', '3', '0', null]);
    assert.deepEqual(pics(), ['K4', 'K1', 'K2', 'K3']);
    assert.equal(sc('s1').elements.length, 1);
  });

  test('sample assets in every place, none empty: on in order, coming round, an empty one first, each place once', async () => {
    const row = (posters: (string | null)[]) => open(lesson({ s1: scene([rack('h', posters.map((pic) => ({ pic })))]) }));
    // Four clicks fill its four places, and no element is left loose.
    row(['s1', 's2', 's3', 's4']);
    assert.deepEqual(await fillFrom(place('h', '0')), ['1', '2', '3', null]);
    assert.deepEqual(pics(), ['K1', 'K2', 'K3', 'K4']);
    assert.equal(sc('s1').elements.length, 1);
    // Begun on the third: it and the fourth, then round to the first and second, and it stops there.
    row(['s1', 's2', 's3', 's4']);
    assert.deepEqual(await fillFrom(place('h', '2')), ['3', '0', '1', null]);
    assert.deepEqual(pics(), ['K3', 'K4', 'K1', 'K2']);
    // An empty place is next wherever it is; then on in order from there, coming round to the one passed over.
    row(['s1', 's2', null, 's4']);
    assert.deepEqual(await fillFrom(place('h', '0')), ['2', '3', '1', null]);
    assert.deepEqual(pics(), ['K1', 'K4', 'K2', 'K3']);
    // Begun on an empty place with another before it: that one, then the samples, none skipped.
    row([null, 's2', null, 's4']);
    assert.deepEqual(await fillFrom(place('h', '2')), ['0', '1', '3', null]);
    assert.deepEqual(pics(), ['K2', 'K3', 'K1', 'K4']);
    assert.equal(sc('s1').elements.length, 1);
  });

  test("an element's places and the slots of a layout placed on the stage, the same", async () => {
    const lay = layout('ly-r', prints(['h1', 'h2', 'h3', 'p1', 'p2', 'p3']), [
      rack('row', [{ pic: null, slot: 'h1' }, { pic: null, slot: 'h2' }, { pic: null, slot: 'h3' }, { pic: null }], { y: 820, w: 1200, h: 460 }),
      ...['p1', 'p2', 'p3'].map((sl, i) => poster(sl, 300 + i * 300, 300, null, { slot: sl })),
    ]);
    const placed = () => open(lesson({ s1: scene([inst('ly-r')]) }), {}, { layouts: { 'ly-r': lay } });
    placed();
    assert.deepEqual(await fillFrom(place('L/row', '2')), ['3', '0', '1', null]);
    placed();
    // The slots in order: the rack's three, then the three posters'.
    assert.deepEqual(await fillFrom(slot('L', 'p2')), ['p3', 'h1', 'h2', 'h3', 'p1', null]);
  });
});

describe('a place filled at a cue, as its element says', () => {
  const row = (extra: Partial<RackEl> = {}) => rack('h', [{ pic: 'a' }, { pic: BLANK }, { pic: null, slot: 'x' }], extra);
  const pick = (key: string, at: string) => {
    S.useStore.setState({ assetPick: place('h', at) } as never);
    return A.dropAsset(PIC, { key }, null, 0, 0);
  };
  const h = () => sc('s1').elements[0] as RackEl;

  test("the element's own way of taking it is told the cue parked on: a move there, leaving the base alone, and the flash is what it says", async () => {
    open(lesson({ s1: scene([row()], { a: 10 }) }), { frame: 40, parked: 'a' });
    await pick('oak', '1');
    assert.equal(h().posters[1].pic, BLANK);
    assert.deepEqual(h().steps!.map((x) => [x.cue, x.props]), [['a', { swaps: { 1: 'oak' } }]]);
    assert.equal(flash, 'Poster 2 of the rack swaps to Oak at @a.');
  });

  test('the pick moves on to the next place its element counts as empty at the cue', async () => {
    open(lesson({ s1: scene([row({ posters: [{ pic: BLANK }, { pic: 'a' }, { pic: BLANK }] })], { a: 10 }) }), { frame: 40, parked: 'a' });
    await pick('oak', '0');
    assert.deepEqual(PK.nextPick(place('h', '0')), { ...place('h', '2'), done: ['0'] });
    // In the base a blank is something showing: the pick goes on in order instead.
    S.useStore.setState({ baseEdit: true } as never);
    assert.deepEqual(PK.nextPick(place('h', '2')), { ...place('h', '0'), done: ['2'] });
  });

  test('what it showed before, picked again, takes the move out', async () => {
    open(lesson({ s1: scene([row({ steps: [{ id: 'm', cue: 'a', set: {}, props: { swaps: { 1: 'oak' } } }] })], { a: 10 }) }), { frame: 40, parked: 'a' });
    await pick(BLANK, '1');
    assert.equal(h().steps, undefined);
    assert.equal(flash, 'Poster 2 of the rack no longer swaps at @a: it stays blank.');
  });

  test('dropped on the element with no place picked, it goes where a pick would: the next one empty at the cue', async () => {
    const blanks = { posters: [{ pic: BLANK }, { pic: BLANK }, { pic: BLANK }], steps: [{ id: 'm', cue: 'a', set: {}, props: { swaps: { 0: 'oak' } } }] };
    open(lesson({ s1: scene([row(blanks)], { a: 10 }) }), { frame: 40, parked: 'a', assetPick: null });
    await A.dropAsset(PIC, { key: 'elm' }, 'h', 960, 200);
    assert.deepEqual(h().steps![0].props, { swaps: { 0: 'oak', 1: 'elm' } });
    assert.equal(flash, 'Poster 2 of the rack swaps to Elm at @a.');
  });

  test('before the element comes on, or in base mode, it is told to change the base', async () => {
    open(lesson({ s1: scene([row()], { a: 10 }) }), { baseEdit: true, frame: 40, parked: 'a' });
    await pick('oak', '1');
    assert.deepEqual([h().posters[1].pic, h().steps, flash], ['oak', undefined, 'Poster 2 of the rack is now Oak.']);
    // It comes on at the cue parked on: the first time it is seen is its base.
    open(lesson({ s1: scene([row({ enter: { cue: 'a', preset: 'fade' } })], { a: 10 }) }), { frame: 40, parked: 'a' });
    await pick('oak', '1');
    assert.deepEqual([h().posters[1].pic, h().steps], ['oak', undefined]);
  });

  test('a fill that shows only later says when it comes on', async () => {
    open(lesson({ s1: scene([row({ enter: { cue: 'late', preset: 'fade' } })], { a: 10, late: 200 }) }), { frame: 40, parked: 'a' });
    const said: string[] = [];
    S.useStore.setState({ flash: (m: string) => void said.push(m) } as never);
    await pick('oak', '1');
    assert.deepEqual(said, ['Poster 2 of the rack is now Oak.', 'Filled. It comes on at @late; park there to see it.']);
  });
});

describe("a place of an element in a layout's instance under the pointer", () => {
  // Two slots, then two of the layout's own: one blank, one empty.
  const row = (x: number, y: number) => rack('row', [{ pic: null, slot: 'h1' }, { pic: null, slot: 'h2' }, { pic: BLANK }, { pic: null }], { x, y, w: 1200, h: 460 });
  const params = prints(['h1', 'h2']);
  const lay = layout('ly-ih', params, [row(960, 800)]);
  // The same rack in a component, which a layout draws at half size about 960, 800, setting its first slot.
  const comp: LibraryDoc = { ...layout('cp-ih', params, [row(600, 230)]), kind: 'component', size: { w: 1200, h: 460 } };
  const nest = layout('ly-in', [], [{ id: 'C', type: 'instance', ref: 'cp-ih', x: 960, y: 800, w: 600, h: 230, ...base, args: { h1: BLANK } } as InstanceEl]);
  const lib = { layouts: { 'ly-ih': lay, 'ly-in': nest }, components: { 'cp-ih': comp } };
  const L = (ref: string, extra: Partial<InstanceEl> = {}) => inst(ref, { h1: BLANK }, extra);
  /** The middle of each of the rack's four places, the rack's centre at (cx, cy). */
  const middles = (cx: number, cy: number) => [0, 1, 2, 3].map((i) => ({ x: cx + rackPlace(row(0, 0), i).x, y: cy }));
  /** What a click at each point picks: the slot, the place's key, or nothing. */
  const hits = (el: InstanceEl, path: string, pts: { x: number; y: number }[]) => {
    open(lesson({ s1: scene([el]) }), {}, lib);
    return pts.map((p) => {
      const at = PK.pickAt(t(), path, PIC, null, p.x, p.y);
      return !at ? null : at.kind === 'arg' ? `${at.path}:${at.param}` : at.kind === 'part' ? at.key : 'element';
    });
  };

  test("a slot's place is the instance's slot, whatever it shows; one of the layout's own is this use's only while empty", () => {
    assert.deepEqual(hits(L('ly-ih'), 'L/row', middles(960, 800)), ['L:h1', 'L:h2', null, '3']);
    assert.deepEqual(hits(L('ly-ih'), 'L/row', [{ x: 960, y: 200 }]), [null]);
    // A click that starts a pick takes a place of the layout's own whatever it shows.
    assert.deepEqual(PK.pickAt(t(), 'L/row', PIC, null, middles(960, 800)[2].x, 800, true), place('L/row', '2'));
  });

  test("through the instance's size, place and turn", () => {
    const pts = middles(960, 800);
    // Half size, its top-left at the frame's.
    assert.deepEqual(hits(L('ly-ih', { x: 480, y: 270, w: 960, h: 540 }), 'L/row', pts.map((p) => ({ x: p.x / 2, y: p.y / 2 }))), ['L:h1', 'L:h2', null, '3']);
    // Turned half round about the frame's centre.
    assert.deepEqual(hits(L('ly-ih', { rotation: 180 }), 'L/row', pts.map((p) => ({ x: 1920 - p.x, y: 1080 - p.y }))), ['L:h1', 'L:h2', null, '3']);
    assert.deepEqual(hits(L('ly-ih', { rotation: 180 }), 'L/row', pts), [null, null, null, null]);
  });

  test("in a component inside the layout, through both docs' frames: its slots are that instance's", () => {
    const el = inst('ly-in');
    const pts = middles(600, 230).map((p) => ({ x: 660 + p.x / 2, y: 685 + p.y / 2 }));
    assert.deepEqual(hits(el, 'L/C/row', pts), ['L/C:h1', 'L/C:h2', null, '3']);
    const clock = { cueFrame: (c: string | null) => (c === null ? 0 : 1e9), cueOrder: [] };
    assert.deepEqual(A.pointInPart([el], 'L/C/row', lib as never, null, clock, 960, 800), { x: 600, y: 230 });
    assert.equal(A.pointInPart([el], 'L/X/row', lib as never, null, clock, 960, 800), null);
  });

  test("a slot the instance's doc has no parameter for is nothing to pick", () => {
    const loose = layout('ly-ih', [], [row(960, 800)]);
    open(lesson({ s1: scene([L('ly-ih')]) }), {}, { layouts: { 'ly-ih': loose } });
    assert.equal(PK.pickAt(t(), 'L/row', PIC, null, middles(960, 800)[0].x, 800), null);
  });

  test("the place a pick fills is outlined where it is drawn: an element's own, or in a layout the place given the slot", () => {
    const round = (ps: { x: number; y: number }[]) => ps.map((p) => [Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10]);
    /** The outline of a poster 218 wide drawn at scale `k` about (cx, cy), clockwise from its top-left. */
    const box = (cx: number, cy: number, k: number) => {
      const [hw, hh] = [(218 * k) / 2, (posterHeight(218) * k) / 2];
      return round([{ x: cx - hw, y: cy - hh }, { x: cx + hw, y: cy - hh }, { x: cx + hw, y: cy + hh }, { x: cx - hw, y: cy + hh }]);
    };
    const first = rackPlace(row(0, 0), 0).x;
    open(lesson({ s1: scene([row(960, 800)]) }));
    const own = PK.pickOutline(t(), place('row', '0'), null)!;
    // Its short name for the outline, where it has one.
    assert.deepEqual([round(own.corners), own.label], [box(960 + first, 800, 1), 'Poster 1']);
    // A pick of a whole element, or of a place its element has not, has none.
    assert.equal(PK.pickOutline(t(), { kind: 'element', asset: PIC, path: 'row' }, null), null);
    assert.equal(PK.pickOutline(t(), place('row', '9'), null), null);
    // The same rack in a layout drawn at half size: its first place, given slot h1, is where the pick of that slot is.
    const half = L('ly-ih', { w: 960, h: 540 });
    open(lesson({ s1: scene([half]) }), {}, lib);
    const at = { x: 960 + first / 2, y: 540 + (800 - 540) / 2 };
    const slotted = PK.pickOutline(t(), slot('L', 'h1'), null)!;
    assert.deepEqual([round(slotted.corners), slotted.label], [box(at.x, at.y, 0.5), '“h1”']);
    // A place of the layout's own in it, by its key.
    assert.deepEqual(round(PK.pickOutline(t(), place('L/row', '3'), null)!.corners), box(960 + rackPlace(row(0, 0), 3).x / 2, at.y, 0.5));
    // A slot no place is given has none.
    assert.equal(PK.pickOutline(t(), slot('L', 'other'), null), null);
    // The use moves its rack 200 right in the layout (100 on the stage): the pick is taken there and outlined there.
    open(lesson({ s1: scene([{ ...half, overrides: { row: { x: 1160 } } }]) }), {}, lib);
    assert.deepEqual(PK.pickAt(t(), 'L/row', PIC, null, at.x + 100, at.y), slot('L', 'h1'));
    assert.deepEqual(round(PK.pickOutline(t(), slot('L', 'h1'), null)!.corners), box(at.x + 100, at.y, 0.5));
  });

  test("a tile dropped on a slot's place fills the slot, and the place draws it; dropped on a place of the layout's own, this use's override", async () => {
    open(lesson({ s1: scene([inst('ly-ih')]) }), { assetPick: null, selection: [] }, lib);
    const pts = middles(960, 800);
    assert.ok(await A.dropAsset(PIC, { key: 'K5' }, 'L/row', pts[1].x, pts[1].y));
    // The slot is the instance's: nothing is said of a place, as when its slot is filled from the inspector.
    assert.deepEqual([(sc('s1').elements[0] as InstanceEl).args, shown('L/row')[1], sc('s1').elements.length, flash], [{ h2: 'K5' }, 'K5', 1, '']);
    assert.ok(await A.dropAsset(PIC, { key: 'K6' }, 'L/row', pts[3].x, pts[3].y));
    assert.deepEqual([(sc('s1').elements[0] as InstanceEl).args, shown('L/row'), flash], [{ h2: 'K5' }, [null, 'K5', BLANK, 'K6'], 'Poster 4 of the rack is now K6.']);
  });
});
