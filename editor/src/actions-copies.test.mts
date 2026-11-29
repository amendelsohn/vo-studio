// Editor actions against the real store: copy, paste and duplicate. Run from the package folder:
//   node scripts/test.mjs actions-copies
import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';
import type { DocElement, InstanceEl, LibraryDoc } from '../../src/doc/types.ts';
import { A, BLANK, S, ST, base, doc, gauge, lesson, opener, poster, rack, sc, scene, type GaugeEl, type PosterEl, type RackEl } from './actions-fixtures.ts';

let flash = '';
const open = opener((m) => void (flash = m));

beforeEach(() => {
  flash = '';
});

describe('copies', () => {
  test('Ctrl+D says when a copy made at a cue comes on, not that it copied: the clipboard is as it was', () => {
    open(lesson({ a: scene([poster('c', 500, 500, 'x'), poster('d', 900, 500, 'y')], { go: 10 }), b: scene([]) }), { sceneId: 'a', selection: ['d'] });
    A.copySelection();
    assert.equal(flash, 'Copied 1');
    S.useStore.setState({ selection: ['c'] } as never);
    flash = '';
    A.duplicateSelection();
    assert.equal(flash, '');
    assert.deepEqual(sc('a').elements.map((e) => [e.x, e.y]), [[500, 500], [900, 500], [530, 530]]);
    S.useStore.setState({ frame: 10, parked: 'go', selection: ['c', 'd'] } as never);
    A.duplicateSelection();
    assert.equal(flash, 'The copies come on at @go.');
    // Ctrl+V still pastes what Ctrl+C copied, in another scene where it was.
    S.useStore.setState({ sceneId: 'b', frame: 0, parked: null, selection: [] } as never);
    A.paste();
    assert.deepEqual(sc('b').elements.map((e) => [(e as unknown as PosterEl).pic, e.x, e.y]), [['y', 900, 500]]);
  });
  test('Ctrl+C with nothing selected leaves the clipboard as it was', () => {
    open(lesson({ a: scene([poster('c', 500, 500, 'x')]), b: scene([]) }), { sceneId: 'a', selection: ['c'] });
    A.copySelection();
    S.useStore.setState({ sceneId: 'b', selection: [] } as never);
    flash = '';
    A.copySelection();
    assert.equal(flash, '');
    A.paste();
    assert.deepEqual(sc('b').elements.map((e) => [(e as unknown as PosterEl).pic, e.x, e.y]), [['x', 500, 500]]);
  });
  test('pasted into another scene, its missing cues go on the shelf, in one undo step', () => {
    const l = lesson({ a: scene([poster('c', 500, 500, 'x', { enter: { cue: 'add', preset: 'fade' } })], { add: 10 }), b: scene([], { go: 5 }) });
    open(l, { sceneId: 'a', selection: ['c'] });
    A.copySelection();
    S.useStore.setState({ sceneId: 'b', selection: [] } as never);
    const before = S.useStore.getState().past.length;
    A.paste();
    assert.ok(sc('b').cues.add);
    assert.match(flash, /shelf/);
    assert.equal(S.useStore.getState().past.length, before + 1);
  });
  test('pasted into another scene it lands where it was; a second paste there steps off the first', () => {
    // A full-frame layout carried to the scene its VO moved to: offset, it would run past the frame.
    const full = { id: 'i', type: 'instance', ref: 'ly', x: 960, y: 540, w: 1920, h: 1080, ...base } as unknown as DocElement;
    open(lesson({ a: scene([full, poster('c', 300, 200, 'x')]), b: scene([]) }), { sceneId: 'a', selection: ['i', 'c'] });
    A.copySelection();
    S.useStore.setState({ sceneId: 'b', selection: [] } as never);
    A.paste();
    assert.deepEqual(sc('b').elements.map((e) => [e.x, e.y]), [[960, 540], [300, 200]]);
    A.paste();
    assert.deepEqual(sc('b').elements.slice(2).map((e) => [e.x, e.y]), [[990, 570], [330, 230]]);
    // Undone, the next paste lands in place again.
    S.useStore.getState().undo();
    A.paste();
    assert.deepEqual(sc('b').elements.slice(2).map((e) => [e.x, e.y]), [[990, 570], [330, 230]]);
    S.useStore.getState().undo();
    S.useStore.getState().undo();
    A.paste();
    assert.deepEqual(sc('b').elements.map((e) => [e.x, e.y]), [[960, 540], [300, 200]]);
  });
  test('pasted back into its own scene, or another video\'s scene of the same id, as a duplicate is or in place', () => {
    open(lesson({ a: scene([poster('c', 300, 200, 'x')]) }), { sceneId: 'a', selection: ['c'] });
    A.copySelection();
    A.paste();
    A.paste();
    assert.deepEqual(sc('a').elements.map((e) => [e.x, e.y]), [[300, 200], [330, 230], [360, 260]]);
    open(lesson({ a: scene([]) }), { sceneId: 'a', lessonId: 'M' });
    A.paste();
    assert.deepEqual(sc('a').elements.map((e) => [e.x, e.y]), [[300, 200]]);
  });
  test('between library docs: offset only back in the doc it came from', () => {
    const doc = (id: string, els: DocElement[]): LibraryDoc => ({ version: 1, id, kind: 'component', name: id, size: { w: 600, h: 600 }, cues: [], params: [], elements: els });
    const lib = { components: { 'cp-a': doc('cp-a', [poster('c', 100, 100, 'x')]), 'cp-b': doc('cp-b', []) } };
    const doc0 = (id: string) => S.useStore.getState().doc.library.components[id].elements;
    open(lesson({ a: scene([]) }), { mode: 'components', libSel: { layout: null, component: 'cp-a' }, selection: ['c'] }, lib);
    A.copySelection();
    A.paste();
    assert.deepEqual(doc0('cp-a').map((e) => [e.x, e.y]), [[100, 100], [130, 130]]);
    S.useStore.setState({ libSel: { layout: null, component: 'cp-b' }, selection: [] } as never);
    A.paste();
    assert.deepEqual(doc0('cp-b').map((e) => [e.x, e.y]), [[100, 100]]);
  });
  test('duplicated while parked, the copy comes on at that cue and keeps only a later exit', () => {
    const c = poster('c', 500, 500, 'x', { enter: { cue: 'in', preset: 'rise' }, exit: { cue: 'out', preset: 'fade' } });
    open(lesson({ a: scene([c], { in: 10, out: 50, late: 90 }) }), { parked: 'late', frame: 100, selection: ['c'] });
    const before = S.useStore.getState().past.length;
    A.duplicateSelection();
    const copy = sc('a').elements[1];
    assert.deepEqual(copy.enter, { cue: 'late', preset: 'rise' });
    assert.equal(copy.exit, undefined);
    assert.equal(S.useStore.getState().past.length, before + 1);
  });
  test("parked at a cue inside an exit's and a pulse's delay: the copy keeps both, which play after the cue", () => {
    // As a merge leaves them: on @poster (f51), 30 frames on, at f81, after @hits (f77).
    const c = poster('c', 500, 500, 'x', { exit: { cue: 'poster', preset: 'fade', delay: 30 }, pulses: [{ cue: 'poster', kind: 'pop', delay: 30 }] });
    open(lesson({ a: scene([c], { poster: 51, hits: 77, late: 200 }) }), { parked: 'hits', frame: 80, selection: ['c'] });
    A.duplicateSelection();
    const [o, copy] = sc('a').elements;
    assert.deepEqual([copy.enter?.cue, copy.exit, copy.pulses], ['hits', { cue: 'poster', preset: 'fade', delay: 30 }, [{ cue: 'poster', kind: 'pop', delay: 30 }]]);
    // It leaves when the original does, and pops as it does.
    const at = (e: DocElement, frame: number) => ST.elementState(e, { frame, fps: 30, cue: tgt().cueFrame });
    for (const f of [80, S.settleFrame(tgt(), 'hits'), 150]) assert.equal(at(copy, f).visible, at(o, f).visible, `at ${f}`);
    assert.equal(at(copy, 160).visible, false);
    assert.ok(at(copy, 85).look.scale > at({ ...copy, pulses: undefined } as DocElement, 85).look.scale);
    // Ones that played before @hits (f71) go, as on their cue's frame.
    const gone = poster('g', 500, 500, 'x', { exit: { cue: 'poster', preset: 'fade', delay: 20 }, pulses: [{ cue: 'poster', kind: 'pop', delay: 20 }] });
    open(lesson({ a: scene([gone], { poster: 51, hits: 77, late: 200 }) }), { parked: 'hits', frame: 80, selection: ['g'] });
    A.duplicateSelection();
    assert.deepEqual([sc('a').elements[1].exit, sc('a').elements[1].pulses], [undefined, undefined]);
  });
  // How the renderer draws `e` at a frame, moved back by `by`: its transform and the props its moves set.
  const tgt = () => S.canvasTarget(S.useStore.getState())!;
  const round = <T,>(v: T): T => JSON.parse(JSON.stringify(v, (_, x) => (typeof x === 'number' ? Math.round(x * 1000) / 1000 : x)));
  const pose = (e: DocElement, frame: number, by = 0) => {
    const s = ST.elementState(e, { frame, fps: 30, cue: tgt().cueFrame });
    return round({ tf: { ...s.tf, x: s.tf.x - by, y: s.tf.y - by }, props: s.props });
  };
  const settled = (cue: string) => S.settleFrame(tgt(), cue);
  // A copy at `cue`: from its first frame on screen it is the original as parked there, and from then on the original.
  const sameAs = (o: DocElement, copy: DocElement, cue: string, later: number[]) => {
    const at = tgt().cueFrame(cue);
    assert.deepEqual(pose(copy, at + 1, 30), pose(o, settled(cue)), 'on its first frame');
    for (const f of [settled(cue), ...later]) assert.deepEqual(pose(copy, f, 30), pose(o, f), `at ${f}`);
  };
  test('duplicated while parked on a move, the copy keeps the moves, those at the cue landing at once, offset', () => {
    const c = poster('c', 500, 500, 'x', {
      steps: [
        { id: 's1', cue: 'mv', ease: 'smooth', set: { x: 900, scale: 0.5 }, props: { pic: 'y' } },
        { id: 's2', cue: 'late', set: { y: 700 } },
      ],
      pulses: [{ cue: 'mv', kind: 'pop' }, { cue: 'late', kind: 'nod' }],
    });
    open(lesson({ a: scene([c], { mv: 30, late: 90 }) }), { parked: 'mv', frame: 40, selection: ['c'] });
    A.duplicateSelection();
    const [o, copy] = sc('a').elements as unknown as PosterEl[];
    assert.deepEqual([copy.x, copy.y, copy.scale, copy.pic], [530, 530, 1, 'x']);
    assert.deepEqual(copy.enter, { cue: 'mv', preset: 'rise' });
    assert.deepEqual(
      copy.steps?.map((x) => [x.cue, x.ease, x.dur, x.set, x.props]),
      [
        ['mv', 'snap', 0, { x: 930, scale: 0.5 }, { pic: 'y' }],
        ['late', undefined, undefined, { y: 730 }, undefined],
      ],
    );
    assert.deepEqual(copy.pulses, [{ cue: 'late', kind: 'nod' }]);
    sameAs(o, copy, 'mv', [90, 200]);
    // The original keeps its moves, and a second copy steps past the first.
    assert.equal(o.steps?.length, 2);
    S.useStore.setState({ selection: ['c'] } as never);
    A.duplicateSelection();
    assert.deepEqual(pose(sc('a').elements[2], settled('mv')).tf, { ...pose(o, settled('mv')).tf, x: 960, y: 560 });
  });
  test("duplicated while parked, a layout's move and what an element's own move swapped land on the copy at the cue", () => {
    const inst = { id: 'i', type: 'instance', ref: 'ly', x: 960, y: 540, w: 600, h: 400, ...base, args: {}, steps: [{ id: 's1', cue: 'mv', ease: 'smooth', set: { x: 500, scale: 0.5 } }] } as unknown as DocElement;
    // A rack whose move at @mv swaps its first poster, a prop its definition folds into what it draws.
    const row = rack('h', [{ pic: BLANK }, { pic: BLANK }], { y: 900, w: 1200, h: 460, steps: [{ id: 's2', cue: 'mv', set: {}, props: { swaps: { 0: 'fig' } } }] });
    open(lesson({ a: scene([inst, row], { mv: 30 }) }), { parked: 'mv', frame: 40, selection: ['i', 'h'] });
    A.duplicateSelection();
    const [oi, oh, ci, ch] = sc('a').elements;
    sameAs(oi, ci, 'mv', [200]);
    sameAs(oh, ch, 'mv', [200]);
    // Its layout's own clock keeps the original's, which started with the scene, before the copy's @mv.
    assert.deepEqual((ci as InstanceEl).clockFrom, { cue: null });
    assert.deepEqual((ST.applyProps(ch, ST.elementState(ch, { frame: 31, fps: 30, cue: tgt().cueFrame }).props) as RackEl).posters.map((x) => x.pic), ['fig', BLANK]);
  });
  test("duplicated while parked after a layout's own beats, the copy keeps its clock: it comes on with them played, not playing them again", async () => {
    // Its doc's beats, unmapped: the pill comes on a beat after the instance does, and moves a beat after that.
    const beats: LibraryDoc = {
      version: 1, id: 'ly-beats', kind: 'layout', name: 'Beats', size: { w: 1920, h: 1080 }, cues: ['b1', 'b2'], params: [],
      elements: [{ id: 'p', type: 'pill', x: 400, y: 400, w: 300, h: 80, ...base, text: 'Hi', enter: { cue: 'b1', preset: 'fade' }, steps: [{ id: 's1', cue: 'b2', ease: 'smooth', set: { x: 900 } }] } as unknown as DocElement],
    };
    const inst = { id: 'i', type: 'instance', ref: 'ly-beats', x: 960, y: 540, w: 1920, h: 1080, ...base, args: {}, enter: { cue: 'in', preset: 'fade' } } as unknown as InstanceEl;
    open(lesson({ a: scene([inst], { in: 10, late: 200, end: 400 }) }), { parked: 'late', frame: 200, selection: ['i'] }, { layouts: { 'ly-beats': beats } });
    A.duplicateSelection();
    const [o, copy] = sc('a').elements as InstanceEl[];
    // Its clock starts where the original's does: on @in, the cue the original comes on at.
    assert.deepEqual([copy.enter?.cue, copy.clockFrom], ['late', { cue: 'in' }]);
    // Its pill as the renderer draws it inside each, from the copy's first frame on: where the original's is.
    const pill = beats.elements[0];
    const inside = (e: InstanceEl, frame: number) => {
      const host = { frame, fps: 30, cue: tgt().cueFrame };
      const s = ST.elementState(pill, { ...host, cue: ST.instanceCue(e, beats.cues, ST.animStart(e.enter, host), host.cue) });
      return round({ visible: s.visible, x: s.tf.x, opacity: s.look.opacity });
    };
    for (const f of [201, 215, 230, 300]) assert.deepEqual(inside(copy, f), inside(o, f), `at ${f}`);
    // The VO timed again (@in now later, so the pill's beats land after the copy comes on): the two stay in step.
    open(lesson({ a: scene([o, copy], { in: 190, late: 200, end: 400 }) }), { parked: 'late', frame: 200 }, { layouts: { 'ly-beats': beats } });
    for (const f of [201, 205, 215, 230, 300]) assert.deepEqual(inside(copy, f), inside(o, f), `retimed, at ${f}`);
    open(lesson({ a: scene([o, copy], { in: 10, late: 200, end: 400 }) }), { parked: 'late', frame: 200, selection: [] }, { layouts: { 'ly-beats': beats } });
    // Parked at @late, the playhead waits for the copy's entrance alone, not for its layout's beats after it.
    assert.equal(settled('late'), 200 + ST.DEFAULT_ENTER);
    // Detached, its pill keeps that timing: on with the copy, its move hung on the last cue before it played.
    S.useStore.setState({ selection: [] } as never);
    await A.detachInstance(copy.id);
    const loose = sc('a').elements.find((e) => e.type === 'pill')!;
    assert.deepEqual([loose.enter?.cue, loose.enter?.delay, loose.steps?.map((x) => [x.cue, x.delay])], ['late', undefined, [['in', 24]]]);
  });
  test('duplicated at the cue the instance comes on at, the copy plays its layout from its own entrance', () => {
    const inst = { id: 'i', type: 'instance', ref: 'ly', x: 960, y: 540, w: 600, h: 400, ...base, args: {}, enter: { cue: 'in', preset: 'fade' }, clockFrom: { cue: 'first', delay: 4 } } as unknown as InstanceEl;
    open(lesson({ a: scene([inst], { first: 50, in: 100, late: 200 }) }), { parked: 'in', frame: 100, selection: ['i'] });
    A.duplicateSelection();
    // The original's clock starts at @first, before it comes on: the copy, on at @in, keeps that.
    assert.deepEqual((sc('a').elements[1] as InstanceEl).clockFrom, { cue: 'first', delay: 4 });
    const plain = { ...inst, clockFrom: undefined };
    open(lesson({ a: scene([plain], { first: 50, in: 100, late: 200 }) }), { parked: 'in', frame: 100, selection: ['i'] });
    A.duplicateSelection();
    assert.equal((sc('a').elements[1] as InstanceEl).clockFrom, undefined);
    // A clock kept on a cue after the original comes on counts for nothing: a copy at a later cue keeps its entrance's.
    const inert = { ...inst, clockFrom: { cue: 'late' } };
    open(lesson({ a: scene([inert], { first: 50, in: 100, late: 200, later: 300 }) }), { parked: 'later', frame: 300, selection: ['i'] });
    A.duplicateSelection();
    assert.deepEqual((sc('a').elements[1] as InstanceEl).clockFrom, { cue: 'in' });
  });
  test("detached, a copy keeping its original's clock hangs what had played by its entrance on that clock's cue, its rows and exits too, so a new timing moves them with it", async () => {
    // Two pills on the layout's beats, and a gauge with a mark on each (the cues its definition names): the first beat
    // has played when the copy comes on at @late, the second hasn't.
    const beats: LibraryDoc = {
      version: 1, id: 'ly-beats', kind: 'layout', name: 'Beats', size: { w: 1920, h: 1080 }, cues: ['b1', 'b2'], params: [],
      elements: [
        { id: 'p1', type: 'pill', x: 400, y: 400, w: 300, h: 80, ...base, text: 'A', enter: { cue: 'b1', preset: 'fade' } },
        { id: 'p2', type: 'pill', x: 400, y: 600, w: 300, h: 80, ...base, text: 'B', enter: { cue: 'b2', preset: 'fade' }, exit: { cue: 'b2', delay: 30, preset: 'fade' } },
        gauge('lg', { x: 1200, y: 500, w: 500, h: 300, noTotal: true, marks: [{ value: 1, cue: 'b1' }, { value: 2, cue: 'b2' }] }),
      ] as unknown as DocElement[],
    };
    const inst = { id: 'i', type: 'instance', ref: 'ly-beats', x: 960, y: 540, w: 1920, h: 1080, ...base, args: {}, enter: { cue: 'in', preset: 'fade' } } as unknown as InstanceEl;
    open(lesson({ a: scene([inst], { in: 180, late: 200, end: 400 }) }), { parked: 'late', frame: 200, selection: ['i'] }, { layouts: { 'ly-beats': beats } });
    A.duplicateSelection();
    const copy = sc('a').elements[1] as InstanceEl;
    S.useStore.setState({ selection: [] } as never);
    await A.detachInstance(copy.id);
    const loose = (id: string) => sc('a').elements.find((e) => e.type === (id === 'lg' ? 'test.gauge' : 'pill') && (id === 'lg' || (e as { text?: string }).text === (id === 'p1' ? 'A' : 'B')))!;
    // The first pill waits for the copy; the second comes on as far after the copy as it did, and goes a beat after the
    // original's @in, not at a frame.
    assert.deepEqual([loose('p1').enter?.cue, loose('p1').enter?.delay], ['late', undefined]);
    assert.deepEqual([loose('p2').enter?.cue, loose('p2').enter?.delay, loose('p2').exit?.cue, loose('p2').exit?.delay], ['late', 4, 'in', 54]);
    // The mark that had played is there as the copy comes on; the other comes with the copy, not at the scene's start.
    assert.deepEqual((loose('lg') as GaugeEl).marks.map((r) => r.cue), ['in', 'late']);
  });
  test("detached, a copy keeping its original's clock brings nothing on before its own entrance when the VO is timed again", async () => {
    const beats: LibraryDoc = {
      version: 1, id: 'ly-beats', kind: 'layout', name: 'Beats', size: { w: 1920, h: 1080 }, cues: ['b1', 'b2'], params: [],
      elements: [
        { id: 'p1', type: 'pill', x: 400, y: 400, w: 300, h: 80, ...base, text: 'A', enter: { cue: 'b1', preset: 'fade' } },
        { id: 'p2', type: 'pill', x: 400, y: 600, w: 300, h: 80, ...base, text: 'B', enter: { cue: 'b2', preset: 'fade' } },
      ] as unknown as DocElement[],
    };
    const inst = { id: 'i', type: 'instance', ref: 'ly-beats', x: 960, y: 540, w: 1920, h: 1080, ...base, args: {}, enter: { cue: 'in', preset: 'fade' } } as unknown as InstanceEl;
    open(lesson({ a: scene([inst], { in: 180, late: 200, end: 400 }) }), { parked: 'late', frame: 200, selection: ['i'] }, { layouts: { 'ly-beats': beats } });
    A.duplicateSelection();
    const copy = sc('a').elements[1] as InstanceEl;
    S.useStore.setState({ selection: [] } as never);
    await A.detachInstance(copy.id);
    const loose = sc('a').elements.filter((e) => e.type === 'pill' && e.id !== 'p1' && e.id !== 'p2');
    // Each pill comes on where the copy showed it: A with the copy at 200, B at 204, its beat at @in + 24.
    const on = () => loose.map((e) => tgt().cueFrame(e.enter!.cue) + (e.enter!.delay ?? 0));
    assert.deepEqual(on(), [200, 204]);
    // Timed again, @in further from the copy's @late, then nearer: neither comes on before the copy does.
    for (const frames of [{ in: 100, late: 300 }, { in: 190, late: 200 }]) {
      open(lesson({ a: scene(sc('a').elements, { ...frames, end: 400 }) }), {}, { layouts: { 'ly-beats': beats } });
      assert.deepEqual(on(), [frames.late, frames.late + 4], JSON.stringify(frames));
    }
  });
  test("detached, a layout holding a copy that keeps its own clock passes that clock on where the layout clocked it", async () => {
    const beats: LibraryDoc = { version: 1, id: 'ly-beats', kind: 'layout', name: 'Beats', size: { w: 1920, h: 1080 }, cues: ['b1'], params: [], elements: [] };
    // Its copy of Beats comes on at its second beat, its clock 3 frames after its first.
    const outer: LibraryDoc = {
      version: 1, id: 'ly-outer', kind: 'layout', name: 'Outer', size: { w: 1920, h: 1080 }, cues: ['o1', 'o2'], params: [],
      elements: [{ id: 'n', type: 'instance', ref: 'ly-beats', x: 960, y: 540, w: 1920, h: 1080, ...base, args: {}, enter: { cue: 'o2', preset: 'fade' }, clockFrom: { cue: 'o1', delay: 3 } } as unknown as DocElement],
    };
    const nestedClock = async (cueMap?: Record<string, string>) => {
      const inst = { id: 'i', type: 'instance', ref: 'ly-outer', x: 960, y: 540, w: 1920, h: 1080, ...base, args: {}, enter: { cue: 'in', preset: 'fade' }, ...(cueMap ? { cueMap } : {}) } as unknown as InstanceEl;
      open(lesson({ a: scene([inst], { in: 100, mark: 150, end: 400 }) }), { selection: [] }, { layouts: { 'ly-beats': beats, 'ly-outer': outer } });
      await A.detachInstance('i');
      return (sc('a').elements[0] as InstanceEl).clockFrom;
    };
    // Unmapped, @o1 is a beat after the entrance: 12 frames, and its own 3.
    assert.deepEqual(await nestedClock(), { cue: 'in', delay: 15 });
    assert.deepEqual(await nestedClock({ o1: 'mark' }), { cue: 'mark', delay: 3 });
  });
  test('two moves whose delays put the earlier cue last: the copy ends on what the renderer ends on', () => {
    const c = poster('c', 500, 500, 'x', { steps: [{ id: 's1', cue: 'a', delay: 60, ease: 'smooth', set: { x: 700 } }, { id: 's2', cue: 'b', ease: 'smooth', set: { x: 900 } }] });
    open(lesson({ s: scene([c], { a: 30, b: 60, c: 250 }) }), { parked: 'b', frame: 150, selection: ['c'] });
    A.duplicateSelection();
    const [o, copy] = sc('s').elements;
    assert.equal(pose(copy, 61, 30).tf.x, 700);
    sameAs(o, copy, 'b', [250]);
  });
  test('a move still running at the cue runs on in step; one an earlier cue delays past the next plays when it did', () => {
    const c = poster('c', 500, 500, 'x', {
      steps: [
        { id: 's1', cue: 'a', ease: 'smooth', dur: 100, set: { x: 900 } },
        { id: 's2', cue: 'a', delay: 200, set: { y: 800 } },
      ],
    });
    open(lesson({ s: scene([c], { a: 30, b: 60, c: 150 }) }), { parked: 'b', frame: 78, selection: ['c'] });
    A.duplicateSelection();
    const [o, copy] = sc('s').elements;
    assert.deepEqual(copy.steps?.map((x) => [x.cue, x.delay, x.dur, x.set]), [['a', undefined, 100, { x: 930 }], ['a', 200, undefined, { y: 830 }]]);
    for (const f of [61, settled('b'), 100, 150, 240, 290]) assert.deepEqual(pose(copy, f, 30), pose(o, f), `at ${f}`);
  });
  test('a count and a text changed at the cue: the copy shows the new ones from its first frame, not ticking up', () => {
    const counter = { id: 'n', type: 'counter', x: 300, y: 300, w: 200, h: 100, ...base, value: 3, label: 'Count', steps: [{ id: 's1', cue: 'b', set: {}, props: { value: 10 } }] } as unknown as DocElement;
    const pill = { id: 'p', type: 'pill', x: 700, y: 300, w: 200, h: 60, ...base, text: 'A', steps: [{ id: 's2', cue: 'b', ease: 'smooth', set: {}, props: { text: 'B', size: 60 } }] } as unknown as DocElement;
    open(lesson({ s: scene([counter, pill], { a: 10, b: 60, c: 200 }) }), { parked: 'b', frame: 84, selection: ['n', 'p'] });
    A.duplicateSelection();
    const [on, op, cn, cp] = sc('s').elements;
    assert.deepEqual(pose(cn, 61, 30).props, { value: 10 });
    sameAs(on, cn, 'b', [200]);
    sameAs(op, cp, 'b', [200]);
  });
  test("an element that folds its moves' props in its own way, its later move listing fewer places than it holds: the copy raises the ones the original does", () => {
    const h = rack('h', [{ pic: 'a' }, { pic: 'b' }, { pic: 'c', raise: 0 }], {
      steps: [
        { id: 's1', cue: 'a', ease: 'smooth', set: {}, props: { posters: [{ raise: 0, dim: 0 }, { raise: 0, dim: 0 }, { raise: 1, dim: 0 }] } },
        { id: 's2', cue: 'b', ease: 'smooth', set: {}, props: { posters: [{ raise: 0.5, dim: 0 }, { raise: 0, dim: 0 }] } },
      ],
    });
    open(lesson({ s: scene([h], { a: 30, b: 120, c: 250 }) }), { parked: 'b', frame: 144, selection: ['h'] });
    A.duplicateSelection();
    const [o, copy] = sc('s').elements;
    sameAs(o, copy, 'b', [250]);
    const lifts = (e: DocElement) => (ST.applyProps(e, ST.elementState(e, { frame: 250, fps: 30, cue: tgt().cueFrame }).props) as RackEl).posters.map((x) => x.raise ?? 0);
    assert.deepEqual(lifts(copy), [0.5, 0, 0]);
  });
  test("in a layout, a slotted poster a move changes at the layout's cue: the copy shows what the original shows there", () => {
    const lay = {
      version: 1, id: 'ly-x', kind: 'layout', name: 'X', size: { w: 1920, h: 1080 }, cues: ['l1', 'l2'],
      params: [{ name: 'c1', kind: 'test.print', default: 'elm' }],
      elements: [poster('k', 600, 500, 'elm', { slot: 'c1', steps: [{ id: 's1', cue: 'l1', set: {}, props: { pic: BLANK } }] })],
    } as unknown as LibraryDoc;
    open(lesson({ s: scene([]) }), { mode: 'layouts', libSel: { layout: 'ly-x', component: null } }, { layouts: { 'ly-x': lay } });
    S.useStore.setState({ parked: 'l1', frame: settled('l1'), selection: ['k'] } as never);
    A.duplicateSelection();
    const els = doc().library.layouts['ly-x'].elements;
    assert.equal(els.length, 2);
    // As ElementView draws each: the slot fills the base, then the moves' props.
    const drawn = (e: DocElement, frame: number) => {
      const slotted = { ...e, pic: 'elm' } as DocElement;
      return (ST.applyProps(slotted, ST.elementState(slotted, { frame, fps: 30, cue: tgt().cueFrame }).props) as unknown as PosterEl).pic;
    };
    assert.equal(drawn(els[1], tgt().cueFrame('l1') + 1), drawn(els[0], settled('l1')));
    for (const f of [settled('l1'), tgt().cueFrame('l2')]) assert.equal(drawn(els[1], f), drawn(els[0], f));
    assert.equal(drawn(els[1], tgt().cueFrame('l2')), BLANK);
  });
  test("entries of a move that land in turn (a prop its element's definition staggers) land on the copy a frame apart, in the order they played", () => {
    // At @b (f60) A lands, B ten frames on, and C with a second move twenty frames on; D waits for @c.
    const row = rack('h', [{ pic: 'a' }], {
      steps: [
        { id: 's1', cue: 'b', ease: 'smooth', set: {}, props: { seats: { A: { at: 1 }, B: { at: 2, delay: 10 } } } },
        { id: 's2', cue: 'b', delay: 20, ease: 'smooth', set: {}, props: { seats: { C: { at: 3 } } } },
        { id: 's3', cue: 'c', set: {}, props: { seats: { D: { at: 4 } } } },
      ],
    });
    open(lesson({ s: scene([row], { b: 60, c: 180, d: 280 }) }), { parked: 'b', frame: 150, selection: ['h'] });
    A.duplicateSelection();
    const copy = sc('s').elements[1];
    // All there by the entrance's third frame, each a frame after the one before it; the move for @c is as it was.
    assert.deepEqual(
      copy.steps!.map(({ id: _id, ...x }) => x),
      [
        { cue: 'b', ease: 'snap', dur: 0, set: {}, props: { seats: { A: { at: 1 }, B: { at: 2, delay: 1 } } } },
        { cue: 'b', ease: 'snap', dur: 0, set: {}, props: { seats: { C: { at: 3, delay: 2 } } } },
        { cue: 'c', set: {}, props: { seats: { D: { at: 4 } } } },
      ],
    );
    // Who sits where, once they have all landed, is as the original has it.
    const seats = (e: DocElement) => Object.entries(ST.elementState(e, { frame: 250, fps: 30, cue: tgt().cueFrame }).props.seats as Record<string, { at: number }>).map(([k, v]) => [k, v.at]);
    assert.deepEqual(seats(copy), seats(sc('s').elements[0]));
  });
  test('a copy made at a cue, moved there, lands there at once: the moves it kept do not draw over the edit', () => {
    const c = poster('c', 500, 500, 'x', { steps: [{ id: 's1', cue: 'a', ease: 'smooth', set: { x: 900 } }] });
    open(lesson({ s: scene([c], { a: 30, b: 120 }) }), { parked: 'b', frame: 120, selection: ['c'] });
    A.duplicateSelection();
    A.patchElement(sc('s').elements[1].id, { tf: { x: 400 } });
    const copy = sc('s').elements[1];
    assert.deepEqual(copy.steps?.map((x) => [x.cue, x.ease, x.dur, x.set]), [['a', 'smooth', undefined, { x: 930 }], ['b', 'snap', 0, { x: 400 }]]);
    assert.equal(pose(copy, 121).tf.x, 400);
  });
  test('pasted back into its scene, its moves go a little down and right with it; into another scene, as they were', () => {
    const c = poster('c', 500, 500, 'x', { steps: [{ id: 's1', cue: 'mv', set: { x: 900 } }, { id: 's2', cue: 'mv2', set: { y: 100, scale: 2 } }] });
    open(lesson({ a: scene([c], { mv: 30, mv2: 60 }), b: scene([], { mv: 30, mv2: 60 }) }), { sceneId: 'a', selection: ['c'] });
    A.copySelection();
    A.paste();
    assert.deepEqual(sc('a').elements[1].steps?.map((x) => x.set), [{ x: 930 }, { y: 130, scale: 2 }]);
    S.useStore.setState({ sceneId: 'b', selection: [] } as never);
    A.paste();
    assert.deepEqual(sc('b').elements[0].steps?.map((x) => x.set), [{ x: 900 }, { y: 100, scale: 2 }]);
  });
});

