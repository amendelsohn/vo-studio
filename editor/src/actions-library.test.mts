// Editor actions against the real store: library renames, components made and detached, instances and their cues. Run from the package folder:
//   node scripts/test.mjs actions-library
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import type { DocElement, InstanceEl, LibraryDoc } from '../../src/doc/types.ts';
import { A, MD, O, PIC, PK, S, SE, ST, SY, base, doc, docsIn, drawnAs, gauge, lesson, opener, poster, posterHeight, rack, sc, scene, type GaugeEl, type PosterEl, type RackEl } from './actions-fixtures.ts';

let flash = '';
const open = opener((m) => void (flash = m));

beforeEach(() => {
  flash = '';
});

describe('library renames', () => {
  // The server renames the slot or cue in the videos that aren't open first; none here.
  const noServer = globalThis.fetch;
  before(() => {
    globalThis.fetch = (async (url: string) => {
      if (url !== '/api/library/rekey') throw new Error(`no server in tests: ${url}`);
      return { ok: true, status: 200, statusText: 'OK', text: async () => JSON.stringify({ op: null, lessons: [] }) };
    }) as unknown as typeof fetch;
  });
  after(() => void (globalThis.fetch = noServer));
  const comp = (): LibraryDoc => ({ version: 1, id: 'cp-c', kind: 'component', name: 'C', size: { w: 600, h: 600 }, cues: ['go'], params: [{ name: 's', kind: 'test.print' }, { name: 't', kind: 'test.print' }], elements: [poster('k', 300, 300, null as never, { slot: 's', steps: [{ id: 'st', cue: 'go', set: { x: 200 } }] }), poster('k2', 100, 100, null as never, { slot: 't' })] });
  const layout = (): LibraryDoc => ({ version: 1, id: 'ly-l', kind: 'layout', name: 'L', size: { w: 1920, h: 1080 }, cues: [], params: [], elements: [{ id: 'n', type: 'instance', ref: 'cp-c', x: 960, y: 540, w: 600, h: 600, ...base, args: { s: 'LAYOUT' } } as InstanceEl] });
  const inScene = (): InstanceEl => ({ id: 'i', type: 'instance', ref: 'ly-l', x: 960, y: 540, w: 1920, h: 1080, ...base, args: {}, overrides: { n: { args: { s: 'SCENE', t: 'T' }, cueMap: { go: 'g1' } } as Partial<DocElement> } });
  const setup = () => open(lesson({ s1: scene([inScene()]) }), { mode: 'components', libSel: { layout: null, component: 'cp-c' } }, { components: { 'cp-c': comp() }, layouts: { 'ly-l': layout() } });
  test('a slot rename reaches fills held in overrides', async () => {
    setup();
    await A.renameSlot('s', 's2', (els) => void ((els[0] as unknown as PosterEl).slot = 's2'));
    assert.deepEqual((doc().library.layouts['ly-l'].elements[0] as InstanceEl).args, { s2: 'LAYOUT' });
    assert.deepEqual((sc('s1').elements[0] as InstanceEl).overrides!.n, { args: { s2: 'SCENE', t: 'T' }, cueMap: { go: 'g1' } });
  });
  test('renamed onto a slot that exists, it is refused: the two would be one, and one fill lost', async () => {
    setup();
    const before = doc();
    await A.renameSlot('s', 't', (els) => void ((els[0] as unknown as PosterEl).slot = 't'));
    assert.equal(doc(), before);
    assert.deepEqual((sc('s1').elements[0] as InstanceEl).overrides!.n, { args: { s: 'SCENE', t: 'T' }, cueMap: { go: 'g1' } });
    assert.equal(flash, '“t” is already one of its slots: pick another name.');
  });
  test("with the server not answering, a rename is refused and says so once", async () => {
    setup();
    const answering = globalThis.fetch;
    globalThis.fetch = (async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;
    try {
      await A.renameSlot('s', 's2', (els) => void ((els[0] as unknown as PosterEl).slot = 's2'));
    } finally {
      globalThis.fetch = answering;
    }
    assert.equal(flash, "Slot “s” isn't renamed: the other videos using it follow through the editor's server, which didn't answer. Is `vo-studio editor` still running?");
  });
  test('a cue rename reaches cue maps held in overrides', async () => {
    setup();
    await A.renameLibCue('go', 'went');
    assert.deepEqual(((sc('s1').elements[0] as InstanceEl).overrides!.n as InstanceEl).cueMap, { went: 'g1' });
  });
  test("a cue rename reaches the cues a scene's override holds", async () => {
    // A table's rows, a plugin element's marks (through its definition), a text's marks and an instance's cue map.
    const inner: LibraryDoc = { version: 1, id: 'cp-inner', kind: 'component', name: 'Inner', size: { w: 300, h: 300 }, cues: ['in'], params: [], elements: [] };
    const lg: LibraryDoc = {
      version: 1, id: 'cp-lg', kind: 'component', name: 'LG', size: { w: 600, h: 400 }, cues: ['b1', 'b2'], params: [],
      elements: [
        { id: 'lg', type: 'table', x: 300, y: 200, w: 520, h: 300, ...base, cols: 1, rows: [{ cells: ['One'], cue: 'b1' }, { cells: ['Two'], cue: 'b2' }] } as unknown as DocElement,
        gauge('gg', { x: 300, y: 350, w: 520, h: 60, marks: [{ value: 3, cue: 'b1' }, { value: 1, cue: 'b2' }] }),
        { id: 'tx', type: 'text', x: 300, y: 50, w: 500, h: 60, ...base, text: 'a {@b2}b', size: 40 } as DocElement,
        { id: 'z', type: 'instance', ref: 'cp-inner', x: 100, y: 100, w: 300, h: 300, ...base, args: {}, cueMap: { in: 'b2' } } as InstanceEl,
      ],
    };
    const ov = { lg: { rows: [{ cells: ['One'], cue: 'b1' }, { cells: ['Two'], cue: 'b1' }] }, gg: { marks: [{ value: 3, cue: 'b1' }, { value: 1, cue: 'b1' }], totalCue: 'b1' }, tx: { text: 'x {@b1}y' }, z: { cueMap: { in: 'b1' } } };
    const inst = { id: 'i', type: 'instance', ref: 'cp-lg', x: 960, y: 540, w: 600, h: 400, ...base, args: {}, cueMap: { b1: 'b1', b2: 'b2' }, overrides: ov } as unknown as InstanceEl;
    open(lesson({ s1: scene([inst], { b1: 100, b2: 200 }) }), { mode: 'components', libSel: { layout: null, component: 'cp-lg' } }, { components: { 'cp-lg': lg, 'cp-inner': inner } });
    await A.renameLibCue('b1', 'beat1');
    const i2 = sc('s1').elements[0] as InstanceEl;
    assert.deepEqual(i2.cueMap, { beat1: 'b1', b2: 'b2' });
    assert.deepEqual(i2.overrides, {
      lg: { rows: [{ cells: ['One'], cue: 'beat1' }, { cells: ['Two'], cue: 'beat1' }] },
      gg: { marks: [{ value: 3, cue: 'beat1' }, { value: 1, cue: 'beat1' }], totalCue: 'beat1' },
      tx: { text: 'x {@beat1}y' },
      z: { cueMap: { in: 'beat1' } },
    });
  });
  test('a cue something is timed to is not removed: the flash says what', async () => {
    const pills: LibraryDoc = {
      version: 1, id: 'cp-mp', kind: 'component', name: 'MP', size: { w: 900, h: 300 }, cues: ['m1', 'm2', 'm3'], params: [],
      elements: ['m1', 'm2'].map((c, i) => ({ id: `p${i}`, type: 'pill', x: 150 + i * 300, y: 150, w: 260, h: 80, ...base, text: c, enter: { cue: c, preset: 'pop' } }) as DocElement),
    };
    const inst = { id: 'i', type: 'instance', ref: 'cp-mp', x: 960, y: 540, w: 900, h: 300, ...base, args: {}, cueMap: { m1: 'x', m2: 'y', m3: 'z' }, overrides: { p0: { enter: { cue: 'm3', preset: 'pop' } } } } as unknown as InstanceEl;
    open(lesson({ s1: scene([inst], { x: 100, y: 200, z: 250 }, { title: 'Modes' }) }), { mode: 'components', libSel: { layout: null, component: 'cp-mp' }, parked: 'm3' }, { components: { 'cp-mp': pills } });
    await A.renameLibCue('m2', null);
    assert.deepEqual(doc().library.components['cp-mp'].cues, ['m1', 'm2', 'm3']);
    assert.match(flash, /@m2 is still in use: “m2”\. Move it to another cue first/);
    await A.renameLibCue('m3', null);
    assert.match(flash, /its override in “Modes”/);
    // Once nothing is timed to it, it goes, with its mappings and the parked cue.
    S.useStore.setState({ doc: { ...doc(), lesson: { ...doc().lesson!, scenes: { s1: scene([{ ...inst, overrides: undefined }], { x: 100, y: 200, z: 250 }) } } } } as never);
    await A.renameLibCue('m3', null);
    assert.deepEqual(doc().library.components['cp-mp'].cues, ['m1', 'm2']);
    assert.deepEqual((sc('s1').elements[0] as InstanceEl).cueMap, { m1: 'x', m2: 'y' });
    assert.equal(S.useStore.getState().parked, null);
  });
  test("a cue the words a scene fills a slot with hold back for follows a rename, and isn't removed while they do", async () => {
    const sum: LibraryDoc = {
      version: 1, id: 'cp-sum', kind: 'component', name: 'Sum', size: { w: 1500, h: 160 }, cues: ['b'], params: [{ name: 'sum', kind: 'text' }],
      elements: [{ id: 't', type: 'text', x: 750, y: 80, w: 1480, h: 140, ...base, text: 'sum', size: 60, slot: 'sum' } as DocElement],
    };
    const inst = { id: 'i', type: 'instance', ref: 'cp-sum', x: 960, y: 540, w: 1500, h: 160, ...base, args: { sum: '1 {@b}+ 2 {@x}= 3' } } as unknown as InstanceEl;
    open(lesson({ s1: scene([inst], { x: 100 }, { title: 'Sums' }) }), { mode: 'components', libSel: { layout: null, component: 'cp-sum' } }, { components: { 'cp-sum': sum } });
    await A.renameLibCue('b', 'plus');
    assert.deepEqual((sc('s1').elements[0] as InstanceEl).args, { sum: '1 {@plus}+ 2 {@x}= 3' });
    await A.renameLibCue('plus', null);
    assert.deepEqual(doc().library.components['cp-sum'].cues, ['plus']);
    assert.match(flash, /@plus is still in use: its slot words in “Sums”/);
  });
  test("a mark in words a layout passes on to the sum is the sum's: it follows a rename, in a scene and in the library, and holds the cue while there", async () => {
    const sum: LibraryDoc = {
      version: 1, id: 'cp-sum', kind: 'component', name: 'Sum', size: { w: 1500, h: 160 }, cues: ['b'], params: [{ name: 'sum', kind: 'text' }],
      elements: [{ id: 't', type: 'text', x: 750, y: 80, w: 1480, h: 140, ...base, text: 'sum', size: 60, slot: 'sum' } as DocElement],
    };
    // The layout passes its slot on to the sum, which shows it.
    const pass: LibraryDoc = {
      version: 1, id: 'ly-pass', kind: 'layout', name: 'Pass', size: { w: 1920, h: 1080 }, cues: [], params: [{ name: 'outer', kind: 'text' }],
      elements: [{ id: 'in', type: 'instance', ref: 'cp-sum', x: 960, y: 540, w: 1500, h: 160, ...base, args: { sum: { $param: 'outer' } } } as unknown as InstanceEl],
    };
    const use = (id: string, words: string) => ({ id, type: 'instance', ref: 'ly-pass', x: 960, y: 540, w: 1920, h: 1080, ...base, args: { outer: words } }) as InstanceEl;
    const outer: LibraryDoc = { ...pass, id: 'ly-outer', name: 'Outer', params: [], elements: [use('o', 'a {@b}c')] };
    open(lesson({ s1: scene([use('i', '1 {@b}+ 2 {@x}= 3')], { x: 100 }, { title: 'Sums' }) }), { mode: 'components', libSel: { layout: null, component: 'cp-sum' } }, { components: { 'cp-sum': sum }, layouts: { 'ly-pass': pass, 'ly-outer': outer } });
    await A.renameLibCue('b', 'plus');
    assert.deepEqual((sc('s1').elements[0] as InstanceEl).args, { outer: '1 {@plus}+ 2 {@x}= 3' });
    assert.deepEqual((doc().library.layouts['ly-outer'].elements[0] as InstanceEl).args, { outer: 'a {@plus}c' });
    await A.renameLibCue('plus', null);
    assert.deepEqual(doc().library.components['cp-sum'].cues, ['plus']);
    assert.match(flash, /@plus is still in use: its slot words in “Sums”, its slot words in “Outer”\./);
  });
  test('a cue an override reached through a layout is timed to is not removed either', async () => {
    const d: LibraryDoc = { version: 1, id: 'cp-d', kind: 'component', name: 'D', size: { w: 600, h: 600 }, cues: ['go', 'two'], params: [], elements: [gauge('led', { x: 300, y: 300, w: 400, h: 300, marks: [{ value: 1 }] })] };
    const p: LibraryDoc = { version: 1, id: 'ly-p', kind: 'layout', name: 'P', size: { w: 1920, h: 1080 }, cues: [], params: [], elements: [{ id: 'dIn', type: 'instance', ref: 'cp-d', x: 960, y: 540, w: 600, h: 600, ...base, args: {} } as InstanceEl] };
    // The scene places P and overrides P's D instance: its gauge's mark lands on D's @go.
    const inst = { id: 'p', type: 'instance', ref: 'ly-p', x: 960, y: 540, w: 1920, h: 1080, ...base, args: {}, overrides: { dIn: { overrides: { led: { marks: [{ value: 1, cue: 'go' }] } } } } } as unknown as InstanceEl;
    open(lesson({ s1: scene([inst], { x: 100 }, { title: 'Nested' }) }), { mode: 'components', libSel: { layout: null, component: 'cp-d' } }, { components: { 'cp-d': d }, layouts: { 'ly-p': p } });
    await A.renameLibCue('go', null);
    assert.deepEqual(doc().library.components['cp-d'].cues, ['go', 'two']);
    assert.match(flash, /its override in “Nested”/);
  });
  // A gauge that follows the picture in one slot, and a mark of it the picture in another, by slot name.
  const avb = (): LibraryDoc => ({
    version: 1, id: 'ly-avb', kind: 'layout', name: 'AvB', size: { w: 1920, h: 1080 }, cues: [], params: [{ name: 'main', kind: 'test.print' }, { name: 'side1', kind: 'test.print' }],
    elements: [
      poster('main', 400, 400, null, { slot: 'main' }),
      poster('side1', 1200, 400, null, { slot: 'side1' }),
      gauge('bar', { of: 'main', marks: [{ value: 3, from: 'side1' }] }),
    ],
  });
  test('an element that follows a slot it does not hold keeps following it renamed, in the layout and in what a scene overrides', async () => {
    const inst = { id: 'i', type: 'instance', ref: 'ly-avb', x: 960, y: 540, w: 1920, h: 1080, ...base, args: { main: 'A', side1: 'B' }, overrides: { bar: { marks: [{ value: 3, from: 'side1', label: 'here' }] } } } as InstanceEl;
    open(lesson({ s1: scene([inst]) }), { mode: 'layouts', libSel: { layout: 'ly-avb', component: null } }, { layouts: { 'ly-avb': avb() } });
    const untouched = (sc('s1').elements[0] as InstanceEl).overrides!.bar;
    await A.renameSlot('main', 'lead', (els) => void ((els.find((e) => e.id === 'main') as PosterEl).slot = 'lead'));
    // An override the rename doesn't reach is left as it was, not rewritten the same.
    assert.equal((sc('s1').elements[0] as InstanceEl).overrides!.bar, untouched);
    await A.renameSlot('side1', 'first', (els) => void ((els.find((e) => e.id === 'side1') as PosterEl).slot = 'first'));
    const bar = doc().library.layouts['ly-avb'].elements.find((e) => e.id === 'bar') as GaugeEl;
    assert.equal(bar.of, 'lead');
    assert.equal(bar.marks[0].from, 'first');
    const i2 = sc('s1').elements[0] as InstanceEl;
    assert.deepEqual(i2.args, { lead: 'A', first: 'B' });
    assert.deepEqual(i2.overrides, { bar: { marks: [{ value: 3, from: 'first', label: 'here' }] } });
  });
  test("a slot rename reaches the slots an element holds beyond its own, held in a scene's override", async () => {
    const row2: LibraryDoc = {
      version: 1, id: 'ly-row-2', kind: 'layout', name: 'Row 2', size: { w: 1920, h: 1080 }, cues: [], params: ['h1', 'h2'].map((n) => ({ name: n, kind: 'test.print' as const })),
      elements: [rack('row', ['h1', 'h2'].map((s) => ({ pic: null, slot: s })), { h: 400, posterWidth: 218 })],
    };
    const inst = { id: 'i', type: 'instance', ref: 'ly-row-2', x: 960, y: 540, w: 1920, h: 1080, ...base, args: { h1: 'K1', h2: 'K2' } } as InstanceEl;
    open(lesson({ s1: scene([inst]) }), { baseEdit: true }, { layouts: { 'ly-row-2': row2 } });
    // A poster raised in the scene puts the rack's whole list, slot names and all, in the override.
    const shown = O.resolvePath(sc('s1').elements, 'i/row', doc().library) as RackEl;
    A.patchElement('i/row', { props: { posters: shown.posters.map((x, j) => (j === 0 ? { ...x, raise: 1 } : x)) } });
    S.useStore.setState({ mode: 'layouts', libSel: { layout: 'ly-row-2', component: null } } as never);
    await A.renameSlot('h1', 'lead', (els) => void ((els[0] as RackEl).posters[0].slot = 'lead'));
    const i2 = sc('s1').elements[0] as InstanceEl;
    assert.deepEqual(i2.args, { lead: 'K1', h2: 'K2' });
    assert.deepEqual((i2.overrides!.row as RackEl).posters, [{ pic: null, slot: 'lead', raise: 1 }, { pic: null, slot: 'h2' }]);
  });
});

// A verdict, as cp-verdict-bad: a pill with a cross, its words filled from its one slot.
const VERDICT: LibraryDoc = {
  version: 1, id: 'cp-zz-verdict', kind: 'component', name: 'zz Verdict', size: { w: 700, h: 150 }, cues: [], params: [{ name: 'text', kind: 'text', default: 'BAD' }],
  elements: [{ id: 'pill', type: 'pill', x: 350, y: 75, w: 700, h: 150, ...base, text: 'BAD', tone: 'bad', size: 56, icon: 'cross', slot: 'text' } as DocElement],
};
const verdict = (id: string, args: Record<string, unknown>, extra: Partial<InstanceEl> = {}) => ({ id, type: 'instance', ref: VERDICT.id, x: 960, y: 540, w: 700, h: 150, ...base, args, ...extra }) as unknown as InstanceEl;
const SL = await import('../../src/doc/render/slots.ts');
const { withOverride } = await import('../../src/doc/types.ts');
/** Whether a verdict drawn in a scene hides its pill, as the renderer fills it (Elements.test.tsx draws the same rule):
 * through `outer`, the uses around it, outermost first, each with its doc. */
const verdictHidden = (inst: InstanceEl, outer: { doc: LibraryDoc; use: InstanceEl }[] = []) => {
  let at = { args: {} as Record<string, unknown>, emptied: SL.NONE_EMPTIED };
  for (const { doc: d, use } of [...outer, { doc: VERDICT, use: inst }]) at = SL.instanceFills(d.params, use.args, at.args, at.emptied);
  return !!SL.withSlot(withOverride(VERDICT.elements[0], inst.overrides?.pill), at.args, at.emptied).hidden;
};

describe('make component', () => {
  test('numbers new slots past the ones the selection has', () => {
    const lay: LibraryDoc = { version: 1, id: 'ly-x', kind: 'layout', name: 'X', size: { w: 1920, h: 1080 }, cues: [], params: [{ name: 'pic1', kind: 'test.print', default: 'DEF1' }], elements: [poster('x', 500, 500, null as never, { slot: 'pic1' }), poster('p', 900, 500, 'PLAIN')] };
    open(lesson({ s1: scene([]) }), { mode: 'layouts', libSel: { layout: 'ly-x', component: null }, selection: ['x', 'p'] }, { layouts: { 'ly-x': lay } });
    A.extractToLibrary('component', 'zz');
    const made = Object.values(doc().library.components)[0];
    assert.deepEqual(made.elements.map((e) => (e as unknown as PosterEl).slot), ['pic1', 'pic2']);
    const inst = doc().library.layouts['ly-x'].elements.find((e) => e.type === 'instance') as InstanceEl;
    // PLAIN is pic2's default: the instance leaves it to the default.
    assert.deepEqual(inst.args, { pic1: { $param: 'pic1' } });
  });
  test("the slots an element holds beyond its own become the doc's slots, and a loose one is numbered past them", () => {
    // A rack whose first poster is the layout's slot already; its second holds a picture of its own, as the rack keeps it.
    const row = rack('rk', [{ pic: null, slot: 'pic1' }, { pic: 'K2' }]);
    const lay: LibraryDoc = { version: 1, id: 'ly-x', kind: 'layout', name: 'X', size: { w: 1920, h: 1080 }, cues: [], params: [{ name: 'pic1', kind: 'test.print', default: 'DEF1' }], elements: [row, poster('x', 300, 300, 'K3')] };
    open(lesson({ s1: scene([]) }), { mode: 'layouts', libSel: { layout: 'ly-x', component: null }, selection: ['rk', 'x'] }, { layouts: { 'ly-x': lay } });
    A.extractToLibrary('component', 'zz');
    const made = Object.values(doc().library.components)[0];
    const inst = doc().library.layouts['ly-x'].elements.find((e) => e.type === 'instance') as InstanceEl;
    assert.deepEqual(made.params, [
      { name: 'pic1', kind: 'test.print', default: 'DEF1' },
      { name: 'pic2', kind: 'test.print', default: 'K3' },
    ]);
    assert.deepEqual((made.elements.find((e) => e.id === 'rk') as RackEl).posters.map((p) => [p.pic, p.slot]), [[null, 'pic1'], ['K2', undefined]]);
    assert.deepEqual(inst.args, { pic1: { $param: 'pic1' } });
  });
  test("a component inside keeps its fills as slots of the new doc, each of its own kind", () => {
    const tag: LibraryDoc = { version: 1, id: 'cp-tag', kind: 'component', name: 'Tag', size: { w: 300, h: 100 }, cues: [], params: [{ name: 'label', kind: 'text' }, { name: 'pic1', kind: 'test.print' }], elements: [] };
    const inner = { id: 't', type: 'instance', ref: 'cp-tag', x: 500, y: 300, w: 300, h: 100, ...base, args: { label: 'STEP 1', pic1: 'K9' } } as InstanceEl;
    open(lesson({ s1: scene([inner, poster('x', 900, 500, 'K1')]) }), { selection: ['t', 'x'] }, { components: { 'cp-tag': tag } });
    A.extractToLibrary('layout', 'zz');
    const made = Object.values(doc().library.layouts)[0];
    assert.deepEqual(made.params, [
      { name: 'label', kind: 'text', default: 'STEP 1' },
      { name: 'pic1', kind: 'test.print', default: 'K9' },
      { name: 'pic2', kind: 'test.print', default: 'K1' },
    ]);
    assert.deepEqual((made.elements.find((e) => e.id === 't') as InstanceEl).args, { label: { $param: 'label' }, pic1: { $param: 'pic1' } });
    const inst = sc('s1').elements.find((e) => e.type === 'instance' && e.ref === made.id) as InstanceEl;
    assert.deepEqual(inst.args, {});
  });
  describe("a component inside whose words hold a reveal mark on the scene's cue", () => {
    const stamp: LibraryDoc = { version: 1, id: 'cp-stamp', kind: 'component', name: 'Stamp', size: { w: 400, h: 120 }, cues: [], params: [{ name: 'label', kind: 'text', default: 'x3' }], elements: [{ id: 'p', type: 'pill', x: 200, y: 60, w: 300, h: 80, ...base, text: 'x3', slot: 'label' } as DocElement] };
    const use = { id: 'u', type: 'instance', ref: 'cp-stamp', x: 600, y: 400, w: 400, h: 120, ...base, args: { label: 'Go {@turns}ahead' } } as InstanceEl;
    const made = () => Object.values(doc().library.components).find((x) => x.name === 'Wrap')!;
    const parked = () => SE.settleFrame(SE.sceneTarget(sc('s1'), doc().library), 'turns');
    beforeEach(() => {
      open(lesson({ s1: scene([use], { turns: 50 }) }), { selection: ['u'] }, { components: { 'cp-stamp': stamp } });
      assert.equal(parked(), 60, 'before: Stage parks on the words fading in');
      A.extractToLibrary('component', 'Wrap');
    });
    test('the use keeps the words, marks and all, the default takes them without: drawn and waited on as before', () => {
      assert.deepEqual(made().params, [{ name: 'label', kind: 'text', default: 'Go ahead' }]);
      assert.deepEqual((sc('s1').elements[0] as InstanceEl).args, { label: 'Go {@turns}ahead' });
      assert.equal(parked(), 60);
      assert.ok(SY.waitsOn(sc('s1'), docsIn(doc().library)).has('turns'), 'the scene still waits on @turns');
      assert.match(flash, /Its slots, filled per scene: label\./);
    });
    test('a rename of the cue follows the mark, and leaves none on the old name', () => {
      S.useStore.getState().edit((x) => void O.renameCueIn(x.lesson!.scenes.s1.elements, 'turns', 'go', docsIn(x.library)));
      assert.deepEqual((sc('s1').elements[0] as InstanceEl).args, { label: 'Go {@go}ahead' });
      assert.equal(made().params[0].default, 'Go ahead');
    });
  });
  test('the use it leaves fills nothing with its default, so it follows a later change of the default', () => {
    open(lesson({ s1: scene([poster('a', 500, 500, 'K1'), poster('b', 900, 500, 'K2')]) }), { selection: ['a', 'b'] });
    A.extractToLibrary('component', 'zz');
    const made = Object.values(doc().library.components)[0];
    assert.deepEqual(made.params.map((p) => [p.name, p.default]), [['pic1', 'K1'], ['pic2', 'K2']]);
    const inst = sc('s1').elements.find((e) => e.type === 'instance') as InstanceEl;
    assert.deepEqual(inst.args, {});
    // A new default reaches it, as the renderer fills a slot: the doc's default, then what the use fills.
    S.useStore.getState().edit((d) => void (d.library.components[made.id].params[0].default = 'K9'));
    const fills = { ...Object.fromEntries(doc().library.components[made.id].params.map((p) => [p.name, p.default])), ...inst.args };
    assert.equal(fills.pic1, 'K9');
  });
  test('two components inside that fill the same slot get a slot each', () => {
    const tag: LibraryDoc = { version: 1, id: 'cp-tag', kind: 'component', name: 'Tag', size: { w: 300, h: 100 }, cues: [], params: [{ name: 'pic1', kind: 'test.print' }], elements: [] };
    const inner = (id: string, x: number, c: string) => ({ id, type: 'instance', ref: 'cp-tag', x, y: 300, w: 300, h: 100, ...base, args: { pic1: c } }) as InstanceEl;
    open(lesson({ s1: scene([inner('t', 300, 'K1'), inner('u', 900, 'K2')]) }), { selection: ['t', 'u'] }, { components: { 'cp-tag': tag } });
    A.extractToLibrary('layout', 'zz');
    const made = Object.values(doc().library.layouts)[0];
    assert.deepEqual(made.params.map((x) => x.name), ['pic1', 'pic1-2']);
    assert.deepEqual((made.elements.find((e) => e.id === 'u') as InstanceEl).args, { pic1: { $param: 'pic1-2' } });
  });
  test('says what became a slot: its assets by their kind, other slots by name, or nothing', () => {
    const pill = { id: 'p', type: 'pill', x: 300, y: 300, w: 260, h: 80, ...base, text: 'ON RATE' } as DocElement;
    open(lesson({ s1: scene([pill]) }), { selection: ['p'] });
    A.extractToLibrary('component', 'zz');
    assert.equal(flash, 'Saved "zz" to components.');
    open(lesson({ s1: scene([pill, poster('a', 600, 300, 'K1'), poster('b', 900, 300, 'K2')]) }), { selection: ['p', 'a', 'b'] });
    A.extractToLibrary('component', 'zz');
    assert.equal(flash, 'Saved "zz" to components. Its prints are slots now: fill them per scene.');
    const tag: LibraryDoc = { version: 1, id: 'cp-tag', kind: 'component', name: 'Tag', size: { w: 300, h: 100 }, cues: [], params: [{ name: 'label', kind: 'text' }], elements: [] };
    const inner = { id: 't', type: 'instance', ref: 'cp-tag', x: 500, y: 300, w: 300, h: 100, ...base, args: { label: 'STEP 1' } } as InstanceEl;
    open(lesson({ s1: scene([inner, poster('x', 900, 500, 'K1')]) }), { selection: ['t', 'x'] }, { components: { 'cp-tag': tag } });
    A.extractToLibrary('component', 'zz');
    assert.equal(flash, 'Saved "zz" to components. Its slots, filled per scene: label, pic1.');
  });
  test('a new doc does not take the id of a deleted one a scene still points at', () => {
    const gone = { id: 'old', type: 'instance', ref: 'cp-zz', x: 960, y: 540, w: 600, h: 600, ...base, args: {} } as InstanceEl;
    open(lesson({ s1: scene([gone, poster('x', 300, 300, 'K')]) }), { selection: ['x'] });
    A.extractToLibrary('component', 'zz');
    assert.deepEqual(Object.keys(doc().library.components), ['cp-zz-2']);
    assert.equal((sc('s1').elements.find((e) => e.id === 'old') as InstanceEl).ref, 'cp-zz');
  });
  test('frames what the selection draws: pills grown to fit their words, a scale', () => {
    // Three pills of w 260 whose words draw them 420 wide.
    const pill = (id: string, y: number) => ({ id, type: 'pill', x: 960, y, w: 260, h: 80, ...base, text: 'BELOW RATE BY ONE' }) as DocElement;
    const pills = [pill('p1', 300), pill('p2', 450), pill('p3', 600)];
    open(lesson({ s1: scene(pills) }), { selection: ['p1', 'p2', 'p3'] });
    drawnAs({ p1: { w: 420, h: 62 }, p2: { w: 400, h: 62 }, p3: { w: 380, h: 62 } }, pills, () => A.extractToLibrary('component', 'zz'));
    const made = Object.values(doc().library.components)[0];
    // 420 wide plus a 40 margin each side, not 260 plus it; 269 to 631 tall, the 62 it draws and not its box's 80.
    assert.deepEqual(made.size, { w: 500, h: 442 });
    assert.deepEqual(made.elements.map((e) => [e.x, e.y]), [[250, 71], [250, 221], [250, 371]]);
    const inst = sc('s1').elements[0] as InstanceEl;
    assert.deepEqual([inst.x, inst.y, inst.w, inst.h], [960, 450, 500, 442]);
    // A poster at scale 2 draws 400 by 558.4, not 200 by 279.
    open(lesson({ s1: scene([poster('c', 600, 500, 'x', { scale: 2 })]) }), { selection: ['c'] });
    A.extractToLibrary('component', 'zz');
    assert.deepEqual(Object.values(doc().library.components)[0].size, { w: 480, h: 640 });
  });
  test('Fit frame to contents measures the same way', () => {
    const p = { id: 'p', type: 'pill', x: 300, y: 300, w: 260, h: 80, ...base, text: 'BELOW RATE BY ONE', steps: [{ id: 's', cue: 'go', set: { x: 400 } }] } as DocElement;
    const comp: LibraryDoc = { version: 1, id: 'cp-p', kind: 'component', name: 'P', size: { w: 600, h: 600 }, cues: ['go'], params: [], elements: [p] };
    assert.deepEqual(A.contentBox(comp), { x0: 170, y0: 260, x1: 530, y1: 340 });
    // Drawn 420 by 62, at its base and where its move takes it: what it draws, not its 80-tall box.
    assert.deepEqual(drawnAs({ p: { w: 420, h: 62 } }, [p], () => A.contentBox(comp)), { x0: 90, y0: 269, x1: 610, y1: 331 });
  });
  test("a component inside set Empty keeps its Empty in the use left in place, so its pill still draws nothing", async () => {
    const text = { id: 't', type: 'text', x: 960, y: 300, w: 600, h: 100, ...base, text: 'Hello', size: 40 } as DocElement;
    const made = (args: Record<string, unknown>) => {
      open(lesson({ s1: scene([verdict('v', args), text]) }), { selection: ['v', 't'] }, { components: { [VERDICT.id]: VERDICT } });
      A.extractToLibrary('component', 'zz Made');
      const use = sc('s1').elements.find((e) => e.type === 'instance') as InstanceEl;
      const d = doc().library.components[use.ref];
      return { use, doc: d, inner: d.elements.find((e) => e.type === 'instance') as InstanceEl };
    };
    assert.ok(verdictHidden(verdict('v', { text: '' })));
    const m = made({ text: '' });
    // The new slot defaults to the words the verdict had, '', and the use fills it with '' of its own: Empty, as set.
    assert.deepEqual(m.doc.params, [{ name: 'text', kind: 'text', default: '' }]);
    assert.deepEqual(m.inner.args, { text: { $param: 'text' } });
    assert.deepEqual(m.use.args, { text: '' });
    assert.ok(verdictHidden(m.inner, [{ doc: m.doc, use: m.use }]));
    // Detached, the verdict inside is Empty in its own right.
    await A.detachInstance(m.use.id);
    const loose = sc('s1').elements.find((e) => e.type === 'instance') as InstanceEl;
    assert.deepEqual(loose.args, { text: '' });
    assert.ok(verdictHidden(loose));
    // Words the use filled are the new default's, as before: not the use's own, and drawn.
    const w = made({ text: 'MEH' });
    assert.deepEqual([w.doc.params[0].default, w.use.args], ['MEH', {}]);
    assert.ok(!verdictHidden(w.inner, [{ doc: w.doc, use: w.use }]));
  });
  test("the parameter of a slot an element holds beyond its own, made by filling it, survives the next edit to the layout", () => {
    const lay: LibraryDoc = { version: 1, id: 'ly-pl', kind: 'layout', name: 'PL', size: { w: 1920, h: 1080 }, cues: [], params: [], elements: [rack('rk', [{ pic: null, slot: 'lead' }]), poster('other', 200, 200, 'K')] };
    open(lesson({ s1: scene([]) }), { mode: 'layouts', libSel: { layout: 'ly-pl', component: null }, baseEdit: true }, { layouts: { 'ly-pl': lay } });
    PK.setPart('rk', '0', 'K1', PIC);
    S.useStore.setState({ selection: ['other'] } as never);
    A.nudge(10, 0);
    assert.deepEqual(doc().library.layouts['ly-pl'].params, [{ name: 'lead', kind: 'test.print', default: 'K1' }]);
  });
});

describe('an instance dropped while parked', () => {
  // Three rates: one comes on at the doc's @first, the next two at its @second.
  const pill = (id: string, y: number, cue: string) => ({ id, type: 'pill', x: 300, y, w: 260, h: 80, ...base, text: id, enter: { cue, preset: 'pop' } }) as DocElement;
  const rates: LibraryDoc = { version: 1, id: 'cp-r', kind: 'component', name: 'R', size: { w: 600, h: 400 }, cues: ['first', 'second'], params: [], elements: [pill('p1', 100, 'first'), pill('p2', 200, 'second'), pill('p3', 300, 'second')] };
  const drop = (at: Record<string, unknown>) => {
    open(lesson({ s1: scene([], { first: 50, second: 191, end: 300 }) }), at, { components: { 'cp-r': rates } });
    A.addFromPayload({ kind: 'library', ref: 'cp-r' }, 960, 540);
    return sc('s1').elements[0] as InstanceEl;
  };
  const clock = () => S.canvasTarget(S.useStore.getState())!.cueFrame;
  test('maps a cue of its own by name only onto one from its entrance on, in its own order', () => {
    const inst = drop({ frame: 191, parked: 'second' });
    assert.equal(inst.enter?.cue, 'second');
    // @first is at f50, before it comes on: unmapped, it plays a beat after the entrance, not with it. @second, mapped
    // onto the entrance, would play before it, so it follows @first a beat later.
    assert.deepEqual(inst.cueMap, {});
    assert.deepEqual(A.earlyMaps(inst, clock()), []);
    const at = ST.instanceCue(inst, rates.cues, A.entersAt(inst, clock()), clock());
    assert.deepEqual([at('first'), at('second')], [191 + 12, 191 + 24]);
    // Parked on @first, both map: the first with the entrance, the second on its own word.
    assert.deepEqual(drop({ frame: 50, parked: 'first' }).cueMap, { first: 'first', second: 'second' });
  });
  test('in base mode it is on from the start, and every cue it shares maps', () => {
    assert.deepEqual(drop({ baseEdit: true }).cueMap, { first: 'first', second: 'second' });
  });
  test('a layout placed while parked lands on top, as anything added there does; on from the start, it goes under as a backdrop', () => {
    const lay: LibraryDoc = { version: 1, id: 'ly-x', kind: 'layout', name: 'X', size: { w: 1920, h: 1080 }, cues: [], params: [], elements: [poster('c', 960, 540, 'K')] };
    const place = (at: Record<string, unknown>) => {
      open(lesson({ s1: scene([poster('own', 300, 300, 'z'), poster('later', 600, 300, 'y', { enter: { cue: 'first', preset: 'fade' } })], { first: 50, second: 191 }) }), at, { layouts: { 'ly-x': lay } });
      A.addFromPayload({ kind: 'library', ref: 'ly-x' }, 960, 540);
      return sc('s1').elements.map((e) => (e.type === 'instance' ? `${e.ref}${e.enter ? ` @${e.enter.cue}` : ''}` : e.id));
    };
    assert.deepEqual(place({ frame: 191, parked: 'second' }), ['own', 'later', 'ly-x @second']);
    // Past a cue without parking, it still comes on at that cue.
    assert.deepEqual(place({ frame: 100 }), ['own', 'later', 'ly-x @first']);
    assert.deepEqual(place({}), ['ly-x', 'own', 'later']);
    assert.deepEqual(place({ frame: 191, parked: 'second', baseEdit: true }), ['ly-x', 'own', 'later']);
    // A component goes on top either way.
    open(lesson({ s1: scene([poster('own', 300, 300, 'z')], { first: 50 }) }), {}, { components: { 'cp-r': rates } });
    A.addFromPayload({ kind: 'library', ref: 'cp-r' }, 960, 540);
    assert.equal(sc('s1').elements[1].type, 'instance');
  });
  // As cp-stamp has it: the pill pops in with the instance.
  const stamp: LibraryDoc = { version: 1, id: 'cp-stamp', kind: 'component', name: 'Stamp', size: { w: 1000, h: 160 }, cues: [], params: [], elements: [{ ...pill('pill', 80, 'x'), enter: { cue: null, preset: 'pop' } } as DocElement] };
  test("a stamp comes on as its own elements do, popping, as a template places one; anything else fades", () => {
    open(lesson({ s1: scene([], { first: 50, end: 300 }) }), { frame: 50, parked: 'first' }, { components: { 'cp-stamp': stamp, 'cp-r': rates } });
    A.addFromPayload({ kind: 'library', ref: 'cp-stamp' }, 960, 930);
    A.addFromPayload({ kind: 'library', ref: 'cp-r' }, 960, 540);
    assert.deepEqual(sc('s1').elements.map((e) => e.enter), [{ cue: 'first', preset: 'pop' }, { cue: 'first', preset: 'fade' }]);
    // A copy made at a cue comes on the same way.
    open(lesson({ s1: scene([{ ...O.makeInstance(stamp, 960, 930), id: 'st' }], { first: 50 }) }), { frame: 50, parked: 'first', selection: ['st'] }, { components: { 'cp-stamp': stamp } });
    A.duplicateSelection();
    assert.deepEqual(sc('s1').elements[1].enter, { cue: 'first', preset: 'pop' });
  });
  test('a click on a doc that has a home on the frame puts it there; one with none goes in the middle', () => {
    // A stamp that belongs in the bottom band, and a question that belongs near the top.
    const homed = { 'cp-stamp': { ...stamp, home: { x: 960, y: 930 } }, 'cp-ask': { ...stamp, id: 'cp-ask', home: { x: 960, y: 170 } }, 'cp-r': rates };
    open(lesson({ s1: scene([], { first: 50 }) }), {}, { components: homed });
    assert.deepEqual(['cp-stamp', 'cp-ask', 'cp-r'].map(A.homePoint), [
      { x: 960, y: 930 },
      { x: 960, y: 170 },
      { x: 960, y: 540 },
    ]);
    // With the camera pushed in past the band, where it looks.
    open(lesson({ s1: scene([], {}, { camera: [{ id: 'k', cue: null, x: 960, y: 540, zoom: 1.5 }] }) }), { frame: 60 }, { components: homed });
    assert.deepEqual(A.homePoint('cp-stamp'), { x: 960, y: 540 });
    // A component's own frame isn't the scene's: the middle of it.
    open(lesson({ s1: scene([]) }), { mode: 'components', libSel: { layout: null, component: 'cp-r' } }, { components: homed });
    assert.deepEqual(A.homePoint('cp-stamp'), { x: 300, y: 200 });
  });
  test('a mapping that lands before the entrance is marked: it fires with the entrance', () => {
    const inst = drop({ frame: 191, parked: 'second' });
    assert.deepEqual(A.earlyMaps({ ...inst, cueMap: { first: 'first', second: 'second' } }, clock()), ['first']);
    assert.equal(A.entersAt(inst, clock()), 191);
    // Held back by a delay, a mapping onto its own cue is early too; one on the shelf isn't timed at all.
    assert.deepEqual(A.earlyMaps({ ...inst, enter: { cue: 'second', preset: 'pop', delay: 5 }, cueMap: { second: 'second', first: 'shelved' } }, clock()), ['second']);
  });
});

describe("picking words for an instance's cues", () => {
  const ladder: LibraryDoc = { version: 1, id: 'ly-l', kind: 'layout', name: 'Ladder', size: { w: 1920, h: 1080 }, cues: ['l1', 'l2', 'l3', 'l4'], params: [], elements: [] };
  const VO = 'The %%cue:rate%%rate is one. Then two posters, a row, and the price.';
  // A scene with its script, the paragraph a draft (so a new cue goes in at the word), and the ladder in it.
  const openWithScript = (cueMap: Record<string, string | null> = {}) => {
    const script = MD.parseScript(`## S1 · One %%scene:one%%\n\n${VO}\n`);
    const l = SY.newLesson({ id: 'L', title: 'L', script: 'x.md' });
    SY.syncLesson(l, script, () => undefined);
    l.scenes.one.elements.push({ id: 'i', type: 'instance', ref: 'ly-l', x: 960, y: 540, w: 1920, h: 1080, ...base, args: {}, cueMap } as InstanceEl);
    open(l, { selection: ['i'], approvals: { one: { [MD.voKey(VO)]: 'draft' } } }, { layouts: { 'ly-l': ladder } });
    S.useStore.setState({ doc: { ...doc(), script } } as never);
  };
  const vo = () => (MD.scenesOf(doc().script!)[0].blocks.find((b) => b.kind === 'vo') as { text: string }).text;
  const at = (word: string) => vo().indexOf(word);
  const inst = () => sc('one').elements[0] as InstanceEl;
  const pick = () => S.useStore.getState().cuePick;
  test('a word maps the cue onto a new cue there, named as Alt-click names it, and the pick moves on', async () => {
    openWithScript();
    A.pickCueWords('i', 'l1');
    assert.deepEqual(pick(), { path: 'i', cue: 'l1', from: 'l1' });
    const depth = S.useStore.getState().past.length;
    // "two posters": a number names it, as any word does.
    assert.equal(await A.pickWord(0, at('two')), 'two');
    assert.match(vo(), /%%cue:two%%two posters/);
    assert.deepEqual(inst().cueMap, { l1: 'two' });
    assert.deepEqual(pick(), { path: 'i', cue: 'l2', from: 'l1' });
    // One undo step takes back the cue and the mapping together.
    assert.equal(S.useStore.getState().past.length, depth + 1);
    S.useStore.getState().undo();
    assert.deepEqual([inst().cueMap, vo()], [{}, VO]);
  });
  test('Esc stops the pick, a cue pick or an asset pick, and keeps the selection; the next Esc deselects', () => {
    openWithScript();
    A.pickCueWords('i', 'l1');
    A.escapeStage();
    assert.deepEqual([pick(), S.useStore.getState().selection], [null, ['i']]);
    A.escapeStage();
    assert.deepEqual(S.useStore.getState().selection, []);
    // An asset pick the same: Esc stops it and keeps the selection, the next deselects.
    S.useStore.setState({ selection: ['i'], assetPick: { kind: 'arg', asset: PIC, path: 'i', param: 'c1' } } as never);
    A.escapeStage();
    assert.deepEqual([S.useStore.getState().selection, S.useStore.getState().assetPick], [['i'], null]);
    A.escapeStage();
    assert.deepEqual(S.useStore.getState().selection, []);
  });
  test('a word that already has a cue maps onto that cue, adding none', async () => {
    openWithScript();
    A.pickCueWords('i', 'l1');
    const cues = Object.keys(sc('one').cues);
    assert.equal(await A.pickWord(0, at('rate is')), 'rate');
    assert.deepEqual(Object.keys(sc('one').cues), cues);
    assert.deepEqual(inst().cueMap, { l1: 'rate' });
  });
  test('the pick skips cues already mapped, and stops after the last on auto', async () => {
    openWithScript({ l2: 'rate', l3: null });
    A.pickCueWords('i', 'l1');
    await A.pickWord(0, at('row'));
    assert.deepEqual(pick(), { path: 'i', cue: 'l4', from: 'l1' });
    await A.pickWord(0, at('price'));
    assert.equal(pick(), null);
    assert.deepEqual(inst().cueMap, { l1: 'row', l2: 'rate', l3: null, l4: 'price' });
    assert.match(flash, /\. That was the last of its cues waiting for a word\.$/);
  });
  // A pasted copy: its cues mapped onto the scene before's, which the paste puts on the shelf here. Pasted for
  // real, then given back the id the tests pick it by.
  const pasted = () => {
    openWithScript({ l1: 'alpha', l2: 'bravo', l3: 'charlie', l4: 'delta' });
    const copy = structuredClone(inst());
    S.useStore.getState().edit((d) => void (d.lesson!.scenes.one.elements = []));
    const [el] = A.paste([copy], false);
    S.useStore.getState().edit((d) => void (d.lesson!.scenes.one.elements.find((e) => e.id === el.id)!.id = 'i'));
    S.useStore.setState({ selection: ['i'], past: [], future: [] } as never);
  };
  const shelf = () => Object.keys(sc('one').cues).filter((c) => !(c in sc('one').timing.frames)).sort();
  test("on a pasted copy the pick goes on through the cues mapped onto ones on the shelf, and each shelf cue it leaves with nothing waiting goes", async () => {
    pasted();
    assert.deepEqual(shelf(), ['alpha', 'bravo', 'charlie', 'delta']);
    A.pickCueWords('i', 'l1');
    await A.pickWord(0, at('two'));
    assert.deepEqual(pick(), { path: 'i', cue: 'l2', from: 'l1' });
    assert.match(flash, /Now a word for @l2\./);
    assert.deepEqual(shelf(), ['bravo', 'charlie', 'delta']);
    await A.pickWord(0, at('row'));
    await A.pickWord(0, at('price'));
    await A.pickWord(0, at('rate is'));
    assert.equal(pick(), null);
    assert.deepEqual(inst().cueMap, { l1: 'two', l2: 'row', l3: 'price', l4: 'rate' });
    assert.deepEqual(shelf(), []);
    // One undo step a word, the shelf cue with it.
    S.useStore.getState().undo();
    assert.deepEqual([inst().cueMap?.l4, shelf()], ['delta', ['delta']]);
  });
  test("mapped with its select, a pasted copy's cue leaves the shelf cue it was on when nothing else waits there", () => {
    pasted();
    S.useStore.getState().edit((d) => void d.lesson!.scenes.one.elements.push({ id: 't', type: 'text', x: 0, y: 0, w: 100, h: 50, ...base, text: 'x', size: 20, enter: { cue: 'delta', preset: 'fade' } } as DocElement));
    A.mapInstanceCue('i', 'l1', 'rate');
    A.mapInstanceCue('i', 'l2', null);
    A.mapInstanceCue('i', 'l3', undefined);
    A.mapInstanceCue('i', 'l4', 'rate');
    assert.deepEqual(inst().cueMap, { l1: 'rate', l2: null, l4: 'rate' });
    // The text still waits on @delta: it stays.
    assert.deepEqual(shelf(), ['delta']);
  });
  test('a shelf cue the author put there stays when a select or a pick leaves it with nothing waiting, and the flash says so', async () => {
    openWithScript({ l1: 'alpha', l2: 'bravo' });
    S.useStore.getState().edit((d) => void Object.assign(d.lesson!.scenes.one.cues, { alpha: {}, bravo: {} }));
    A.mapInstanceCue('i', 'l1', 'rate');
    assert.deepEqual(inst().cueMap, { l1: 'rate', l2: 'bravo' });
    assert.deepEqual(shelf(), ['alpha', 'bravo']);
    assert.equal(flash, '@alpha stays on the shelf with nothing waiting on it: × there deletes it.');
    A.pickCueWords('i', 'l2');
    await A.pickWord(0, at('row'));
    assert.deepEqual(shelf(), ['alpha', 'bravo']);
    assert.equal(flash, '@l2 → @row. Now a word for @l3. @bravo stays on the shelf with nothing waiting on it: × there deletes it.');
    // A cue one pasted put on the shelf goes, as before; the author's beside it stays.
    pasted();
    S.useStore.getState().edit((d) => void (d.lesson!.scenes.one.cues.mine = {}));
    A.mapInstanceCue('i', 'l1', 'mine');
    A.mapInstanceCue('i', 'l1', 'rate');
    assert.deepEqual(shelf(), ['bravo', 'charlie', 'delta', 'mine']);
    assert.match(flash, /^@mine stays on the shelf/);
  });
  test('picked out of order, the pick comes round to the cues before still on auto, and is the last only when none are', async () => {
    openWithScript();
    A.pickCueWords('i', 'l3');
    await A.pickWord(0, at('row'));
    assert.equal(pick()?.cue, 'l4');
    await A.pickWord(0, at('price'));
    assert.deepEqual(pick(), { path: 'i', cue: 'l1', from: 'l3' });
    assert.match(flash, /Now a word for @l1\./);
    await A.pickWord(0, at('two'));
    assert.equal(pick()?.cue, 'l2');
    await A.pickWord(0, at('rate is'));
    assert.equal(pick(), null);
    assert.deepEqual(inst().cueMap, { l1: 'two', l2: 'rate', l3: 'row', l4: 'price' });
    assert.match(flash, /\. That was the last of its cues waiting for a word\.$/);
  });
  test('with the history full, a word is still one undo step', async () => {
    openWithScript();
    for (let i = 0; i < 205; i++) S.useStore.getState().edit((d) => void (d.lesson!.title = `T${i}`));
    A.pickCueWords('i', 'l1');
    await A.pickWord(0, at('row'));
    assert.deepEqual(inst().cueMap, { l1: 'row' });
    S.useStore.getState().undo();
    assert.deepEqual([inst().cueMap, vo()], [{}, VO]);
  });
  test('an undo that puts a picked cue back on auto takes the pick back to it', async () => {
    openWithScript();
    A.pickCueWords('i', 'l1');
    await A.pickWord(0, at('two'));
    await A.pickWord(0, at('row'));
    assert.equal(pick()?.cue, 'l3');
    S.useStore.getState().undo();
    assert.deepEqual([inst().cueMap, pick()?.cue], [{ l1: 'two' }, 'l2']);
    await A.pickWord(0, at('price'));
    assert.deepEqual(inst().cueMap, { l1: 'two', l2: 'price' });
  });
  test('an undo or redo that takes the instance away stops it', () => {
    openWithScript();
    S.useStore.getState().edit((d) => void (d.lesson!.scenes.one.elements = []));
    S.useStore.getState().undo();
    A.pickCueWords('i', 'l1');
    S.useStore.getState().redo();
    assert.equal(pick(), null);
  });
  test('the button again, Esc (nothing selected) or another scene stops it', () => {
    openWithScript();
    A.pickCueWords('i', 'l2');
    A.pickCueWords('i', 'l2');
    assert.equal(pick(), null);
    A.pickCueWords('i', 'l2');
    S.useStore.getState().select([]);
    assert.equal(pick(), null);
    A.pickCueWords('i', 'l2');
    S.useStore.getState().setScene('one');
    assert.equal(pick(), null);
  });
  test('mapped onto a cue before the instance comes on, it says it fires with the entrance', async () => {
    openWithScript();
    A.pickCueWords('i', 'l1');
    await A.pickWord(0, at('price'));
    // It comes on at @price, the last word: @rate is before that.
    S.useStore.getState().edit((d) => void ((d.lesson!.scenes.one.elements[0] as InstanceEl).enter = { cue: 'price', preset: 'fade' }));
    await A.pickWord(0, at('rate is'));
    assert.deepEqual(inst().cueMap, { l1: 'price', l2: 'rate' });
    assert.match(flash, /^@l2 → @rate, before it comes on: it fires with its entrance\./);
    assert.deepEqual(A.earlyMaps(inst(), S.canvasTarget(S.useStore.getState())!.cueFrame), ['l2']);
  });
});

describe('assets a commit would drop as unused', () => {
  test('one this page could put back (on the stage, in the history, on the clipboard) is held', () => {
    open(lesson({ a: scene([poster('c', 500, 500, 'in-history')]) }), { selection: ['c'] });
    A.copySelection();
    S.useStore.getState().edit((d) => void (d.lesson!.scenes.a.elements = []));
    assert.deepEqual([...A.assetsHeld(['in-history', 'gone-for-good'])], ['in-history']);
  });
});

describe('overrides', () => {
  test('a field cleared on an element in an instance stays cleared after a save', () => {
    const c: LibraryDoc = { version: 1, id: 'cp-p', kind: 'component', name: 'P', size: { w: 600, h: 300 }, cues: [], params: [], elements: [{ id: 'p', type: 'pill', x: 300, y: 150, w: 300, h: 80, ...base, text: 'Hi', tone: 'good' } as DocElement] };
    open(lesson({ s1: scene([{ id: 'i', type: 'instance', ref: 'cp-p', x: 960, y: 540, w: 600, h: 300, ...base, args: {} } as InstanceEl]) }), { baseEdit: true }, { components: { 'cp-p': c } });
    A.patchElement('i/p', { props: { tone: undefined } });
    const saved = JSON.parse(JSON.stringify(sc('s1').elements));
    const r = O.resolvePath(saved, 'i/p', doc().library)!;
    assert.equal('tone' in r, false);
    assert.equal((r as { text: string }).text, 'Hi');
  });
  test('a null cue in an override is a value, not a clear', () => {
    const c: LibraryDoc = { version: 1, id: 'cp-l', kind: 'component', name: 'L', size: { w: 600, h: 300 }, cues: [], params: [], elements: [gauge('lg', { x: 300, y: 150, w: 300, h: 200, totalCue: 'tot' })] };
    open(lesson({ s1: scene([{ id: 'i', type: 'instance', ref: 'cp-l', x: 960, y: 540, w: 600, h: 300, ...base, args: {} } as InstanceEl]) }), { baseEdit: true }, { components: { 'cp-l': c } });
    A.patchBase('i/lg', (e) => void ((e as { totalCue?: string | null }).totalCue = null));
    let r = O.resolvePath(JSON.parse(JSON.stringify(sc('s1').elements)), 'i/lg', doc().library) as { totalCue?: string | null };
    assert.equal(r.totalCue, null);
    A.patchBase('i/lg', (e) => void ((e as { totalCue?: string | null }).totalCue = undefined));
    r = O.resolvePath(JSON.parse(JSON.stringify(sc('s1').elements)), 'i/lg', doc().library) as { totalCue?: string | null };
    assert.equal('totalCue' in r, false);
  });
  test("inside an instance, the cues on offer are its doc's, each at the frame it lands on here", () => {
    const holder: LibraryDoc = { version: 1, id: 'cp-holder', kind: 'component', name: 'Holder', size: { w: 300, h: 400 }, cues: ['in'], params: [], elements: [{ id: 'p', type: 'pill', x: 150, y: 200, w: 200, h: 80, ...base, text: 'Z', enter: { cue: 'in', preset: 'pop' } } as DocElement] };
    const lay: LibraryDoc = {
      version: 1, id: 'ly-ha', kind: 'layout', name: 'HA', size: { w: 1920, h: 1080 }, cues: ['side', 'r1'], params: [],
      elements: [
        { id: 'holder', type: 'instance', ref: 'cp-holder', x: 1600, y: 600, w: 300, h: 400, ...base, args: {}, cueMap: { in: 'side' } } as InstanceEl,
        { id: 'lg', type: 'table', x: 300, y: 200, w: 520, h: 300, ...base, cols: 1, rows: [{ cells: ['One'] }] } as unknown as DocElement,
      ],
    };
    const inst = { id: 'i', type: 'instance', ref: 'ly-ha', x: 960, y: 540, w: 1920, h: 1080, ...base, args: {}, enter: { cue: 'open', preset: 'fade' }, cueMap: { side: 'late' } } as InstanceEl;
    open(lesson({ s1: scene([inst], { open: 10, late: 220 }) }), { baseEdit: true }, { layouts: { 'ly-ha': lay }, components: { 'cp-holder': holder } });
    const t = S.canvasTarget(S.useStore.getState())!;
    assert.equal(S.childTarget(t, 'i'), t);
    const ct = S.childTarget(t, 'i/lg');
    assert.deepEqual(ct.cueOrder, ['side', 'r1']);
    assert.equal(ct.inside, 'HA');
    // Mapped, on its scene cue; unmapped, a beat after the entrance.
    assert.deepEqual(ct.cueOrder.map((c) => ct.cueFrame(c)), [220, 10 + 24]);
    // A row set to one of them lands where the picker said.
    A.patchBase('i/lg', (e) => void ((e as unknown as { rows: { cue?: string }[] }).rows[0].cue = 'side'));
    const i2 = sc('s1').elements[0] as InstanceEl;
    const clock = ST.instanceCue(i2, lay.cues, 10, (c: string | null) => (c === null ? 0 : (sc('s1').timing.frames[c] ?? 1e9)));
    assert.equal(clock((i2.overrides!.lg as { rows: { cue: string }[] }).rows[0].cue), 220);
    // A nested instance's cue map is in the layout's cues too.
    const nt = S.childTarget(t, 'i/holder');
    assert.deepEqual(nt.cueOrder, ['side', 'r1']);
  });
});

describe('detach', () => {
  test("an element that follows slots it doesn't hold keeps what it drew: its definition bakes in what the instance's slots gave", async () => {
    // A gauge that shows the size of the picture in "main", and a mark of it the size of the one in "side1".
    const avb: LibraryDoc = {
      version: 1, id: 'ly-avb', kind: 'layout', name: 'AvB', size: { w: 1920, h: 1080 }, cues: [], params: [{ name: 'main', kind: 'test.print' }, { name: 'side1', kind: 'test.print' }],
      elements: [poster('main', 400, 400, null, { slot: 'main' }), poster('side1', 1200, 400, null, { slot: 'side1' }), gauge('bar', { value: 0, of: 'main', marks: [{ value: 0, from: 'side1' }, { value: 5 }] })],
    };
    const inst = { id: 'i', type: 'instance', ref: 'ly-avb', x: 960, y: 540, w: 1920, h: 1080, ...base, args: { main: 'oak7', side1: 'elm3' } } as unknown as InstanceEl;
    open(lesson({ s1: scene([inst]) }), {}, { layouts: { 'ly-avb': avb } });
    await A.detachInstance('i');
    // As saved: a field left undefined isn't there.
    const bar = JSON.parse(JSON.stringify(sc('s1').elements.find((e) => e.type === 'test.gauge'))) as GaugeEl;
    assert.deepEqual([bar.value, bar.of, bar.marks], [7, undefined, [{ value: 3 }, { value: 5 }]]);
    // The posters hold the pictures the slots gave them, and are slots no longer.
    assert.deepEqual(sc('s1').elements.filter((e) => e.type === 'test.poster').map((e) => [(e as PosterEl).pic, e.slot]), [['oak7', undefined], ['elm3', undefined]]);
    // Detached inside a layout being edited, from an instance that passes that layout's slot on: it follows it there,
    // under the name it is passed on by, and a slot the instance fills itself is baked in.
    const host: LibraryDoc = { version: 1, id: 'ly-host', kind: 'layout', name: 'Host', size: { w: 1920, h: 1080 }, cues: [], params: [{ name: 'lead', kind: 'test.print' }], elements: [{ ...inst, args: { main: { $param: 'lead' }, side1: 'elm3' } } as unknown as DocElement] };
    open(lesson({ s1: scene([]) }), { mode: 'layouts', libSel: { layout: 'ly-host', component: null } }, { layouts: { 'ly-avb': avb, 'ly-host': host } });
    await A.detachInstance('i');
    const kept = doc().library.layouts['ly-host'].elements.find((e) => e.type === 'test.gauge') as GaugeEl;
    assert.deepEqual([kept.of, kept.marks[0]], ['lead', { value: 3 }]);
  });

  test('an element that holds slots beyond its own takes the pictures they gave it; from a half-size layout, one whose definition says how it resizes is half size, and one that says nothing takes the factor as its scale', async () => {
    const ly: LibraryDoc = {
      version: 1, id: 'ly-h', kind: 'layout', name: 'H', size: { w: 1920, h: 1080 }, cues: [], params: ['a', 'b'].map((name) => ({ name, kind: 'test.print' })),
      elements: [rack('rk', [{ pic: null, slot: 'a' }, { pic: 'x', slot: 'b' }, { pic: 'x' }], { posterWidth: 300, spacing: 200 }), poster('p', 400, 300, 'x', { w: 300, h: posterHeight(300) }), gauge('g')],
    };
    const inst = { id: 'i', type: 'instance', ref: 'ly-h', x: 960, y: 540, w: 960, h: 540, ...base, args: { a: 'K1' } } as InstanceEl;
    open(lesson({ s1: scene([inst]) }), {}, { layouts: { 'ly-h': ly } });
    await A.detachInstance('i');
    const [rk, p, g] = sc('s1').elements as [RackEl, PosterEl, GaugeEl];
    assert.deepEqual(rk.posters, [{ pic: 'K1' }, { pic: 'x' }, { pic: 'x' }]);
    // The rack resizes its posters and their spacing with its box; the poster only its box, its height its width's.
    assert.deepEqual([rk.posterWidth, rk.spacing, rk.w, rk.scale], [150, 100, 450, 1]);
    assert.deepEqual([p.w, p.h, p.scale], [150, posterHeight(150), 1]);
    assert.deepEqual([g.w, g.scale], [1000, 0.5]);
  });

  test('a text part left with no words is left out, unless a move or a cue of its own needs it; the rest keep their exact places', async () => {
    const two = {
      version: 1, id: 'ly-2d', kind: 'layout', name: 'Two piles', size: { w: 1920, h: 1080 }, cues: ['a', 'b'],
      params: [{ name: 'countA', kind: 'text', default: '*40* tiles' }, { name: 'labelA', kind: 'text', default: 'Left' }, { name: 'countB', kind: 'text', default: '*60* tiles' }],
      elements: [
        { id: 'pileA', type: 'image', x: 510, y: 420, w: 360, h: 500, ...base, src: 'images/pile.png', enter: { cue: 'a', preset: 'rise' } },
        { id: 'countA', type: 'text', x: 510, y: 760, w: 700, h: 100, ...base, text: '*40* tiles', size: 72, slot: 'countA', enter: { cue: 'a', preset: 'fade' } },
        { id: 'labelA', type: 'text', x: 510, y: 860, w: 700, h: 60, ...base, text: 'Left', size: 40, slot: 'labelA', enter: { cue: 'a', preset: 'fade' } },
        { id: 'countB', type: 'text', x: 1410, y: 760, w: 700, h: 100, ...base, text: '*60* tiles', size: 72, slot: 'countB', enter: { cue: 'b', preset: 'fade' } },
      ],
    } as unknown as LibraryDoc;
    const inst = (extra: Record<string, unknown> = {}) => ({ id: 'i', type: 'instance', ref: 'ly-2d', x: 960, y: 540, w: 1440, h: 810, ...base, args: { countA: '', countB: '' }, cueMap: { a: 'saw', b: 'know' }, ...extra }) as unknown as InstanceEl;
    const parts = () => sc('s1').elements.map((e) => [e.name, e.x, e.y]);
    open(lesson({ s1: scene([inst()], { saw: 30, know: 60 }) }), {}, { layouts: { 'ly-2d': two } });
    await A.detachInstance('i');
    // countA goes (the pile and the label still play @saw); countB, the only thing on @know, stays. At 0.75 the pile
    // lands at x 622.5: not rounded.
    assert.deepEqual(parts(), [['Two piles · image pile', 622.5, 450], ['Two piles · labelA', 622.5, 780], ['Two piles · countB', 1297.5, 705]]);
    assert.equal(flash, 'Detached. Left out a text part with no words: countA.');
    // One with a move of its own stays.
    open(lesson({ s1: scene([inst({ overrides: { countA: { steps: [{ id: 'st', cue: 'a', set: { x: 600 } }] } } })], { saw: 30, know: 60 }) }), {}, { layouts: { 'ly-2d': two } });
    await A.detachInstance('i');
    assert.deepEqual(parts().map((p) => p[0]), ['Two piles · image pile', 'Two piles · countA', 'Two piles · labelA', 'Two piles · countB']);
    // One with a plate draws the plate with no words: it stays.
    open(lesson({ s1: scene([inst({ overrides: { countA: { plate: true } } })], { saw: 30, know: 60 }) }), {}, { layouts: { 'ly-2d': two } });
    flash = '';
    await A.detachInstance('i');
    assert.deepEqual(sc('s1').elements.map((e) => [e.name, e.type === 'text' && !!e.plate]), [['Two piles · image pile', false], ['Two piles · countA', true], ['Two piles · labelA', false], ['Two piles · countB', false]]);
    assert.doesNotMatch(flash, /Left out/);
  });

  test('each loose part is named for the instance and the part or slot it came from, unique in the scene; an element whose name follows what it shows keeps none, so Layers shows that', async () => {
    const list: LibraryDoc = {
      version: 1, id: 'ly-list', kind: 'layout', name: 'Shortlist', size: { w: 1920, h: 1080 }, cues: [],
      params: [{ name: 'c1', kind: 'test.print', default: 'oak' }, { name: 'copies1', kind: 'text', default: 'x3' }, { name: 'copies2', kind: 'text', default: 'x3' }, { name: 'c2', kind: 'test.print', default: 'elm' }],
      elements: [
        poster('k1', 400, 400, null as never, { slot: 'c1' }),
        { id: 'p1', type: 'pill', x: 400, y: 700, w: 200, h: 60, ...base, text: 'x3', slot: 'copies1' } as DocElement,
        { id: 'p2', type: 'pill', x: 800, y: 700, w: 200, h: 60, ...base, text: 'x3', slot: 'copies2' } as DocElement,
        { id: 'hd', type: 'text', x: 960, y: 100, w: 800, h: 90, ...base, text: 'List', size: 60, name: 'Heading' } as DocElement,
        { id: 'r1', type: 'shape', x: 400, y: 900, w: 300, h: 20, ...base, shape: 'rect' } as DocElement,
        { id: 'r2', type: 'shape', x: 800, y: 900, w: 300, h: 20, ...base, shape: 'rect' } as DocElement,
        poster('k2', 1200, 400, null, { slot: 'c2', name: 'Lead' }),
      ],
    };
    const inst = (id: string, name?: string) => ({ id, type: 'instance', ref: 'ly-list', x: 960, y: 540, w: 1920, h: 1080, ...base, ...(name ? { name } : {}) }) as unknown as InstanceEl;
    open(lesson({ s1: scene([inst('i'), inst('j'), inst('k', 'Main list')], {}) }), {}, { layouts: { 'ly-list': list } });
    const loose = () => sc('s1').elements.filter((e) => e.type !== 'instance');
    const names = () => loose().map((e) => e.name);
    const { layerNames, assetLabel } = await import('./names.ts');
    const posterLabel = (key: string) => assetLabel(PIC, key);
    const layers = () => { const m = layerNames(sc('s1').elements, S.useStore.getState().doc.library); return loose().map((e) => m.get(e.id)); };
    await A.detachInstance('i');
    assert.deepEqual(names(), [undefined, 'Shortlist · copies1', 'Shortlist · copies2', 'Shortlist · Heading', 'Shortlist · box · 1', 'Shortlist · box · 2', 'Shortlist · Lead']);
    // Layers names the poster for the picture it shows, and follows a later change of picture.
    assert.equal(layers()[0], posterLabel('oak'));
    A.patchElement(loose()[0].id, { props: { pic: 'elm' } });
    assert.equal(layers()[0], `${posterLabel('elm')} · 1`);
    S.useStore.getState().undo();
    // A second of the same layout doesn't take the first's names; one the author named goes by its own name.
    await A.detachInstance('j');
    assert.deepEqual(names().slice(7), [undefined, 'Shortlist 2 · copies1', 'Shortlist 2 · copies2', 'Shortlist 2 · Heading', 'Shortlist 2 · box · 1', 'Shortlist 2 · box · 2', 'Shortlist 2 · Lead']);
    assert.deepEqual([layers()[0], layers()[7]], [`${posterLabel('oak')} · 1`, `${posterLabel('oak')} · 2`]);
    await A.detachInstance('k');
    assert.deepEqual(names().slice(14, 16), [undefined, 'Main list · copies1']);
    // One undo puts the instance back.
    S.useStore.getState().undo();
    assert.deepEqual(sc('s1').elements.filter((e) => e.type === 'instance').map((e) => e.id), ['k']);
  });

  test("the height a text had before the editor grew it is scaled with its box; a use that sets the text's height drops it", async () => {
    const note: LibraryDoc = {
      version: 1, id: 'ly-note', kind: 'layout' as const, name: 'Note', size: { w: 1920, h: 1080 }, cues: [], params: [],
      elements: [{ id: 'tx', type: 'text', x: 960, y: 540, w: 800, h: 400, ...base, text: 'Board', size: 56, minH: 300 } as DocElement],
    };
    open(lesson({ s1: scene([{ id: 'i', type: 'instance', ref: 'ly-note', x: 480, y: 270, w: 960, h: 540, ...base } as unknown as InstanceEl], {}) }), {}, { layouts: { 'ly-note': note } });
    await A.detachInstance('i');
    const [tx] = sc('s1').elements as (DocElement & { size: number; minH?: number })[];
    assert.deepEqual([tx.h, tx.size, tx.minH], [200, 28, 150]);
    // Sized in the scene (an override of its height): that height is the author's, and a word edit keeps it.
    const over = { id: 'i', type: 'instance', ref: 'ly-note', x: 960, y: 540, w: 1920, h: 1080, ...base, overrides: { tx: { h: 120 } } } as unknown as InstanceEl;
    A.growWrapped({ querySelector: () => null } as unknown as ParentNode, Date.now() + 2 * A.WRAP_WATCH_MS);
    open(lesson({ s1: scene([over], {}) }), {}, { layouts: { 'ly-note': note } });
    await A.detachInstance('i');
    const [own] = sc('s1').elements as (DocElement & { minH?: number })[];
    assert.deepEqual([own.h, own.minH], [120, undefined]);
    A.patchElement(own.id, { props: { text: 'Bored' } }, `prop-${own.id}-text`);
    const drawn = { offsetHeight: 120, querySelector: (q: string) => (q === ':scope > div > div' ? { offsetHeight: 67 } : null) };
    A.growWrapped({ querySelector: (sel: string) => (sel.includes(`"${own.id}"`) ? drawn : null) } as unknown as ParentNode);
    assert.equal(sc('s1').elements[0].h, 120);
  });

  describe("a reveal mark in a slot's words", () => {
    const sum: LibraryDoc = {
      version: 1, id: 'cp-sum', kind: 'component', name: 'Sum', size: { w: 400, h: 300 }, cues: [], params: [{ name: 'sum', kind: 'text' }],
      elements: [{ id: 't', type: 'text', x: 200, y: 150, w: 400, h: 100, ...base, text: 'sum', size: 40, slot: 'sum' } as DocElement],
    };
    const detached = async (extra: Record<string, unknown>, frames: Record<string, number>) => {
      const inst = { id: 'i', type: 'instance', ref: 'cp-sum', x: 960, y: 540, w: 400, h: 300, ...base, args: { sum: '1 = {@late}LATE {@gone}X' }, enter: { cue: 'in', preset: 'fade' }, ...extra } as unknown as InstanceEl;
      open(lesson({ s1: scene([inst], frames) }), {}, { components: { 'cp-sum': sum } });
      await A.detachInstance('i');
      return (sc('s1').elements[0] as DocElement & { text: string }).text;
    };
    test("timed to a cue of the scene's stays on it; one on a cue the scene hasn't placed shows with the entrance, as it did", async () => {
      assert.equal(await detached({}, { in: 50, late: 100 }), '1 = {@late}LATE {@in}X');
    });
    test("on a copy keeping its original's clock, too: the scene's cue isn't moved to the entrance", async () => {
      assert.equal(await detached({ clockFrom: { cue: 'first' } }, { first: 20, in: 50, late: 100 }), '1 = {@late}LATE {@first}X');
    });
  });

  test("a chart's bars keep the heights their numbers gave them, and the numbers stay on their tops", async () => {
    const chart: LibraryDoc = {
      version: 1, id: 'ly-chart', kind: 'layout', name: 'Chart', size: { w: 1920, h: 1080 }, cues: [], params: [{ name: 'v1', kind: 'text', default: '4' }, { name: 'v2', kind: 'text', default: '8' }],
      elements: [
        { id: 'b1', type: 'shape', x: 400, y: 620, w: 200, h: 400, ...base, shape: 'rect', heightOf: 'v1' } as DocElement,
        { id: 'n1', type: 'text', x: 400, y: 370, w: 200, h: 80, ...base, text: '4', size: 56, slot: 'v1' } as DocElement,
        { id: 'b2', type: 'shape', x: 800, y: 420, w: 200, h: 800, ...base, shape: 'rect', heightOf: 'v2' } as DocElement,
        { id: 'n2', type: 'text', x: 800, y: -30, w: 200, h: 80, ...base, text: '8', size: 56, slot: 'v2' } as DocElement,
      ],
    };
    // Half size, in the middle: the doc's 820 baseline lands at 680 on the stage.
    const inst = { id: 'i', type: 'instance', ref: 'ly-chart', x: 960, y: 540, w: 960, h: 540, ...base, args: { v1: '2', v2: '8' } } as unknown as InstanceEl;
    open(lesson({ s1: scene([inst], {}) }), {}, { layouts: { 'ly-chart': chart } });
    await A.detachInstance('i');
    const els = sc('s1').elements as (DocElement & { heightOf?: string; slot?: string })[];
    const [b1, b2] = els.filter((e) => e.type === 'shape').sort((a, b) => a.x - b.x);
    const [n1, n2] = els.filter((e) => e.type === 'text').sort((a, b) => a.x - b.x);
    // 2 is a quarter of 8, so the first bar stands a quarter of the tallest box's 800, at half size: 100 to the other's 400.
    assert.deepEqual([b1.h, b1.y + b1.h / 2, b2.h, b2.y + b2.h / 2], [100, 680, 400, 680]);
    assert.deepEqual([b1.heightOf, b2.heightOf, n1.slot, n2.slot], [undefined, undefined, undefined, undefined]);
    // Each number's centre stays 50 over its bar's top in the doc: 25 on the stage.
    assert.deepEqual([n1.y, n2.y], [680 - 100 - 25, 680 - 400 - 25]);
  });

  describe('a chart, whole', () => {
    const chart = (cues: string[] = [], n1Steps?: unknown[]): LibraryDoc => ({
      version: 1, id: 'ly-chart', kind: 'layout', name: 'Chart', size: { w: 1920, h: 1080 }, cues, params: [{ name: 'v1', kind: 'text', default: '4' }, { name: 'v2', kind: 'text', default: '8' }],
      elements: [
        { id: 'b1', type: 'shape', x: 400, y: 620, w: 200, h: 400, ...base, shape: 'rect', heightOf: 'v1' } as DocElement,
        { id: 'n1', type: 'text', x: 400, y: 370, w: 200, h: 80, ...base, text: '2', size: 56, slot: 'v1', ...(n1Steps ? { steps: n1Steps } : {}) } as DocElement,
        { id: 'b2', type: 'shape', x: 800, y: 420, w: 200, h: 800, ...base, shape: 'rect', heightOf: 'v2' } as DocElement,
        { id: 'n2', type: 'text', x: 800, y: -30, w: 200, h: 80, ...base, text: '8', size: 56, slot: 'v2' } as DocElement,
      ],
    });
    const parts = (els: DocElement[]) => {
      const sorted = (type: string) => (els.filter((e) => e.type === type) as (DocElement & { heightOf?: string; slot?: string })[]).sort((a, b) => a.x - b.x);
      const [b1, b2] = sorted('shape');
      const [n1, n2] = sorted('text');
      return { b1, b2, n1, n2 };
    };
    const tgt = () => S.canvasTarget(S.useStore.getState())!;
    const round = (v: number) => Math.round(v * 1000) / 1000;
    // Detached inside a layout being edited, its numbers passed on (or not) to that layout's slots.
    const inLayout = async (args: Record<string, unknown>) => {
      const host: LibraryDoc = { version: 1, id: 'ly-host', kind: 'layout', name: 'Host', size: { w: 1920, h: 1080 }, cues: [], params: [{ name: 'a', kind: 'text', default: '1' }, { name: 'b', kind: 'text', default: '2' }], elements: [{ id: 'i', type: 'instance', ref: 'ly-chart', x: 960, y: 540, w: 1920, h: 1080, ...base, args } as unknown as DocElement] };
      open(lesson({ s1: scene([]) }), { mode: 'layouts', libSel: { layout: 'ly-host', component: null } }, { layouts: { 'ly-chart': chart(), 'ly-host': host } });
      await A.detachInstance('i');
      return parts(S.useStore.getState().doc.library.layouts['ly-host'].elements);
    };
    test("every number passed on: the bars still follow them, from the chart's own boxes", async () => {
      const { b1, b2, n1, n2 } = await inLayout({ v1: { $param: 'a' }, v2: { $param: 'b' } });
      assert.deepEqual([b1.heightOf, b2.heightOf, n1.slot, n2.slot], ['a', 'b', 'a', 'b']);
      assert.deepEqual([b1.h, b2.h, n1.y, n2.y], [400, 800, 370, -30]);
    });
    test('one passed on and one filled: every bar is baked as drawn, none left drawn against the other alone', async () => {
      // The passed-on number shows its own words, 2, against the filled 8.
      const { b1, b2, n1 } = await inLayout({ v1: { $param: 'a' }, v2: '8' });
      assert.deepEqual([b1.heightOf, b2.heightOf], [undefined, undefined]);
      assert.deepEqual([b1.h, b2.h, n1.slot], [200, 800, 'a']);
    });
    test('with no number in any of their words, every bar keeps its box', async () => {
      const inst = { id: 'i', type: 'instance', ref: 'ly-chart', x: 960, y: 540, w: 960, h: 540, ...base, args: { v1: 'N', v2: 'none' } } as unknown as InstanceEl;
      open(lesson({ s1: scene([inst], {}) }), {}, { layouts: { 'ly-chart': chart() } });
      await A.detachInstance('i');
      const { b1, b2 } = parts(sc('s1').elements);
      assert.deepEqual([b1.h, b2.h], [200, 400]);
    });
    test("a move that changes a number moves the bars at once where it did, and the number riding on each", async () => {
      // The first number goes from 2 to 16 at @more: the largest then, so the other bar, at 8, stands half as tall.
      const doc = chart(['more'], [{ id: 's', cue: 'more', set: {}, props: { text: '16' } }]);
      const inst = { id: 'i', type: 'instance', ref: 'ly-chart', x: 960, y: 540, w: 960, h: 540, ...base, args: { v1: '2', v2: '8' }, cueMap: { more: 'more' } } as unknown as InstanceEl;
      open(lesson({ s1: scene([inst], { more: 100, end: 300 }) }), {}, { layouts: { 'ly-chart': doc } });
      await A.detachInstance('i');
      const { b1, b2, n1, n2 } = parts(sc('s1').elements);
      const at = (e: DocElement, frame: number) => {
        const tf = ST.elementState(e, { frame, fps: 30, cue: tgt().cueFrame }).tf;
        return [round(tf.y), round(tf.h)];
      };
      // Half size: the baseline at 680, the tallest box 400.
      assert.deepEqual([at(b1, 50), at(b2, 50)], [[630, 100], [480, 400]]);
      assert.deepEqual([at(b1, 100), at(b2, 100)], [[480, 400], [580, 200]]);
      assert.deepEqual([at(n1, 50)[0], at(n1, 100)[0], at(n2, 50)[0], at(n2, 100)[0]], [680 - 100 - 25, 680 - 400 - 25, 680 - 400 - 25, 680 - 200 - 25]);
    });
    test('two moves on two cues that land together now each change the bars at their own cue once the VO is timed again', async () => {
      // At @x the first number goes from 2 to 16, at @y the second from 8 to 32: both at frame 100 as detached.
      const doc = chart(['more', 'most'], [{ id: 's', cue: 'more', set: {}, props: { text: '16' } }]);
      doc.elements[3] = { ...doc.elements[3], steps: [{ id: 't', cue: 'most', set: {}, props: { text: '32' } }] } as DocElement;
      const inst = { id: 'i', type: 'instance', ref: 'ly-chart', x: 960, y: 540, w: 960, h: 540, ...base, args: { v1: '2', v2: '8' }, cueMap: { more: 'x', most: 'y' } } as unknown as InstanceEl;
      open(lesson({ s1: scene([inst], { x: 100, y: 100, end: 300 }) }), {}, { layouts: { 'ly-chart': doc } });
      await A.detachInstance('i');
      // Timed again, @y later: from @x the first bar is the tallest, from @y the second.
      open(lesson({ s1: scene(sc('s1').elements, { x: 100, y: 200, end: 300 }) }), {}, { layouts: { 'ly-chart': doc } });
      const { b1, b2 } = parts(sc('s1').elements);
      const h = (e: DocElement, frame: number) => round(ST.elementState(e, { frame, fps: 30, cue: tgt().cueFrame }).tf.h);
      assert.deepEqual([50, 150, 250].map((f) => [h(b1, f), h(b2, f)]), [[100, 400], [400, 200], [200, 400]]);
    });
  });

  test('a pill the use set Empty comes out hidden, as a part the use hid does: it draws nothing and stays in Layers to show again', async () => {
    const detached = async (inst: InstanceEl) => {
      open(lesson({ s1: scene([inst], { go: 10 }) }), {}, { components: { [VERDICT.id]: VERDICT } });
      await A.detachInstance('v');
      const [pill] = sc('s1').elements as (DocElement & { text: string })[];
      assert.equal(!!pill.hidden, verdictHidden(inst), 'drawn as the instance drew it');
      return [pill.type, pill.text, pill.hidden, pill.name];
    };
    assert.deepEqual(await detached(verdict('v', { text: '' })), ['pill', '', true, 'zz Verdict · text']);
    assert.doesNotMatch(flash, /Left out/);
    // As one the use hides itself; filled, or left on its default, it draws.
    assert.deepEqual(await detached(verdict('v', { text: 'BELOW RATE' }, { overrides: { pill: { hidden: true } } })), ['pill', 'BELOW RATE', true, 'zz Verdict · text']);
    assert.deepEqual(await detached(verdict('v', { text: 'MEH' })), ['pill', 'MEH', undefined, 'zz Verdict · text']);
    assert.deepEqual(await detached(verdict('v', {})), ['pill', 'BAD', undefined, 'zz Verdict · text']);
  });

  test('a verdict that is a component inside comes out as that component, its slot still Empty, not hidden', async () => {
    // As Two sides: the layout passes its own slot to the verdict's.
    const two = { version: 1, id: 'ly-zz-two', kind: 'layout', name: 'zz Two', size: { w: 1920, h: 1080 }, cues: [], params: [{ name: 'verdictA', kind: 'text', default: 'BAD' }],
      elements: [verdict('va', { text: { $param: 'verdictA' } })] } as unknown as LibraryDoc;
    const use = { id: 'v', type: 'instance', ref: two.id, x: 960, y: 540, w: 1920, h: 1080, ...base, args: { verdictA: '' } } as unknown as InstanceEl;
    open(lesson({ s1: scene([use], { go: 10 }) }), {}, { components: { [VERDICT.id]: VERDICT }, layouts: { [two.id]: two } });
    assert.ok(verdictHidden(two.elements[0] as InstanceEl, [{ doc: two, use }]));
    await A.detachInstance('v');
    const [loose] = sc('s1').elements as InstanceEl[];
    assert.deepEqual([loose.type, loose.ref, loose.args, loose.hidden, loose.name], ['instance', VERDICT.id, { text: '' }, undefined, 'zz Two · zz Verdict']);
    assert.ok(verdictHidden(loose));
  });

  test("renaming a chart's slot takes its bars with it", () => {
    const els = [
      { id: 'b', type: 'shape', x: 0, y: 0, w: 10, h: 10, ...base, shape: 'rect', heightOf: 'value1' },
      { id: 'n', type: 'text', x: 0, y: 0, w: 10, h: 10, ...base, text: '4', slot: 'value1' },
    ] as DocElement[];
    for (const e of els) O.renameSlotIn(e, 'value1', 'turn1');
    assert.deepEqual(els.map((e) => (e as { heightOf?: string; slot?: string }).heightOf ?? (e as { slot?: string }).slot), ['turn1', 'turn1']);
  });
});

describe('renaming a library doc', () => {
  test('an instance named after it follows the new name; one given its own name keeps it', () => {
    const cp: LibraryDoc = { version: 1, id: 'cp-t', kind: 'component', name: 'tag', size: { w: 300, h: 100 }, cues: [], params: [], elements: [] };
    const inst = (id: string, name?: string) => ({ id, type: 'instance', ref: 'cp-t', x: 960, y: 540, w: 300, h: 100, ...base, args: {}, ...(name ? { name } : {}) }) as unknown as InstanceEl;
    open(lesson({ s1: scene([inst('a', 'tag'), inst('b', 'my tag'), inst('c')]) }), { mode: 'components', libSel: { layout: null, component: 'cp-t' } }, { components: { 'cp-t': cp } });
    A.renameLibDoc('component', 'cp-t', 'verdict tag');
    assert.equal(doc().library.components['cp-t'].name, 'verdict tag');
    assert.deepEqual(sc('s1').elements.map((e) => e.name), [undefined, 'my tag', undefined]);
    assert.equal(O.makeInstance(doc().library.components['cp-t'], 0, 0).name, undefined);
  });

  test('a use saved in another video under the old name is pointed out', async () => {
    const cp: LibraryDoc = { version: 1, id: 'cp-t', kind: 'component', name: 'tag', size: { w: 300, h: 100 }, cues: [], params: [], elements: [] };
    open(lesson({ s1: scene([]) }), { mode: 'components', libSel: { layout: null, component: 'cp-t' } }, { components: { 'cp-t': cp } });
    const g = globalThis as { fetch: unknown };
    const was = g.fetch;
    const uses = [
      { label: 'X “a”', lesson: 'X', scene: 'a', names: ['tag'] },
      { label: 'X “b”', lesson: 'X', scene: 'b', names: ['my tag'] },
      { label: 'Y “c”', lesson: 'Y', scene: 'c' },
    ];
    g.fetch = async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ uses }) });
    try {
      A.renameLibDoc('component', 'cp-t', 'verdict tag');
      for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
    } finally {
      g.fetch = was;
    }
    assert.match(flash, /^X still calls it “tag” in 1 scene/);
  });
});

