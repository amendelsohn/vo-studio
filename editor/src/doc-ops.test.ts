// Edits to the document. Run:
//   node scripts/test.mjs editor/src/doc-ops.test.ts
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { DocElement, InstanceEl, Library, LibraryDoc, ShapeEl, TableEl, TextEl } from '../../src/doc/types';
import { CLEARED, NEVER } from '../../src/doc/types';
import { elementState, instanceCue } from '../../src/doc/render/state';
import { withSlot } from '../../src/doc/render/slots';
import { docsIn, noLibrary } from '../../src/doc/cues';
import { revealCues } from '../../src/doc/reveal';
import { marksOn, passingIn, rekeyMarks } from './rekey';
import { animCueFor, baseEl, baseOf, carryRows, cueShowing, cuesUsed, editsBase, poseAt, renameCueIn, renameCuesIn, scopeAt, setTransform, slotsIn } from './doc-ops';
import { PIC_KIND, installTestProject, type RowEl, type TileEl } from './test-plugin';

// The test plugin's elements: a tile with one slot, a row whose items each have their own slot and cue.
installTestProject();

const library: Library = {
  components: { 'cp-pills': { version: 1, id: 'cp-pills', kind: 'component', name: 'pills', size: { w: 960, h: 140 }, cues: [], params: [], elements: [] } },
  layouts: {},
  templates: {},
};
// Every cue on one word, at frame 100.
const clock = { cueFrame: (c: string | null) => (c === null ? 0 : 100), cueOrder: ['grow', 'play'] };
const base = { x: 960, y: 540, rotation: 0, scale: 1, opacity: 1 };
const instance = (): InstanceEl => ({ id: 'i', type: 'instance', ...base, w: 960, h: 140, ref: 'cp-pills', args: {} });

describe("an instance's size", () => {
  test('its height follows a new width at the doc\'s aspect', () => {
    const el = instance();
    setTransform(el, { w: 480 }, null, clock, library);
    assert.deepEqual([el.w, el.h], [480, 70]);
  });
  test('its width follows a new height', () => {
    const el = instance();
    setTransform(el, { h: 280 }, null, clock, library);
    assert.deepEqual([el.w, el.h], [1920, 280]);
  });
  test('a move at a cue records both', () => {
    const el = instance();
    setTransform(el, { w: 1920 }, 'grow', clock, library);
    assert.deepEqual(el.steps?.[0].set, { w: 1920, h: 280 });
  });
  test('a box keeps the height it is given', () => {
    const el: ShapeEl = { id: 's', type: 'shape', ...base, w: 400, h: 100, shape: 'rect' };
    setTransform(el, { w: 800 }, null, clock, library);
    assert.deepEqual([el.w, el.h], [800, 100]);
  });
});

describe("a text's reveal marks", () => {
  const text = (t: string): TextEl => ({ id: 't', type: 'text', x: 0, y: 0, w: 600, h: 100, rotation: 0, scale: 1, opacity: 1, text: t, size: 40 });
  test('count as uses of their cues', () => {
    assert.deepEqual([...cuesUsed([text('4 {check} {@times}× 3 {@sum}= 12')], noLibrary)], ['times', 'sum']);
  });
  test('a walker given no library is given noLibrary: undefined is a type error, so a caller that forgot one is caught (rv114)', () => {
    // @ts-expect-error DocOf has no undefined
    assert.deepEqual([...cuesUsed([text('{@times}x')], undefined)], ['times']);
  });
  test('follow a cue rename', () => {
    const el = text('4 {@times}× 3 {@sum}= 12');
    renameCueIn([el], 'sum', 'total', noLibrary);
    assert.equal(el.text, '4 {@times}× 3 {@total}= 12');
  });
  test('renamed several at once (a template dropped, staging moved in), each takes its new name', () => {
    const el = text('{@b1}a {@b1-2}b');
    renameCuesIn([el], { b1: 'b1-2', 'b1-2': 'b1-3' }, noLibrary);
    assert.equal(el.text, '{@b1-2}a {@b1-3}b');
  });
  // As cp-equation is filled: its sum slot's words, held back mark by mark on the scene's cues.
  const sum = (args: Record<string, unknown>, extra: Partial<InstanceEl> = {}): InstanceEl => ({
    id: 'i',
    type: 'instance',
    ...base,
    w: 1500,
    h: 160,
    ref: 'cp-equation',
    args,
    ...extra,
  });
  test("in the words an instance fills a slot with, count as uses and follow a rename", () => {
    const el = sum({ sum: '20 {check} {@divide}÷ {@turn}4 {@turns}= *5* turns', note: 'x' });
    assert.deepEqual([...cuesUsed([el], noLibrary)].sort(), ['divide', 'turn', 'turns']);
    renameCueIn([el], 'divide', 'split', noLibrary);
    assert.equal(el.args.sum, '20 {check} {@split}÷ {@turn}4 {@turns}= *5* turns');
    assert.equal(el.args.note, 'x');
  });
  test("a mark naming a cue the instance maps is its doc's, as the renderer clocks it: it isn't the scene's", () => {
    const el = sum({ sum: '1 {@b}+ 2 {@total}= 3' }, { cueMap: { b: 'turn' } });
    assert.deepEqual([...cuesUsed([el], noLibrary)].sort(), ['total', 'turn']);
    renameCueIn([el], 'b', 'c', noLibrary);
    assert.equal(el.args.sum, '1 {@b}+ 2 {@total}= 3');
  });
  test("an override's words and an instance inside it that the override fills, as deep as the renderer draws", () => {
    const el = sum({}, { overrides: { t: { text: 'a {@one}b' }, inner: { args: { sum: 'c {@two}d {@own}e' }, cueMap: { own: null } } } as InstanceEl['overrides'] });
    assert.deepEqual([...cuesUsed([el], noLibrary)].sort(), ['one', 'two']);
    renameCuesIn([el], { one: 'uno', two: 'dos', own: 'mine' }, noLibrary);
    assert.deepEqual(el.overrides, { t: { text: 'a {@uno}b' }, inner: { args: { sum: 'c {@dos}d {@own}e' }, cueMap: { own: null } } });
  });
  test('read from a frozen instance, they touch nothing', () => {
    const el = Object.freeze(sum(Object.freeze({ sum: 'a {@b}c' }) as Record<string, unknown>));
    assert.deepEqual([...cuesUsed([el], noLibrary)], ['b']);
  });
  // As ly-steps: a cue of its own, s1, and a slot whose words a use fills. The scene has an @s1 too (rv111).
  const steps: LibraryDoc = { version: 1, id: 'ly-s', kind: 'layout', name: 'Steps', size: { w: 1920, h: 1080 }, cues: ['s1'], params: [{ name: 'item1', kind: 'text', default: 'x' }], elements: [{ id: 't', type: 'text', ...base, w: 900, h: 100, text: 'x', size: 60, slot: 'item1' }] };
  const docOf = docsIn({ components: {}, layouts: { 'ly-s': steps }, templates: {} });
  const fresh = (extra: Partial<InstanceEl> = {}): InstanceEl => ({ id: 'i', type: 'instance', ...base, w: 1920, h: 1080, ref: 'ly-s', args: { item1: 'Pay {@s1}first' }, ...extra });
  // When the mark lands, as the renderer clocks the words inside the instance: entrance at 100, the scene's @s1 at 300.
  const lands = (el: InstanceEl) => instanceCue(el, steps.cues, 100, (c) => (c === null ? 0 : c === 's1' || c === 'go' ? 300 : NEVER))(revealCues(el.args.item1 as string)[0]);
  test("a mark naming a cue the doc keeps for itself, unmapped, is the doc's: not the scene's, and a scene rename leaves it", () => {
    const el = fresh();
    assert.equal(lands(el), 112);
    assert.deepEqual([...cuesUsed([el], docOf)], []);
    renameCueIn([el], 's1', 'go', docOf);
    assert.equal(el.args.item1, 'Pay {@s1}first');
    assert.equal(lands(el), 112);
  });
  test('a template dropped (renameCuesIn) leaves it too', () => {
    const el = fresh();
    renameCuesIn([el], { s1: 's1-2' }, docOf);
    assert.equal(el.args.item1, 'Pay {@s1}first');
  });
  test('mapped, it is left alone and counts only through the map', () => {
    const el = fresh({ cueMap: { s1: 'later' } });
    assert.deepEqual([...cuesUsed([el], docOf)], ['later']);
    renameCueIn([el], 'later', 'after', docOf);
    assert.deepEqual([el.args.item1, el.cueMap], ['Pay {@s1}first', { s1: 'after' }]);
  });
  test("a doc the library doesn't have: the mark is the scene's, as the renderer, with no doc, clocks it", () => {
    const el = fresh({ ref: 'ly-gone' });
    assert.deepEqual([...cuesUsed([el], docOf)], ['s1']);
  });
  // A layout with no cues passes its slot on ({ $param }) to a component that shows it and keeps a cue of its own
  // (rv114 F1).
  const cpB: LibraryDoc = { ...steps, id: 'cp-b', kind: 'component', cues: ['b1'], params: [{ name: 'item', kind: 'text', default: 'x' }], elements: [{ id: 't', type: 'text', ...base, w: 900, h: 100, text: 'x', size: 60, slot: 'item' }] };
  const nest = { id: 'n', type: 'instance', ...base, w: 900, h: 100, ref: 'cp-b', args: { item: { $param: 'outer' } } } as InstanceEl;
  const lyA: LibraryDoc = { ...steps, id: 'ly-a', cues: [], params: [{ name: 'outer', kind: 'text', default: 'y' }], elements: [nest] };
  // ly-a2 shows the slot itself too, where the words are clocked by ly-a2, which has no b1: the scene's there.
  const lyA2: LibraryDoc = { ...lyA, id: 'ly-a2', elements: [nest, { id: 'own', type: 'text', ...base, w: 900, h: 100, text: 'y', size: 60, slot: 'outer' }] };
  const passOn = docsIn({ components: { 'cp-b': cpB }, layouts: { 'ly-a': lyA, 'ly-a2': lyA2 }, templates: {} });
  const outer = (ref: string): InstanceEl => ({ id: 'i', type: 'instance', ...base, w: 1920, h: 1080, ref, args: { outer: 'Pay {@b1}first' } });
  test("a slot passed on to a doc inside that keeps the cue: the mark is that doc's, as the renderer clocks it", () => {
    const el = outer('ly-a');
    const a = instanceCue(el, lyA.cues, 100, (c) => (c === null ? 0 : c === 'b1' || c === 'go' ? 300 : NEVER));
    assert.equal(instanceCue(nest, cpB.cues, a(null), a)('b1'), 112);
    assert.deepEqual([...cuesUsed([el], passOn)], []);
    renameCueIn([el], 'b1', 'go', passOn);
    assert.equal(el.args.outer, 'Pay {@b1}first');
    renameCuesIn([el], { b1: 'b1-2' }, passOn);
    assert.equal(el.args.outer, 'Pay {@b1}first');
  });
  test('shown by the layout itself as well, where the scene clocks it: the scene\'s, and it follows a rename', () => {
    const el = outer('ly-a2');
    assert.deepEqual([...cuesUsed([el], passOn)], ['b1']);
    renameCueIn([el], 'b1', 'go', passOn);
    assert.equal(el.args.outer, 'Pay {@go}first');
  });
  // cp-e has no b1 and shows only its other slot: passed `outer` too, it draws none of it (rv114 r3).
  const cpE: LibraryDoc = { ...cpB, id: 'cp-e', cues: [], params: [...cpB.params, { name: 'q', kind: 'text', default: 'z' }], elements: [{ id: 't', type: 'text', ...base, w: 900, h: 100, text: 'z', size: 60, slot: 'q' }] };
  const lyF: LibraryDoc = { ...lyA, id: 'ly-f', elements: [nest, { ...nest, id: 'm', ref: 'cp-e' } as InstanceEl] };
  // ly-d shows the slot itself and passes it to cp-e2, which keeps b1 and shows only q.
  const lyD: LibraryDoc = { ...lyA, id: 'ly-d', elements: [{ id: 'own', type: 'text', ...base, w: 900, h: 100, text: 'y', size: 60, slot: 'outer' }, { ...nest, id: 'm', ref: 'cp-e2' } as InstanceEl] };
  const blindLib: Library = { components: { 'cp-b': cpB, 'cp-e': cpE, 'cp-e2': { ...cpE, id: 'cp-e2', cues: ['b1'] } }, layouts: { 'ly-f': lyF, 'ly-d': lyD }, templates: {} };
  test("passed on to a doc that never shows that slot, the words aren't drawn there: no place, and no doc they belong to (rv114 r3)", () => {
    const el = outer('ly-f');
    // Drawn only in cp-b, on its own b1.
    const a = instanceCue(el, lyF.cues, 100, (c) => (c === null ? 0 : c === 'b1' || c === 'go' ? 300 : NEVER));
    assert.equal(instanceCue(nest, cpB.cues, a(null), a)('b1'), 112);
    assert.deepEqual([...cuesUsed([el], docsIn(blindLib))], []);
    renameCueIn([el], 'b1', 'go', docsIn(blindLib));
    assert.equal(el.args.outer, 'Pay {@b1}first');
  });
  test("a scene's override of an instance inside the doc: its cue map and clock start are on the doc's clock, the scene's where the doc keeps none of the name (rv114 r3)", () => {
    const zone: LibraryDoc = { ...cpB, id: 'cp-zone', cues: ['in'], params: [], elements: [] };
    const part = { id: 'z', type: 'instance', ...base, w: 300, h: 300, ref: 'cp-zone', args: {} } as InstanceEl;
    const lyP: LibraryDoc = { ...lyA, id: 'ly-p', cues: ['own'], params: [], elements: [part] };
    const lib = docsIn({ components: { 'cp-zone': zone }, layouts: { 'ly-p': lyP }, templates: {} });
    const el = { id: 'i', type: 'instance', ...base, w: 1920, h: 1080, ref: 'ly-p', args: {}, overrides: { z: { cueMap: { in: 'x', out: 'own' }, clockFrom: { cue: 'y' } } } } as unknown as InstanceEl;
    // As the renderer clocks the part: its @in on the scene's @x (300), through ly-p's clock.
    const p = instanceCue(el, lyP.cues, 100, (c) => (c === null ? 0 : c === 'x' ? 300 : c === 'y' ? 50 : NEVER));
    assert.equal(instanceCue({ ...part, ...el.overrides!.z } as InstanceEl, zone.cues, p(null), p)('in'), 300);
    assert.deepEqual([...cuesUsed([el], lib)].sort(), ['x', 'y']);
    renameCueIn([el], 'x', 'go', lib);
    renameCueIn([el], 'y', 'start', lib);
    renameCueIn([el], 'own', 'mine', lib);
    assert.deepEqual(el.overrides!.z, { cueMap: { in: 'go', out: 'own' }, clockFrom: { cue: 'start' } });
  });
  test("so a doc that keeps the cue and draws none of the words doesn't take the mark from the layout that shows them (rv114 r3)", () => {
    const el = outer('ly-d');
    assert.deepEqual(passingIn([el], blindLib, 'cp-e2'), []);
    assert.deepEqual(marksOn(el, 'ly-d', 'cp-e2', 'b1', docsIn(blindLib)), []);
    rekeyMarks(el, 'ly-d', { ref: 'cp-e2', kind: 'cue', from: 'b1', to: 'x2' }, docsIn(blindLib));
    assert.equal(el.args.outer, 'Pay {@b1}first');
    assert.deepEqual([...cuesUsed([el], docsIn(blindLib))], ['b1']);
  });
});

describe('slots', () => {
  // A plugin's element is a document element like any other; its type is one the core's own types don't list.
  const row = (items: RowEl['items']) => ({ id: 'row', type: 'test.row', ...base, w: 600, h: 200, items } satisfies RowEl) as unknown as DocElement;
  const tile = (extra: Partial<TileEl> = {}) => ({ id: 'tile', type: 'test.tile', ...base, w: 200, h: 200, pic: null, ...extra } satisfies TileEl) as unknown as DocElement;
  test("an element's own slot is one of the kind its type takes: a core element's, or the one a plugin's element declares", () => {
    const words: TextEl = { id: 't', type: 'text', ...base, w: 600, h: 100, text: 'x', size: 40, slot: 'title' };
    const count = { id: 'n', type: 'counter', ...base, w: 200, h: 200, value: 0, label: '', slot: 'total' } as DocElement;
    assert.deepEqual(slotsIn([words, count, tile({ slot: 'cover' })]), [{ name: 'title', kind: 'text' }, { name: 'total', kind: 'number' }, { name: 'cover', kind: PIC_KIND }]);
  });
  test('the slots a plugin\'s element holds beyond its own are slots too, each named once', () => {
    assert.deepEqual(slotsIn([row([{ pic: null, slot: 'lead' }, { pic: 'sun' }, { pic: null, slot: 'tail' }]), tile({ slot: 'lead' })]), [{ name: 'lead', kind: PIC_KIND }, { name: 'tail', kind: PIC_KIND }]);
  });
  test("a slot a nested instance passes on is one of the kind the inner doc gives it, with the library at hand; else text", () => {
    const inner: LibraryDoc = { version: 1, id: 'cp-in', kind: 'component', name: 'in', size: { w: 600, h: 200 }, cues: [], params: [{ name: 'c', kind: PIC_KIND }], elements: [row([{ pic: null, slot: 'c' }])] };
    const use = { id: 'u', type: 'instance', ...base, w: 600, h: 200, ref: 'cp-in', args: { c: { $param: 'p' } } } as InstanceEl;
    assert.deepEqual(slotsIn([use], { components: { 'cp-in': inner }, layouts: {}, templates: {} }), [{ name: 'p', kind: PIC_KIND }]);
    assert.deepEqual(slotsIn([use]), [{ name: 'p', kind: 'text' }]);
  });
});

describe("an element with slots of its own, in an instance: what the renderer has to hand as it draws it (scopeAt)", () => {
  const row = (items: RowEl['items']) => ({ id: 'row', type: 'test.row', ...base, w: 1200, h: 460, items } satisfies RowEl) as unknown as DocElement;
  const doc = (id: string, kind: 'layout' | 'component', params: LibraryDoc['params'], elements: DocElement[]): LibraryDoc =>
    ({ version: 1, id, kind, name: id, size: { w: 1920, h: 1080 }, cues: [], params, elements });
  // Three slots, the first with a default and the third holding a picture of its own, then one of the layout's own.
  const lib: Library = {
    layouts: {
      'ly-r': doc('ly-r', 'layout', [{ name: 'r1', kind: PIC_KIND, default: 'sun' }, { name: 'r2', kind: PIC_KIND }, { name: 'r3', kind: PIC_KIND }], [
        row([{ pic: null, slot: 'r1' }, { pic: null, slot: 'r2' }, { pic: 'own3', slot: 'r3' }, { pic: null }]),
      ]),
      'ly-o': doc('ly-o', 'layout', [{ name: 'p', kind: PIC_KIND }], [{ id: 'C', type: 'instance', ...base, w: 960, h: 540, ref: 'cp-r', args: { c: { $param: 'p' } } } as InstanceEl]),
    },
    components: { 'cp-r': doc('cp-r', 'component', [{ name: 'c', kind: PIC_KIND, default: 'sun' }], [row([{ pic: null, slot: 'c' }])]) },
    templates: {},
  };
  const use = (ref: string, args: InstanceEl['args'], overrides?: InstanceEl['overrides']): DocElement[] => [{ id: 'L', type: 'instance', ...base, w: 1920, h: 1080, ref, args, overrides } as InstanceEl];
  /** The pictures the row at `path` is drawn with: the element as overridden, its slots filled from the scope. */
  const picsAt = (els: DocElement[], path: string) => {
    const at = scopeAt(els, path, lib);
    return at && (at.el.type as string) === 'test.row' ? (withSlot(at.el, at.args) as unknown as RowEl).items.map((it) => it.pic) : undefined;
  };
  test('a slot shows what this use fills it with, else its default, else what it holds', () => {
    assert.deepEqual(picsAt(use('ly-r', {}), 'L/row'), ['sun', null, 'own3', null]);
    // Filled with nothing is empty, not the default.
    assert.deepEqual(picsAt(use('ly-r', { r1: null, r2: 'moon' }), 'L/row'), [null, 'moon', 'own3', null]);
  });
  test("one of the layout's own shows this use's override of it", () => {
    const items = [{ pic: null, slot: 'r1' }, { pic: null, slot: 'r2' }, { pic: null, slot: 'r3' }, { pic: 'mine' }];
    assert.deepEqual(picsAt(use('ly-r', { r3: 'moon' }, { row: { items } } as InstanceEl['overrides']), 'L/row'), ['sun', null, 'moon', 'mine']);
  });
  test('a fill the use passes through from the one around it', () => {
    assert.deepEqual(picsAt(use('ly-o', { p: 'moon' }), 'L/C/row'), ['moon']);
    assert.deepEqual(picsAt(use('ly-o', {}), 'L/C/row'), ['sun']);
  });
  test('the elements beside it are its doc\'s, with the use\'s overrides; a path that names nothing gives nothing', () => {
    const at = scopeAt(use('ly-o', { p: 'moon' }, { C: { x: 5 } }), 'L/C', lib)!;
    assert.deepEqual([at.el.x, at.layer.map((e) => [e.id, e.x]), at.args], [5, [['C', 5]], { p: 'moon' }]);
    assert.equal(picsAt(use('ly-r', {}), 'L'), undefined);
    assert.equal(scopeAt(use('ly-r', {}), 'L/nope', lib), undefined);
    assert.equal(scopeAt(use('ly-r', {}), 'L/row/deeper', lib), undefined);
  });
});

describe('base mode', () => {
  const cue = (c: string | null) => (c === 'b' ? 100 : 0);
  test("on the cue something enters or leaves on, it is already landed or gone", () => {
    const comes: ShapeEl = { id: 'in', type: 'shape', ...base, w: 100, h: 100, shape: 'rect', enter: { cue: 'b', preset: 'rise' }, steps: [{ id: 's', cue: 'b', set: { x: 5 } }] };
    const goes: ShapeEl = { id: 'out', type: 'shape', ...base, w: 100, h: 100, shape: 'rect', exit: { cue: 'b', preset: 'fade' } };
    const at = (e: ShapeEl, frame: number) => elementState(e, { frame, fps: 30, cue });
    // Drawn as is, the one coming on is still invisible on its cue and the one leaving still fully on.
    assert.equal(at(comes, 100).look.opacity, 0);
    assert.equal(at(goes, 100).visible, true);
    const sc = baseOf({ elements: [comes, goes] } as never) as { elements: ShapeEl[] };
    const [c, b] = sc.elements;
    assert.equal(c.steps, undefined);
    assert.deepEqual([at(c, 100).visible, at(c, 100).look.opacity, at(c, 100).look.dy], [true, 1, 0]);
    assert.equal(at(c, 99).visible, false);
    assert.equal(at(b, 99).visible, true);
    assert.equal(at(b, 100).visible, false);
    // The scene itself is untouched.
    assert.equal(comes.enter!.preset, 'rise');
  });
  test("an override's cleared entrance stays cleared", () => {
    assert.deepEqual(baseEl({ enter: CLEARED as never }).enter, CLEARED);
  });
});

describe('cues in a move', () => {
  test("a move that sets a table's rows names cues: a rename reaches them and they count as used", () => {
    const table: TableEl = { id: 'tb', type: 'table', ...base, w: 600, h: 120, rows: [{ cells: ['3'], cue: 'lands' }], steps: [{ id: 's', cue: 'cut', set: {}, props: { rows: [{ cells: ['1'], cue: 'lands' }] } }] };
    assert.ok(cuesUsed([{ ...table, rows: [{ cells: ['3'] }] }], noLibrary).has('lands'));
    renameCueIn([table], 'lands', 'x', noLibrary);
    assert.deepEqual(table.rows, [{ cells: ['3'], cue: 'x' }]);
    assert.deepEqual(table.steps![0].props, { rows: [{ cells: ['1'], cue: 'x' }] });
  });
  test("so does one that sets the parts of a plugin's element, which says where its cues are", () => {
    const row = { id: 'rw', type: 'test.row', ...base, w: 600, h: 200, items: [{ pic: 'sun', cue: 'lands' }], steps: [{ id: 's', cue: 'cut', set: {}, props: { items: [{ pic: 'moon', cue: 'lands' }] } }] } as unknown as RowEl;
    assert.ok(cuesUsed([{ ...row, items: [{ pic: 'sun' }] } as unknown as DocElement], noLibrary).has('lands'));
    assert.deepEqual([...cuesUsed([row as unknown as DocElement], noLibrary)].sort(), ['cut', 'lands']);
    renameCueIn([row as unknown as DocElement], 'lands', 'x', noLibrary);
    assert.deepEqual(row.items, [{ pic: 'sun', cue: 'x' }]);
    assert.deepEqual(row.steps![0].props, { items: [{ pic: 'moon', cue: 'x' }] });
    // An item with no cue stays without one.
    const bare = { ...row, steps: undefined, items: [{ pic: 'sun' }] } as unknown as DocElement;
    renameCueIn([bare], 'x', 'y', noLibrary);
    assert.deepEqual((bare as unknown as RowEl).items, [{ pic: 'sun' }]);
  });
  test("the cue an instance's clock starts on counts as used, and a rename takes it along; the scene's start stays itself", () => {
    const copy: InstanceEl = { ...instance(), enter: { cue: 'late', preset: 'fade' }, clockFrom: { cue: 'in', delay: 6 } };
    assert.deepEqual([...cuesUsed([copy], noLibrary)].sort(), ['in', 'late']);
    renameCueIn([copy], 'in', 'arrive', noLibrary);
    assert.deepEqual(copy.clockFrom, { cue: 'arrive', delay: 6 });
    const fromStart: InstanceEl = { ...instance(), clockFrom: { cue: null } };
    renameCueIn([fromStart], 'in', 'arrive', noLibrary);
    assert.deepEqual(fromStart.clockFrom, { cue: null });
  });
  test('reading the cues of a frozen element touches nothing', () => {
    const props = Object.freeze({ text: 'd {@e}' });
    const t = Object.freeze({ id: 't', type: 'text', ...base, w: 400, h: 100, size: 40, text: 'a {@b} c', steps: Object.freeze([Object.freeze({ id: 's', cue: 'b', set: {}, props })]) }) as unknown as TextEl;
    assert.deepEqual([...cuesUsed([t], noLibrary)].sort(), ['b', 'e']);
  });
});

describe('a preset picked for an element with no entrance or exit yet', () => {
  // @a f10, @b f40 (on the same word as @b2), @c f80; anything else is on the shelf.
  const at: Record<string, number> = { a: 10, b: 40, b2: 40, c: 80 };
  const frame = (c: string | null) => (c === null ? 0 : (at[c] ?? 1e9));
  const order = ['a', 'b', 'b2', 'c'];
  const el = (extra: Partial<TextEl>) => ({ id: 't', type: 'text', ...base, w: 400, h: 100, text: 't', ...extra }) as TextEl;
  test('an exit goes on the cue parked on only after the entrance; else the first cue after it; none fits: none', () => {
    const on = el({ enter: { cue: 'b', preset: 'fade' } });
    assert.equal(animCueFor('exit', on, 'c', order, frame), 'c');
    // Parked where it comes on, on a cue sharing its word, or before it: never off at once.
    assert.equal(animCueFor('exit', on, 'b', order, frame), 'c');
    assert.equal(animCueFor('exit', on, 'b2', order, frame), 'c');
    assert.equal(animCueFor('exit', on, 'a', order, frame), 'c');
    // Unparked, not the start, which would take it off at once.
    assert.equal(animCueFor('exit', el({}), null, order, frame), 'a');
    // An entrance's delay counts: on at @a plus 40 frames, @b isn't after it.
    assert.equal(animCueFor('exit', el({ enter: { cue: 'a', preset: 'fade', delay: 40 } }), 'b', order, frame), 'c');
    assert.equal(animCueFor('exit', el({ enter: { cue: 'c', preset: 'fade' } }), 'c', order, frame), undefined);
    // One that comes on at a cue still on the shelf never comes on: nothing is after.
    assert.equal(animCueFor('exit', el({ enter: { cue: 'shelf', preset: 'fade' } }), 'c', order, frame), undefined);
  });
  test('an entrance goes on the cue parked on only before the exit; else the last cue before it, or the start', () => {
    const off = el({ exit: { cue: 'b', preset: 'fade' } });
    assert.equal(animCueFor('enter', off, 'a', order, frame), 'a');
    assert.equal(animCueFor('enter', off, 'c', order, frame), 'a');
    assert.equal(animCueFor('enter', off, 'b2', order, frame), 'a');
    assert.equal(animCueFor('enter', off, null, order, frame), null);
    assert.equal(animCueFor('enter', el({ exit: { cue: 'a', preset: 'fade' } }), 'c', order, frame), null);
    assert.equal(animCueFor('enter', el({}), 'c', order, frame), 'c');
    assert.equal(animCueFor('enter', el({}), null, order, frame), null);
    // One that leaves at the start: nothing comes before it.
    assert.equal(animCueFor('enter', el({ exit: { cue: null, preset: 'fade' } }), 'a', order, frame), undefined);
    // An exit 12 frames after @b plays inside @b's stretch (and @b2's, on its word): parked there, Stage settles past it,
    // so an entrance there is never seen. It goes on @a, whose stretch ends before the exit. An entrance 12 frames
    // before @b comes on before an exit there.
    assert.equal(animCueFor('enter', el({ exit: { cue: 'b', preset: 'fade', delay: 12 } }), 'b', order, frame), 'a');
    assert.equal(animCueFor('enter', el({ exit: { cue: 'b', preset: 'fade', delay: 12 } }), 'b2', order, frame), 'a');
    assert.equal(animCueFor('exit', el({ enter: { cue: 'b', preset: 'fade', delay: -12 } }), 'b', order, frame), 'b');
  });
  test("parked at a cue inside an exit's delay: an entrance goes on the last cue whose stretch ends before the exit, where it is seen", () => {
    // As the merge left it: an exit on @coin (f51) 30 frames on, at f81, after @hits (f77). Parked on @hits, Stage
    // settles past it; on @coin, before it.
    const f: Record<string, number> = { coin: 51, hits: 77 };
    const leaves = el({ exit: { cue: 'coin', preset: 'fade', delay: 30 } });
    assert.equal(animCueFor('enter', leaves, 'hits', ['coin', 'hits'], (c) => (c === null ? 0 : f[c])), 'coin');
    // With the scene ending at f81, @hits's stretch ends as the exit plays: it fits there.
    assert.equal(animCueFor('enter', leaves, 'hits', ['coin', 'hits'], (c) => (c === null ? 0 : f[c]), 81), 'hits');
    // One leaving at f71, inside @coin's stretch: no cue's ends before it, so the start.
    assert.equal(animCueFor('enter', el({ exit: { cue: 'coin', preset: 'fade', delay: 20 } }), 'hits', ['coin', 'hits'], (c) => (c === null ? 0 : f[c])), null);
    // One leaving on a cue on the shelf never leaves: the cue parked on, the last, fits.
    assert.equal(animCueFor('enter', el({ exit: { cue: 'shelf', preset: 'fade' } }), 'hits', ['coin', 'hits'], (c) => (c === null ? 0 : (f[c] ?? 1e9))), 'hits');
  });
});

describe("an edit at a cue inside a move's delay", () => {
  // @coin f51, @hits f77, @late f200, 300 frames long. The move on @coin waits 30 frames, to f81, inside @hits's stretch.
  const f: Record<string, number> = { coin: 51, hits: 77, late: 200 };
  const clk = { cueFrame: (c: string | null) => (c === null ? 0 : (f[c] ?? 1e9)), cueOrder: ['coin', 'hits', 'late'], duration: 300 };
  const box = (extra: Partial<ShapeEl> = {}): ShapeEl => ({ id: 's', type: 'shape', ...base, w: 400, h: 100, shape: 'rect', steps: [{ id: 'm', cue: 'coin', delay: 30, set: { x: 500 } }], ...extra });
  test('parked on @coin the move is still to come, parked on @hits it has played, as Stage shows each', () => {
    const el = box();
    assert.deepEqual([poseAt(el, 'coin', clk).tf.x, poseAt(el, 'hits', clk).tf.x], [960, 500]);
    assert.deepEqual([editsBase(el, 'coin', clk), editsBase(el, 'hits', clk)], [false, false]);
  });
  test('at @hits a change to what the move sets goes in it, the move Stage shows there; one it leaves alone is a move of @hits', () => {
    const el = box();
    setTransform(el, { x: 300 }, 'hits', clk);
    assert.deepEqual(el.steps, [{ id: 'm', cue: 'coin', delay: 30, set: { x: 300 } }]);
    setTransform(el, { y: 100 }, 'hits', clk);
    assert.deepEqual(el.steps?.map((s) => [s.cue, s.delay, s.set]), [['coin', 30, { x: 300 }], ['hits', undefined, { y: 100 }]]);
    assert.deepEqual([poseAt(el, 'hits', clk).tf.x, poseAt(el, 'hits', clk).tf.y], [300, 100]);
  });
  test("at @coin the delayed move isn't seen yet: an edit there is a move of its own, with no delay, which the delayed one plays after", () => {
    const el = box();
    setTransform(el, { x: 700 }, 'coin', clk);
    assert.deepEqual(el.steps?.map((s) => [s.cue, s.delay, s.set]), [['coin', 30, { x: 500 }], ['coin', undefined, { x: 700 }]]);
    assert.deepEqual([poseAt(el, 'coin', clk).tf.x, poseAt(el, 'hits', clk).tf.x], [700, 500]);
    // Back at @hits, x set to what the delayed move starts from takes it out of that move, and the move, now empty, goes.
    setTransform(el, { x: 700 }, 'hits', clk);
    assert.deepEqual(el.steps?.map((s) => [s.cue, s.delay, s.set]), [['coin', undefined, { x: 700 }]]);
  });
  test('the stretch ends at the next cue: with one between @hits and the move, @hits reads it as still to come', () => {
    const el = box();
    const near = { ...clk, cueFrame: (c: string | null) => (c === null ? 0 : ({ ...f, seven: 79 } as Record<string, number>)[c] ?? 1e9), cueOrder: ['coin', 'hits', 'seven', 'late'] };
    assert.deepEqual([poseAt(el, 'hits', near).tf.x, poseAt(el, 'seven', near).tf.x], [960, 500]);
    setTransform(el, { x: 500 }, 'hits', near);
    assert.deepEqual(el.steps?.map((s) => [s.cue, s.delay, s.set]), [['coin', 30, { x: 500 }], ['hits', undefined, { x: 500 }]]);
  });
  test("the cue a click on a move's or pulse's diamond parks on: its own, or the one whose stretch its delay starts it in", () => {
    assert.equal(cueShowing(clk, { cue: 'coin' }), 'coin');
    assert.equal(cueShowing(clk, { cue: 'coin', delay: 20 }), 'coin');
    assert.equal(cueShowing(clk, { cue: 'coin', delay: 30 }), 'hits');
    assert.equal(cueShowing(clk, { cue: 'coin', delay: 200 }), 'late');
    assert.equal(cueShowing(clk, { cue: 'hits', delay: -40 }), null);
  });
  test('one that comes on inside the stretch: an edit at @hits is its base, the first time it is seen', () => {
    const el = box({ steps: undefined, enter: { cue: 'coin', preset: 'fade', delay: 30 } });
    assert.equal(editsBase(el, 'hits', clk), true);
    setTransform(el, { x: 400 }, 'hits', clk);
    assert.deepEqual([el.x, el.steps], [400, undefined]);
  });
});

describe("a table's Rows box edited: each row's cue and mark go with its text", () => {
  type Row = { cells: string[]; cue?: string; mark?: boolean };
  const rows: Row[] = [
    { cells: ['Apple', '6'], cue: 'a' },
    { cells: ['Berry', '3'], cue: 'b', mark: true },
    { cells: ['Plum', '0'], cue: 'c' },
  ];
  const kept = (lines: string[]) => carryRows(rows, lines).map((r) => [r.cells.join('|'), r.cue ?? null, r.mark ?? false]);
  test('a row added above, rows moved, a row taken out: each keeps its own', () => {
    assert.deepEqual(kept(['New|1', 'Apple|6', 'Berry|3', 'Plum|0']), [['New|1', null, false], ['Apple|6', 'a', false], ['Berry|3', 'b', true], ['Plum|0', 'c', false]]);
    assert.deepEqual(kept(['Plum|0', 'Apple|6', 'Berry|3']), [['Plum|0', 'c', false], ['Apple|6', 'a', false], ['Berry|3', 'b', true]]);
    assert.deepEqual(kept(['Apple|6', 'Plum|0']), [['Apple|6', 'a', false], ['Plum|0', 'c', false]]);
    // Spaces round a cell, kept as typed, don't make it new text.
    assert.deepEqual(kept(['Apple | 6 ', 'Berry|3', 'Plum|0']), [['Apple | 6 ', 'a', false], ['Berry|3', 'b', true], ['Plum|0', 'c', false]]);
  });
  test('a row typed over keeps those of the row in its place, between the rows either side that kept their text', () => {
    assert.deepEqual(kept(['Apple|6', 'Berry|4', 'Plum|0']), [['Apple|6', 'a', false], ['Berry|4', 'b', true], ['Plum|0', 'c', false]]);
    // One added above as well: the typed-over row still takes Berry's, not the new one.
    assert.deepEqual(kept(['New|1', 'Apple|6', 'Berry|4', 'Plum|0']), [['New|1', null, false], ['Apple|6', 'a', false], ['Berry|4', 'b', true], ['Plum|0', 'c', false]]);
    // All typed over: by position.
    assert.deepEqual(kept(['x', 'y', 'z', 'w']), [['x', 'a', false], ['y', 'b', true], ['z', 'c', false], ['w', null, false]]);
  });
  test('two rows of the same text: each keeps its own, in order', () => {
    const twin: Row[] = [{ cells: ['Fig'], cue: 'a' }, { cells: ['Fig'], cue: 'b' }];
    assert.deepEqual(carryRows(twin, ['Fig', 'Fig']).map((r) => r.cue), ['a', 'b']);
    assert.deepEqual(carryRows(twin, ['New', 'Fig', 'Fig']).map((r) => r.cue ?? null), [null, 'a', 'b']);
  });
  test('rows of the same text apart: the ones left keep theirs by their order, not by the first of the text', () => {
    const xyx: Row[] = [{ cells: ['X'], cue: 'c1' }, { cells: ['Y'], cue: 'c2' }, { cells: ['X'], cue: 'c3' }];
    const cues = (lines: string[]) => carryRows(xyx, lines).map((r) => [r.cells.join('|'), r.cue ?? null]);
    // The first X taken out: the X left is the one after Y.
    assert.deepEqual(cues(['Y', 'X']), [['Y', 'c2'], ['X', 'c3']]);
    // The last taken out, or Y: the Xs left keep theirs.
    assert.deepEqual(cues(['X', 'Y']), [['X', 'c1'], ['Y', 'c2']]);
    assert.deepEqual(cues(['X', 'X']), [['X', 'c1'], ['X', 'c3']]);
    // An X added after Y: the first two keep theirs, and the X after them is the third.
    assert.deepEqual(cues(['X', 'Y', 'X', 'X']), [['X', 'c1'], ['Y', 'c2'], ['X', 'c3'], ['X', null]]);
    // Y moved to the top: it keeps its own, the Xs theirs.
    assert.deepEqual(cues(['Y', 'X', 'X']), [['Y', 'c2'], ['X', 'c1'], ['X', 'c3']]);
  });

  test('one of several rows of the same text typed over: it keeps its own cue and mark, and the others theirs', () => {
    const row = (r: Row) => [r.cells.join('|'), r.cue ?? null, r.mark ?? false];
    // The first of two Xs typed over: Z keeps c1, the X left keeps c2.
    const xx: Row[] = [{ cells: ['X'], cue: 'c1' }, { cells: ['X'], cue: 'c2' }];
    assert.deepEqual(carryRows(xx, ['Z', 'X']).map(row), [['Z', 'c1', false], ['X', 'c2', false]]);
    // The middle of three: the last X keeps its cue and its mark.
    const xxx: Row[] = [{ cells: ['X'], cue: 'a' }, { cells: ['X'], cue: 'b' }, { cells: ['X'], cue: 'c', mark: true }];
    assert.deepEqual(carryRows(xxx, ['X', 'Z', 'X']).map(row), [['X', 'a', false], ['Z', 'b', false], ['X', 'c', true]]);
    // Empty rows read the same too: the second typed in keeps b, the third c.
    const blank: Row[] = [{ cells: [''], cue: 'a' }, { cells: [''], cue: 'b' }, { cells: [''], cue: 'c' }];
    assert.deepEqual(carryRows(blank, ['', 'Fig', '']).map(row), [['', 'a', false], ['Fig', 'b', false], ['', 'c', false]]);
  });
});
