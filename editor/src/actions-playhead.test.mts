// Editor actions against the real store: the playhead, parking, locked elements, moves put back. Run from the package folder:
//   node scripts/test.mjs actions-playhead
import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';
import type { DocElement, InstanceEl, LibraryDoc } from '../../src/doc/types.ts';
import { A, D, N, PIC, S, ST, base, doc, gauge, lesson, opener, poster, posterHeight, rack, sc, scene, type GaugeEl } from './actions-fixtures.ts';

let flash = '';
const open = opener((m) => void (flash = m));

beforeEach(() => {
  flash = '';
});

describe('the playhead', () => {
  const comp = (id: string, cues: string[]): LibraryDoc => ({ version: 1, id, kind: 'component', name: id, size: { w: 600, h: 600 }, cues, params: [], elements: [poster(`${id}-c`, 300, 300, 'K')] });
  const inst = (ref: string): InstanceEl => ({ id: 'i', type: 'instance', ref, x: 960, y: 540, w: 600, h: 600, ...base, args: {} });
  test('Edit master and back: the Stage is where it was, parked on the same cue', () => {
    open(lesson({ s1: scene([inst('cp-a'), poster('c', 200, 200, 'K')], { a: 120, b: 200 }) }), { trail: [], libSel: { layout: null, component: null } }, { components: { 'cp-a': comp('cp-a', ['go']) } });
    S.useStore.getState().park('a');
    const at = S.useStore.getState().frame;
    N.openMaster('component', 'cp-a');
    assert.deepEqual([S.useStore.getState().mode, S.useStore.getState().frame, S.useStore.getState().parked], ['components', 0, null]);
    N.goCrumb(0);
    const s = S.useStore.getState();
    assert.deepEqual([s.mode, s.frame, s.parked], ['stage', at, 'a']);
    assert.equal(S.activeCue(s, S.canvasTarget(s)), 'a');
  });
  test('back on Stage, a parked cue the scene no longer has is let go', () => {
    open(lesson({ s1: scene([inst('cp-a')], { a: 120 }) }), { frame: 140, parked: 'a', trail: [], libSel: { layout: null, component: null } }, { components: { 'cp-a': comp('cp-a', []) } });
    N.openMaster('component', 'cp-a');
    S.useStore.setState({ doc: { ...doc(), lesson: lesson({ s1: scene([inst('cp-a')], { b: 120 }) }) } } as never);
    N.goCrumb(0);
    assert.deepEqual([S.useStore.getState().frame, S.useStore.getState().parked], [140, null]);
  });
  test('another doc or scene starts parked nowhere, and Ctrl+D there takes no cue from the last one', () => {
    open(lesson({ s1: scene([]) }), { mode: 'components', libSel: { layout: null, component: 'cp-a' } }, { components: { 'cp-a': comp('cp-a', ['l1', 'l2']), 'cp-b': comp('cp-b', ['go']) } });
    S.useStore.getState().park('l2');
    N.openLib('component', 'cp-b');
    assert.equal(S.useStore.getState().parked, null);
    S.useStore.getState().select(['cp-b-c']);
    A.duplicateSelection();
    assert.equal(doc().library.components['cp-b'].elements[1].enter, undefined);
    open(lesson({ s1: scene([], { hook: 60 }), s2: scene([poster('b', 300, 300, 'K')], { x: 30 }) }));
    S.useStore.getState().park('hook');
    S.useStore.getState().setScene('s2');
    assert.deepEqual([S.useStore.getState().frame, S.useStore.getState().parked], [0, null]);
    S.useStore.getState().select(['b']);
    A.duplicateSelection();
    assert.equal(sc('s2').elements[1].enter, undefined);
  });
});

describe('something added comes on where the playhead is parked', () => {
  const s = () => S.useStore.getState();
  const added = () => {
    A.addElements([A.newElement('pill', 900, 500)]);
    return sc('s1').elements.at(-1)!.enter?.cue ?? 'base';
  };
  test('on the cue parked on, though another cue shares its word', () => {
    open(lesson({ s1: scene([], { twoa: 30, twob: 30, three: 90 }) }));
    s().park('twoa');
    assert.equal(added(), 'twoa');
    s().parkStep(1);
    assert.equal(added(), 'twob');
  });
  test('in the base at the scene start, though the first cue is on the first word; on it parked there', () => {
    open(lesson({ s1: scene([], { first: 0, next: 60 }) }));
    assert.equal(added(), 'base', 'the scene opened');
    s().parkStep(1);
    assert.equal(s().parked, 'first');
    assert.equal(added(), 'first');
    s().parkStep(-1);
    assert.equal(added(), 'base', 'parked back at the start');
    s().park('next');
    s().setBaseEdit(true);
    assert.equal(added(), 'base', 'editing base');
  });
  test('`,` from a playhead past a cue parks on that cue, and `.` past the last cue stays', () => {
    open(lesson({ s1: scene([], { one: 30, two: 90 }) }));
    s().setFrame(120);
    s().parkStep(-1);
    assert.equal(s().parked, 'two', 'back to the cue just passed, not the one before it');
    s().setFrame(120);
    s().parkStep(1);
    assert.deepEqual([s().parked, s().frame], [null, 120], 'no cue ahead');
    s().setFrame(60);
    s().parkStep(1);
    assert.equal(s().parked, 'two');
    s().parkStep(-1);
    assert.equal(s().parked, 'one', 'parked, back is the one before');
  });
  test('Home at the scene start lets go of a cue on the first word: an add goes in the base', () => {
    open(lesson({ s1: scene([], { first: 0, next: 60 }) }));
    s().parkStep(1);
    assert.deepEqual([s().parked, s().frame], ['first', 0]);
    // Home, the transport's ⏮ and a library doc's "base" (App.tsx, Canvas.tsx, LibraryMode.tsx).
    s().setFrame(0);
    assert.equal(s().parked, null);
    assert.equal(added(), 'base');
  });
});

describe('parked on one of two cues on one word, an edit shows', () => {
  const s = () => S.useStore.getState();
  // Moved at @a and at @b, both on the word at 30. A frame's moves play in list order, so @b's draws over @a's.
  const pill = (extra: Partial<DocElement> = {}) =>
    ({ id: 'p', type: 'pill', x: 100, y: 500, w: 300, h: 80, ...base, text: 'P', tone: 'accent', size: 40, steps: [
      { id: 'sa', cue: 'a', set: { x: 300 }, props: { text: 'A' } },
      { id: 'sb', cue: 'b', set: { x: 500 }, props: { text: 'B' } },
    ], ...extra }) as unknown as DocElement;
  const drawn = () => {
    const el = sc('s1').elements[0];
    const st = ST.elementState(el, { frame: 190, fps: 30, cue: S.canvasTarget(s())!.cueFrame });
    return { x: Math.round(st.tf.x), y: Math.round(st.tf.y), text: (ST.applyProps(el, st.props) as { text: string }).text };
  };
  const steps = () => Object.fromEntries((sc('s1').elements[0].steps ?? []).map((x) => [x.cue, { ...x.set, ...x.props }]));
  test('a nudge or a prop parked on the earlier cue goes in the later move that draws it', () => {
    open(lesson({ s1: scene([pill()], { a: 30, b: 30, c: 200 }) }));
    s().park('a');
    s().select(['p']);
    assert.deepEqual(drawn(), { x: 500, y: 500, text: 'B' });
    A.nudge(100, 0);
    assert.equal(drawn().x, 600, 'drawn 100 px right of where it was drawn');
    A.patchElement('p', { props: { text: 'C' } });
    assert.equal(drawn().text, 'C');
    assert.deepEqual(steps(), { a: { x: 300, text: 'A' }, b: { x: 600, text: 'C' } });
  });
  test('a field no move on the word sets goes in the cue parked on', () => {
    open(lesson({ s1: scene([pill()], { a: 30, b: 30, c: 200 }) }));
    s().park('a');
    s().select(['p']);
    A.nudge(0, 40);
    assert.deepEqual(drawn(), { x: 500, y: 540, text: 'B' });
    assert.deepEqual(steps(), { a: { x: 300, y: 540, text: 'A' }, b: { x: 500, text: 'B' } });
  });
  test('parked on the later cue, or with its move first in the list, the cue parked on draws it and takes the edit', () => {
    open(lesson({ s1: scene([pill()], { a: 30, b: 30, c: 200 }) }));
    s().park('b');
    s().select(['p']);
    A.nudge(100, 0);
    assert.deepEqual(steps(), { a: { x: 300, text: 'A' }, b: { x: 600, text: 'B' } });
    const flipped = pill();
    flipped.steps!.reverse();
    open(lesson({ s1: scene([flipped], { a: 30, b: 30, c: 200 }) }));
    s().park('a');
    s().select(['p']);
    assert.equal(drawn().x, 300);
    A.nudge(100, 0);
    assert.deepEqual([drawn().x, steps().a.x, steps().b.x], [400, 400, 500]);
  });
  test('set back to what the earlier move shows, the later move lets go of it', () => {
    open(lesson({ s1: scene([pill()], { a: 30, b: 30, c: 200 }) }));
    s().park('a');
    s().select(['p']);
    A.patchElement('p', { tf: { x: 300 } });
    assert.equal(drawn().x, 300);
    assert.deepEqual(steps(), { a: { x: 300, text: 'A' }, b: { text: 'B' } });
  });
});

describe('a Layers match in another scene', () => {
  const s2 = () => {
    const sc2 = scene([poster('a', 300, 300, 'x'), poster('b', 900, 300, 'y', { enter: { cue: 'late', preset: 'rise' } }), poster('c', 900, 700, 'z', { enter: { cue: 'shelf', preset: 'rise' } })], { early: 30, late: 200 });
    sc2.cues.shelf = {};
    open(lesson({ s1: scene([], { x: 30 }), s2: sc2 }), { frame: 40, parked: 'x' });
  };
  test('opens its scene parked on the cue it enters on, where it is on the stage rather than a ghost', () => {
    s2();
    A.openLayer('s2', 'b');
    const s = S.useStore.getState();
    assert.deepEqual([s.sceneId, s.selection, s.parked], ['s2', ['b'], 'late']);
    const t = S.canvasTarget(s)!;
    assert.equal(ST.elementState(sc('s2').elements[1], { frame: s.frame, fps: 30, cue: t.cueFrame }).visible, true);
  });
  test('one on from the start, or waiting on a cue on the shelf, leaves the playhead at the start', () => {
    for (const id of ['a', 'c']) {
      s2();
      A.openLayer('s2', id);
      const s = S.useStore.getState();
      assert.deepEqual([s.sceneId, s.selection, s.parked, s.frame], ['s2', [id], null, 0]);
    }
  });
  test("one whose entrance a delay starts after a later cue opens parked on that cue, and one before every cue on the first, where each is on", () => {
    // @poster f51, @hits f77: d comes on 30 frames after @poster, at f81, after @hits; e 40 before it, at f11.
    const sc2 = scene(
      [poster('d', 300, 300, 'x', { enter: { cue: 'poster', preset: 'rise', delay: 30 } }), poster('e', 900, 300, 'y', { enter: { cue: 'poster', preset: 'rise', delay: -40 } })],
      { poster: 51, hits: 77, late: 200 },
    );
    for (const [id, cue] of [['d', 'hits'], ['e', 'poster']]) {
      open(lesson({ s1: scene([], { x: 30 }), s2: structuredClone(sc2) }), { frame: 40, parked: 'x' });
      A.openLayer('s2', id);
      const s = S.useStore.getState();
      assert.deepEqual([s.selection, s.parked], [[id], cue]);
      const t = S.canvasTarget(s)!;
      assert.equal(ST.elementState(sc('s2').elements.find((e) => e.id === id)!, { frame: s.frame, fps: 30, cue: t.cueFrame }).visible, true);
    }
  });
  test('a poster filled before it comes on says where to park to see it: after the cue a delay starts its entrance after', async () => {
    const at = (delay: number) =>
      open(lesson({ s1: scene([poster('d', 300, 300, 'x', { enter: { cue: 'poster', preset: 'rise', delay } })], { poster: 51, hits: 77, late: 200 }) }), { assetPick: null, selection: [], lastCoalesce: null });
    at(30);
    assert.equal(await A.dropAsset(PIC, { key: 'K' }, 'd', 300, 300), true);
    assert.equal(flash, 'Filled. It comes on after @hits, by its delay; park there to see it.');
    at(10);
    assert.equal(await A.dropAsset(PIC, { key: 'K' }, 'd', 300, 300), true);
    assert.equal(flash, 'Filled. It comes on at @poster; park there to see it.');
  });
});

describe('a locked element in a selection', () => {
  // A text and a poster, a locked pill and a locked poster (picked in Layers), on screen from the start; parked on @m.
  const els = (): DocElement[] => [
    { id: 'tx', type: 'text', x: 400, y: 200, w: 400, h: 100, ...base, text: 'Board', size: 60 } as DocElement,
    poster('c', 1400, 600, 'x', { steps: [{ id: 'cm', cue: 'm', set: { y: 500 } }] }),
    { id: 'lk', type: 'pill', x: 960, y: 900, w: 300, h: 80, ...base, text: 'Kept', tone: 'good', locked: true } as DocElement,
    poster('lc', 960, 400, 'y', { locked: true, steps: [{ id: 'lm', cue: 'm', set: { y: 300 } }] }),
  ];
  const setup = (selection: string[]) => open(lesson({ s1: scene(els(), { m: 10, n: 100 }) }), { frame: 40, parked: 'm', selection });
  const el = (id: string) => sc('s1').elements.find((e) => e.id === id)!;
  const kept = () => assert.deepEqual([el('lk'), el('lc')], els().slice(2));
  const t = () => S.canvasTarget(S.useStore.getState())!;

  test('a drag or a nudge moves the rest and leaves it where it is; the selection keeps it', () => {
    setup(['tx', 'lk']);
    // What the stage drags of a selection: not a locked element, nor a part of a locked instance.
    assert.deepEqual(A.unlocked(t(), ['tx', 'lk', 'lk/p', 'c', 'i/p']), ['tx', 'c', 'i/p']);
    A.nudge(10, 0);
    assert.deepEqual(el('tx').steps!.map((x) => [x.cue, x.set]), [['m', { x: 410 }]]);
    kept();
    assert.deepEqual(S.useStore.getState().selection, ['tx', 'lk']);
  });

  test('the group box goes round the rest, and moves and scales only them', () => {
    setup(['tx', 'c', 'lk']);
    const g = A.groupOf(t(), ['tx', 'c', 'lk'], 'm')!;
    assert.deepEqual(g.items.map((x) => x.id), ['tx', 'c']);
    A.transformGroup(g, { dx: 50 });
    A.transformGroup(A.groupOf(t(), ['tx', 'c', 'lk'], 'm')!, { f: 0.5, ax: 450, ay: 200 });
    assert.deepEqual(el('tx').steps!.map((x) => [x.cue, x.set]), [['m', { x: 450, scale: 0.5 }]]);
    kept();
    // One selected is no group, nor one left beside a locked one, nor a selection that is all locked.
    assert.equal(A.groupOf(t(), ['tx'], 'm'), null);
    assert.equal(A.groupOf(t(), ['tx', 'lk'], 'm'), null);
    assert.equal(A.groupOf(t(), ['lk', 'lc'], 'm'), null);
  });

  test('nudged with nothing else, it stays, and a flash says why', () => {
    setup(['lk']);
    A.nudge(10, 0);
    kept();
    assert.equal(flash, '“Kept” is locked, so it stays as it is: unlock it in Layers to move it.');
    setup(['lk', 'lc']);
    A.nudge(0, 10);
    kept();
    assert.match(flash, /^“Kept” and .* are locked, so they stay as they are: unlock them in Layers to move them\.$/);
  });

  test('spaced with two left beside it, nothing moves and a flash says why', () => {
    setup(['tx', 'c', 'lk']);
    const before = [el('tx'), el('c')];
    A.alignMany(['tx', 'c', 'lk'], 'h');
    A.alignMany(['tx', 'c', 'lk'], 'v');
    assert.deepEqual([el('tx'), el('c')], before);
    kept();
    assert.equal(flash, 'Spacing takes three or more, and “Kept” is locked: unlock it in Layers to space it with the rest.');
    setup(['tx', 'c']);
    A.alignMany(['tx', 'c'], 'h');
    assert.deepEqual([el('tx'), el('c')], before);
    assert.equal(flash, 'Spacing takes three or more.');
  });

  test('lined up, the rest line up to it and it stays put; one left beside it is enough', () => {
    // The pill is 300 by 80 about (960, 900); the text 400 by 100.
    const to = { l: { x: 1010 }, c: { x: 960 }, r: { x: 910 }, t: { y: 910 }, m: { y: 900 }, b: { y: 890 } };
    for (const m of ['l', 'c', 'r', 't', 'm', 'b'] as const) {
      setup(['tx', 'lk']);
      A.alignMany(['tx', 'lk'], m);
      assert.deepEqual(el('tx').steps!.map((x) => [x.cue, x.set]), [['m', to[m]]], m);
      kept();
      assert.equal(flash, '');
    }
    // Two locked: the box around both, the poster as it stands at @m (y 300, not its base 400).
    setup(['tx', 'lk', 'lc']);
    A.alignMany(['tx', 'lk', 'lc'], 't');
    assert.deepEqual(el('tx').steps!.map((x) => [x.cue, x.set]), [['m', { y: 300 - posterHeight(200) / 2 + 50 }]]);
    kept();
  });

  test('lined up with none locked, they line up to the box around them all, as before', () => {
    // The text's left edge, 200.
    setup(['tx', 'c']);
    A.alignMany(['tx', 'c'], 'l');
    assert.deepEqual(el('c').steps!.map((x) => [x.cue, x.set]), [['m', { y: 500, x: 300 }]]);
    assert.equal(el('tx').steps, undefined);
  });

  test('lined up with nothing it can move, or only one and nothing locked, nothing moves and a flash says why', () => {
    setup(['lk', 'lc']);
    A.alignMany(['lk', 'lc'], 'c');
    kept();
    assert.match(flash, /^“Kept” and .* are locked, so they stay as they are: unlock them in Layers to move them\.$/);
    setup(['tx', 'i/p']);
    A.alignMany(['tx', 'i/p'], 'c');
    assert.equal(el('tx').steps, undefined);
    assert.equal(flash, 'Lining up takes two or more.');
  });

  test('what the inspector does to several leaves it as it is', () => {
    // Lined up to the left of the locked ones: the pill's edge, 810, which is further left than the poster's.
    setup(['tx', 'c', 'lk', 'lc']);
    A.alignMany(['tx', 'c', 'lk', 'lc'], 'l');
    assert.deepEqual(el('c').steps!.map((x) => [x.cue, x.set]), [['m', { y: 500, x: 910 }]]);
    assert.deepEqual(el('tx').steps!.map((x) => [x.cue, x.set]), [['m', { x: 1010 }]]);
    kept();
    setup(['tx', 'lk']);
    A.fillFrame(['tx', 'lk']);
    assert.ok(el('tx').steps?.length);
    kept();
    setup(['tx', 'c', 'lk', 'lc']);
    A.setEnterMany(['tx', 'c', 'lk', 'lc'], 'fade', 'm', 6);
    A.setExitMany(['tx', 'c', 'lk', 'lc'], 'fade', 'n', 6);
    assert.deepEqual([el('tx').enter?.cue, el('c').exit?.cue], ['m', 'n']);
    kept();
    setup(['c', 'lc']);
    A.backAtNextCueMany(['c', 'lc'], 'm');
    assert.deepEqual(el('c').steps!.map((x) => [x.cue, x.set]), [['m', { y: 500 }], ['n', { y: 600 }]]);
    kept();
    // All of them locked: nothing changes, and the flash says why.
    setup(['lk', 'lc']);
    A.setEnterMany(['lk', 'lc'], 'fade', 'm', 6);
    kept();
    assert.match(flash, /are locked, so they stay as they are: unlock them in Layers to change them\.$/);
  });

  test('selected alone, the stage draws no resize, turn or line-end handles on it, only its outline', () => {
    setup(['lk']);
    assert.deepEqual([A.withHandles(t(), ['lk']), A.withHandles(t(), ['lk/p']), A.withHandles(t(), ['tx']), A.withHandles(t(), ['tx', 'c'])], [null, null, 'tx', null]);
  });
  test('a part two instances deep has no handles: a drag there would write nothing, as no use overrides it', () => {
    const inner: LibraryDoc = { version: 1, id: 'cp-in', kind: 'component', name: 'In', size: { w: 700, h: 150 }, cues: [], params: [], elements: [{ id: 'pill', type: 'pill', x: 350, y: 75, w: 300, h: 100, ...base, text: 'X' } as DocElement] };
    const lay: LibraryDoc = { version: 1, id: 'ly-m', kind: 'layout', name: 'M', size: { w: 1920, h: 1080 }, cues: [], params: [], elements: [{ id: 'mid', type: 'instance', ref: 'cp-in', x: 510, y: 885, w: 620, h: 132.86, ...base, args: {} } as InstanceEl] };
    open(lesson({ s1: scene([{ id: 'L', type: 'instance', ref: 'ly-m', x: 960, y: 540, w: 1920, h: 1080, ...base, args: {} } as InstanceEl]) }), {}, { components: { 'cp-in': inner }, layouts: { 'ly-m': lay } });
    const t = S.canvasTarget(S.useStore.getState())!;
    assert.deepEqual([A.withHandles(t, ['L']), A.withHandles(t, ['L/mid']), A.withHandles(t, ['L/mid/pill'])], ['L', 'L/mid', null]);
    // As the drag would: nothing written.
    A.patchElement('L/mid/pill', { tf: { x: 400 } });
    assert.equal(sc('s1').elements[0].type === 'instance' && (sc('s1').elements[0] as InstanceEl).overrides, undefined);
  });

  test('Make component and Make layout leave it in the scene as it is, and say so', () => {
    setup(['tx', 'lk']);
    A.extractToLibrary('component', 'Made');
    const made = Object.values(doc().library.components)[0];
    assert.deepEqual(made.elements.map((e) => e.id), ['tx']);
    assert.deepEqual(sc('s1').elements.map((e) => (e.type === 'instance' ? e.ref : e.id)), [made.id, 'c', 'lk', 'lc']);
    kept();
    assert.match(flash, /^Saved "Made" to components\. “Kept” is locked, so it stays in the scene\.$/);
    // All of them locked: no doc, and the flash says why.
    setup(['lk', 'lc']);
    A.extractToLibrary('layout', 'None');
    assert.deepEqual([Object.keys(doc().library.layouts), sc('s1').elements.length], [[], 4]);
    assert.match(flash, /are locked, so they stay as they are: unlock them in Layers to make a layout from them\.$/);
  });

  test("selected alone, its own inspector's Fill frame fills with it; Delete deletes the selection, locked ones included", () => {
    setup(['lk']);
    A.fillFrame(['lk']);
    assert.ok(el('lk').steps?.length);
    setup(['tx', 'lk']);
    A.deleteSelection();
    assert.deepEqual(sc('s1').elements.map((e) => e.id), ['c', 'lc']);
  });
});

describe('a gesture that moves some and changes the start of others', () => {
  // Parked on @lands: the poster is on screen and gets a move; the box comes on there, so its base changes.
  const lands = () =>
    open(
      lesson({
        s1: scene(
          [
            poster('wb', 960, 300, 'x', { name: 'Top panel' }),
            { id: 'bm', type: 'shape', shape: 'rect', x: 960, y: 600, w: 600, h: 200, ...base, name: 'Sum box', enter: { cue: 'lands', preset: 'fade' } } as DocElement,
            poster('hj', 1500, 800, 'y', { name: 'Side note', enter: { cue: 'head', preset: 'rise' } }),
          ],
          { lands: 60, head: 200 },
        ),
      }),
      { frame: 70, parked: 'lands', selection: ['wb', 'bm'] },
    );
  const el = (id: string) => sc('s1').elements.find((e) => e.id === id)!;
  test('a group drag says which moved at the cue and which had its start changed', () => {
    lands();
    A.transformGroup(A.groupOf(S.canvasTarget(S.useStore.getState())!, ['wb', 'bm'], 'lands')!, { dy: -100 });
    A.flashWhereEdited(['wb', 'bm']);
    assert.deepEqual(el('wb').steps!.map((x) => [x.cue, x.set.y]), [['lands', 200]]);
    assert.deepEqual([el('bm').y, el('bm').steps], [500, undefined]);
    assert.equal(flash, 'Top panel moves at @lands; Sum box enters there, so its start changed.');
  });
  test("parked on one of two cues on a word, a change that went in the other's move is said at that cue", () => {
    // @also is on @lands' word, and Top panel's move there sets y: a change to its y goes in that move, as drawn.
    const also = () =>
      open(
        lesson({
          s1: scene(
            [
              poster('wb', 960, 300, 'x', { name: 'Top panel', steps: [{ id: 'm1', cue: 'also', set: { y: 250 } }] }),
              { id: 'bm', type: 'shape', shape: 'rect', x: 960, y: 600, w: 600, h: 200, ...base, name: 'Sum box', enter: { cue: 'lands', preset: 'fade' } } as DocElement,
            ],
            { lands: 60, also: 60 },
          ),
        }),
        { frame: 70, parked: 'lands', selection: ['wb', 'bm'] },
      );
    also();
    const before = sc('s1').elements;
    A.transformGroup(A.groupOf(S.canvasTarget(S.useStore.getState())!, ['wb', 'bm'], 'lands')!, { dy: -100 });
    A.flashWhereEdited(['wb', 'bm'], { before });
    assert.deepEqual(el('wb').steps!.map((x) => [x.cue, x.set]), [['also', { y: 150 }]]);
    assert.equal(flash, 'Top panel moves at @also; Sum box enters at @lands, so its start changed.');
    // A nudge sideways too: x, which no move on the word sets, goes in the move at the cue parked on.
    also();
    A.nudge(10, -10);
    assert.deepEqual(el('wb').steps!.map((x) => [x.cue, x.set]), [['also', { y: 240 }], ['lands', { x: 970 }]]);
    assert.equal(flash, 'Top panel moves at @lands and @also; Sum box enters at @lands, so its start changed.');
    // Fill frame as well.
    also();
    A.fillFrame(['wb', 'bm']);
    assert.match(flash, /\. Top panel moves at @lands and @also; Sum box enters at @lands, so its start changed\.$/);
  });
  test('so does a nudge, naming a later entrance by its cue; all moves, nothing is said', () => {
    lands();
    S.useStore.setState({ selection: ['wb', 'bm', 'hj'] } as never);
    A.nudge(0, -10);
    assert.equal(flash, 'Top panel moves at @lands; Sum box enters there, Side note enters at @head, so their starts changed.');
    flash = '';
    open(lesson({ s1: scene([poster('a', 300, 300, 'x'), poster('b', 900, 300, 'y')], { m: 10 }) }), { frame: 40, parked: 'm', selection: ['a', 'b'] });
    A.nudge(0, -10);
    assert.equal(flash, '');
  });
  test("an edit that goes in another cue's move says so, with no start changed: an earlier cue's a delay starts here, or one on the word", () => {
    // @poster f51, @hits f77: the move on @poster waits 30 frames, to f81, inside @hits's stretch. Parked on @hits it is
    // the move Stage shows there, so x goes in it.
    open(lesson({ s1: scene([poster('mv', 300, 300, 'x', { name: 'Mover', steps: [{ id: 'm', cue: 'poster', delay: 30, set: { x: 500 } }] })], { poster: 51, hits: 77, late: 200 }) }), {
      parked: 'hits',
      selection: ['mv'],
      lastCoalesce: null,
    });
    flash = '';
    A.patchElement('mv', { tf: { x: 650 } });
    assert.deepEqual(el('mv').steps!.map((x) => [x.cue, x.delay, x.set]), [['poster', 30, { x: 650 }]]);
    assert.equal(flash, 'The change goes in the move Stage shows here: Mover moves at @poster (30 frames on).');
    // y, which that move leaves alone, is a move of @hits: nothing to say.
    flash = '';
    A.patchElement('mv', { tf: { y: 200 } });
    assert.deepEqual(el('mv').steps!.map((x) => [x.cue, x.set]), [['poster', { x: 650 }], ['hits', { y: 200 }]]);
    assert.equal(flash, '');
    // Both at once: the moves it went in, @hits's own as well.
    A.patchElement('mv', { tf: { x: 700, y: 250 } });
    assert.equal(flash, 'The change goes in the moves Stage shows here: Mover moves at @poster (30 frames on) and @hits.');
    // On a word with another cue whose move sets y: a nudge of Top panel alone goes in it, and says so.
    open(
      lesson({ s1: scene([poster('wb', 960, 300, 'x', { name: 'Top panel', steps: [{ id: 'm1', cue: 'also', set: { y: 250 } }] })], { lands: 60, also: 60 }) }),
      { frame: 70, parked: 'lands', selection: ['wb'] },
    );
    A.nudge(0, -10);
    assert.deepEqual(el('wb').steps!.map((x) => [x.cue, x.set]), [['also', { y: 240 }]]);
    assert.equal(flash, 'The change goes in the move Stage shows here: Top panel moves at @also.');
  });
  test('that flash comes once a gesture: a drag, a held arrow and keystrokes in a field say it once, an edit at another cue again', () => {
    // @poster f51, @hits f77, @late f200: the move on @poster waits 30 frames (f81, in @hits's stretch), the one on @hits
    // 130 (f207, in @late's).
    const said: string[] = [];
    open(
      lesson({
        s1: scene([poster('mv', 300, 300, 'x', { name: 'Mover', steps: [{ id: 'm', cue: 'poster', delay: 30, set: { x: 500 } }, { id: 'm2', cue: 'hits', delay: 130, set: { x: 900 } }] })], {
          poster: 51,
          hits: 77,
          late: 200,
        }),
      }),
      { parked: 'hits', selection: ['mv'], lastCoalesce: null, toast: null, flash: (m: string) => void said.push(m) },
    );
    const poster30 = 'The change goes in the move Stage shows here: Mover moves at @poster (30 frames on).';
    // A drag: ten pointermoves under one gesture's key.
    for (let i = 1; i <= 10; i++) A.patchElements([{ path: 'mv', patch: { tf: { x: 500 + i * 5 } } }], 'move-1');
    S.useStore.getState().endCoalesce();
    assert.deepEqual([el('mv').steps!.find((x) => x.id === 'm')!.set, said], [{ x: 550 }, [poster30]]);
    // An arrow held down: ten nudges.
    said.length = 0;
    for (let i = 0; i < 10; i++) A.nudge(1, 0);
    assert.deepEqual([el('mv').steps!.find((x) => x.id === 'm')!.set, said], [{ x: 560 }, [poster30]]);
    // Three keystrokes in the x field.
    said.length = 0;
    for (const v of [6, 65, 650]) A.patchElement('mv', { tf: { x: v } }, 'tf-mv-x');
    assert.deepEqual(said, [poster30]);
    // At @late the edit goes in @hits's move: its own flash.
    S.useStore.setState({ parked: 'late' } as never);
    said.length = 0;
    A.patchElement('mv', { tf: { x: 700 } }, 'tf-mv-x');
    assert.deepEqual([el('mv').steps!.find((x) => x.id === 'm2')!.set, said], [{ x: 700 }, ['The change goes in the move Stage shows here: Mover moves at @hits (130 frames on).']]);
    // Up still, the same words from the next gesture aren't put up again.
    S.useStore.setState({ toast: said[0] } as never);
    A.nudge(1, 0);
    assert.equal(said.length, 1);
    S.useStore.setState({ toast: null } as never);
  });
  test("Fill frame on something that comes on at the parked cue says its start changed, not that it's a move there", () => {
    lands();
    A.fillFrame(['bm']);
    assert.equal(el('bm').steps, undefined);
    assert.match(flash, /to fill the frame[^@]*\. Sum box enters at @lands, so its start changed\.$/);
    lands();
    A.fillFrame(['wb', 'bm']);
    assert.match(flash, /\. Top panel moves at @lands; Sum box enters there, so its start changed\.$/);
  });
});

describe('back at the next cue', () => {
  const el = (id: string) => sc('s1').elements.find((e) => e.id === id)!;
  test('puts back what a move changed, as it was just before it', () => {
    const c = poster('c', 300, 500, 'x', { glow: 0.5, steps: [{ id: 'm1', cue: 'a', set: { x: 600 } }, { id: 'm2', cue: 'b', set: { y: 200 }, props: { dim: 1, glow: 1, tagScale: 1.4 }, ease: 'smooth', dur: 10 }] });
    open(lesson({ s1: scene([c], { a: 10, b: 50, c: 90 }) }));
    A.backAtNextCue('c', 'm2');
    const back = el('c').steps!.find((s) => s.cue === 'c')!;
    assert.deepEqual(back.set, { y: 500 });
    // A number the base leaves unset goes back to what is drawn for it; one the base sets, to that.
    assert.deepEqual(back.props, { dim: 0, glow: 0.5, tagScale: 1 });
    assert.equal(back.ease, 'smooth');
    assert.equal(back.dur, 10);
    assert.equal(flash, 'Goes back at @c.');
  });
  test('a list the element has itself (its tags) goes back as it was', () => {
    const c = poster('c', 300, 500, 'x', { tags: ['sw'], steps: [{ id: 'm1', cue: 'a', set: {}, props: { tags: ['sw', 'se'] } }] });
    open(lesson({ s1: scene([c], { a: 10, b: 50 }) }));
    A.backAtNextCue('c', 'm1');
    assert.deepEqual(el('c').steps!.find((s) => s.cue === 'b')!.props, { tags: ['sw'] });
  });
  test('a move already at the next cue keeps what it sets', () => {
    const c = poster('c', 300, 500, 'x', { steps: [{ id: 'm1', cue: 'a', set: { x: 600, y: 100 } }, { id: 'm2', cue: 'b', set: { x: 900 } }] });
    open(lesson({ s1: scene([c], { a: 10, b: 50 }) }));
    A.backAtNextCue('c', 'm1');
    assert.equal(el('c').steps!.length, 2);
    assert.deepEqual(el('c').steps!.find((s) => s.id === 'm2')!.set, { x: 900, y: 500 });
  });
  test("a prop its element's definition says the 'before' of goes back to that: a rack's first raise, to the base's", () => {
    const h = rack('h', [{ pic: 'a' }, { pic: 'b', raise: 0.5 }], { steps: [{ id: 'm1', cue: 'a', set: {}, props: { posters: [{ raise: 1, dim: 0 }, { raise: 0, dim: 0.6 }] } }] });
    open(lesson({ s1: scene([h], { a: 10, b: 50 }) }));
    A.backAtNextCue('h', 'm1');
    assert.deepEqual(el('h').steps![1].props, { posters: [{ raise: 0, dim: 0 }, { raise: 0.5, dim: 0 }] });
  });
  test('a prop a later move merges into by key goes back beside what the move at the next cue sets of it', () => {
    // The rack swaps its second poster at @a and its first at @b: back at @c, where a move swaps the second again.
    const h = rack('h', [{ pic: 'x' }, { pic: 'y' }], {
      steps: [
        { id: 'm1', cue: 'a', set: {}, props: { swaps: { 1: 'p' } } },
        { id: 'm2', cue: 'b', set: {}, props: { swaps: { 0: 'q' } } },
        { id: 'm3', cue: 'c', set: {}, props: { swaps: { 1: 'r' } } },
      ],
    });
    open(lesson({ s1: scene([h], { a: 10, b: 50, c: 90 }) }));
    A.backAtNextCue('h', 'm2');
    const back = el('h').steps!.find((s) => s.cue === 'c')!.props!.swaps as Record<string, string>;
    assert.equal(back[1], 'r', 'the move at @c keeps what it sets');
  });
  test('a move held back by a delay goes back at the first cue after it starts', () => {
    const c = poster('c', 300, 500, 'x', { steps: [{ id: 'm1', cue: 'a', set: {}, props: { glow: 1 }, delay: 24 }] });
    open(lesson({ s1: scene([c], { a: 10, b: 25, c: 60 }) }));
    A.backAtNextCue('c', 'm1');
    assert.equal(el('c').steps!.find((s) => s.id !== 'm1')!.cue, 'c');
  });
  test('an unset number goes back to what was drawn just before, earlier moves included', () => {
    // A rack draws its posters 190 apart at 218 wide, and in proportion: 261 at the 300 the move at @a made them.
    const h = rack('h', [{ pic: 'a' }], { steps: [{ id: 'm1', cue: 'a', set: {}, props: { posterWidth: 300 } }, { id: 'm2', cue: 'b', set: {}, props: { spacing: 400 } }] });
    open(lesson({ s1: scene([h], { a: 10, b: 50, c: 90 }) }));
    A.backAtNextCue('h', 'm2');
    assert.equal(Math.round(el('h').steps!.find((s) => s.cue === 'c')!.props!.spacing as number), 261);
  });
  test('the last cue has nothing after it', () => {
    const c = poster('c', 300, 500, 'x', { steps: [{ id: 'm1', cue: 'a', set: { x: 600 } }] });
    open(lesson({ s1: scene([c], { a: 10 }) }));
    A.backAtNextCue('c', 'm1');
    assert.equal(el('c').steps!.length, 1);
    assert.match(flash, /Nothing comes after @a/);
  });
  test('a selection: each one that moves at the cue goes back, as one undo step', () => {
    const c = poster('c', 300, 500, 'x', { steps: [{ id: 'm1', cue: 'a', set: { x: 600 } }] });
    const d = poster('d', 900, 500, 'y', { steps: [{ id: 'm1', cue: 'a', set: {}, props: { glow: 1 } }] });
    const e = poster('e', 1200, 500, 'z', { steps: [{ id: 'm1', cue: 'b', set: { y: 100 } }] });
    open(lesson({ s1: scene([c, d, e], { a: 10, b: 50 }) }));
    const before = S.useStore.getState().past.length;
    A.backAtNextCueMany(['c', 'd', 'e'], 'a');
    assert.deepEqual(el('c').steps!.find((s) => s.cue === 'b')!.set, { x: 300 });
    assert.deepEqual(el('d').steps!.find((s) => s.cue === 'b')!.props, { glow: 0 });
    assert.equal(el('e').steps!.length, 1);
    assert.equal(flash, '2 moves go back at @b.');
    assert.equal(S.useStore.getState().past.length, before + 1);
  });
  test('a selection: two legs of one slide at the cue go back to where it started', () => {
    const c = poster('c', 300, 500, 'x', { steps: [{ id: 'm1', cue: 'a', set: { x: 600 } }, { id: 'm2', cue: 'a', delay: 12, set: { x: 800 } }] });
    open(lesson({ s1: scene([c], { a: 10, b: 50 }) }));
    A.backAtNextCueMany(['c'], 'a');
    assert.deepEqual(el('c').steps!.filter((s) => s.cue === 'b').map((s) => s.set), [{ x: 300 }]);
  });
  test("parked on a cue a delay starts an earlier cue's move after: that move goes back at the next cue after it plays", () => {
    // The move on @a waits 50 frames, to f60, inside @b's stretch: seen parked on @b, not on @a.
    const c = poster('c', 300, 500, 'x', { steps: [{ id: 'm1', cue: 'a', delay: 50, set: { x: 600 } }] });
    open(lesson({ s1: scene([c], { a: 10, b: 40, c: 90 }) }));
    A.backAtNextCueMany(['c'], 'a');
    assert.equal(el('c').steps!.length, 1);
    A.backAtNextCueMany(['c'], 'b');
    assert.deepEqual(el('c').steps!.filter((s) => s.id !== 'm1').map((s) => [s.cue, s.delay, s.set]), [['c', undefined, { x: 300 }]]);
    assert.equal(flash, '1 move goes back at @c.');
  });
  test("a move of the next cue that a delay starts past it isn't the one it goes back in: it goes back on the cue", () => {
    const c = poster('c', 300, 500, 'x', { steps: [{ id: 'm1', cue: 'a', set: { x: 600 } }, { id: 'm2', cue: 'b', delay: 100, set: { y: 100 } }] });
    open(lesson({ s1: scene([c], { a: 10, b: 50, c: 90 }) }));
    A.backAtNextCue('c', 'm1');
    assert.deepEqual(
      el('c').steps!.map((s) => [s.cue, s.delay, s.set]),
      [
        ['a', undefined, { x: 600 }],
        ['b', 100, { y: 100 }],
        ['b', undefined, { x: 300 }],
      ],
    );
  });
  test('nothing to put back: no move is added, and the flash says what stays', () => {
    const c = poster('c', 300, 500, 'x', { steps: [{ id: 'm1', cue: 'a', set: {}, props: { highlights: ['text'] } }] });
    open(lesson({ s1: scene([c], { a: 10, b: 50 }) }));
    A.backAtNextCue('c', 'm1');
    assert.equal(el('c').steps!.length, 1);
    assert.match(flash, /^highlights stays/);
    A.backAtNextCueMany(['c'], 'a');
    assert.equal(el('c').steps!.length, 1);
    assert.match(flash, /^highlights stays/);
  });
});

describe('parking', () => {
  // The frame a park goes to waits for what lands on the cue: a part its element's definition times to it (a gauge's
  // mark lands in 20 frames), whether the element has it or a move sets it.
  const target = (elements: DocElement[]) =>
    ({ kind: 'scene', elements, camera: [], library: { layouts: {}, components: {}, templates: {} }, cueOrder: ['m', 'y', 'z'], cueFrame: (c: string | null) => (c === null ? 0 : ({ m: 30, y: 90, z: 200 } as Record<string, number>)[c] ?? 1e9), duration: 300 }) as never;
  const dial = (extra: Partial<GaugeEl>) => gauge('l', { x: 0, y: 0, w: 400, h: 300, noTotal: true, marks: [{ value: 1 }], ...extra });
  test('waits for a part that lands on the cue, set by a move or not', () => {
    const marks = [{ value: 1 }, { value: 1, cue: 'y' }];
    assert.equal(S.settleFrame(target([dial({ marks })]), 'y'), 110);
    assert.equal(S.settleFrame(target([dial({ steps: [{ id: 's', cue: 'm', set: {}, props: { marks } }] })]), 'y'), 110);
  });
  test("a table's row with no cue lands with the table's entrance; on a table with none, it is there already", () => {
    const table = (extra: Record<string, unknown> = {}) => ({ id: 't', type: 'table', x: 0, y: 0, w: 400, h: 300, ...base, rows: [{ cells: ['a'] }], ...extra }) as unknown as DocElement;
    const enter = { cue: 'm', preset: 'fade', dur: 5 };
    assert.equal(S.settleFrame(target([table({ enter })]), 'm'), 50);
    const layout: LibraryDoc = { version: 1, id: 'ly-t', kind: 'layout', name: 'T', size: { w: 1920, h: 1080 }, cues: [], params: [], elements: [table()] };
    const inst = { id: 'i', type: 'instance', ref: 'ly-t', x: 960, y: 540, w: 1920, h: 1080, ...base, args: {}, enter } as unknown as DocElement;
    assert.equal(S.settleFrame({ ...(target([inst]) as object), library: { layouts: { 'ly-t': layout }, components: {}, templates: {} } } as never, 'm'), 35);
  });
  test('parked on a cue, the playhead follows a first move made there, and an undo of it', () => {
    open(lesson({ s1: scene([poster('k', 300, 300, 'K')], { m: 30, y: 200 }) }));
    S.useStore.getState().park('m');
    assert.equal(S.useStore.getState().frame, 30);
    S.useStore.setState({ selection: ['k'] } as never);
    A.nudge(10, 0);
    const st = sc('s1').elements[0].steps![0];
    assert.equal(st.cue, 'm');
    assert.ok(S.useStore.getState().frame > 30, 'moved on to where the move ends');
    assert.equal(S.useStore.getState().parked, 'm');
    S.useStore.getState().undo();
    assert.equal(S.useStore.getState().frame, 30);
  });
  test('parked on a cue that goes (renamed, merged away): the playhead stays where it is', () => {
    open(lesson({ s1: scene([poster('k', 300, 300, 'K', { steps: [{ id: 'x', cue: 'm', set: { x: 600 } }] } as never)], { m: 30, n: 200 }) }));
    S.useStore.getState().park('m');
    const at = S.useStore.getState().frame;
    S.useStore.getState().edit((d) => {
      const t = d.lesson!.scenes.s1;
      t.timing.frames = { m2: 30, n: 200 };
      t.elements[0].steps![0].cue = 'm2';
    });
    assert.deepEqual([S.useStore.getState().frame, S.useStore.getState().parked], [at, null]);
  });
});

describe('the open scene leaving the script', () => {
  test('opens the scene before it, or after it when it was first', async () => {
    const { parseScript } = await import('../shared/script-md.ts');
    const md = '# T\n\n## S1 · A %%scene:a%%\n\nOne.\n\n## S2 · B %%scene:b%%\n\nTwo.\n\n## S3 · C %%scene:c%%\n\nThree.\n';
    const l = lesson({ a: scene([]), b: scene([]), c: scene([]) });
    open(l, { sceneId: 'b' });
    S.useStore.setState({ doc: { ...S.useStore.getState().doc, script: parseScript(md) } } as never);
    S.useStore.getState().edit((d) => void (d.script!.sections = d.script!.sections.filter((x) => !(x.kind === 'scene' && x.id === 'b'))));
    assert.equal(S.useStore.getState().sceneId, 'a');
    S.useStore.setState({ sceneId: 'a' } as never);
    S.useStore.getState().edit((d) => void (d.script!.sections = d.script!.sections.filter((x) => !(x.kind === 'scene' && x.id === 'a'))));
    assert.equal(S.useStore.getState().sceneId, 'c');
  });
});

describe('what the locked editor keeps', () => {
  test("a paragraph with no words is never kept: an empty or cue-only one is this editor's own", () => {
    const approvals = { '#protected': { '': 'approved', 'Kept line.': 'approved' } } as never;
    assert.equal(S.isProtected(approvals, { kind: 'vo', text: '' }), false);
    assert.equal(S.isProtected(approvals, { kind: 'vo', text: '%%cue:c9%%' }), false);
    assert.equal(S.isProtected(approvals, { kind: 'vo', text: '%%cue:c9%%Kept line.' }), true);
  });
});

