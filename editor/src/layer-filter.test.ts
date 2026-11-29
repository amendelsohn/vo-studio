// What the Layers filter matches. Run: node scripts/test.mjs editor/src/layer-filter
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { DocElement, InstanceEl, Library, LibraryDoc, PillEl, TableEl, TextEl } from '../../src/doc/types';
import { layerMatches, sceneMatches, shownWords } from './layer-filter';
import { layerName, layerNames } from './names';
import { installKitProject, type FormEl, type FrameEl } from './test-plugin';

// The inspector kit: a symbol (`spark`) a text can name, and an element that says its own words.
installKitProject();

const base = { x: 960, y: 540, w: 400, h: 100, rotation: 0, scale: 1, opacity: 1 };
const text = (id: string, words: string, more: Partial<TextEl> = {}): TextEl => ({ id, type: 'text', ...base, text: words, size: 48, ...more });
const pill = (id: string, words: string, more: Partial<PillEl> = {}): PillEl => ({ id, type: 'pill', ...base, text: words, ...more });

const doc = (id: string, elements: DocElement[], params: LibraryDoc['params'] = []): LibraryDoc => ({
  version: 1,
  id,
  kind: 'component',
  name: id,
  size: { w: 400, h: 100 },
  cues: [],
  params,
  elements,
});
const library: Library = {
  components: {
    verdict: doc('verdict', [text('t', 'Time evaporated'), pill('p', 'placeholder', { slot: 'tag' })], [{ name: 'tag', kind: 'text', default: 'chip' }]),
    outer: doc('outer', [{ id: 'n', type: 'instance', ...base, ref: 'verdict', args: { tag: { $param: 'word' } } } as InstanceEl], [{ name: 'word', kind: 'text' }]),
  },
  layouts: {},
  templates: {},
};
const instance = (more: Partial<InstanceEl> = {}): InstanceEl => ({ id: 'i', type: 'instance', ...base, ref: 'verdict', args: {}, ...more });
const finds = (e: DocElement, q: string) => layerMatches(e, layerName(e, library), q, library);

describe('what an element shows', () => {
  test("a text's words, markup out, a symbol read as its name", () => {
    assert.deepEqual(shownWords(text('a', '4 {spark} × *3* {@b}= {good:lost}'), library), ['4 spark × 3 = lost']);
    // A name no plugin registered is no symbol: it reads as written.
    assert.deepEqual(shownWords(text('a', '4 {nosuch}'), library), ['4 {nosuch}']);
  });
  test("a pill's text and label", () => {
    assert.deepEqual(shownWords(pill('a', '{bad:died}', { label: 'blue box' }), library), ['died', 'blue box']);
  });
  test("a table's header and cells", () => {
    const t: TableEl = { id: 'a', type: 'table', ...base, header: ['Boxes', 'Time'], rows: [{ cells: ['2', '{bad:evaporated}'] }] };
    assert.deepEqual(shownWords(t, library), ['Boxes', 'Time', '2', 'evaporated']);
  });
  test("a plugin's element shows the words its definition says, and what a move switches them to", () => {
    const form: FormEl = { id: 'a', type: 'test.form', ...base, title: 'Spent', art: null, rows: [{ label: 'paid' }, { label: 'owed' }] };
    assert.deepEqual(shownWords(form as unknown as DocElement, library), ['Spent', 'paid', 'owed']);
    const moved = { ...form, steps: [{ id: 's', cue: 'b', set: {}, props: { title: 'Saved' } }] };
    assert.deepEqual(shownWords(moved as unknown as DocElement, library), ['Spent', 'paid', 'owed', 'Saved']);
  });
  test("a plugin's element whose definition names no words has none of its own", () => {
    const frame: FrameEl = { id: 'a', type: 'test.frame', ...base, art: 'art-5' };
    assert.deepEqual(shownWords(frame as unknown as DocElement, library), []);
  });
  test('what a move switches it to, as well as its base', () => {
    const t = text('a', 'Time died', { steps: [{ id: 's', cue: 'b', set: {}, props: { text: 'Time lost' } }] });
    assert.deepEqual(shownWords(t, library), ['Time died', 'Time lost']);
  });
  test("an instance: its doc's words, the doc's default where a slot has no fill", () => {
    assert.deepEqual(shownWords(instance(), library), ['Time evaporated', 'chip']);
  });
  test("an instance: this scene's fill and override", () => {
    const i = instance({ args: { tag: 'gone' }, overrides: { t: { text: 'Time lost' } } });
    assert.deepEqual(shownWords(i, library), ['Time lost', 'gone']);
  });
  test("a nested instance reads the enclosing instance's fill", () => {
    const i: InstanceEl = { id: 'o', type: 'instance', ...base, ref: 'outer', args: { word: 'died' } };
    assert.deepEqual(shownWords(i, library), ['Time evaporated', 'died']);
  });
  test('a missing doc shows nothing', () => {
    assert.deepEqual(shownWords(instance({ ref: 'gone' }), library), []);
  });
});

describe('the filter', () => {
  test('matches a named text by its words, as it did not before', () => {
    assert.equal(finds(text('a', 'All of it evaporated', { name: 'Verdict' }), 'evaporated'), true);
  });
  test('matches past the 32 characters a layer name shows', () => {
    assert.equal(finds(text('a', 'The slow first take uses it all and the rest evaporated'), 'evaporated'), true);
  });
  test('still matches a name, a type and a cue', () => {
    const t = text('a', 'x', { name: 'Verdict', enter: { cue: 'b1', preset: 'fade' } });
    assert.deepEqual(['verdict', 'text', '@b1', 'nope'].map((q) => finds(t, q)), [true, true, true, false]);
  });
  test('ignores case, and a phrase matches across a line break', () => {
    assert.equal(finds(text('a', 'Blue\nbox'), 'blue box'), true);
  });
  test("doesn't match a tone's name in the markup", () => {
    assert.equal(finds(text('a', '{good:+1}'), 'good'), false);
  });
  test('matches an instance by a word inside it', () => {
    assert.equal(finds(instance({ args: { tag: 'died' } }), 'died'), true);
  });
  test('an empty filter matches everything', () => {
    assert.equal(finds(text('a', 'x'), ''), true);
  });
  test("matches a plugin's element by a word it says it shows, by its name and by its type", () => {
    const form = { id: 'a', type: 'test.form', ...base, title: 'Spent', art: null, rows: [{ label: 'paid' }] } as unknown as DocElement;
    assert.deepEqual(['paid', 'form “spent”', 'test.form', 'nope'].map((q) => finds(form, q)), [true, true, true, false]);
  });
});

describe("the video's other scenes", () => {
  const scenes = [
    { id: 's1', title: 'S1 · Opening', elements: [text('a', 'Time lost'), text('b', 'Nothing here')] },
    { id: 's2', title: 'S2 · Framing', elements: [text('c', 'nothing')] },
    { id: 's3', title: 'S3 · Recap', elements: [instance({ id: 'i1' }), text('d', 'evaporated, all of it'), pill('e', 'Evaporated')] },
  ];
  test('lists the matches by scene, top of the stack first, and leaves out a scene with none', () => {
    const got = sceneMatches(scenes, 'evaporated', library);
    assert.deepEqual(
      got.map((sc) => [sc.id, sc.title, sc.hits.map((h) => h.id)]),
      [['s3', 'S3 · Recap', ['e', 'd', 'i1']]],
    );
  });
  test('a match inside an instance is the instance, named as its layer', () => {
    const hit = sceneMatches(scenes, 'evaporated', library)[0].hits.find((h) => h.id === 'i1');
    assert.deepEqual([hit?.name, hit?.words], ['verdict', ['Time evaporated', 'chip']]);
  });
  test('nothing for an empty filter', () => {
    assert.deepEqual(sceneMatches(scenes, '', library), []);
  });
  test("two of one name are numbered as that scene's own list numbers them", () => {
    const els = [pill('f', 'Evaporated'), text('g', 'kept'), pill('h', 'Evaporated'), text('k', 'evaporated', { name: 'Note' })];
    const hits = sceneMatches([{ id: 's4', title: 'S4', elements: els }], 'evaporated', library)[0].hits;
    assert.deepEqual(
      hits.map((h) => [h.id, h.name]),
      [
        ['k', 'Note'],
        ['h', '“Evaporated” · 2'],
        ['f', '“Evaporated” · 1'],
      ],
    );
    const list = layerNames(els, library);
    for (const h of hits) assert.equal(h.name, list.get(h.id));
  });
});
