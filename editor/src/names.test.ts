// What the editor calls an element on the stage's tag and in Layers, and an asset in a list or a flash.
// Run: node scripts/test.mjs editor/src/names
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CounterEl, DocElement, InstanceEl, Library, LibraryDoc, ShapeEl } from '../../src/doc/types';
import { scopeAt } from './doc-ops';
import { assetLabel, assetShows, layerName, layerNames, tagName } from './names';
import { ART_BLANK, ART_KIND, installKitProject, registerArt, type DialEl, type FrameEl } from './test-plugin';

installKitProject();
registerArt(['art-5', 'art-7']);

const base = { x: 960, y: 540, w: 400, h: 60, rotation: 0, scale: 1, opacity: 1 };
const shape = (id: string, kind: ShapeEl['shape'], more: Partial<ShapeEl> = {}): ShapeEl => ({ id, type: 'shape', ...base, shape: kind, ...more });
const count: CounterEl = { id: 'count', type: 'counter', ...base, value: 4, label: '' };
const frame = (id: string, slot?: string): FrameEl => ({ id, type: 'test.frame', ...base, art: null, ...(slot ? { slot } : {}) });
// A dial with a number of its own (4) and a slot for it, following the art in the layout's `lead` slot.
const dial: DialEl = { id: 'dial', type: 'test.dial', ...base, value: 4, slot: 'level', of: 'lead' };
const FOLLOW: LibraryDoc = {
  version: 1, id: 'ly-follow', kind: 'layout', name: 'Follow the lead', size: { w: 1920, h: 1080 }, cues: [],
  params: [{ name: 'lead', kind: ART_KIND, default: 'art-7' }, { name: 'level', kind: 'number' }],
  elements: [frame('lead', 'lead'), dial] as unknown as DocElement[],
};
const library: Library = {
  components: {},
  layouts: { 'ly-4': { version: 1, id: 'ly-4', kind: 'layout', name: 'Four up', size: { w: 1920, h: 1080 }, cues: [], params: [], elements: [count] }, [FOLLOW.id]: FOLLOW },
  templates: {},
};

test('the tag calls an element what Layers does: an arrow an arrow, not a shape', () => {
  const els: DocElement[] = [shape('a1', 'arrow'), shape('box', 'rect'), shape('a2', 'arrow'), shape('named', 'arrow', { name: 'To the cost' })];
  const names = layerNames(els, library);
  const tag = (id: string) => tagName(id, els.find((e) => e.id === id)!, names, library);
  // Two arrows with no name of their own are numbered, as in Layers; the third has its name.
  assert.deepEqual(['a1', 'box', 'a2', 'named'].map(tag), ['arrow · 1', 'box', 'arrow · 2', 'To the cost']);
  for (const id of ['a1', 'box', 'a2', 'named']) assert.equal(tag(id), names.get(id));
});

test("a part of an instance, which Layers doesn't list, as Layers would name it", () => {
  const inst: InstanceEl = { id: 'L', type: 'instance', ...base, ref: 'ly-4', args: {} };
  const names = layerNames([inst], library);
  assert.equal(tagName('L', inst, names, library), 'Four up');
  assert.equal(tagName('L/count', count, names, library), 'counter');
});

const use = (args: InstanceEl['args'], overrides?: InstanceEl['overrides']): InstanceEl => ({ id: 'L', type: 'instance', ...base, ref: FOLLOW.id, args, overrides });
/** The tag of the part at `path`, as the stage asks for it: the part as drawn, with what it has in scope there. */
const tag = (els: DocElement[], path: string) => tagName(path, scopeAt(els, path, library)!.el, layerNames(els, library), library, scopeAt(els, path, library));

test("a plugin's element is named by its definition, with the slot fills in scope: this use's, else the layout's defaults", () => {
  assert.equal(tag([use({ lead: 'art-5' })], 'L/dial'), 'dial 5');
  assert.equal(tag([use({})], 'L/dial'), 'dial 7');
  // Its own slot filled wins over what it follows; a fill that gives it nothing leaves its own number.
  assert.equal(tag([use({ lead: 'art-5', level: 9 })], 'L/dial'), 'dial 9');
  assert.equal(tag([use({ lead: 'plain' })], 'L/dial'), 'dial 4');
  // An override of its own number counts where nothing else gives one.
  assert.equal(tag([use({ lead: 'plain' }, { dial: { value: 6 } as Partial<DocElement> })], 'L/dial'), 'dial 6');
});

test('it is given the parts beside it as this use draws them, overrides and all', () => {
  const els = [use({ lead: 'art-5' }, { lead: { bonus: 2 } as Partial<DocElement> })];
  assert.equal(tag(els, 'L/dial'), 'dial 7');
});

test('in the layout open on its own, Layers names it by the defaults it is drawn with; in a scene, with no fills at all', () => {
  assert.equal(layerNames(FOLLOW.elements, library, { lead: 'art-5' }).get('dial'), 'dial 5');
  assert.equal(layerName(dial as unknown as DocElement, library), 'dial 4');
});

test("a plugin's element that says no name goes by its label, and a type no plugin has by the type as written", () => {
  assert.equal(layerName(frame('f') as unknown as DocElement, library), 'frame');
  assert.equal(layerName({ id: 'x', type: 'gone.thing', ...base } as unknown as DocElement, library), 'gone.thing');
  // A name given in Layers wins over either.
  assert.equal(layerName({ ...frame('f'), name: 'Portrait' } as unknown as DocElement, library), 'Portrait');
});

test("an asset goes by its library's name for it, a special value by its label, and a key the library lacks as written", () => {
  assert.equal(assetLabel(ART_KIND, 'art-5'), 'art art-5');
  assert.equal(assetLabel(ART_KIND, ART_BLANK), 'Blank');
  assert.equal(assetLabel(ART_KIND, 'not-here'), 'not-here');
  assert.equal(assetLabel('no.such.kind', 'k'), 'k');
  // In a flash: what a place shows now.
  assert.deepEqual([null, '', 'art-7', ART_BLANK, 'not-here'].map((k) => assetShows(ART_KIND, k)), ['empty', 'empty', 'art art-7', 'blank', 'not-here']);
  assert.equal(assetShows(undefined, 'art-7'), 'art-7');
});
