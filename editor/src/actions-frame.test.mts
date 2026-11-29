// Editor actions against the real store: fill frame, what runs past an edge, camera shots. Run from the package folder:
//   node scripts/test.mjs actions-frame
import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';
import type { DocElement, InstanceEl, LibraryDoc, ShapeEl } from '../../src/doc/types.ts';
import { A, O, PR, S, TAG_LAP, TAG_RISE, base, gauge, lesson, opener, poster, posterHeight, rack, sc, scene, type PosterEl } from './actions-fixtures.ts';

let flash = '';
const open = opener((m) => void (flash = m));

beforeEach(() => {
  flash = '';
});

describe('fill frame', () => {
  test('fills the camera view, centred on it', () => {
    open(lesson({ s1: scene([poster('c', 960, 540, 'x')], { a: 10 }, { camera: [{ id: 'cam', cue: 'a', x: 600, y: 400, zoom: 2, dur: 1 }] }) }), { frame: 60, parked: 'a' });
    A.fillFrame(['c']);
    const set = sc('s1').elements[0].steps!.at(-1)!.set;
    assert.equal(set.x, 600);
    assert.equal(set.y, 400);
    assert.equal(set.h, posterHeight(set.w!));
    assert.equal(Math.round(set.h), 486);
  });
  test("a poster's tags stay in the frame", () => {
    const fill = (tags?: PosterEl['tags']) => {
      open(lesson({ s1: scene([poster('c', 960, 540, 'oak', tags ? { tags } : {})]) }), { baseEdit: true });
      A.fillFrame(['c']);
      return sc('s1').elements[0] as unknown as PosterEl;
    };
    const plain = fill();
    const c = fill(['ne', 'sw']);
    assert.ok(c.w < plain.w, `${c.w} < ${plain.w}`);
    // A tag stands TAG_RISE of the poster's width above its top; the frame keeps 54px clear.
    const top = c.y - posterHeight(c.w) / 2 - TAG_RISE * c.w;
    assert.ok(Math.abs(top - 54) < 1, `tag top ${top}`);
  });
  test('an element that draws past its box fills by what it draws, not its box', () => {
    // Six posters 190 apart, 218 wide: 1168 across, in a box of 900.
    open(lesson({ s1: scene([rack('h', Array.from({ length: 6 }, (_, i) => ({ pic: `k${i}` })), { y: 540, h: 400 })]) }), { baseEdit: true });
    A.fillFrame(['h']);
    const s = sc('s1').elements[0].scale;
    assert.ok(s > 1.3 && s < 1.5, `scale ${s}`);
  });
  const note = (extra: Record<string, unknown> = {}) => ({ id: 'n', type: 'text', x: 400, y: 160, w: 600, h: 200, ...base, text: 'Assume we are lower', size: 40, ...extra }) as DocElement;
  const drawnAt = (id: string) => {
    const e = sc('s1').elements.find((x) => x.id === id) as unknown as PosterEl;
    const tf = { ...e, ...e.steps?.at(-1)?.set };
    const h = posterHeight(tf.w);
    return { x0: tf.x - tf.w / 2, x1: tf.x + tf.w / 2, y0: tf.y - h / 2, y1: tf.y + h / 2, w: tf.w };
  };
  test('keeps clear of something else on screen', () => {
    open(lesson({ s1: scene([note(), poster('c', 960, 540, 'x')], { a: 10 }) }), { frame: 40, parked: 'a' });
    A.fillFrame(['c']);
    const c = drawnAt('c');
    // The note's box, x 100 to 700, y 60 to 260: the poster is right of it or below it.
    assert.ok(c.x0 >= 700 || c.y0 >= 260, JSON.stringify(c));
    assert.equal(flash, `Grew to ${Math.round((c.w / 200) * 100)}% to fill the frame at @a, clear of “Assume we are lower” (Shift: fill over it).`);
  });
  test('names what it kept clear of, as the layers list does, two alike numbered', () => {
    const named = (id: string, x: number, y: number) => poster(id, x, y, 'elm', { w: 120, h: posterHeight(120) });
    open(lesson({ s1: scene([note(), named('w1', 1700, 160), named('w2', 1700, 920), poster('c', 960, 540, 'x')], { a: 10 }) }), { frame: 40, parked: 'a' });
    A.fillFrame(['c']);
    assert.match(flash, /, clear of “Assume we are lower”, Elm · 1 and Elm · 2 \(Shift: fill over them\)\.$/);
  });
  test("in a layout, names what it kept clear of with the layout's defaults, as the layers list does", () => {
    // The gauge's number is its slot's, filled by the layout's default: 7, not its own 5.
    const bar = gauge('bb', { x: 400, y: 160, w: 600, h: 200, slot: 'pow', value: 5, marks: [{ value: 3 }] });
    const lay: LibraryDoc = { version: 1, id: 'ly-x', kind: 'layout', name: 'X', size: { w: 1920, h: 1080 }, cues: [], params: [{ name: 'pow', kind: 'number', default: 7 }], elements: [bar, poster('c', 960, 540, 'x')] };
    open(lesson({ s1: scene([]) }), { mode: 'layouts', libSel: { layout: 'ly-x', component: null }, baseEdit: true }, { layouts: { 'ly-x': lay } });
    A.fillFrame(['c']);
    assert.match(flash, /, clear of gauge 7 of 3 \(Shift: fill over it\)\.$/);
  });
  test('filled again, it says it already fills the frame rather than that it shrank to 100%', () => {
    open(lesson({ s1: scene([note(), poster('c', 960, 540, 'x')], { a: 10 }) }), { frame: 40, parked: 'a' });
    A.fillFrame(['c']);
    const once = drawnAt('c');
    A.fillFrame(['c']);
    assert.deepEqual(drawnAt('c'), once);
    assert.equal(flash, 'Already fills the frame at @a, clear of “Assume we are lower” (Shift: fill over it).');
    // Filled in the base, then again parked: no move at the cue for a height rounded differently.
    open(lesson({ s1: scene([poster('c', 960, 540, 'x')], { a: 10 }) }), { baseEdit: true });
    A.fillFrame(['c']);
    S.useStore.setState({ baseEdit: false, frame: 40, parked: 'a' } as never);
    A.fillFrame(['c']);
    assert.equal(sc('s1').elements[0].steps, undefined);
    assert.equal(flash, 'Already fills the frame at @a.');
  });
  test('in base mode too, against what the stage draws there', () => {
    open(lesson({ s1: scene([note(), poster('c', 960, 540, 'x')], { a: 10 }) }), { frame: 40, baseEdit: true });
    A.fillFrame(['c']);
    const c = drawnAt('c');
    assert.ok(c.x0 >= 700 || c.y0 >= 260, JSON.stringify(c));
  });
  test('held by its height above a row of things, it stays in the middle', () => {
    const pill = (id: string, x: number) => ({ id, type: 'pill', x, y: 950, w: 200, h: 80, ...base, text: id }) as DocElement;
    const wide = { id: 'w', type: 'shape', x: 960, y: 500, w: 900, h: 600, ...base, shape: 'rect' } as DocElement;
    open(lesson({ s1: scene([pill('p1', 300), pill('p2', 700), pill('p3', 1200), pill('p4', 1600), wide], { a: 10 }) }), { frame: 40, parked: 'a' });
    A.fillFrame(['w']);
    const set = sc('s1').elements.find((e) => e.id === 'w')!.steps!.at(-1)!.set;
    // Unchanged from 960, so the move doesn't set it.
    assert.equal(set.x ?? 960, 960);
    assert.ok(set.w! > 900 && set.y! + set.h! / 2 <= 950 - 40, JSON.stringify(set));
  });
  test('of two spaces about as big, it takes the one where it sits nearer the middle', () => {
    const rect = (id: string, x: number, y: number, w: number, h: number) => ({ id, type: 'shape', shape: 'rect', x, y, w, h, ...base }) as DocElement;
    // A box top right and one bottom right: a tall column on the left and a band across the top fit it about equally.
    open(lesson({ s1: scene([rect('g', 495, 540, 800, 600), rect('k2', 1509, 354, 582, 552), rect('k1', 1359, 840, 882, 324)]) }), { baseEdit: true });
    A.fillFrame(['g']);
    const g = sc('s1').elements.find((e) => e.id === 'g')!;
    assert.ok(Math.hypot(g.x - 960, g.y - 540) < 300, JSON.stringify(g));
    assert.ok(g.w <= 800 * 1.0001, 'no bigger than the space it was given');
  });
  test('Shift fills over it, centred, as with nothing there', () => {
    open(lesson({ s1: scene([note(), poster('c', 960, 540, 'x')], { a: 10 }) }), { frame: 40, parked: 'a' });
    A.fillFrame(['c'], { over: true });
    const over = drawnAt('c');
    open(lesson({ s1: scene([poster('c', 960, 540, 'x')], { a: 10 }) }), { frame: 40, parked: 'a' });
    A.fillFrame(['c']);
    assert.deepEqual(over, drawnAt('c'));
  });
  test('a region it sits in, or something on screen only after it has gone, is not in the way', () => {
    const region = { id: 'z', type: 'shape', x: 960, y: 540, w: 700, h: 700, ...base, shape: 'rect' } as DocElement;
    const gone = { exit: { cue: 'gone', preset: 'fade' } } as Partial<PosterEl>;
    const frames = { a: 10, gone: 150, later: 200 };
    open(lesson({ s1: scene([region, note({ enter: { cue: 'later', preset: 'fade' } }), poster('c', 960, 540, 'x', gone)], frames) }), { frame: 40, parked: 'a' });
    A.fillFrame(['c']);
    const c = drawnAt('c');
    open(lesson({ s1: scene([poster('c', 960, 540, 'x', gone)], frames) }), { frame: 40, parked: 'a' });
    A.fillFrame(['c']);
    assert.deepEqual(c, drawnAt('c'));
  });
  test('something that comes on at a later cue while it is still on screen is kept clear of', () => {
    open(lesson({ s1: scene([note({ enter: { cue: 'later', preset: 'fade' } }), poster('c', 960, 540, 'x')], { a: 10, later: 200 }) }), { frame: 40, parked: 'a' });
    A.fillFrame(['c']);
    const c = drawnAt('c');
    assert.ok(c.x0 >= 700 || c.y0 >= 260, JSON.stringify(c));
    assert.match(flash, /clear of “Assume we are lower” \(Shift: fill over it\)/);
  });
  test('filled at the start, the tags its later cues add stay in the frame', () => {
    const fill = (extra: Partial<PosterEl>) => {
      open(lesson({ s1: scene([poster('c', 960, 540, 'oak', extra)], { b: 60, c: 120 }) }));
      A.fillFrame(['c']);
      return sc('s1').elements[0] as unknown as PosterEl;
    };
    const later = fill({ steps: [{ id: 's1', cue: 'b', set: {}, props: { tags: ['ne'] } }, { id: 's2', cue: 'c', set: {}, props: { tags: ['ne', 'sw'] } }] });
    const already = fill({ tags: ['ne', 'sw'] });
    // The same size and place as a poster that shows them all from the start: the fill sees every cue it's on screen at.
    assert.deepEqual([later.x, later.y, later.w], [already.x, already.y, already.w]);
    const t = S.canvasTarget(S.useStore.getState())!;
    const el = sc('s1').elements[0];
    for (const c of ['b', 'c']) assert.deepEqual(A.pastEdges(el, O.poseAt(el, c, t), t.size), []);
  });
  test('a later move that puts it somewhere of its own keeps it from growing past the frame there', () => {
    // At @b it slides to the right edge's side: it can't grow there past x 1920, whatever room the start has.
    open(lesson({ s1: scene([poster('c', 960, 540, 'x', { steps: [{ id: 's1', cue: 'b', set: { x: 1700 } }] })], { b: 60 }) }));
    A.fillFrame(['c']);
    const c = sc('s1').elements[0] as unknown as PosterEl;
    assert.ok(1700 + c.w / 2 <= 1920 && 1700 + c.w / 2 > 1900, `w ${c.w}`);
    assert.equal(c.steps![0].set.x, 1700);
    assert.match(flash, /where it moves at @b/);
  });
  test('held by a later move, its tags stay in the frame there too: their lap past the edge does not shrink with it', () => {
    open(lesson({ s1: scene([poster('c', 960, 540, 'oak', { w: 565, tags: ['ne', 'sw'], steps: [{ id: 's1', cue: 'b', set: { x: 1810 } }] })], { b: 60 }) }));
    A.fillFrame(['c']);
    const c = sc('s1').elements[0] as unknown as PosterEl;
    const t = S.canvasTarget(S.useStore.getState())!;
    assert.deepEqual(A.pastEdges(c, O.poseAt(c, 'b', t), t.size), []);
    // Its top-right tag laps the right edge by TAG_LAP whatever the poster's size: as big as that leaves room for.
    const right = 1810 + c.w / 2 + TAG_LAP;
    assert.ok(right <= 1921 && right > 1915, `right ${right}`);
    assert.match(flash, /where it moves at @b/);
  });
  test("grown into a space with a poster's tags, the tags' lap is not grown with it", () => {
    // Turned sideways, its tags lap its top and bottom. Shrunk to a third, a lap shrunk with the poster would leave them
    // 5px past the space each way.
    const big = poster('c', 960, 540, 'oak', { w: 3000, rotation: 90, tags: ['ne', 'sw'] });
    open(lesson({ s1: scene([big]) }));
    A.fillFrame(['c']);
    const c = sc('s1').elements[0] as unknown as PosterEl;
    const [y0, y1] = [c.y - c.w / 2 - TAG_LAP, c.y + c.w / 2 + TAG_LAP];
    // 90% of the frame's height, centred: 54 to 1026, to the pixel.
    assert.ok(Math.abs(y0 - 54) <= 1 && Math.abs(y1 - 1026) <= 1, `${y0}..${y1}`);
  });
  test('what comes on at a cue it has moved away by is not in the way of where the fill puts it', () => {
    // At @main the poster slides left; a box comes on bottom centre there, where the poster no longer is.
    const steps = [{ id: 's1', cue: 'main', set: { x: 400 } }];
    const box = { id: 'b', type: 'shape', shape: 'rect', x: 960, y: 800, w: 400, h: 200, ...base, enter: { cue: 'main', preset: 'fade' } } as DocElement;
    const filled = (els: DocElement[]) => {
      open(lesson({ s1: scene(els, { main: 200 }) }));
      A.fillFrame(['c']);
      const c = sc('s1').elements.find((e) => e.id === 'c')!;
      return [c.x, c.y, c.w];
    };
    const base0 = filled([poster('c', 960, 540, 'x', { steps })]);
    assert.deepEqual(filled([box, poster('c', 960, 540, 'x', { steps })]), base0);
    // At the start, before it moves, the same box is in the way.
    assert.notDeepEqual(filled([{ ...box, enter: undefined }, poster('c', 960, 540, 'x', { steps })]), base0);
  });
  test('a move before the parked cue is not the fill’s to fit', () => {
    const steps = [{ id: 's1', cue: 'a', set: { x: 1850 } }, { id: 's2', cue: 'b', set: { x: 960 } }];
    open(lesson({ s1: scene([poster('c', 960, 540, 'x', { steps })], { a: 10, b: 60 }) }), { frame: 70, parked: 'b' });
    A.fillFrame(['c']);
    const w = sc('s1').elements[0].steps!.find((x) => x.cue === 'b')!.set.w;
    open(lesson({ s1: scene([poster('c', 960, 540, 'x')], { a: 10, b: 60 }) }), { frame: 70, parked: 'b' });
    A.fillFrame(['c']);
    assert.equal(w, sc('s1').elements[0].steps!.at(-1)!.set.w);
  });
});

describe('past an edge', () => {
  const t = () => S.canvasTarget(S.useStore.getState())!;
  test('names the cue of a pose past an edge when it is not the one at the playhead', () => {
    // Enters at @main with its top past the top: at the start it isn't on screen, so only @main can say so.
    const c = poster('c', 960, 60, 'x', { enter: { cue: 'main', preset: 'pop' } });
    open(lesson({ s1: scene([c], { a: 10, main: 200 }) }));
    assert.deepEqual(A.pastEdgesOver(c, t(), null, false), { edges: ['top'], at: 'main' });
    // Parked at @main, where it is on screen: it's the pose there, with no cue to name.
    assert.deepEqual(A.pastEdgesOver(c, t(), 'main', true), { edges: ['top'] });
  });
  test('a tag a later cue adds that runs past the bottom', () => {
    const c = poster('c', 960, 920, 'oak', { steps: [{ id: 's1', cue: 'b', set: {}, props: { tags: ['sw'] } }] });
    open(lesson({ s1: scene([c], { b: 60 }) }));
    assert.deepEqual(A.pastEdgesOver(c, t(), null, true), { edges: ['bottom'], at: 'b' });
    // Gone before @b: never seen with it.
    const gone = { ...c, exit: { cue: 'b', preset: 'fade' } } as unknown as PosterEl;
    assert.deepEqual(A.pastEdgesOver(gone, t(), null, true), { edges: [] });
  });
  test("a layout's instance by what its doc draws, not its box the size of the frame", () => {
    // A row of five in the middle of a full-frame layout, moved 200 left: the row stays well inside the frame, though
    // the box runs 200 past the left edge.
    const lay: LibraryDoc = {
      version: 1, id: 'ly-row', kind: 'layout', name: 'Row', size: { w: 1920, h: 1080 }, cues: [], params: [],
      elements: [rack('row', [0, 1, 2, 3, 4].map(() => ({ pic: null })), { y: 560, w: 1486, h: 660 })],
    };
    const inst = (x: number, extra: Partial<InstanceEl> = {}) => ({ id: 'L', type: 'instance', ref: 'ly-row', x, y: 540, w: 1920, h: 1080, ...base, args: {}, ...extra }) as InstanceEl;
    open(lesson({ s1: scene([inst(760)]) }), {}, { layouts: { 'ly-row': lay } });
    assert.deepEqual(A.pastEdgesOver(inst(760), t(), null, true), { edges: [] });
    // Its box alone (with no library to look in) is past the left edge.
    assert.deepEqual(A.pastEdges(inst(760), { tf: inst(760), props: {} }, t().size), ['left']);
    // Moved far enough that the row itself runs past; and half the size, by what it draws there.
    assert.deepEqual(A.pastEdgesOver(inst(300), t(), null, true), { edges: ['left'] });
    assert.deepEqual(A.pastEdgesOver(inst(300, { w: 960, h: 540 }), t(), null, true), { edges: [] });
    assert.deepEqual(A.pastEdges(inst(300, { w: 960, h: 540 }), { tf: inst(300, { w: 960, h: 540 }), props: {} }, t().size), ["left"]);
    // This use's override moves the row down past the bottom: what it draws there counts.
    assert.deepEqual(A.pastEdgesOver(inst(960, { overrides: { row: { y: 1000 } } }), t(), null, true), { edges: ['bottom'] });
  });
  test("a layout's part judged in each of its poses, as the part placed loose is: one that comes on from off the frame isn't past its edge", () => {
    // Off the left of the frame at its base, it slides in to x 400 at the layout's own cue: never cut off by the edge.
    const slides = poster('c', -300, 540, 'x', { steps: [{ id: 'st', cue: 'in', set: { x: 400 }, props: {} }] });
    const lay = (part: DocElement): LibraryDoc => ({ version: 1, id: 'ly-slide', kind: 'layout', name: 'Slide', size: { w: 1920, h: 1080 }, cues: ['in'], params: [], elements: [part] });
    const inst = (x: number, extra: Partial<InstanceEl> = {}) => ({ id: 'L', type: 'instance', ref: 'ly-slide', x, y: 540, w: 1920, h: 1080, ...base, args: {}, ...extra }) as InstanceEl;
    open(lesson({ s1: scene([inst(960), { ...slides, id: 'loose' }], { in: 30 }) }), {}, { layouts: { 'ly-slide': lay(slides) } });
    // The same poster placed loose, moved at @in as the layout moves it: nothing to say. The layout at home: nothing either
    // (the box round both its poses ran from x -400 to 500, past the left edge).
    const loose = { ...slides, id: 'loose', steps: [{ id: 'st', cue: 'in', set: { x: 400 }, props: {} }] } as unknown as PosterEl;
    assert.deepEqual(A.pastEdgesOver(loose, t(), null, true), { edges: [] });
    assert.deepEqual(A.pastEdgesOver(inst(960), t(), null, true), { edges: [] });
    // Moved 350 left, the place it slides in to stands across the edge: past it, as a loose copy there would be.
    assert.deepEqual(A.pastEdgesOver(inst(610), t(), null, true), { edges: ['left'] });
    assert.deepEqual(A.pastEdgesOver({ ...loose, steps: [{ id: 'st', cue: 'in', set: { x: 50 }, props: {} }] } as unknown as PosterEl, t(), null, true), { edges: ['left'], at: 'in' });
    // A part across the edge at its base is past it wherever it goes after; turned half over with the instance, the
    // edge it crosses turns with it.
    const across = poster('c', 50, 540, 'x', { steps: [{ id: 'st', cue: 'in', set: { x: 400 }, props: {} }] });
    open(lesson({ s1: scene([inst(960)], { in: 30 }) }), {}, { layouts: { 'ly-slide': lay(across) } });
    assert.deepEqual(A.pastEdgesOver(inst(960), t(), null, true), { edges: ['left'] });
    assert.deepEqual(A.pastEdgesOver(inst(960, { rotation: 180 }), t(), null, true), { edges: ['right'] });
    // A part faded out at its base, there to fade in, isn't seen there.
    const faded = poster('c', 50, 540, 'x', { opacity: 0, steps: [{ id: 'st', cue: 'in', set: { x: 400, opacity: 1 }, props: {} }] });
    open(lesson({ s1: scene([inst(960)], { in: 30 }) }), {}, { layouts: { 'ly-slide': lay(faded) } });
    assert.deepEqual(A.pastEdgesOver(inst(960), t(), null, true), { edges: [] });
    // Every part hidden by this use: it draws nothing, so moved 150 right it is past no edge (not the frame's box).
    const hidden = { overrides: { c: { hidden: true } } } as Partial<InstanceEl>;
    open(lesson({ s1: scene([inst(1110, hidden)], { in: 30 }) }), {}, { layouts: { 'ly-slide': lay(across) } });
    assert.deepEqual(A.pastEdgesOver(inst(1110, hidden), t(), null, true), { edges: [] });
    // With its part shown again, the part is judged where it stands: well inside there, across the left edge 100 left of home.
    assert.deepEqual(A.pastEdgesOver(inst(1110), t(), null, true), { edges: [] });
    assert.deepEqual(A.pastEdgesOver(inst(860), t(), null, true), { edges: ['left'] });
  });
  test("a poster a layout's slot fills draws that poster's tags, as the renderer fills it: one that laps the bottom is past it", () => {
    // The layout's own poster is empty: filled by the slot with a picture the project has, its tag laps the bottom.
    const part = poster('c', 960, 920, null, { slot: 'pick', tags: ['sw'] });
    const lay = (dflt?: string): LibraryDoc => ({ version: 1, id: 'ly-pick', kind: 'layout', name: 'Pick', size: { w: 1920, h: 1080 }, cues: [], params: [{ name: 'pick', kind: 'test.print', ...(dflt ? { default: dflt } : {}) }], elements: [part] });
    const inst = (args: InstanceEl['args']) => ({ id: 'L', type: 'instance', ref: 'ly-pick', x: 960, y: 540, w: 1920, h: 1080, ...base, args }) as InstanceEl;
    open(lesson({ s1: scene([inst({ pick: 'oak' })]) }), {}, { layouts: { 'ly-pick': lay() } });
    assert.deepEqual(A.pastEdgesOver(inst({ pick: 'oak' }), t(), null, true), { edges: ['bottom'] });
    // Unfilled, it draws no picture and no tag: inside.
    assert.deepEqual(A.pastEdgesOver(inst({}), t(), null, true), { edges: [] });
    // The layout open on its own draws its default in the slot, and is judged by what that draws.
    open(lesson({ s1: scene([]) }), { mode: 'layouts', libSel: { layout: 'ly-pick', component: null } }, { layouts: { 'ly-pick': lay('oak') } });
    assert.deepEqual(A.pastEdgesOver(part, t(), null, true), { edges: ['bottom'] });
  });
  test('a pill whose slot this use set Empty draws nothing, so it runs past no edge; on a default of nothing it still does', () => {
    // cp-verdict-bad's pill, passed on by a layout's slot (ly-two-sides' verdicts), standing across the left edge.
    const comp: LibraryDoc = {
      version: 1, id: 'cp-v', kind: 'component', name: 'V', size: { w: 700, h: 150 }, cues: [], params: [{ name: 'text', kind: 'text', default: 'BAD' }],
      elements: [{ id: 'pill', type: 'pill', x: 350, y: 75, w: 700, h: 150, ...base, text: 'BAD', tone: 'bad', size: 56, icon: 'cross', slot: 'text' } as DocElement],
    };
    const lay = (dflt: string): LibraryDoc => ({
      version: 1, id: 'ly-v', kind: 'layout', name: 'L', size: { w: 1920, h: 1080 }, cues: [], params: [{ name: 'verdict', kind: 'text', default: dflt }],
      elements: [{ id: 'v', type: 'instance', ref: 'cp-v', x: 200, y: 540, w: 700, h: 150, ...base, args: { text: { $param: 'verdict' } } } as DocElement],
    });
    const inst = (args: InstanceEl['args']) => ({ id: 'L', type: 'instance', ref: 'ly-v', x: 960, y: 540, w: 1920, h: 1080, ...base, args }) as InstanceEl;
    open(lesson({ s1: scene([inst({})]) }), {}, { components: { 'cp-v': comp }, layouts: { 'ly-v': lay('BAD') } });
    assert.deepEqual(A.pastEdgesOver(inst({}), t(), null, true), { edges: ['left'] });
    assert.deepEqual(A.pastEdgesOver(inst({ verdict: '' }), t(), null, true), { edges: [] });
    open(lesson({ s1: scene([inst({})]) }), {}, { components: { 'cp-v': comp }, layouts: { 'ly-v': lay('') } });
    assert.deepEqual(A.pastEdgesOver(inst({}), t(), null, true), { edges: ['left'] });
  });
  // From (770, 215) to (1350, 70), bowed. Its turned box's corner pokes past the top; the arrow doesn't.
  const arrow = (extra: Record<string, unknown> = {}) =>
    ({ id: 'ar', type: 'shape', shape: 'arrow', x: 1060, y: 142.5, w: 597.85, h: 215, ...base, rotation: -14.036, bend: -0.15, stroke: 'accent', ...extra }) as DocElement;
  test('a line or arrow by the path and heads it draws, not its turned box', () => {
    open(lesson({ s1: scene([arrow()]) }));
    assert.deepEqual(A.pastEdgesOver(arrow(), t(), null, true), { edges: [] });
    // 80 higher, its head is past the top.
    assert.deepEqual(A.pastEdgesOver(arrow({ y: 62.5 }), t(), null, true), { edges: ['top'] });
    // A straight one whose box is taller than what it draws: the line at y 20, its head 9.6 either side.
    const line = { id: 'ln', type: 'shape', shape: 'arrow', x: 960, y: 20, w: 400, h: 60, ...base } as DocElement;
    assert.deepEqual(A.pastEdgesOver(line, t(), null, true), { edges: [] });
    assert.deepEqual(A.pastEdgesOver({ ...line, y: 5 } as DocElement, t(), null, true), { edges: ['top'] });
  });
  test('Fill frame grows an arrow to its path, not its turned box', () => {
    open(lesson({ s1: scene([arrow()]) }), { baseEdit: true });
    A.fillFrame(['ar']);
    const e = sc('s1').elements[0];
    // The bowed path as ShapeBody draws it, about the box's centre, turned: it reaches the 90% frame on one axis.
    const a = (e.rotation * Math.PI) / 180;
    const pts = Array.from({ length: 33 }, (_, i) => {
      const u = i / 32;
      const [px, py] = [(u - 0.5) * e.w, 2 * u * (1 - u) * 0.15 * e.w * 2];
      return [e.x + px * Math.cos(a) - py * Math.sin(a), e.y + px * Math.sin(a) + py * Math.cos(a)];
    });
    const [x0, x1] = [Math.min(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[0]))];
    const [y0, y1] = [Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[1]))];
    assert.ok(x0 >= 96 && x1 <= 1824 && y0 >= 54 && y1 <= 1026, JSON.stringify({ x0, x1, y0, y1 }));
    assert.ok(x1 - x0 > 1728 - 20 || y1 - y0 > 972 - 20, JSON.stringify({ x0, x1, y0, y1 }));
  });
  test("the stage's outline goes round a turned, bent arrow's path and heads, and a click picks it only near them", () => {
    // From 700,300 To 1200,20, Bend -0.25, both ends. Its wrapper, turned, is x 624-1276, y -116-436.
    const w = Math.hypot(500, 280);
    const deg = (Math.atan2(-280, 500) * 180) / Math.PI;
    const el = { id: 'ar', type: 'shape', shape: 'arrow', x: 950, y: 160, w, h: 310, ...base, rotation: deg, bend: -0.25, twoWay: true, stroke: 'accent' } as ShapeEl;
    const box = { left: 624, top: -116, right: 1276, bottom: 436, width: 652, height: 552 };
    const n = { dataset: { type: 'shape' }, getBoundingClientRect: () => box, firstElementChild: null, querySelectorAll: () => [] };
    const r = PR.drawnRect(n, { left: 0, top: 0 }, false, { shape: A.lineShape(el, w), deg, f: 1 });
    // The path is x 700-1205, y 20-327: its stroke reaches 2 below that.
    assert.deepEqual([r.x, r.y, r.x + r.w, r.y + r.h].map(Math.round), [700, 20, 1205, 329]);
    assert.deepEqual(r.c, { x: 950, y: 160 });
    const hit = (x: number, y: number) => PR.hitTest(['ar'], { ar: r }, [el], x, y, null);
    // In its turned box, nowhere near what it draws.
    assert.equal(hit(1240, 380), null);
    assert.equal(hit(950, 160), null);
    // On its stroke, a few pixels off it (square to it, at its middle), and on a head.
    const mid = r.ink!.path[32];
    const off = (d: number) => hit(mid.x - d * Math.sin((deg * Math.PI) / 180), mid.y + d * Math.cos((deg * Math.PI) / 180));
    assert.equal(off(0), 'ar');
    assert.equal(off(7), 'ar');
    assert.equal(off(-7), 'ar');
    assert.equal(off(10), null);
    assert.equal(hit(1197, 22), 'ar');
    assert.equal(hit(703, 299), 'ar');
  });
  // ShapeBody's geometry, finely sampled: the stroke (inset at each head) sw/2 round its path, and the heads.
  const drawnLine = (e: { x: number; y: number; w: number; rotation: number; scale: number; bend?: number; strokeWidth?: number; shape: string; twoWay?: boolean }) => {
    const [sw, w] = [e.strokeWidth ?? 4, e.w];
    const head = Math.max(12, sw * 4);
    const ctrl = { x: 0, y: -(e.bend ?? 0) * w * 2 };
    const tip = (x: number) => {
      const a = Math.atan2(-ctrl.y, x - ctrl.x);
      const back = (d: number, side: number): [number, number] => [x - Math.cos(a) * d - Math.sin(a) * side, -Math.sin(a) * d + Math.cos(a) * side];
      return { poly: [[x, 0], back(head, -head * 0.6), back(head, head * 0.6)] as [number, number][], inset: back(head * 0.9, 0) };
    };
    const arrow = e.shape === 'arrow';
    const [start, end] = [tip(-w / 2), tip(w / 2)];
    const [p0, p2] = [arrow && e.twoWay ? start.inset : [-w / 2, 0], arrow ? end.inset : [w / 2, 0]];
    const pts: [number, number, number][] = [];
    for (let i = 0; i <= 2000; i++) {
      const u = i / 2000;
      pts.push([(1 - u) ** 2 * p0[0] + 2 * u * (1 - u) * ctrl.x + u ** 2 * p2[0], (1 - u) ** 2 * p0[1] + 2 * u * (1 - u) * ctrl.y + u ** 2 * p2[1], sw / 2]);
    }
    if (arrow) pts.push(...end.poly.map(([x, y]) => [x, y, 0] as [number, number, number]));
    if (arrow && e.twoWay) pts.push(...start.poly.map(([x, y]) => [x, y, 0] as [number, number, number]));
    const a = (e.rotation * Math.PI) / 180;
    const on = pts.map(([px, py, r]) => [e.x + (px * Math.cos(a) - py * Math.sin(a)) * e.scale, e.y + (px * Math.sin(a) + py * Math.cos(a)) * e.scale, r * e.scale]);
    return {
      x0: Math.min(...on.map(([x, , r]) => x - r)),
      x1: Math.max(...on.map(([x, , r]) => x + r)),
      y0: Math.min(...on.map(([, y, r]) => y - r)),
      y1: Math.max(...on.map(([, y, r]) => y + r)),
    };
  };
  // A short thick one's head is its outermost part at first and its path later: no one side holds at every size.
  for (const [name, extra] of [
    ['a short, thick, straight arrow, turned', { w: 50, h: 40, strokeWidth: 14, rotation: 60 }],
    ['a small, bowed, thick two-way arrow, turned', { w: 60, h: 80, bend: 0.4, strokeWidth: 12, twoWay: true, rotation: 35 }],
    ['a long line bent the other way', { shape: 'line', w: 300, h: 200, bend: -0.3, strokeWidth: 6, rotation: -20 }],
    ['a 20 long arrow, steep', { w: 20, h: 40, rotation: 70 }],
    ['a 40 long arrow, steep', { w: 40, h: 40, rotation: 70 }],
    ['a 60 long arrow, stroke 8, steep', { w: 60, h: 40, strokeWidth: 8, rotation: 75 }],
    ['a 100 long arrow, stroke 8, at 45', { w: 100, h: 40, strokeWidth: 8, rotation: 45 }],
    ['a huge bowed arrow, shrunk', { w: 3000, h: 100, bend: 0.2, strokeWidth: 30, rotation: 10 }],
  ] as const)
    test(`Fill frame fills the frame with ${name}, and no further`, () => {
      const el = { id: 'ar', type: 'shape', shape: 'arrow', x: 960, y: 540, ...base, stroke: 'accent', ...extra } as unknown as DocElement;
      open(lesson({ s1: scene([el]) }), { baseEdit: true });
      A.fillFrame(['ar']);
      const b = drawnLine(sc('s1').elements[0] as never);
      assert.ok(b.x0 >= 96 - 1 && b.x1 <= 1824 + 1 && b.y0 >= 54 - 1 && b.y1 <= 1026 + 1, JSON.stringify(b));
      assert.ok(b.x1 - b.x0 > 1728 - 4 || b.y1 - b.y0 > 972 - 4, JSON.stringify(b));
    });
});

describe('frame it', () => {
  const zoomOn = (el: DocElement) => {
    open(lesson({ s1: scene([el], { a: 10 }) }), { frame: 40, parked: 'a' });
    A.addCameraShot([el.id]);
    return sc('s1').camera.at(-1)!;
  };
  test('frames a poster as drawn, its scale included', () => {
    // 218 wide as stored, 462 by 645 as drawn at its scale of 2.12.
    const shot = zoomOn(poster('c', 960, 540, 'x', { w: 218, h: 304, scale: 2.12 }));
    assert.equal(shot.zoom, Math.round((1080 / (posterHeight(218) * 2.12 * 1.25)) * 100) / 100);
    assert.ok(shot.zoom > 1.3 && shot.zoom < 1.4, String(shot.zoom));
  });
  test('an element that draws past its box by what it draws, and a turned poster by the box it takes', () => {
    // Six posters, 1168 across in a box of 900.
    const row = rack('h', Array.from({ length: 6 }, (_, i) => ({ pic: `k${i}` })), { y: 540, h: 400 });
    assert.ok(zoomOn(row).zoom < 1920 / (900 * 1.25));
    const sideways = zoomOn(poster('c', 960, 540, 'x', { w: 300, h: 419, rotation: 90 }));
    assert.equal(sideways.zoom, Math.round((1080 / (300 * 1.25)) * 100) / 100);
  });
  test('near an edge the shot stays on the frame, the poster off centre in it', () => {
    const shot = zoomOn(poster('c', 1564, 540, 'x', { w: 218, h: 304, scale: 2.12 }));
    const half = 1920 / shot.zoom / 2;
    assert.ok(shot.x + half <= 1920 && shot.x < 1564, JSON.stringify(shot));
    // The poster is still all in the shot.
    assert.ok(1564 + (218 * 2.12) / 2 <= shot.x + half, JSON.stringify(shot));
  });
  test("a part of a layout's instance by its box where the instance draws it, its size, place and turn", () => {
    const lay: LibraryDoc = { version: 1, id: 'ly-f', kind: 'layout', name: 'F', size: { w: 1920, h: 1080 }, cues: [], params: [], elements: [poster('p', 480, 540, 'x', { w: 300, h: 419 })] };
    const frame = (extra: Partial<InstanceEl>) => {
      const inst = { id: 'L', type: 'instance', ref: 'ly-f', x: 960, y: 540, w: 1920, h: 1080, ...base, args: {}, ...extra } as InstanceEl;
      open(lesson({ s1: scene([inst], { a: 10 }) }), { frame: 40, parked: 'a' }, { layouts: { 'ly-f': lay } });
      A.addCameraShot(['L/p']);
      return sc('s1').camera.at(-1)!;
    };
    const zoom = (w: number) => Math.round((1080 / (posterHeight(w) * 1.25)) * 100) / 100;
    // Half size, its top-left at the frame's: the poster is 150 wide about (240, 270).
    const half = frame({ x: 480, y: 270, w: 960, h: 540 });
    assert.deepEqual([half.cue, half.x, half.y, half.zoom], ['a', 240, 270, zoom(150)]);
    // Turned half round about the frame's centre: on the right.
    const turned = frame({ rotation: 180 });
    assert.deepEqual([turned.x, turned.y, turned.zoom], [1440, 540, zoom(300)]);
    assert.match(flash, /^Camera frames the selection at @a/);
  });
  test("a pill in a layout's instance by what it draws, found by its path", () => {
    const pill = { id: 'p', type: 'pill', x: 480, y: 540, w: 260, h: 80, ...base, text: 'BELOW RATE BY ONE' } as DocElement;
    const lay: LibraryDoc = { version: 1, id: 'ly-f', kind: 'layout', name: 'F', size: { w: 1920, h: 1080 }, cues: [], params: [], elements: [pill] };
    const inst = { id: 'L', type: 'instance', ref: 'ly-f', x: 960, y: 540, w: 1920, h: 1080, ...base, args: {} } as InstanceEl;
    open(lesson({ s1: scene([inst], { a: 10 }) }), { frame: 40, parked: 'a' }, { layouts: { 'ly-f': lay } });
    // The stage as the render stamps it: the part's box under its path, its words drawing it 420 by 62.
    const g = globalThis as Record<string, unknown>;
    const d = g.document as Record<string, unknown>;
    d.querySelector = (sel: string) =>
      sel.includes('[data-el="L/p"]') ? { offsetWidth: 260, offsetHeight: 80, firstElementChild: { offsetLeft: 130, offsetTop: 40, offsetWidth: 420, offsetHeight: 62 } } : null;
    g.getComputedStyle = () => ({ transform: 'matrix(1, 0, 0, 1, -210, -31)', transformOrigin: '210px 31px' });
    try {
      A.addCameraShot(['L/p']);
    } finally {
      delete d.querySelector;
      delete g.getComputedStyle;
    }
    // 420 wide with its margin, not the 260 its box gives it.
    assert.deepEqual(sc('s1').camera.map((k) => [k.x, k.y, k.zoom]), [[480, 540, Math.round((1920 / (420 * 1.25)) * 100) / 100]]);
  });
  test('at a cue with a shot already, Frame it and the full-stage button frame that shot again, one undo step each', () => {
    const c = poster('c', 600, 540, 'x', { w: 300, h: 419 });
    open(lesson({ s1: scene([c], { a: 10 }) }), { frame: 40, parked: 'a' });
    A.addCameraShot(['c']);
    const [shot] = sc('s1').camera;
    const steps = S.useStore.getState().past.length;
    A.addCameraShot([]);
    // Still the one shot, by its id: a second at @a would only hide the first.
    assert.deepEqual(sc('s1').camera.map((k) => [k.id, k.cue, k.x, k.y, k.zoom]), [[shot.id, 'a', 960, 540, 1]]);
    assert.equal(flash, 'The shot at @a is back to the full stage.');
    A.addCameraShot(['c']);
    assert.deepEqual(sc('s1').camera.map((k) => [k.id, k.x, k.zoom]), [[shot.id, shot.x, shot.zoom]]);
    assert.equal(flash, `The shot at @a frames the selection now (zoom ${shot.zoom}).`);
    assert.equal(S.useStore.getState().past.length, steps + 2);
    // The start's shot, stored with no cue at all, is the one at the start.
    open(lesson({ s1: scene([c], { a: 10 }) }), { frame: 0 });
    S.useStore.getState().edit((d) => void d.lesson!.scenes.s1.camera.push({ id: 'k0', x: 600, y: 540, zoom: 2 } as never));
    A.addCameraShot([]);
    assert.deepEqual(sc('s1').camera.map((k) => [k.id, k.zoom]), [['k0', 1]]);
    assert.equal(flash, 'The shot at the start is back to the full stage.');
  });
});

