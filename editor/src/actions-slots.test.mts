// Editor actions against the real store: slots filled from the asset tab and the inspector. Run from the package folder:
//   node scripts/test.mjs actions-slots
import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';
import type { DocElement, InstanceEl, LibraryDoc } from '../../src/doc/types.ts';
import { A, BLANK, O, PIC, PK, S, base, doc, gauge, lesson, opener, poster, posterHeight, rack, sc, scene, type PosterEl, type RackEl } from './actions-fixtures.ts';

let flash = '';
const open = opener((m) => void (flash = m));

beforeEach(() => {
  flash = '';
});

describe("tiles from an asset library's tab", () => {
  test('a dropped tile is one undo step, and makes an element of the type its kind names', async () => {
    open(lesson({ a: scene([]) }));
    const before = S.useStore.getState().past.length;
    assert.equal(await A.dropAsset(PIC, { key: 'elm' }, null, 500, 500), true);
    assert.deepEqual([sc('a').elements[0].type, (sc('a').elements[0] as PosterEl).pic], ['test.poster', 'elm']);
    assert.equal(S.useStore.getState().past.length, before + 1);
  });
  test('it lands at the size its element is made at (a poster, 440 wide), and three clicks make a row of them on the frame', async () => {
    open(lesson({ a: scene([]) }));
    for (let i = 0; i < 3; i++) await A.dropAsset(PIC, { key: 'elm' }, null, 960, 540);
    const row = sc('a').elements as unknown as PosterEl[];
    assert.deepEqual(row.map((c) => [c.w, Math.round(c.h)]), Array(3).fill([440, Math.round(posterHeight(440))]));
    assert.deepEqual(row.map((c) => c.x).sort((a, b) => a - b), [500, 960, 1420]);
  });
  test('past a full row, each click lands down and right of the last, never on top of one', async () => {
    open(lesson({ a: scene([]) }));
    for (let i = 0; i < 7; i++) await A.dropAsset(PIC, { key: 'elm' }, null, 960, 540);
    const at = (sc('a').elements as unknown as PosterEl[]).map((c) => [c.x, c.y]);
    for (const [i, [x, y]] of at.entries()) for (const [u, v] of at.slice(i + 1)) assert.ok(Math.abs(x - u) >= 30 || Math.abs(y - v) >= 30, JSON.stringify(at));
  });
  test('a dropped tile is one undo step with the history full too', async () => {
    open(lesson({ a: scene([]) }));
    // 201 steps: the cap, where each edit drops the oldest and the count stays put.
    for (let i = 0; i < 205; i++) S.useStore.getState().edit((d) => void (d.lesson!.title = `T${i}`));
    await A.dropAsset(PIC, { key: 'elm' }, null, 500, 500);
    S.useStore.getState().undo();
    assert.deepEqual([sc('a').elements.length, doc().lesson!.title], [0, 'T204']);
  });
  test("a palette element goes in at its definition's size, or as big as fits in a small frame, shrunk as its definition says", () => {
    open(lesson({ a: scene([]) }));
    const c = A.newElement('test.poster', 960, 540) as PosterEl;
    assert.deepEqual([c.w, c.h], [440, posterHeight(440)]);
    // A rack of four, or five, 218 a poster, is drawn inside the 1920 by 1080 frame.
    for (const n of [4, 5]) {
      const h = { ...A.newElement('test.rack', 960, 540), posters: Array.from({ length: n }, (_, i) => ({ pic: `k${i}` })) } as RackEl;
      assert.equal(h.posterWidth, 218);
      const b = A.contentBox({ elements: [h], cues: [] } as unknown as LibraryDoc)!;
      assert.ok(b.x0 > 0 && b.x1 < 1920 && b.y0 > 0 && b.y1 < 1080, JSON.stringify(b));
      if (n === 4) assert.ok(b.x0 >= h.x - h.w / 2 && b.x1 <= h.x + h.w / 2 && b.y0 >= h.y - h.h / 2 && b.y1 <= h.y + h.h / 2, 'its box goes round a row of four');
    }
    // A new component's 600 by 600 frame takes the poster at 90% of its height, its width following.
    const comp: LibraryDoc = { version: 1, id: 'cp-n', kind: 'component', name: 'N', size: { w: 600, h: 600 }, cues: [], params: [], elements: [] };
    open(lesson({ a: scene([]) }), { mode: 'components', libSel: { layout: null, component: 'cp-n' } }, { components: { 'cp-n': comp } });
    const small = A.newElement('test.poster', 300, 300) as PosterEl;
    assert.ok(small.w < 440 && Math.abs(small.h - 540) < 1, JSON.stringify([small.w, small.h]));
    // A rack shrinks its own way: its posters with its box, 0.6 of both.
    const row = A.newElement('test.rack', 300, 300) as RackEl;
    assert.deepEqual([row.w, row.h, row.posterWidth], [540, 240, Math.round(218 * 0.6)]);
    // A text's box, 700 wide at scene size, scaled to fit inside it, as a video's is; a pill fits already.
    const words = A.newElement('text', 300, 300);
    assert.deepEqual([words.w, words.h], [540, Math.round(90 * (540 / 700))]);
    assert.deepEqual([A.newElement('video', 300, 300).w, A.newElement('pill', 300, 300).w], [540, 260]);
  });
  test('with one empty element that takes the tile selected, a tile fills it', async () => {
    open(lesson({ a: scene([poster('e', 500, 500, null)]) }), { selection: ['e'] });
    await A.dropAsset(PIC, { key: 'elm' }, null, 960, 540);
    assert.equal(sc('a').elements.length, 1);
    assert.equal((sc('a').elements[0] as unknown as PosterEl).pic, 'elm');
  });
});

describe("a slot of an instance inside a layout's instance", () => {
  const inner: LibraryDoc = {
    version: 1, id: 'cp-in', kind: 'component', name: 'In', size: { w: 600, h: 400 }, cues: [],
    params: [{ name: 'pic1', kind: 'test.print' }, { name: 'pic2', kind: 'test.print' }],
    elements: [poster('k1', 150, 200, null, { slot: 'pic1' }), poster('k2', 450, 200, null, { slot: 'pic2' })],
  };
  // The layout's own slot "top", and "pass", which it passes through to its In's pic2.
  const outer: LibraryDoc = {
    version: 1, id: 'ly-out', kind: 'layout', name: 'Out', size: { w: 1920, h: 1080 }, cues: [],
    params: [{ name: 'top', kind: 'test.print' }, { name: 'pass', kind: 'test.print' }],
    elements: [poster('t', 400, 540, null, { slot: 'top' }), { id: 'n', type: 'instance', ref: 'cp-in', x: 1300, y: 540, w: 600, h: 400, ...base, args: { pic2: { $param: 'pass' } } } as InstanceEl],
  };
  const L = (): InstanceEl => sc('a').elements[0] as InstanceEl;
  const place = (at: Record<string, unknown>) =>
    open(lesson({ a: scene([{ id: 'L', type: 'instance', ref: 'ly-out', x: 960, y: 540, w: 1920, h: 1080, ...base, args: {} } as InstanceEl]) }), { selection: ['L/n'], ...at }, { components: { 'cp-in': inner }, layouts: { 'ly-out': outer } });
  const pick1 = { kind: 'arg', asset: PIC, path: 'L/n', param: 'pic1' } as const;

  test("a pick on its slot fills it there, in the outer use's override of it, not the outer's slots", async () => {
    place({ assetPick: pick1 });
    await A.dropAsset(PIC, { key: 'K' }, null, 0, 0);
    assert.deepEqual(L().args, {});
    assert.deepEqual(L().overrides?.n, { args: { pic2: { $param: 'pass' }, pic1: 'K' } });
    // Drawn so: the nested poster shows K, and its pass-through still reads the outer's slot.
    const n = O.resolvePath(sc('a').elements, 'L/n', doc().library) as InstanceEl;
    assert.deepEqual(n.args, { pic2: { $param: 'pass' }, pic1: 'K' });
    // One undo step.
    S.useStore.getState().undo();
    assert.equal(L().overrides?.n, undefined);
  });

  test('a tile dropped on the nested instance fills its first empty slot of its own, and the pick moves on in it', async () => {
    place({ assetPick: null });
    await A.dropAsset(PIC, { key: 'K' }, 'L/n', 1300, 540);
    assert.deepEqual(L().args, {});
    assert.equal((L().overrides?.n as InstanceEl).args.pic1, 'K');
    // pic2 is the outer's "pass": nothing of its own left to pick.
    assert.equal(PK.nextPick(pick1), null);
  });

  test('a second change to it, its override there already, lands on that override', async () => {
    place({ assetPick: pick1 });
    await A.dropAsset(PIC, { key: 'K' }, null, 0, 0);
    // A blank, as its inspector's button sets it: the override has args by now.
    A.patchBase('L/n', (e) => void ((e as InstanceEl).args = { ...(e as InstanceEl).args, pic1: BLANK }));
    assert.deepEqual(L().overrides?.n, { args: { pic2: { $param: 'pass' }, pic1: BLANK } });
  });
});

describe('a slot filled while parked on a cue', () => {
  // A rack whose two posters are the layout's slots.
  const row2: LibraryDoc = {
    version: 1, id: 'ly-h', kind: 'layout', name: 'Row of two', size: { w: 1920, h: 1080 }, cues: [],
    params: [{ name: 'h1', kind: 'test.print' }, { name: 'h2', kind: 'test.print' }],
    elements: [rack('row', [{ pic: null, slot: 'h1' }, { pic: null, slot: 'h2' }], { y: 820, w: 1200, h: 460 })],
  };
  const L = () => sc('s1').elements[0] as InstanceEl;
  // Both blank, then parked on @beat with a pick on h1.
  const place = (at: Record<string, unknown> = {}, extra: Partial<InstanceEl> = {}) =>
    open(
      lesson({ s1: scene([{ id: 'L', type: 'instance', ref: 'ly-h', x: 960, y: 540, w: 1920, h: 1080, ...base, args: { h1: BLANK, h2: BLANK }, ...extra } as InstanceEl], { four: 5, beat: 10 }) }),
      { frame: 40, parked: 'beat', assetPick: { kind: 'arg', asset: PIC, path: 'L', param: 'h1' }, ...at },
      { layouts: { 'ly-h': row2 } },
    );
  test('fills it for the whole scene, and says so: it is no longer blank before the cue', async () => {
    place();
    await A.dropAsset(PIC, { key: 'oak' }, null, 0, 0);
    assert.deepEqual(L().args, { h1: 'oak', h2: BLANK });
    assert.equal(L().steps, undefined);
    assert.equal(flash, "h1 shows Oak for the whole scene, so it no longer shows blank before @beat: a slot can't change at a cue. Detach Row of two to change it at @beat.");
  });
  test("the slot's special value, Empty and Reset to default say it too", () => {
    place({}, { args: { h1: 'elm' } });
    A.setSlotAsset('L', 'h1', BLANK);
    assert.equal(L().args.h1, BLANK);
    assert.equal(flash, "h1 shows blank for the whole scene, so it no longer shows Elm before @beat: a slot can't change at a cue. Detach Row of two to change it at @beat.");
    A.setSlotAsset('L', 'h1', undefined);
    assert.deepEqual(L().args, {});
    assert.match(flash, /^h1 is empty for the whole scene, so it no longer shows blank before @beat: .* Detach Row of two to empty it at @beat\.$/);
    A.setSlotAsset('L', 'h1', 'oak');
    A.setSlotAsset('L', 'h1', 'elm');
    assert.match(flash, /no longer shows Oak before @beat: .* Detach Row of two to change it at @beat\.$/);
  });
  test("with no default, Reset says the slot shows its element's own asset, as the stage does", () => {
    const own: LibraryDoc = {
      ...row2, id: 'ly-c', name: 'One poster', params: [{ name: 'c1', kind: 'test.print' }, { name: 'h1', kind: 'test.print' }],
      elements: [poster('k', 960, 540, 'elm', { slot: 'c1' }), { ...(row2.elements[0] as RackEl), posters: [{ pic: 'oak', slot: 'h1' }] }],
    };
    open(
      lesson({ s1: scene([{ id: 'L', type: 'instance', ref: 'ly-c', x: 960, y: 540, w: 1920, h: 1080, ...base, args: { c1: BLANK, h1: null } } as InstanceEl], { four: 5, beat: 10 }) }),
      { frame: 40, parked: 'beat' },
      { layouts: { 'ly-c': own } },
    );
    A.setSlotAsset('L', 'c1', undefined);
    assert.equal(flash, "c1 shows Elm for the whole scene, so it no longer shows blank before @beat: a slot can't change at a cue. Detach One poster to change it at @beat.");
    // A slot an element holds beyond its own (a rack's poster) shows what that element says it holds.
    A.setSlotAsset('L', 'h1', undefined);
    assert.match(flash, /^h1 shows Oak for the whole scene, so it is no longer empty before @beat/);
    // Empty on purpose is empty, not the element's own.
    A.setSlotAsset('L', 'h1', null);
    assert.match(flash, /^h1 is empty for the whole scene, so it no longer shows Oak before @beat/);
  });
  test('says nothing more where the instance comes on at the cue, in base mode, or before any cue', async () => {
    place({}, { enter: { cue: 'beat', preset: 'fade' } });
    await A.dropAsset(PIC, { key: 'oak' }, null, 0, 0);
    assert.equal(L().args.h1, 'oak');
    assert.equal(flash, '');
    place({ baseEdit: true });
    await A.dropAsset(PIC, { key: 'oak' }, null, 0, 0);
    assert.equal(flash, '');
    place({ frame: 0, parked: null });
    await A.dropAsset(PIC, { key: 'oak' }, null, 0, 0);
    assert.equal(flash, '');
  });
});

describe('a slot whose parts come on after the cue parked on', () => {
  // role1's chip on from the start and role4's coming on at the layout's own cue @r4, each a component's text slot
  // passed through to it, and asset slot c4 shown by a poster that comes on at @r4 too.
  const chip: LibraryDoc = {
    version: 1, id: 'cp-chip', kind: 'component', name: 'Chip', size: { w: 400, h: 120 }, cues: [], params: [{ name: 'text', kind: 'text', default: 'Chip' }],
    elements: [{ id: 'label', type: 'text', x: 200, y: 60, w: 380, h: 100, ...base, text: 'Chip', size: 40, slot: 'text' } as DocElement],
  };
  const roles: LibraryDoc = {
    version: 1, id: 'ly-roles', kind: 'layout', name: 'Roles', size: { w: 1920, h: 1080 }, cues: ['r4'],
    params: [{ name: 'role1', kind: 'text', default: 'First' }, { name: 'role4', kind: 'text', default: 'Last' }, { name: 'c4', kind: 'test.print' }],
    elements: [
      { id: 'role1', type: 'instance', ref: 'cp-chip', x: 400, y: 300, w: 400, h: 120, ...base, args: { text: { $param: 'role1' } } } as InstanceEl,
      { id: 'role4', type: 'instance', ref: 'cp-chip', x: 1500, y: 300, w: 400, h: 120, ...base, args: { text: { $param: 'role4' } }, enter: { cue: 'r4', preset: 'pop' } } as InstanceEl,
      poster('k4', 1500, 700, null as never, { slot: 'c4', enter: { cue: 'r4', preset: 'fade' } }),
    ],
  };
  const L = () => sc('s1').elements[0] as InstanceEl;
  const said: string[] = [];
  // Parked on @blue (f10, the playhead at f20), the layout on from the start, its @r4 on the scene's @third (f30).
  const place = (cueMap: Record<string, string | null> = { r4: 'third' }, at: Record<string, unknown> = {}, layout: LibraryDoc = roles) => {
    said.length = 0;
    open(
      lesson({ s1: scene([{ id: 'L', type: 'instance', ref: 'ly-roles', x: 960, y: 540, w: 1920, h: 1080, ...base, args: {}, cueMap } as InstanceEl], { four: 5, blue: 10, third: 30 }) }),
      { frame: 20, parked: 'blue', lastCoalesce: null, toast: null, assetPick: null, selection: [], flash: (m: string) => void said.push(m), ...at },
      { layouts: { 'ly-roles': layout }, components: { 'cp-chip': chip } },
    );
  };

  test("a text slot whose only part comes on after the cue doesn't say it changes before the cue; it says when it comes on", () => {
    // role4 set parked on @blue, its chip coming on at @third.
    place();
    for (const v of ['P', 'Po', 'Point']) A.setSlotArg('L', 'role4', v, 'arg-L-role4');
    assert.deepEqual(L().args, { role4: 'Point' });
    assert.deepEqual(said, ['Filled. It comes on at @third; park there to see it.']);
    // role1's chip is on screen before @blue: that one changes there, and says so.
    A.setSlotArg('L', 'role1', 'Start', 'arg-L-role1');
    assert.equal(said[1], "role1 changes for the whole scene, before @blue too: a slot can't change at a cue. Detach Roles to change it at @blue.");
    // @r4 on the cue before: role4's chip is on before @blue too.
    place({ r4: 'four' });
    A.setSlotArg('L', 'role4', 'Point', 'arg-L-role4');
    assert.deepEqual(said, ["role4 changes for the whole scene, before @blue too: a slot can't change at a cue. Detach Roles to change it at @blue."]);
    // Put back to its default: nothing filled, so nothing said of when it comes on.
    place();
    A.setSlotArg('L', 'role4', undefined, 'arg-L-role4');
    assert.deepEqual(said, []);
  });

  test("on a layout's own cue mapped to none of the scene's, it comes on staggered after its entrance: after the cue it starts in", () => {
    // At the start (f0), parked nowhere: @r4 lands 12 frames after the layout comes on, after @blue (f10).
    place({}, { frame: 0, parked: null });
    A.setSlotArg('L', 'role4', 'Point', 'arg-L-role4');
    assert.deepEqual(said, ['Filled. It comes on after @blue; park there to see it.']);
    // Parked on @blue, the stage shows it: nothing to say.
    place({});
    A.setSlotArg('L', 'role4', 'Point', 'arg-L-role4');
    assert.deepEqual(said, []);
  });

  test('an asset slot filled from a pick, or set to a special value, the same: no flash for before the cue, a fill says when it comes on', async () => {
    place({ r4: 'third' }, { assetPick: { kind: 'arg', asset: PIC, path: 'L', param: 'c4' } });
    assert.equal(await A.dropAsset(PIC, { key: 'oak' }, null, 0, 0), true);
    assert.equal(L().args.c4, 'oak');
    assert.deepEqual(said, ['Filled. It comes on at @third; park there to see it.']);
    said.length = 0;
    A.setSlotAsset('L', 'c4', BLANK);
    assert.deepEqual([L().args.c4, said], [BLANK, []]);
    // On before the cue: said, as before.
    place({ r4: 'four' });
    A.setSlotAsset('L', 'c4', BLANK);
    assert.match(said[0] ?? '', /^c4 shows blank for the whole scene, so it is no longer empty before @blue/);
  });

  test('a drop on a part whose slot an earlier part shows too says the slot changes before the cue, and nothing after it', async () => {
    // c4 shown twice: by k4, on at @third, and by k0, on from the start.
    place(undefined, {}, { ...roles, elements: [...roles.elements, poster('k0', 300, 700, null as never, { slot: 'c4' })] });
    assert.equal(await A.dropAsset(PIC, { key: 'oak' }, 'L/k4', 0, 0), true);
    assert.equal(L().args.c4, 'oak');
    assert.equal(said.length, 1, JSON.stringify(said));
    assert.match(said[0], /^c4 shows Oak for the whole scene, so it is no longer empty before @blue/);
  });

  test('a drop on the instance itself fills its first empty slot of that kind and says when that slot comes on, not the instance', async () => {
    place();
    assert.equal(await A.dropAsset(PIC, { key: 'oak' }, 'L', 0, 0), true);
    assert.deepEqual([L().args.c4, said], ['oak', ['Filled. It comes on at @third; park there to see it.']]);
  });

  test('a slot read by a field the editor does not follow goes by the instance, so on screen before the cue it says the slot changes', () => {
    // A line that names c4 as its slot: no part the editor knows draws it, so it can't say the slot shows only later.
    place(undefined, {}, { ...roles, elements: [...roles.elements, { id: 'odd', type: 'line', x1: 0, y1: 0, x2: 10, y2: 10, ...base, slot: 'c4' } as unknown as DocElement] });
    const t = S.canvasTarget(S.useStore.getState())!;
    assert.equal(A.slotParts(t, 'L', 'c4'), null);
    A.setSlotAsset('L', 'c4', BLANK);
    assert.match(said[0] ?? '', /^c4 shows blank for the whole scene, so it is no longer empty before @blue/);
  });

  test('comesOn and slotParts: a part inside instances comes on with the last of their entrances, each on its own clock', () => {
    place();
    const t = S.canvasTarget(S.useStore.getState())!;
    assert.deepEqual(A.slotParts(t, 'L', 'role4'), ['L/role4/label']);
    assert.deepEqual(A.slotParts(t, 'L', 'c4'), ['L/k4']);
    assert.deepEqual(A.comesOn(t, 'L/role4/label'), { frame: 30, cue: 'third', delayed: false });
    assert.deepEqual(A.comesOn(t, 'L/role1/label'), { frame: 0, cue: null, delayed: false });
    assert.equal(A.comesOn(t, 'L/nope'), null);
  });
});

describe("a slot something reads without holding it (a chart's bar, a plugin's gauge), its own part coming on after the cue parked on", () => {
  const said: string[] = [];
  // @first (f10), @mid (f20) parked on, @second (f30).
  const place = (ref: string, layout: LibraryDoc, args: Record<string, unknown>, cueMap: Record<string, string>, at: Record<string, unknown> = {}) => {
    said.length = 0;
    open(
      lesson({ s1: scene([{ id: 'L', type: 'instance', ref, x: 960, y: 540, w: 1920, h: 1080, ...base, args, cueMap } as InstanceEl], { first: 10, mid: 20, second: 30 }) }),
      { frame: 20, parked: 'mid', lastCoalesce: null, toast: null, assetPick: null, selection: [], flash: (m: string) => void said.push(m), ...at },
      { layouts: { [ref]: layout } },
    );
  };
  // Two bars: bar1 and its number on at @b1, bar2 and its number at @b2. Each bar is as tall against the
  // largest of the numbers, so value2 rescales bar1, which is on screen from @b1.
  const bars: LibraryDoc = {
    version: 1, id: 'ly-bars2', kind: 'layout', name: 'Bars', size: { w: 1920, h: 1080 }, cues: ['b1', 'b2'],
    params: [{ name: 'value1', kind: 'text', default: '4' }, { name: 'value2', kind: 'text', default: '2' }],
    elements: [
      { id: 'bar1', type: 'shape', shape: 'rect', x: 600, y: 600, w: 200, h: 400, ...base, heightOf: 'value1', enter: { cue: 'b1', preset: 'rise' } } as unknown as DocElement,
      { id: 'value1', type: 'text', x: 600, y: 350, w: 200, h: 80, ...base, text: '4', size: 40, slot: 'value1', enter: { cue: 'b1', preset: 'fade' } } as unknown as DocElement,
      { id: 'bar2', type: 'shape', shape: 'rect', x: 1200, y: 600, w: 200, h: 400, ...base, heightOf: 'value2', enter: { cue: 'b2', preset: 'rise' } } as unknown as DocElement,
      { id: 'value2', type: 'text', x: 1200, y: 350, w: 200, h: 80, ...base, text: '2', size: 40, slot: 'value2', enter: { cue: 'b2', preset: 'fade' } } as unknown as DocElement,
    ],
  };
  test("a chart bar's number set parked between the bars: every bar and number moves with the largest, so it says the slot changes before the cue", () => {
    place('ly-bars2', bars, { value1: '4', value2: '2' }, { b1: 'first', b2: 'second' });
    const t = S.canvasTarget(S.useStore.getState())!;
    assert.deepEqual(A.slotParts(t, 'L', 'value2'), ['L/bar1', 'L/value1', 'L/bar2', 'L/value2']);
    A.setSlotArg('L', 'value2', '8', 'arg-L-value2');
    assert.deepEqual(said, ["value2 changes for the whole scene, before @mid too: a slot can't change at a cue. Detach Bars to change it at @mid."]);
    // Both bars coming on after @mid: nothing shows it before, so it says when it comes on.
    place('ly-bars2', bars, { value1: '4', value2: '2' }, { b1: 'second', b2: 'second' });
    A.setSlotArg('L', 'value2', '8', 'arg-L-value2');
    assert.deepEqual(said, ['Filled. It comes on at @second; park there to see it.']);
  });
  // The posters come on at @in while the gauge, on from the start, shows the size of the print in slot "main", and its
  // mark the size of the one in slot "side": its definition says it reads them.
  const follows: LibraryDoc = {
    version: 1, id: 'ly-ab', kind: 'layout', name: 'Main and side', size: { w: 1920, h: 1080 }, cues: ['in'],
    params: [{ name: 'main', kind: 'test.print' }, { name: 'side', kind: 'test.print' }],
    elements: [
      poster('main', 400, 540, null, { slot: 'main', enter: { cue: 'in', preset: 'fade' } }),
      poster('side', 700, 540, null, { slot: 'side', enter: { cue: 'in', preset: 'fade' } }),
      gauge('bar', { x: 1200, y: 540, w: 800, h: 200, value: 3, marks: [{ value: 3, from: 'side' }], of: 'main' }),
    ],
  };
  test('an asset picked into a slot an element on from the start reads: it says the slot changes before the cue', async () => {
    for (const param of ['main', 'side']) {
      place('ly-ab', follows, {}, { in: 'second' }, { assetPick: { kind: 'arg', asset: PIC, path: 'L', param } });
      const t = S.canvasTarget(S.useStore.getState())!;
      assert.deepEqual(A.slotParts(t, 'L', param), [`L/${param}`, 'L/bar']);
      assert.equal(await A.dropAsset(PIC, { key: 'elm' }, null, 0, 0), true);
      assert.equal(said.length, 1, JSON.stringify(said));
      assert.match(said[0], new RegExp(`^${param} shows Elm for the whole scene, so it is no longer empty before @mid`));
    }
  });
});

describe("a chart's number, or a slot a gauge's mark reads, filled while parked on the cue its own part comes on at", () => {
  const said: string[] = [];
  const place = (ref: string, layout: LibraryDoc, args: Record<string, unknown>, cueMap: Record<string, string>, frames: Record<string, number>, parked: string, at: Record<string, unknown> = {}) => {
    said.length = 0;
    open(
      lesson({ s1: scene([{ id: 'L', type: 'instance', ref, x: 960, y: 540, w: 1920, h: 1080, ...base, args, cueMap } as unknown as InstanceEl], frames) }),
      { frame: frames[parked], parked, lastCoalesce: null, toast: null, assetPick: null, selection: [], flash: (m: string) => void said.push(m), ...at },
      { layouts: { [ref]: layout } },
    );
  };
  // Four bars, each with its number, on at @b1 to @b4.
  const bars: LibraryDoc = {
    version: 1, id: 'ly-bars4', kind: 'layout', name: 'Bars', size: { w: 1920, h: 1080 }, cues: ['b1', 'b2', 'b3', 'b4'],
    params: [1, 2, 3, 4].map((i) => ({ name: `value${i}`, kind: 'text' })) as LibraryDoc['params'],
    elements: [1, 2, 3, 4].flatMap((i) => [
      { id: `bar${i}`, type: 'shape', shape: 'rect', x: 300 * i, y: 600, w: 200, h: 400, ...base, heightOf: `value${i}`, enter: { cue: `b${i}`, preset: 'rise' } },
      { id: `value${i}`, type: 'text', x: 300 * i, y: 350, w: 200, h: 80, ...base, text: '0', size: 40, slot: `value${i}`, enter: { cue: `b${i}`, preset: 'fade' } },
    ]) as unknown as DocElement[],
  };
  const fill = (value4: string, set: string, to: string) => {
    place('ly-bars4', bars, { value1: '4', value2: '7', value3: '11', value4 }, { b1: 'c1', b2: 'c2', b3: 'c3', b4: 'c4' }, { c1: 10, c2: 20, c3: 30, c4: 40 }, 'c4');
    A.setSlotArg('L', set, to, `arg-L-${set}`);
  };
  test("a bar's number typed parked on its cue: the bars before it move only when the largest number changes", () => {
    // 11 stays the largest: only bar4 and its number change, and they come on at @c4.
    fill('6', 'value4', '8');
    assert.deepEqual(said, []);
    const t = S.canvasTarget(S.useStore.getState())!;
    // 12 is the largest now: every bar on screen before @c4 moves.
    fill('6', 'value4', '12');
    assert.equal(said.length, 1);
    assert.match(said[0], /^value4 changes for the whole scene, before @c4 too: /);
    // So when the largest is the one changed: 11 down to 9.
    fill('6', 'value3', '9');
    assert.match(said[0], /^value3 changes for the whole scene, before @c4 too: /);
    // Without the canvas from before, every bar counts.
    assert.deepEqual(A.slotParts(t, 'L', 'value4'), ['L/bar1', 'L/value1', 'L/bar2', 'L/value2', 'L/bar3', 'L/value3', 'L/bar4', 'L/value4']);
  });
  // The gauge on from the start, its second mark reading slot side2 and landing on @b2.
  const ab: LibraryDoc = {
    version: 1, id: 'ly-ab2', kind: 'layout', name: 'Main and sides', size: { w: 1920, h: 1080 }, cues: ['b1', 'b2'],
    params: [{ name: 'main', kind: 'test.print' }, { name: 'side1', kind: 'test.print' }, { name: 'side2', kind: 'test.print' }] as LibraryDoc['params'],
    elements: [
      poster('main', 300, 540, null, { slot: 'main' }),
      poster('side1', 600, 540, null, { slot: 'side1', enter: { cue: 'b1', preset: 'rise' } }),
      poster('side2', 900, 540, null, { slot: 'side2', enter: { cue: 'b2', preset: 'rise' } }),
      gauge('bar', { x: 1400, y: 540, w: 800, h: 200, value: 6, marks: [{ value: 0, cue: 'b1', from: 'side1' }, { value: 0, cue: 'b2', from: 'side2' }], of: 'main' }),
    ],
  };
  test("an asset put in a slot a part of an element reads: that part lands on its own cue, not with the element, as its definition says", () => {
    // Parked on the cue the second mark lands on: nothing that shows it is on before.
    place('ly-ab2', ab, {}, { b1: 'c1', b2: 'c2' }, { c1: 10, c2: 20 }, 'c2');
    A.setSlotAsset('L', 'side2', 'elm');
    assert.deepEqual(said, []);
    // Parked before it: it says when it lands.
    place('ly-ab2', ab, {}, { b1: 'c1', b2: 'c2' }, { c1: 10, c2: 20 }, 'c1');
    A.setSlotAsset('L', 'side2', 'elm');
    assert.deepEqual(said, ['Filled. It comes on at @c2; park there to see it.']);
    // A total with a cue of its own before the mark's shows the slot's print there.
    const early = { ...ab, cues: ['r', 'b1', 'b2'], elements: ab.elements.map((e) => (e.id === 'bar' ? { ...e, totalCue: 'r' } : e)) } as LibraryDoc;
    place('ly-ab2', early, {}, { r: 'c0', b1: 'c1', b2: 'c2' }, { c0: 5, c1: 10, c2: 20 }, 'c1');
    A.setSlotAsset('L', 'side2', 'elm');
    assert.match(said[0], /^side2 shows Elm for the whole scene, so it is no longer empty before @c1/);
  });
  // The idea on with the layout, the support at the layout's own cue, which comes a beat after.
  const idea: LibraryDoc = {
    version: 1, id: 'ly-idea', kind: 'layout', name: 'Key idea', size: { w: 1920, h: 1080 }, cues: ['s'],
    params: [{ name: 'idea', kind: 'text' }, { name: 'support', kind: 'text' }] as LibraryDoc['params'],
    elements: [
      { id: 'idea', type: 'text', x: 960, y: 400, w: 1200, h: 120, ...base, text: 'idea', size: 60, slot: 'idea' },
      { id: 'support', type: 'text', x: 960, y: 700, w: 1200, h: 80, ...base, text: 'support', size: 40, slot: 'support', enter: { cue: 's', preset: 'fade' } },
    ] as unknown as DocElement[],
  };
  test("a slot whose part comes on a beat after the cue the playhead is on: a moment after that cue, and nothing parked there", () => {
    const at = (frame: number, parked: string | null) => {
      place('ly-idea', idea, {}, {}, { c1: 30, c2: 120 }, 'c1', { frame, parked });
      S.useStore.getState().edit((d) => void (d.lesson!.scenes.s1.elements[0].enter = { cue: 'c1', preset: 'fade' }));
      const t = S.canvasTarget(S.useStore.getState())!;
      const on = A.comesOn(t, 'L/support')!;
      assert.ok(on.frame > 30 && on.frame < 120, JSON.stringify(on));
      A.setSlotArg('L', 'support', 'The plan', 'arg-L-support');
    };
    // The playhead on @c1's word, not parked.
    at(30, null);
    assert.deepEqual(said, ['Filled. It comes on a moment after @c1; park on @c1 to see it.']);
    // Parked on @c1: Stage parked there settles past it, so nothing is said.
    at(30, 'c1');
    assert.deepEqual(said, []);
    // Before @c1: it says the cue to park on, as before.
    at(10, null);
    assert.equal(said.length, 1);
    assert.match(said[0], /^Filled\. It comes on after @c1; park there to see it\.$/);
  });
});

describe('a part or a number or text slot of an instance edited while parked on a cue', () => {
  // A layout whose parts have no moves of their own: a poster, a text that is slot "head", a counter that is slot "n", a
  // rack, and a poster that comes on at the layout's own cue @late.
  const lay: LibraryDoc = {
    version: 1, id: 'ly-k', kind: 'layout', name: 'Keyword', size: { w: 1920, h: 1080 }, cues: ['late'],
    params: [{ name: 'head', kind: 'text', default: 'Go ahead' }, { name: 'n', kind: 'number' }],
    elements: [
      poster('k', 400, 540, 'elm'),
      { id: 'note', type: 'text', x: 1300, y: 300, w: 600, h: 100, ...base, text: 'Head', size: 60, slot: 'head' } as DocElement,
      { id: 'cnt', type: 'counter', x: 1300, y: 600, w: 200, h: 200, ...base, value: 2, label: 'n', slot: 'n' } as DocElement,
      rack('row', [{ pic: 'elm' }, { pic: 'oak' }], { y: 820, w: 1200, h: 460 }),
      poster('lt', 1500, 800, 'elm', { enter: { cue: 'late', preset: 'fade' } }),
    ],
  };
  const L = () => sc('s1').elements[0] as InstanceEl;
  const said: string[] = [];
  // Parked on @beat (f10), the instance on from the start; or as `extra` has it.
  const place = (at: Record<string, unknown> = {}, extra: Partial<InstanceEl> = {}) => {
    said.length = 0;
    open(
      lesson({ s1: scene([{ id: 'L', type: 'instance', ref: 'ly-k', x: 960, y: 540, w: 1920, h: 1080, ...base, args: {}, ...extra } as InstanceEl], { four: 5, beat: 10 }) }),
      { frame: 40, parked: 'beat', lastCoalesce: null, toast: null, flash: (m: string) => void said.push(m), ...at },
      { layouts: { 'ly-k': lay } },
    );
  };
  const end = () => S.useStore.getState().endCoalesce();

  test('a part dragged goes in the override, for the whole scene, and says so once a drag', () => {
    place();
    for (let i = 1; i <= 10; i++) A.patchElements([{ path: 'L/k', patch: { tf: { x: 400 + i * 10 } } }], 'move-1');
    end();
    assert.deepEqual(L().overrides, { k: { x: 500 } });
    assert.equal(L().steps, undefined);
    assert.deepEqual(said, ["The position of Elm changes for the whole scene, before @beat too: a part of a layout can't change at a cue. Detach Keyword to move it at @beat."]);
    // The next gesture says it again.
    A.patchElement('L/k', { tf: { x: 520 } }, 'move-2');
    end();
    assert.equal(said.length, 2);
  });

  test("a field of a list a plugin's element holds, a value and a size: each named, a held arrow's steps saying it once", () => {
    place();
    // As an inspector's rows set them: the one field on the one poster of the rack.
    const posters = (dim?: number, raise?: number) => [{ pic: 'elm', ...(dim ? { dim } : {}) }, { pic: 'oak', ...(raise ? { raise } : {}) }];
    for (let i = 1; i <= 4; i++) A.patchElement('L/row', { props: { posters: posters(i / 4) } }, 'prop-L/row-posters');
    end();
    assert.equal(said.length, 1);
    assert.match(said[0], /^The dim of .+ changes for the whole scene, before @beat too: a part of a layout can't change at a cue\. Detach Keyword to change it at @beat\.$/);
    A.patchElement('L/row', { props: { posters: posters(1, 0.5) } }, 'prop-L/row-posters-2');
    end();
    assert.match(said[1], /^The raise of /);
    A.patchElement('L/k', { tf: { scale: 1.5 }, props: { dim: 0.4 } }, 'k-3');
    end();
    assert.match(said[2], /^The size and dim of Elm change for the whole scene, before @beat too: .* Detach Keyword to change it at @beat\.$/);
  });

  test("a part that is a slot fills it, as before, and says so in the part's words", () => {
    place();
    A.patchElement('L/cnt', { props: { value: 7 } }, 'prop-L/cnt-value');
    end();
    assert.deepEqual([L().args, L().overrides], [{ n: 7 }, undefined]);
    assert.match(said[0], /^The value of .+ changes for the whole scene, before @beat too/);
  });

  test('says nothing where nothing shown changes, in base mode, before any cue, or where it comes on at the cue', () => {
    // The value it has already.
    place();
    A.patchElement('L/k', { tf: { x: 400 } }, 'x');
    A.patchElement('L/cnt', { props: { value: 2 } }, 'v');
    assert.deepEqual(said, []);
    // Each case asked before the next: `place` clears what was said.
    place({ baseEdit: true });
    A.patchElement('L/k', { tf: { x: 500 } }, 'x');
    assert.deepEqual(said, []);
    place({ frame: 0, parked: null });
    A.patchElement('L/k', { tf: { x: 500 } }, 'x');
    assert.deepEqual(said, []);
    // The instance comes on at the cue; a part that comes on at it, its cue mapped there.
    place({}, { enter: { cue: 'beat', preset: 'fade' } });
    A.patchElement('L/k', { tf: { x: 500 } }, 'x');
    assert.deepEqual(said, []);
    // A slot of it set there too.
    A.setSlotArg('L', 'n', 9, 'arg-L-n');
    assert.deepEqual([L().args, said], [{ n: 9 }, []]);
    place({}, { cueMap: { late: 'beat' } });
    A.patchElement('L/lt', { tf: { x: 900 } }, 'x');
    assert.deepEqual(said, []);
    assert.deepEqual(L().overrides, { lt: { x: 900 } });
    // Mapped to the cue before, it was on screen before @beat: said.
    place({}, { cueMap: { late: 'four' } });
    A.patchElement('L/lt', { tf: { x: 900 } }, 'x');
    assert.equal(said.length, 1);
  });

  test("a number or text slot set from the inspector's Slots: for the whole scene, said once for a field's keystrokes", () => {
    place();
    for (const v of ['S', 'St', 'Stop']) A.setSlotArg('L', 'head', v, 'arg-L-head');
    end();
    assert.deepEqual(L().args, { head: 'Stop' });
    assert.deepEqual(said, ["head changes for the whole scene, before @beat too: a slot can't change at a cue. Detach Keyword to change it at @beat."]);
    // Back to its default: what it shows changes, so it is said again.
    A.setSlotArg('L', 'head', undefined, 'arg-L-head-2');
    assert.deepEqual(L().args, {});
    assert.equal(said.length, 2);
    // Filled with what it shows already: nothing to say.
    A.setSlotArg('L', 'head', 'Go ahead', 'arg-L-head-3');
    A.setSlotArg('L', 'n', 2, 'arg-L-n');
    assert.equal(said.length, 2);
    assert.deepEqual(L().args, { head: 'Go ahead', n: 2 });
    A.setSlotArg('L', 'n', 3, 'arg-L-n-2');
    assert.equal(said[2], "n changes for the whole scene, before @beat too: a slot can't change at a cue. Detach Keyword to change it at @beat.");
  });

  test('slotShown reads a slot passed through from the one around it there, else its default, else its element', () => {
    const inner: LibraryDoc = { ...lay, id: 'cp-in', kind: 'component', name: 'In', cues: [] };
    const outer: LibraryDoc = {
      version: 1, id: 'ly-out', kind: 'layout', name: 'Out', size: { w: 1920, h: 1080 }, cues: [], params: [{ name: 'top', kind: 'text', default: 'Outer default' }, { name: 'num', kind: 'number' }],
      elements: [{ id: 'n', type: 'instance', ref: 'cp-in', x: 960, y: 540, w: 1920, h: 1080, ...base, args: { head: { $param: 'top' }, n: { $param: 'num' } } } as InstanceEl],
    };
    open(lesson({ s1: scene([{ id: 'O', type: 'instance', ref: 'ly-out', x: 960, y: 540, w: 1920, h: 1080, ...base, args: { num: 5 } } as InstanceEl]) }), {}, { components: { 'cp-in': inner }, layouts: { 'ly-out': outer } });
    const t = S.canvasTarget(S.useStore.getState())!;
    assert.equal(A.slotShown(t, 'O/n', 'head'), 'Outer default');
    assert.equal(A.slotShown(t, 'O/n', 'n'), 5);
    assert.equal(A.slotShown(t, 'O', 'top'), 'Outer default');
    // Unfilled with no default: what its element holds.
    open(lesson({ s1: scene([{ id: 'K', type: 'instance', ref: 'ly-k', x: 960, y: 540, w: 1920, h: 1080, ...base, args: {} } as InstanceEl]) }), {}, { layouts: { 'ly-k': lay } });
    assert.equal(A.slotShown(S.canvasTarget(S.useStore.getState())!, 'K', 'n'), 2);
    // Passed on to an instance inside, with no default of its own: what that one shows for it, its default or element.
    const bare: LibraryDoc = { ...outer, id: 'ly-bare', params: [{ name: 'top', kind: 'text' }, { name: 'num', kind: 'number' }] };
    open(lesson({ s1: scene([{ id: 'O', type: 'instance', ref: 'ly-bare', x: 960, y: 540, w: 1920, h: 1080, ...base, args: {} } as InstanceEl]) }), {}, { components: { 'cp-in': inner }, layouts: { 'ly-bare': bare } });
    const t2 = S.canvasTarget(S.useStore.getState())!;
    assert.deepEqual([A.slotShown(t2, 'O', 'top'), A.slotShown(t2, 'O', 'num')], ['Go ahead', 2]);
  });

  // A component "Big number" (a text that is slot "label", and a caption), and a layout "Totals" holding one.
  const big: LibraryDoc = {
    version: 1, id: 'cp-big', kind: 'component', name: 'Big number', size: { w: 1920, h: 1080 }, cues: [],
    params: [{ name: 'label', kind: 'text', default: 'Score' }],
    elements: [
      { id: 'lbl', type: 'text', x: 960, y: 300, w: 600, h: 100, ...base, text: 'Label', size: 60, slot: 'label' } as DocElement,
      { id: 'cap', type: 'text', x: 960, y: 700, w: 600, h: 100, ...base, text: 'Delta', size: 40 } as DocElement,
    ],
  };
  const totals: LibraryDoc = {
    version: 1, id: 'ly-tot', kind: 'layout', name: 'Totals', size: { w: 1920, h: 1080 }, cues: [], params: [],
    elements: [{ id: 'totA', type: 'instance', ref: 'cp-big', x: 480, y: 540, w: 960, h: 540, ...base, args: {} } as InstanceEl],
  };
  const inst = (id: string, ref: string) => ({ id, type: 'instance', ref, x: 960, y: 540, w: 1920, h: 1080, ...base, args: {} }) as InstanceEl;
  /** Parked on @beat with Keyword (L), Big number (M) and Totals (T) on from the start. */
  const placeAll = () => {
    said.length = 0;
    open(
      lesson({ s1: scene([inst('L', 'ly-k'), inst('M', 'cp-big'), inst('T', 'ly-tot')], { four: 5, beat: 10 }) }),
      { frame: 40, parked: 'beat', lastCoalesce: null, toast: null, flash: (m: string) => void said.push(m) },
      { layouts: { 'ly-k': lay, 'ly-tot': totals }, components: { 'cp-big': big } },
    );
  };
  const partSaid = () => said.filter((m) => / for the whole scene, /.test(m));

  test("an undo starts a step: the same edit made again after it is said again, as after a redo", () => {
    place();
    A.setSlotArg('L', 'n', 5, 'arg-L-n');
    end();
    S.useStore.getState().undo();
    A.setSlotArg('L', 'n', 6, 'arg-L-n');
    end();
    A.setSlotArg('L', 'n', 7, 'arg-L-n-2');
    end();
    assert.equal(partSaid().length, 3);
    // A part's drag, undone and made again; then redone, and made again.
    place();
    A.patchElement('L/k', { tf: { x: 500 } }, 'move-1');
    end();
    S.useStore.getState().undo();
    A.patchElement('L/k', { tf: { x: 510 } }, 'move-2');
    end();
    assert.equal(partSaid().length, 2);
    S.useStore.getState().undo();
    S.useStore.getState().redo();
    A.patchElement('L/k', { tf: { x: 520 } }, 'move-3');
    end();
    assert.equal(partSaid().length, 3);
  });

  test('one gesture says it once, though what it changes grows as it goes: a drag that moves a part, then sizes it', () => {
    place();
    A.patchElement('L/k', { tf: { x: 500 } }, 'move-1');
    A.patchElement('L/k', { tf: { x: 500, w: 300 } }, 'move-1');
    end();
    assert.equal(said.length, 1);
    assert.match(said[0], /^The position of Elm changes/);
    assert.deepEqual(L().overrides?.k?.w, 300);
  });

  test("a slot of an instance inside a layout's: the flash says to detach the layout, then that one", () => {
    placeAll();
    A.setSlotArg('T/totA', 'label', 'Me', 'arg-T/totA-label');
    end();
    assert.deepEqual(said, ["label changes for the whole scene, before @beat too: a slot can't change at a cue. Detach Totals, then Big number, to change it at @beat."]);
    // The one inside moved, as a part of the layout: detaching the layout lets it move at a cue.
    A.patchElement('T/totA', { tf: { x: 700 } }, 'move-1');
    end();
    assert.equal(said[1], "The position of Big number changes for the whole scene, before @beat too: a part of a layout can't change at a cue. Detach Totals to move it at @beat.");
  });

  test('parts of two instances in one edit: each instance named, and a typed text part by the words it had', () => {
    placeAll();
    A.patchElements([{ path: 'L/k', patch: { tf: { x: 500 } } }, { path: 'M/cap', patch: { tf: { x: 300 } } }], 'align-1');
    end();
    assert.deepEqual(said, [
      "The position of Elm and “Delta” changes for the whole scene, before @beat too: a part of a component or layout can't change at a cue. Detach Keyword and Big number to move them at @beat.",
    ]);
    // The first keystroke: named "Delta", not "D".
    for (const text of ['D', 'Do', 'Dor']) A.patchElement('M/cap', { props: { text } }, 'prop-M/cap-text');
    end();
    assert.deepEqual(said.slice(1), ["The text of “Delta” changes for the whole scene, before @beat too: a part of a component can't change at a cue. Detach Big number to change it at @beat."]);
  });
});

