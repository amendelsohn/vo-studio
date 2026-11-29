// A library doc's slot or internal cue renamed in the saved videos, as the server does it for the ones not open in
// the editor, and put back by an undo. On scratch sidecars in a temp dir. Run: node scripts/test.mjs editor/server/rekey
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, describe, test } from 'node:test';
import type { DocElement, Library, LibraryDoc } from '../../src/doc/types';
import { PIC_KIND, installTestProject } from '../src/test-plugin';
import { rekeyLessons, undoRekey, writeRekeys } from './rekey';
import type { Rekey } from '../src/rekey';

// The pair below holds a plugin's row, whose items are slots of their own: its definition renames them (`renameSlot`).
installTestProject();

const DIR = mkdtempSync(join(tmpdir(), 'vo-studio-rekey-'));
after(() => rmSync(DIR, { recursive: true, force: true }));

const base = { x: 100, y: 100, w: 200, h: 280, rotation: 0, scale: 1, opacity: 1 };
const PAIR: LibraryDoc = {
  version: 1, id: 'cp-pair', kind: 'component', name: 'Pair', size: { w: 600, h: 400 }, cues: ['c1', 'c3'],
  params: [{ name: 'pic1', kind: PIC_KIND }, { name: 'pic2', kind: PIC_KIND }],
  elements: [
    { ...base, id: 'k1', type: 'test.tile', pic: null, slot: 'pic1' },
    { ...base, id: 'row', type: 'test.row', items: [{ pic: null, slot: 'pic2' }] },
    { ...base, id: 'tab', type: 'table', rows: [{ cells: ['a', '1'], cue: 'c3' }] },
  ] as unknown as DocElement[],
};
// A layout with the pair inside it: a scene fills the pair's slots through an override of that instance.
const WRAP: LibraryDoc = {
  version: 1, id: 'ly-wrap', kind: 'layout', name: 'Wrap', size: { w: 1920, h: 1080 }, cues: [], params: [{ name: 'outer', kind: PIC_KIND }],
  elements: [{ ...base, id: 'pp', type: 'instance', ref: 'cp-pair', args: { pic2: { $param: 'outer' } } }] as unknown as DocElement[],
};
// A sum on a plate held back by reveal marks: its own @b, and a scene's cues.
const SUM: LibraryDoc = {
  version: 1, id: 'cp-sum', kind: 'component', name: 'Sum', size: { w: 1500, h: 160 }, cues: ['b'], params: [{ name: 'sum', kind: 'text' }],
  elements: [{ ...base, id: 't', type: 'text', text: 'sum', size: 60, slot: 'sum' }] as unknown as DocElement[],
};
const SUMS: LibraryDoc = {
  version: 1, id: 'ly-sums', kind: 'layout', name: 'Sums', size: { w: 1920, h: 1080 }, cues: [], params: [],
  elements: [{ ...base, id: 'in', type: 'instance', ref: 'cp-sum', args: {} }] as unknown as DocElement[],
};
// A layout that passes its slot on to the sum inside, which shows it. It has a @b too, which the sum's own @b, nearer
// the words, hides from them.
const PASS: LibraryDoc = {
  version: 1, id: 'ly-pass', kind: 'layout', name: 'Pass', size: { w: 1920, h: 1080 }, cues: ['b'], params: [{ name: 'outer', kind: 'text' }],
  elements: [{ ...base, id: 'in', type: 'instance', ref: 'cp-sum', args: { sum: { $param: 'outer' } } }] as unknown as DocElement[],
};
// A sum that keeps @b but shows only its other slot, and a layout that shows its slot itself and passes it on to that
// sum, which draws none of it.
const BLIND: LibraryDoc = {
  ...SUM, id: 'cp-blind', params: [{ name: 'sum', kind: 'text' }, { name: 'q', kind: 'text' }],
  elements: [{ ...base, id: 't', type: 'text', text: 'q', size: 60, slot: 'q' }] as unknown as DocElement[],
};
const SHOWS: LibraryDoc = {
  ...PASS, id: 'ly-shows', cues: [],
  elements: [{ ...base, id: 'own', type: 'text', text: 'o', size: 60, slot: 'outer' }, { ...base, id: 'in', type: 'instance', ref: 'cp-blind', args: { sum: { $param: 'outer' } } }] as unknown as DocElement[],
};
const lib: Library = { components: { 'cp-pair': PAIR, 'cp-sum': SUM, 'cp-blind': BLIND }, layouts: { 'ly-wrap': WRAP, 'ly-sums': SUMS, 'ly-pass': PASS, 'ly-shows': SHOWS }, templates: {} };

const inst = (id: string, ref: string, extra: Record<string, unknown>) => ({ ...base, id, type: 'instance', ref, args: {}, ...extra });
const video = (id: string, elements: unknown[]) => ({ version: 3, id, scenes: { s1: { title: 'S1', elements } }, order: ['s1'] });
const file = (id: string) => join(DIR, `${id}.json`);
const put = (id: string, elements: unknown[]) => writeFileSync(file(id), JSON.stringify(video(id, elements), null, 2) + '\n');
const text = (id: string) => readFileSync(file(id), 'utf8');
const els = (id: string) => JSON.parse(text(id)).scenes.s1.elements as Record<string, unknown>[];
const run = (r: Rekey, skip?: string) => writeRekeys(rekeyLessons(lib, r, skip, DIR));
const pic2: Rekey = { ref: 'cp-pair', kind: 'slot', from: 'pic2', to: 'right' };

beforeEach(() => {
  for (const f of ['A', 'B', 'C', 'D', 'OPEN']) rmSync(file(f), { force: true });
  // A fills pic2, overrides the row's item and maps @c3; B fills it through the layout's own instance; C only places it.
  put('A', [inst('i', 'cp-pair', { args: { pic1: 'K1', pic2: 'K2' }, cueMap: { c3: 'b' }, overrides: { row: { items: [{ pic: null, slot: 'pic2', cue: null }] } } })]);
  put('B', [inst('w', 'ly-wrap', { overrides: { pp: { args: { pic2: 'K3' }, overrides: { tab: { rows: [{ cells: ['a', '1'], cue: 'c3' }] } } } } })]);
  put('C', [inst('i', 'cp-pair', { args: { pic1: 'K1' } })]);
  put('OPEN', [inst('i', 'cp-pair', { args: { pic2: 'K9' } })]);
});

describe('a slot renamed', () => {
  test('every saved use that fills it follows, nested ones too; the open video and one that only places the doc are left alone', () => {
    const c = text('C');
    const open = text('OPEN');
    assert.ok(run(pic2, 'OPEN'));
    const a = els('A')[0];
    assert.deepEqual(a.args, { pic1: 'K1', right: 'K2' });
    // The slot an override of a plugin's element names follows, through the element's own `renameSlot`.
    assert.deepEqual((a.overrides as { row: unknown }).row, { items: [{ pic: null, slot: 'right', cue: null }] });
    assert.deepEqual((els('B')[0].overrides as { pp: { args: unknown } }).pp.args, { right: 'K3' });
    assert.equal(text('C'), c);
    assert.equal(text('OPEN'), open);
  });

  test('a slot renamed in a layout reaches what passes it through', () => {
    // The layout's own outer slot is renamed: B's override of its instance passes K3 on, untouched, and nothing in B
    // fills "outer", so nothing is written.
    assert.equal(run({ ref: 'ly-wrap', kind: 'slot', from: 'outer', to: 'out' }), null);
  });

  test('undone, each video is as it was, byte for byte', () => {
    const was = { A: text('A'), B: text('B') };
    const op = run(pic2, 'OPEN');
    assert.ok(op);
    const r = undoRekey(op);
    assert.deepEqual(r, { lessons: [{ id: 'A', scenes: ['S1'] }, { id: 'B', scenes: ['S1'] }], kept: [] });
    assert.equal(text('A'), was.A);
    assert.equal(text('B'), was.B);
    // Once only: the record goes with the undo.
    assert.equal(undoRekey(op), null);
  });

  test('undone after the video was edited elsewhere: what the rename changed goes back, the edit stays', () => {
    const op = run(pic2, 'OPEN') as string;
    const j = JSON.parse(text('A'));
    j.scenes.s1.elements[0].args.pic1 = 'EDITED';
    writeFileSync(file('A'), JSON.stringify(j, null, 2) + '\n');
    const r = undoRekey(op);
    assert.deepEqual(r?.kept, []);
    assert.deepEqual(els('A')[0].args, { pic1: 'EDITED', pic2: 'K2' });
  });

  test('a fill changed since the rename stays, and the undo says where', () => {
    const op = run(pic2, 'OPEN') as string;
    const j = JSON.parse(text('A'));
    j.scenes.s1.elements[0].args.right = 'NEW';
    writeFileSync(file('A'), JSON.stringify(j, null, 2) + '\n');
    const r = undoRekey(op);
    assert.deepEqual(r?.kept, [{ id: 'A', scenes: ['S1'] }]);
    assert.deepEqual(els('A')[0].args, { pic1: 'K1', right: 'NEW' });
    // The row's overridden item went back all the same.
    assert.deepEqual((els('A')[0].overrides as { row: unknown }).row, { items: [{ pic: null, slot: 'pic2', cue: null }] });
  });
});

describe('an internal cue', () => {
  test("renamed: each use's mapping and what its overrides time to it", () => {
    run({ ref: 'cp-pair', kind: 'cue', from: 'c3', to: 'price' }, 'OPEN');
    assert.deepEqual(els('A')[0].cueMap, { price: 'b' });
    assert.deepEqual((els('B')[0].overrides as { pp: { overrides: unknown } }).pp.overrides, { tab: { rows: [{ cells: ['a', '1'], cue: 'price' }] } });
  });

  test("renamed: a cue an override of a plugin's element times a part to follows, through the element's own `cues`", () => {
    put('D', [inst('i', 'cp-pair', { overrides: { row: { items: [{ pic: null, slot: 'pic2', cue: 'c3' }] } } })]);
    run({ ref: 'cp-pair', kind: 'cue', from: 'c3', to: 'price' }, 'OPEN');
    assert.deepEqual((els('D')[0].overrides as { row: unknown }).row, { items: [{ pic: null, slot: 'pic2', cue: 'price' }] });
  });

  test("a reveal mark in the words a use fills a slot with names the doc's cue first: it follows, nested ones too; a scene's cue stays", () => {
    put('D', [inst('i', 'cp-sum', { args: { sum: '1 {@b}+ 2 {@turn}= 3' } }), inst('w', 'ly-sums', { overrides: { in: { args: { sum: 'a {@b}b' } } } })]);
    run({ ref: 'cp-sum', kind: 'cue', from: 'b', to: 'plus' });
    assert.deepEqual(els('D')[0].args, { sum: '1 {@plus}+ 2 {@turn}= 3' });
    assert.deepEqual((els('D')[1].overrides as { in: unknown }).in, { args: { sum: 'a {@plus}b' } });
    // Removed while a use still holds words back for it: it says where.
    put('D', [inst('i', 'cp-sum', { args: { sum: '1 {@b}+ 2' } })]);
    const held = rekeyLessons(lib, { ref: 'cp-sum', kind: 'cue', from: 'b', to: null }, undefined, DIR);
    assert.deepEqual(held.filter((l) => l.timed.length).map((l) => [l.id, l.timed]), [['D', ['S1']]]);
    put('D', [inst('i', 'cp-sum', { args: { sum: '1 {@turn}+ 2' } })]);
    assert.deepEqual(rekeyLessons(lib, { ref: 'cp-sum', kind: 'cue', from: 'b', to: null }, undefined, DIR).filter((l) => l.timed.length), []);
  });

  test("a mark in words a layout passes on to it ({ $param }) is its cue, as the renderer clocks them: it follows; the layout's own cue of that name doesn't take it", () => {
    put('D', [inst('p', 'ly-pass', { args: { outer: 'x {@b}y' } })]);
    const op = run({ ref: 'cp-sum', kind: 'cue', from: 'b', to: 'plus' });
    assert.deepEqual(els('D')[0].args, { outer: 'x {@plus}y' });
    undoRekey(op as string);
    assert.deepEqual(els('D')[0].args, { outer: 'x {@b}y' });
    put('D', [inst('p', 'ly-pass', { args: { outer: 'x {@b}y' } })]);
    assert.deepEqual(rekeyLessons(lib, { ref: 'ly-pass', kind: 'cue', from: 'b', to: 'own' }, undefined, DIR).filter((l) => l.id === 'D'), []);
    // Removed while those words still hold back for it: it says where.
    const held = rekeyLessons(lib, { ref: 'cp-sum', kind: 'cue', from: 'b', to: null }, undefined, DIR);
    assert.deepEqual(held.filter((l) => l.timed.length).map((l) => [l.id, l.timed]), [['D', ['S1']]]);
  });

  test("passed on to a doc that never shows that slot, the words aren't drawn there: its cue's rename and removal leave them", () => {
    put('D', [inst('p', 'ly-shows', { args: { outer: 'x {@b}y' } })]);
    assert.deepEqual(rekeyLessons(lib, { ref: 'cp-blind', kind: 'cue', from: 'b', to: 'plus' }, undefined, DIR).filter((l) => l.id === 'D'), []);
    assert.deepEqual(rekeyLessons(lib, { ref: 'cp-blind', kind: 'cue', from: 'b', to: null }, undefined, DIR).filter((l) => l.id === 'D'), []);
  });

  test('removed while an override is timed to it: it says where, and writes nothing', () => {
    const found = rekeyLessons(lib, { ref: 'cp-pair', kind: 'cue', from: 'c3', to: null }, 'OPEN', DIR);
    assert.deepEqual(
      found.filter((l) => l.timed.length).map((l) => [l.id, l.timed]),
      [['B', ['S1']]],
    );
  });
});
