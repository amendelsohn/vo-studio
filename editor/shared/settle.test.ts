// Where Stage parks on a cue and the storyboard takes its still. Run: node scripts/test.mjs editor/shared/settle
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { DocElement, Library, LibraryDoc, SceneDoc } from '../../src/doc/types';
import { REVEAL_FRAMES } from '../../src/doc/reveal';
import { DEFAULT_ENTER } from '../../src/doc/render/state';
import { ROW_LAND, installTestProject } from '../src/test-plugin';
import { sceneTarget, settleFrame } from './settle';

installTestProject();

const B = { rotation: 0, scale: 1, opacity: 1 };
// A sum on a plate whose words a use fills, its default with no marks.
const equation: LibraryDoc = {
  version: 1,
  id: 'cp-equation',
  kind: 'component',
  name: 'Equation',
  size: { w: 1500, h: 160 },
  cues: [],
  params: [{ name: 'sum', kind: 'text', default: '4 items × 3 = *12*' }],
  elements: [{ id: 'sum', type: 'text', x: 750, y: 80, w: 1480, h: 140, ...B, text: '4 items × 3 = *12*', size: 60, slot: 'sum' } as DocElement],
};
// A layout holding one: a scene fills it through an override of that instance.
const pair: LibraryDoc = { ...equation, id: 'ly-pair', kind: 'layout', name: 'Pair', params: [], elements: [{ id: 'eq', type: 'instance', x: 750, y: 80, w: 1500, h: 160, ...B, ref: 'cp-equation', args: {} } as DocElement] };
const library: Library = { components: { 'cp-equation': equation }, layouts: { 'ly-pair': pair }, templates: {} };
const scene = (elements: DocElement[]): SceneDoc =>
  ({ title: 'S3', background: { kind: 'color' }, camera: [], cues: {}, elements, timing: { source: 'clock', frames: { take: 101, divide: 204, turn: 345, turns: 397 }, end: 517, words: 36 } }) as unknown as SceneDoc;
const inst = (extra: Record<string, unknown>) => ({ id: 'i', type: 'instance', x: 960, y: 820, w: 1500, h: 160, ...B, ref: 'cp-equation', args: {}, enter: { cue: 'take', preset: 'fade' }, ...extra }) as unknown as DocElement;

describe("an instance's slot words", () => {
  test('a reveal mark in them settles where its words have faded in, not on the cue', () => {
    const t = sceneTarget(scene([inst({ args: { sum: '20 items{@divide}÷ {@turn}4 {@turns}= *5* turns' } })]), library);
    assert.equal(settleFrame(t, 'divide'), 204 + REVEAL_FRAMES);
    assert.equal(settleFrame(t, 'turns'), 397 + REVEAL_FRAMES);
  });
  test('so do the words an override gives an instance inside a layout', () => {
    const t = sceneTarget(scene([inst({ ref: 'ly-pair', overrides: { eq: { args: { sum: '1 {@turn}+ 2' } } } })]), library);
    assert.equal(settleFrame(t, 'turn'), 345 + REVEAL_FRAMES);
  });
  test('so do the words a move fills a slot with, as the renderer draws them from its cue on', () => {
    const steps = [{ cue: 'divide', props: { args: { sum: '20 items÷ {@turn}4' } } }];
    const t = sceneTarget(scene([inst({ args: { sum: '20 items÷ 4' }, steps })]), library);
    assert.equal(settleFrame(t, 'turn'), 345 + REVEAL_FRAMES);
    assert.equal(settleFrame(sceneTarget(scene([inst({ args: { sum: '20 items÷ 4' } })]), library), 'turn'), 345);
  });
  // A move's words show from its frame, so what they hold back for a cue before it has shown by then.
  test('a move fills words marked for a cue before it: they show whole, and that cue settles on itself', () => {
    const steps = [{ cue: 'turn', props: { args: { sum: '20 items{@divide}÷ 4' } } }];
    assert.equal(settleFrame(sceneTarget(scene([inst({ args: { sum: '20 items÷ 4' }, steps })]), library), 'divide'), 204);
  });
  test("a mark on a cue the VO doesn't place holds its words back, as the renderer does: nothing settles at the instance's entrance for them", () => {
    const t = sceneTarget(scene([inst({ enter: { cue: 'take', preset: 'fade', dur: 4 }, args: { sum: '20 items{@shelf}÷ 4' } })]), library);
    assert.equal(settleFrame(t, 'take'), 101 + 4);
  });
  test("a move on a cue the VO doesn't place never plays: nothing it draws counts", () => {
    const steps = [{ cue: 'shelf', props: { args: { sum: '20 items{@divide}÷ 4' } } }];
    assert.equal(settleFrame(sceneTarget(scene([inst({ args: { sum: '20 items÷ 4' }, steps })]), library), 'divide'), 204);
  });
  test("a move inside a mark's fade fills words marked for it: they come in partway, and the cue settles once they're in", () => {
    // The move 4 frames after @divide, 2 long: from 208 its words show 4 frames into their fade, which ends at 214.
    const steps = [{ cue: 'divide', delay: 4, dur: 2, props: { args: { sum: '20 items{@divide}÷ 4' } } }];
    assert.equal(settleFrame(sceneTarget(scene([inst({ args: { sum: '20 items÷ 4' }, steps })]), library), 'divide'), 204 + REVEAL_FRAMES);
  });
  test("a move's override giving a part an entrance on the doc's cue, landed before the move: it counts for nothing", () => {
    const own: LibraryDoc = { ...equation, cues: ['a'], elements: [...equation.elements, { id: 'k', type: 'text', x: 750, y: 80, w: 1480, h: 140, ...B, text: 'k', size: 60 } as DocElement] };
    const steps = [{ cue: 'divide', props: { overrides: { k: { enter: { cue: 'a', preset: 'fade' } } } } }];
    // Its entrance at @take (101), its own @a at 113, the move at @divide (204): @take settles as its entrance does.
    assert.equal(settleFrame(sceneTarget(scene([inst({ steps })]), { ...library, components: { 'cp-equation': own } }), 'take'), 101 + DEFAULT_ENTER);
  });
  test("a pill's marks settle where its words have faded in, as a text's do", () => {
    const pill = { id: 'p', type: 'pill', x: 960, y: 200, w: 400, h: 100, ...B, text: 'GO {@turn}AGAIN', enter: { cue: 'take', preset: 'fade' } } as unknown as DocElement;
    assert.equal(settleFrame(sceneTarget(scene([pill]), library), 'turn'), 345 + REVEAL_FRAMES);
  });
  test("the doc's own words, with no fill, have no marks: the cue settles on itself", () => {
    assert.equal(settleFrame(sceneTarget(scene([inst({})]), library), 'turn'), 345);
  });
});

describe("the parts of a table and of a plugin's element (its `spans`)", () => {
  const table = (extra: Record<string, unknown> = {}) => ({ id: 't', type: 'table', x: 200, y: 150, w: 400, h: 300, ...B, rows: [{ cells: ['One', '3'] }], ...extra }) as unknown as DocElement;
  const row = (extra: Record<string, unknown> = {}) => ({ id: 'r', type: 'test.row', x: 200, y: 150, w: 400, h: 300, ...B, items: [{ pic: null }], ...extra }) as unknown as DocElement;
  const holding = (el: DocElement): Library => ({ ...library, components: { ...library.components, 'cp-parts': { ...equation, id: 'cp-parts', params: [], elements: [el] } } });
  const use = inst({ ref: 'cp-parts', enter: { cue: 'take', preset: 'fade', dur: 5 } });
  test('with nothing to land with, in an instance with no entrance of their own, they are there as it comes on, as the renderer draws them: they settle nothing', () => {
    assert.equal(settleFrame(sceneTarget(scene([use]), holding(table())), 'take'), 101 + 5);
    assert.equal(settleFrame(sceneTarget(scene([use]), holding(row())), 'take'), 101 + 5);
  });
  test('on an element coming on at a cue, they land with it', () => {
    const enter = { cue: 'take', preset: 'fade', dur: 5 };
    assert.equal(settleFrame(sceneTarget(scene([table({ enter })]), library), 'take'), 101 + 20);
    assert.equal(settleFrame(sceneTarget(scene([row({ enter })]), library), 'take'), 101 + ROW_LAND);
  });
  test('a part on a cue of its own settles that cue, as the element has it and as a move sets it', () => {
    assert.equal(settleFrame(sceneTarget(scene([table({ rows: [{ cells: ['One'] }, { cells: ['Two'], cue: 'divide' }] })]), library), 'divide'), 204 + 20);
    assert.equal(settleFrame(sceneTarget(scene([row({ items: [{ pic: null }, { pic: null, cue: 'divide' }] })]), library), 'divide'), 204 + ROW_LAND);
    // A move at @take that puts a row on @turn: the row lands there.
    const steps = [{ id: 's', cue: 'take', dur: 2, set: {}, props: { rows: [{ cells: ['One'], cue: 'turn' }] } }];
    assert.equal(settleFrame(sceneTarget(scene([table({ steps })]), library), 'turn'), 345 + 20);
  });
});

describe('Start', () => {
  const title = (extra: Record<string, unknown> = {}) => inst({ enter: { cue: null, preset: 'fade' }, ...extra });
  const at = (frames: Record<string, number>, els: DocElement[]) => {
    const sc = scene(els);
    return sceneTarget({ ...sc, timing: { ...sc.timing, frames } }, library);
  };
  test('settles where what enters at the start has come in, so parking on it shows a title that fades in', () => {
    assert.equal(settleFrame(at({ take: 101 }, [title()]), null), DEFAULT_ENTER);
    assert.equal(settleFrame(at({ take: 101 }, []), null), 0, 'nothing enters: the first frame');
  });
  test('no further than the frame before the first cue, and on the first frame when a cue is on it', () => {
    assert.equal(settleFrame(at({ take: 6 }, [title()]), null), 5);
    assert.equal(settleFrame(at({ take: 0 }, [title()]), null), 0);
  });
});
