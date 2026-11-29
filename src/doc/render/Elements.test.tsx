// What a scene draws: slots, instances, a plugin's elements, and the clips and sounds it plays.
// Run: node scripts/test.mjs src/doc/render/Elements
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Thumbnail } from '@remotion/player';
import { installProject } from '../../plugin/registry';
import type { BodyProps } from '../../plugin/types';
import { DocScene } from '../DocScene';
import { ElementView, numberIn, sameView, type RenderCtx } from './Elements';
import type { AnyElement, DocElement, Library, LibraryDoc, SceneDoc } from '../types';
import { elementsIn, runComponent } from '../../../editor/src/test-hooks';

const B = { rotation: 0, scale: 1, opacity: 1 };

/** A plugin's element as these tests draw one: its box, its label as its moves have left it, and the label it started with. */
const TagBody: React.FC<BodyProps> = ({ el, raw, w, h, path }) => {
  const label = (e: AnyElement) => String((e as { label?: unknown }).label ?? '');
  return <i data-tag={path} data-box={`${w}x${h}`} data-label={label(el)} data-raw={label(raw)} />;
};

// A plugin as a project would list one: an element with a slot, one with a fixed aspect, one that reads its layer.
installProject({
  plugins: [
    {
      name: 'test',
      elements: [
        { type: 'test.tag', label: 'Tag', Body: TagBody, create: () => ({ w: 200, h: 100, label: 'TAG' }), slot: { field: 'label', kind: 'text' } },
        { type: 'test.square', label: 'Square', Body: TagBody, create: () => ({ w: 100, h: 100 }), heightFor: (_el, w) => w },
        { type: 'test.reader', label: 'Reader', Body: TagBody, create: () => ({ w: 100, h: 100 }), readsLayer: true },
      ],
    },
  ],
});
/** An element of a plugin's type: the core's own types don't name it, so it is built loose. */
const plug = (el: Record<string, unknown>): DocElement => ({ ...B, ...el }) as unknown as DocElement;

/** The scene's markup at a frame, drawn as a render draws it (or as the editor's preview does, which keeps what isn't on yet). */
const draw = (elements: DocElement[], frames: Record<string, number>, library: Library, frame: number, editor = false, base = false): string => {
  const scene: SceneDoc = { title: 't', background: { kind: 'none' }, camera: [], cues: {}, elements, timing: { source: 'clock', frames, end: 600, words: 0 } };
  return renderToStaticMarkup(
    <Thumbnail
      component={DocScene as React.FC<Record<string, unknown>>}
      inputProps={{ scene, library, editor, mute: true, base }}
      compositionWidth={1920}
      compositionHeight={1080}
      durationInFrames={600}
      fps={30}
      frameToDisplay={frame}
    />,
  );
};

const component = (doc: Partial<LibraryDoc> & Pick<LibraryDoc, 'id' | 'elements'>): Library => ({
  components: { [doc.id]: { version: 1, kind: 'component', name: doc.id, size: { w: 400, h: 300 }, cues: [], params: [], ...doc } },
  layouts: {},
  templates: {},
});

describe('a slot', () => {
  const score = component({
    id: 'cp-score',
    cues: ['hit'],
    params: [{ name: 'score', kind: 'number' }],
    elements: [{ id: 'ctr', type: 'counter', x: 200, y: 150, w: 200, h: 160, ...B, value: 20, label: 'SCORE', slot: 'score', steps: [{ id: 's', cue: 'hit', set: {}, props: { value: 30 } }] }],
  });
  const counter = (s: string) => s.match(/<span style="position:relative">(-?\d+)<\/span>/)?.[1];
  const inst: DocElement = { id: 'i', type: 'instance', x: 960, y: 540, w: 400, h: 300, ...B, ref: 'cp-score', args: { score: 40 }, cueMap: { hit: 'hit' } };
  test('fills the base', () => {
    assert.equal(counter(draw([inst], { hit: 100 }, score, 50)), '40');
  });
  test('a move still changes the field it fills', () => {
    assert.equal(counter(draw([inst], { hit: 100 }, score, 200)), '30');
  });
  test("a plugin's element is filled through the field its definition names, and a move over it still shows", () => {
    const lib = component({
      id: 'cp-tag',
      cues: ['turn'],
      params: [{ name: 'A', kind: 'text' }],
      elements: [plug({ id: 'c', type: 'test.tag', x: 200, y: 150, w: 200, h: 100, label: 'own', slot: 'A', steps: [{ id: 's', cue: 'turn', set: {}, props: { label: 'moved' }, ease: 'snap' }] })],
    });
    const use: DocElement = { id: 'i', type: 'instance', x: 960, y: 540, w: 400, h: 300, ...B, ref: 'cp-tag', args: { A: 'filled' }, cueMap: { turn: 'turn' } };
    const label = (frame: number) => draw([use], { turn: 100 }, lib, frame).match(/data-label="(\w+)"/)?.[1];
    assert.equal(label(50), 'filled');
    assert.equal(label(200), 'moved');
  });
});

describe('a pill whose slot a use sets Empty', () => {
  // A verdict's way: a pill with a cross whose words are the component's slot, passed on by a layout's own slot.
  const lib = (dflt: string, inner: Record<string, unknown> = { text: { $param: 'verdict' } }): Library => ({
    components: {
      'cp-v': {
        version: 1, kind: 'component', id: 'cp-v', name: 'V', size: { w: 700, h: 150 }, cues: [], params: [{ name: 'text', kind: 'text', default: 'BAD' }],
        elements: [{ id: 'pill', type: 'pill', x: 350, y: 75, w: 700, h: 150, ...B, text: 'BAD', tone: 'bad', size: 56, icon: 'cross', slot: 'text' }],
      },
    },
    layouts: {
      'ly-v': {
        version: 1, kind: 'layout', id: 'ly-v', name: 'L', size: { w: 1920, h: 1080 }, cues: [], params: [{ name: 'verdict', kind: 'text', default: dflt }],
        elements: [{ id: 'v', type: 'instance', x: 960, y: 900, w: 700, h: 150, ...B, ref: 'cp-v', args: inner } as DocElement],
      },
    },
    templates: {},
  });
  const use = (args: Record<string, unknown>): DocElement => ({ id: 'L', type: 'instance', x: 960, y: 540, w: 1920, h: 1080, ...B, ref: 'ly-v', args });
  const pill = (h: string) => h.match(/<div data-el="L\/v\/pill"[^>]*>/)?.[0];
  test('draws nothing in that use, passed on or its own: not the pill, not its cross', () => {
    assert.match(pill(draw([use({})], {}, lib('BAD'), 30))!, /opacity:1/);
    assert.ok(draw([use({})], {}, lib('BAD'), 30).includes('BAD'));
    assert.equal(pill(draw([use({ verdict: '' })], {}, lib('BAD'), 30)), undefined);
    // The layout's own Empty on its part does the same.
    assert.equal(pill(draw([use({})], {}, lib('BAD', { text: '' }), 30)), undefined);
    // The component used on its own with its slot set Empty.
    const own: DocElement = { id: 'c', type: 'instance', x: 960, y: 540, w: 700, h: 150, ...B, ref: 'cp-v', args: { text: '' } };
    assert.ok(!draw([own], {}, lib('BAD'), 30).includes('data-el="c/pill"'));
  });
  test('in the editor it is there to pick but never drawn, ghosts on or off, as a part the use hides is', () => {
    for (const ghosts of [false, true]) {
      const scene: SceneDoc = { title: 't', background: { kind: 'none' }, camera: [], cues: {}, elements: [use({ verdict: '' })], timing: { source: 'clock', frames: {}, end: 600, words: 0 } };
      const h = renderToStaticMarkup(
        <Thumbnail component={DocScene as React.FC<Record<string, unknown>>} inputProps={{ scene, library: lib('BAD'), editor: true, ghosts, mute: true, base: false }} compositionWidth={1920} compositionHeight={1080} durationInFrames={600} fps={30} frameToDisplay={30} />,
      );
      assert.match(pill(h)!, /data-ghost="1"[^>]*opacity:0[;"]/, `ghosts ${ghosts}`);
    }
  });
  test('a slot on its default of nothing still draws the pill, empty, as before: only Empty set on purpose hides it', () => {
    assert.match(pill(draw([use({})], {}, lib(''), 30))!, /opacity:1/);
    // A slot the use leaves unfilled, the component's own default under it.
    assert.match(pill(draw([use({})], {}, lib('BAD', {}), 30))!, /opacity:1/);
  });
});

describe('inside an instance', () => {
  test('content with no entrance of its own starts when the instance enters', () => {
    const lib = component({ id: 'cp-hit', elements: [{ id: 'word', type: 'text', x: 200, y: 150, w: 160, h: 90, ...B, text: 'HIT', size: 40 }] });
    const inst: DocElement = { id: 'i', type: 'instance', x: 960, y: 540, w: 400, h: 300, ...B, ref: 'cp-hit', args: {}, enter: { cue: 'show', preset: 'none' } };
    const shown = (frame: number) => draw([inst], { show: 300 }, lib, frame).includes('HIT');
    assert.equal(shown(299), false);
    assert.equal(shown(310), true);
  });
  test('a nested instance with no entrance clocks its own cues from the outer one', () => {
    const lib = component({ id: 'cp-outer', elements: [{ id: 'n', type: 'instance', x: 200, y: 150, w: 400, h: 300, ...B, ref: 'cp-inner', args: {} }] });
    lib.components['cp-inner'] = {
      ...lib.components['cp-outer'],
      id: 'cp-inner',
      cues: ['a'],
      elements: [{ id: 'p', type: 'pill', x: 200, y: 150, w: 260, h: 80, ...B, text: 'INNER', enter: { cue: 'a', preset: 'none' } }],
    };
    const inst: DocElement = { id: 'o', type: 'instance', x: 960, y: 540, w: 400, h: 300, ...B, ref: 'cp-outer', args: {}, enter: { cue: 'show', preset: 'none' } };
    // Unmapped, the inner doc's first cue lands 12 frames after the inner instance starts, which is when the outer one enters.
    const drawn = (frame: number) => draw([inst], { show: 300 }, lib, frame).includes('data-el="o/n/p"');
    assert.equal(drawn(305), false);
    assert.equal(drawn(312), true);
  });
  test("a reveal mark in a slot's words timed to a scene cue holds the words after it back until that cue", () => {
    const lib = component({
      id: 'cp-sum',
      params: [{ name: 'sum', kind: 'text' }],
      elements: [{ id: 't', type: 'text', x: 200, y: 150, w: 400, h: 100, ...B, text: 'sum', size: 40, slot: 'sum' }],
    });
    const inst: DocElement = { id: 'i', type: 'instance', x: 960, y: 540, w: 400, h: 300, ...B, ref: 'cp-sum', args: { sum: '1 = {@score}SCORE' } };
    const shown = (frame: number) => draw([inst], { score: 100 }, lib, frame).match(/<span style="opacity:([\d.]+)">SCORE/)?.[1];
    assert.equal(shown(50), '0');
    assert.equal(shown(120), '1');
  });
  test("so does one in a pill's slot words, as a stamp's or a chip's: the words keep their place", () => {
    const lib = component({
      id: 'cp-stamp',
      params: [{ name: 'text', kind: 'text' }],
      elements: [{ id: 'p', type: 'pill', x: 200, y: 150, w: 400, h: 100, ...B, text: 'text', slot: 'text' }],
    });
    const inst: DocElement = { id: 'i', type: 'instance', x: 960, y: 540, w: 400, h: 300, ...B, ref: 'cp-stamp', args: { text: 'GO {@score}AGAIN' } };
    const shown = (frame: number) => draw([inst], { score: 100 }, lib, frame).match(/<span style="opacity:([\d.]+)">AGAIN/)?.[1];
    assert.equal(shown(50), '0');
    assert.equal(shown(105), '0.5');
    assert.equal(shown(120), '1');
    assert.ok(!draw([inst], { score: 100 }, lib, 50).includes('{@'));
  });
  test("one on a cue still on the shelf holds its words back all scene, as a text's in the scene does; the rest show with the instance", () => {
    const lib = component({
      id: 'cp-sum',
      params: [{ name: 'sum', kind: 'text' }],
      elements: [{ id: 't', type: 'text', x: 200, y: 150, w: 400, h: 100, ...B, text: 'sum', size: 40, slot: 'sum' }],
    });
    const inst: DocElement = { id: 'i', type: 'instance', x: 960, y: 540, w: 400, h: 300, ...B, ref: 'cp-sum', args: { sum: 'ONE {@score}SCORE' }, enter: { cue: 'show', preset: 'none' } };
    const text: DocElement = { id: 'x', type: 'text', x: 960, y: 200, w: 400, h: 100, ...B, text: 'TWO {@score}TOP', size: 40 };
    const html = draw([inst, text], { show: 100 }, lib, 500);
    assert.equal(html.match(/<span style="opacity:([\d.]+)">SCORE/)?.[1], '0');
    assert.equal(html.match(/<span style="opacity:([\d.]+)">TOP/)?.[1], '0');
    assert.ok(html.includes('ONE'));
  });
});

describe("a plugin's element", () => {
  const none: Library = { components: {}, layouts: {}, templates: {} };
  const tag = (extra: Record<string, unknown> = {}) => plug({ id: 't', type: 'test.tag', x: 960, y: 540, w: 200, h: 100, label: 'own', ...extra });
  const attr = (markup: string, name: string) => markup.match(new RegExp(`data-${name}="([^"]*)"`))?.[1];
  test('is drawn by its definition, in its box, at its path', () => {
    const m = draw([tag()], {}, none, 10);
    assert.match(m, /<div data-el="t" data-type="test\.tag"/);
    assert.deepEqual([attr(m, 'tag'), attr(m, 'box'), attr(m, 'label')], ['t', '200x100', 'own']);
  });
  test('gets the element as its moves have left it, and as it was before them', () => {
    const moved = tag({ steps: [{ id: 's', cue: 'go', set: { w: 300 }, props: { label: 'moved' }, ease: 'snap' }] });
    const before = draw([moved], { go: 100 }, none, 50);
    const after = draw([moved], { go: 100 }, none, 150);
    assert.deepEqual([attr(before, 'label'), attr(before, 'raw'), attr(before, 'box')], ['own', 'own', '200x100']);
    assert.deepEqual([attr(after, 'label'), attr(after, 'raw'), attr(after, 'box')], ['moved', 'own', '300x100']);
  });
  test('one with a fixed aspect is as high as its width makes it, whatever its own height says', () => {
    const m = draw([plug({ id: 'q', type: 'test.square', x: 960, y: 540, w: 300, h: 10 })], {}, none, 10);
    assert.equal(attr(m, 'box'), '300x300');
    assert.match(m, /data-el="q"[^>]*style="position:absolute;left:810px;top:390px;width:300px;height:300px/);
  });
  test('a type no plugin in the project has draws nothing in a render, and says so in the editor', () => {
    const lost = plug({ id: 'x', type: 'gone.thing', x: 960, y: 540, w: 300, h: 100 });
    assert.ok(!draw([lost], {}, none, 10).includes('gone.thing”'));
    assert.ok(draw([lost], {}, none, 10, true).includes('no plugin draws “gone.thing”'));
  });
});

describe("the editor's base mode", () => {
  test('an element inside an instance that enters on the cue is already landed there, and only in the editor', () => {
    const lib = component({ id: 'cp-in', cues: ['go'], elements: [{ id: 'c', type: 'shape', x: 200, y: 150, w: 200, h: 100, ...B, shape: 'rect', enter: { cue: 'go', preset: 'rise' } } as DocElement] });
    const inst: DocElement = { id: 'i', type: 'instance', x: 960, y: 540, w: 400, h: 300, ...B, ref: 'cp-in', args: {}, cueMap: { go: 'b' } };
    const child = (html: string) => html.match(/<div data-el="i\/c"[^>]*>/)?.[0] ?? '';
    // On the cue's own frame the entrance hasn't started moving: a ghost in the editor, landed in base mode.
    assert.match(child(draw([inst], { b: 100 }, lib, 100, true)), /data-ghost="1"/);
    assert.doesNotMatch(child(draw([inst], { b: 100 }, lib, 100, true, true)), /data-ghost/);
    assert.match(child(draw([inst], { b: 100 }, lib, 99, true, true)), /data-ghost="1"/);
    // A render never takes the flag.
    assert.equal(draw([inst], { b: 100 }, lib, 100, false, true), draw([inst], { b: 100 }, lib, 100, false, false));
  });
});

describe("a chart's bar", () => {
  // Two bars on an 820 baseline, boxed 400 and 800 high, each with its number 50 over its top, and a plain box.
  const chart: LibraryDoc = {
    version: 1, id: 'ly-chart', kind: 'layout', name: 'Chart', size: { w: 1920, h: 1080 }, cues: [],
    params: [{ name: 'v1', kind: 'text', default: '4' }, { name: 'v2', kind: 'text', default: '8' }],
    elements: [
      { id: 'b1', type: 'shape', x: 400, y: 620, w: 200, h: 400, ...B, shape: 'rect', heightOf: 'v1' },
      { id: 'n1', type: 'text', x: 400, y: 370, w: 200, h: 80, ...B, text: '4', size: 56, slot: 'v1' },
      { id: 'b2', type: 'shape', x: 800, y: 420, w: 200, h: 800, ...B, shape: 'rect', heightOf: 'v2' },
      { id: 'n2', type: 'text', x: 800, y: -30, w: 200, h: 80, ...B, text: '8', size: 56, slot: 'v2' },
      { id: 'z', type: 'shape', x: 1400, y: 720, w: 200, h: 200, ...B, shape: 'rect' },
    ] as DocElement[],
  };
  const library: Library = { components: {}, layouts: { [chart.id]: chart }, templates: {} };
  /** An element's top and height as the placed chart draws it. */
  const drawn = (args: Record<string, unknown>) => {
    const inst: DocElement = { id: 'i', type: 'instance', x: 960, y: 540, w: 1920, h: 1080, ...B, ref: chart.id, args };
    const html = draw([inst], {}, library, 10);
    return (id: string) => html.match(new RegExp(`data-el="i/${id}"[^>]*style="position:absolute;left:[-\\d.]+px;top:([-\\d.]+)px;width:[\\d.]+px;height:([\\d.]+)px`))?.slice(1).map(Number);
  };
  test('the largest number stands as tall as the tallest box, the rest in proportion, each on its own bottom edge', () => {
    const at = drawn({ v1: '2', v2: '8' });
    assert.deepEqual([at('b1'), at('b2')], [[620, 200], [20, 800]]);
  });
  test('the number rides on its bar: 50 over its top, as it stands over the box', () => {
    const at = drawn({ v1: '2', v2: '8' });
    assert.deepEqual([at('n1')?.[0], at('n2')?.[0]], [620 - 50 - 40, 20 - 50 - 40]);
  });
  test("unfilled, the text's own words set it; a smaller largest number stretches every bar", () => {
    assert.deepEqual(drawn({})('b1'), [420, 400]);
    const at = drawn({ v1: '1', v2: '2' });
    assert.deepEqual([at('b1'), at('b2')], [[420, 400], [20, 800]]);
  });
  test('a shape that follows no number keeps its box', () => {
    assert.deepEqual(drawn({ v1: '2', v2: '8' })('z'), [620, 200]);
  });
  test('with no number in any of their words (placeholders, say), every bar keeps its box', () => {
    const at = drawn({ v1: 'N', v2: 'M' });
    assert.deepEqual([at('b1'), at('b2'), at('n1')?.[0]], [[420, 400], [20, 800], 330]);
  });
  test('a 0 is a number: every bar at 0 stands a pixel high on its bottom edge, and words with none beside a number count as 0', () => {
    for (const args of [{ v1: '0', v2: '0' }, { v1: 'N', v2: '0' }]) {
      const at = drawn(args);
      assert.deepEqual([at('b1'), at('b2')], [[819, 1], [819, 1]], JSON.stringify(args));
    }
    // One gone above 0 stands as tall as the tallest box; the other stays a pixel high.
    const at = drawn({ v1: '0', v2: '3' });
    assert.deepEqual([at('b1'), at('b2')], [[819, 1], [20, 800]]);
  });
  test('a number a move changes at a cue takes its bar with it from then on, and the bars beside it', () => {
    // The first number goes from 2 to 16 at "more": it is the largest then, so the other bar, at 8, stands half as tall.
    const moved: LibraryDoc = {
      ...chart,
      cues: ['more'],
      elements: chart.elements.map((e) => (e.id === 'n1' ? { ...e, steps: [{ id: 's', cue: 'more', set: {}, props: { text: '16' } }] } : e)),
    };
    const lib: Library = { components: {}, layouts: { [chart.id]: moved }, templates: {} };
    const inst: DocElement = { id: 'i', type: 'instance', x: 960, y: 540, w: 1920, h: 1080, ...B, ref: chart.id, args: { v1: '2', v2: '8' }, cueMap: { more: 'more' } };
    const at = (frame: number) => {
      const html = draw([inst], { more: 100 }, lib, frame);
      return (id: string) => html.match(new RegExp(`data-el="i/${id}"[^>]*style="position:absolute;left:[-\\d.]+px;top:([-\\d.]+)px;width:[\\d.]+px;height:([\\d.]+)px`))?.slice(1).map(Number);
    };
    const before = at(50);
    const after = at(200);
    assert.deepEqual([before('b1'), before('b2')], [[620, 200], [20, 800]]);
    assert.deepEqual([after('b1'), after('b2'), after('n1')?.[0], after('n2')?.[0]], [[20, 800], [420, 400], 20 - 90, 420 - 90]);
  });
});

describe('a number a bar reads', () => {
  test('thousands, a leading point, a sign, markup and words around it', () => {
    const read = ['1,000', '12,345,678', '.5', '2.5', '+5', '{good:+5}', '10 km', 'none', '2-for-1', 'Turn-3', '1,5'].map(numberIn);
    assert.deepEqual(read, [1000, 12345678, 0.5, 2.5, 5, 5, 10, NaN, 2, 3, 1]);
  });
  test('below 0 reads 0, with a hyphen or a minus sign', () => {
    assert.deepEqual(['-3', '\u22123', '(-2)'].map(numberIn), [0, 0, 0]);
  });
});

describe('a bar chart of four bars on a baseline, each entering on its own cue', () => {
  // Four bars standing on 820, boxed for the default numbers 4, 7, 11 and 6, each with its number 50 over its top.
  const bars: [number, number, number, string][] = [
    [480, 203.6, 566.4, '4'],
    [800, 356.4, 413.6, '7'],
    [1120, 560, 210, '11'],
    [1440, 305.5, 464.5, '6'],
  ];
  const doc: LibraryDoc = {
    version: 1,
    id: 'ly-bars',
    kind: 'layout',
    name: 'Bar chart',
    size: { w: 1920, h: 1080 },
    cues: ['b1', 'b2', 'b3', 'b4'],
    params: bars.map(([, , , text], i) => ({ name: `value${i + 1}`, kind: 'text', default: text })),
    elements: bars.flatMap(([x, h, textY, text], i): DocElement[] => [
      { id: `bar${i + 1}`, type: 'shape', x, y: 820 - h / 2, w: 200, h, ...B, shape: 'rect', stroke: 'accent', strokeWidth: 0, fill: 'accent', fillAlpha: 0.9, radius: 12, enter: { cue: `b${i + 1}`, preset: 'rise' }, heightOf: `value${i + 1}` },
      { id: `value${i + 1}`, type: 'text', x, y: textY, w: 260, h: 80, ...B, text, size: 56, weight: 800, tone: 'text', align: 'center', slot: `value${i + 1}`, fit: true, enter: { cue: `b${i + 1}`, preset: 'fade' } },
    ]),
  };
  const library: Library = { components: {}, layouts: { [doc.id]: doc }, templates: {} };
  /** Each bar's top and height, and the top of the number over it, once all four are up. */
  const drawn = (args: Record<string, unknown>) => {
    const inst: DocElement = { id: 'i', type: 'instance', x: 960, y: 540, w: 1920, h: 1080, ...B, ref: doc.id, args, cueMap: { b1: 'b1', b2: 'b2', b3: 'b3', b4: 'b4' } };
    const html = draw([inst], { b1: 10, b2: 20, b3: 30, b4: 40 }, library, 200);
    const box = (id: string) => html.match(new RegExp(`data-el="i/${id}"[^>]*style="position:absolute;left:[-\\d.]+px;top:([-\\d.]+)px;width:[\\d.]+px;height:([\\d.]+)px`))?.slice(1).map((v) => Math.round(Number(v) * 10) / 10);
    return [1, 2, 3, 4].map((n) => {
      const [top, h] = box(`bar${n}`) ?? [];
      return { top, h, number: box(`value${n}`)?.[0] };
    });
  };
  test('each bar is as tall as its number makes it: a bar of 2 under one of 4, the largest as tall as the tallest box', () => {
    const bars = drawn({ value1: '2', value2: '4', value3: '8', value4: '1' });
    assert.deepEqual(
      bars.map((b) => b.h),
      [140, 280, 560, 70],
    );
    assert.deepEqual(
      bars.map((b) => b.top! + b.h!),
      [820, 820, 820, 820],
    );
  });
  test('the number rides on its bar, 50 over its top as the doc has it', () => {
    for (const b of drawn({ value1: '2', value2: '4', value3: '8', value4: '1' })) assert.equal(b.number, b.top! - 50 - 40);
  });
  test('unfilled, the defaults draw the bars as the doc boxes them', () => {
    assert.deepEqual(
      drawn({}).map((b) => b.h),
      [203.6, 356.4, 560, 305.5],
    );
  });
  test('a number with markup or words reads its digits, and words with none are 0 (drawn a pixel high)', () => {
    assert.deepEqual(
      drawn({ value1: '{good:+5}', value2: '10 km', value3: 'none', value4: '*5*' }).map((b) => b.h),
      [280, 560, 1, 280],
    );
  });
});

describe('an element drawn again', () => {
  const pill: DocElement = { id: 'p', type: 'pill', x: 960, y: 540, w: 300, h: 80, ...B, text: 'Hi', tone: 'good' } as DocElement;
  const bar = plug({ id: 'b', type: 'test.reader', x: 960, y: 800, w: 540, h: 300 });
  const ctx: RenderCtx = { frame: 10, fps: 30, cue: () => 0, library: { components: {}, layouts: {}, templates: {} }, args: {}, depth: 0, layer: [pill, bar] };
  const moved = { ...pill, x: 1000 };
  test('only when its element, its path or the context it reads changes', () => {
    assert.equal(sameView({ el: pill, ctx, path: 'p' }, { el: pill, ctx: { ...ctx }, path: 'p' }), true);
    assert.equal(sameView({ el: pill, ctx, path: 'p' }, { el: moved, ctx, path: 'p' }), false);
    assert.equal(sameView({ el: pill, ctx, path: 'p' }, { el: pill, ctx, path: 'i/p' }), false);
    assert.equal(sameView({ el: pill, ctx, path: 'p' }, { el: pill, ctx: { ...ctx, frame: 11 }, path: 'p' }), false);
    assert.equal(sameView({ el: pill, ctx, path: 'p' }, { el: pill, ctx: { ...ctx, ghosts: true }, path: 'p' }), false);
  });
  test("another element of its list moved (a drag): not drawn again, unless its definition says it reads what is beside it", () => {
    const after = { ...ctx, layer: [moved, bar] };
    assert.equal(sameView({ el: pill, ctx, path: 'p' }, { el: pill, ctx: after, path: 'p' }), true);
    assert.equal(sameView({ el: bar, ctx, path: 'b' }, { el: bar, ctx: after, path: 'b' }), false);
  });
  test("a chart's bar and the number riding on it are drawn again when another bar or number changes; other text isn't", () => {
    const num = { id: 'n', type: 'text', x: 480, y: 560, w: 260, h: 80, ...B, text: '4', size: 56, slot: 'v1' } as DocElement;
    const other = { ...num, id: 'o', slot: 'title' } as DocElement;
    const col = { id: 'c', type: 'shape', x: 480, y: 720, w: 200, h: 200, ...B, shape: 'rect', heightOf: 'v1' } as DocElement;
    const layer = [num, other, col];
    const was = { ...ctx, layer };
    const now = { ...ctx, layer: [...layer, pill] };
    assert.equal(sameView({ el: col, ctx: was, path: 'c' }, { el: col, ctx: now, path: 'c' }), false);
    assert.equal(sameView({ el: num, ctx: was, path: 'n' }, { el: num, ctx: now, path: 'n' }), false);
    assert.equal(sameView({ el: other, ctx: was, path: 'o' }, { el: other, ctx: now, path: 'o' }), true);
  });
  test('a number whose bar went, or stopped following it, is drawn again: it comes off the old bar\'s top', () => {
    const num = { id: 'n', type: 'text', x: 480, y: 560, w: 260, h: 80, ...B, text: '4', size: 56, slot: 'v1' } as DocElement;
    const col = { id: 'c', type: 'shape', x: 480, y: 720, w: 200, h: 200, ...B, shape: 'rect', heightOf: 'v1' } as DocElement;
    const plain = { ...col, heightOf: undefined } as DocElement;
    const was = { ...ctx, layer: [num, col] };
    assert.equal(sameView({ el: num, ctx: was, path: 'n' }, { el: num, ctx: { ...ctx, layer: [num] }, path: 'n' }), false);
    assert.equal(sameView({ el: num, ctx: was, path: 'n' }, { el: num, ctx: { ...ctx, layer: [num, plain] }, path: 'n' }), false);
    // And back: a bar put back under it.
    assert.equal(sameView({ el: num, ctx: { ...ctx, layer: [num] }, path: 'n' }, { el: num, ctx: was, path: 'n' }), false);
  });
});

describe('a table', () => {
  const lib: Library = { components: {}, layouts: {}, templates: {} };
  const table = (extra: Record<string, unknown> = {}) =>
    ({ id: 't', type: 'table', x: 960, y: 540, w: 1000, h: 400, ...B, rows: [{ cells: ['ONE', '1'] }, { cells: ['TWO', '2'], cue: 'two' }], ...extra }) as DocElement;
  // The opacity of the row with a word in it, or undefined while that row isn't drawn.
  const row = (markup: string, word: string) => {
    const i = markup.indexOf(`>${word}<`);
    return i < 0 ? undefined : Number(markup.slice(markup.lastIndexOf('opacity:', i)).match(/opacity:([\d.]+)/)?.[1]);
  };
  test('on screen from the start, a row with no cue of its own is there, landed, at frame 0; a row with one lands at its cue', () => {
    const frames = { two: 100 };
    assert.equal(row(draw([table()], frames, lib, 0), 'ONE'), 1);
    assert.equal(row(draw([table()], frames, lib, 0), 'TWO'), undefined);
    assert.equal(row(draw([table()], frames, lib, 200), 'TWO'), 1);
  });
  test('coming on at a cue, a row with no cue still lands as it does', () => {
    const t = table({ enter: { cue: 'in', preset: 'fade' } });
    const frames = { in: 50, two: 100 };
    assert.equal(row(draw([t], frames, lib, 50), 'ONE'), undefined);
    const landing = row(draw([t], frames, lib, 53), 'ONE');
    assert.ok(landing !== undefined && landing > 0 && landing < 1, String(landing));
    assert.equal(row(draw([t], frames, lib, 90), 'ONE'), 1);
  });
  test('in a layout, one with no entrance is there, landed, as the instance comes on', () => {
    const comp = component({ id: 'cp-table', elements: [table({ x: 200, y: 150, w: 400, h: 300 })] });
    const inst: DocElement = { id: 'i', type: 'instance', x: 960, y: 540, w: 400, h: 300, ...B, ref: 'cp-table', args: {}, enter: { cue: 'in', preset: 'fade' } };
    assert.equal(row(draw([inst], { in: 50 }, comp, 52), 'ONE'), 1);
  });
});

describe('the entrance being edited (focus): drawn as it comes on, in the editor only', () => {
  const frames = { deals: 60, worth: 300 };
  const late: DocElement = { id: 'late', type: 'text', x: 960, y: 540, w: 400, h: 100, ...B, opacity: 0.5, text: 'LATE', enter: { cue: 'worth', preset: 'rise' } } as DocElement;
  const other: DocElement = { ...late, id: 'other', text: 'OTHER' } as DocElement;
  const at = (focus: string | undefined, editor: boolean, ghosts = false) => {
    const scene: SceneDoc = { title: 't', background: { kind: 'none' }, camera: [], cues: {}, elements: [late, other], timing: { source: 'clock', frames, end: 600, words: 0 } };
    return renderToStaticMarkup(
      <Thumbnail component={DocScene as React.FC<Record<string, unknown>>} inputProps={{ scene, library: { components: {}, layouts: {}, templates: {} }, editor, ghosts, mute: true, base: false, focus }} compositionWidth={1920} compositionHeight={1080} durationInFrames={600} fps={30} frameToDisplay={90} />,
    );
  };
  const box = (h: string, id: string) => h.match(new RegExp(`<div data-el="${id}"[^>]*>`))?.[0];
  test('at 40% of its own opacity, as its entrance lands, ghosts on or off; the others as before', () => {
    for (const ghosts of [false, true]) {
      const h = at('late', true, ghosts);
      const o = Number(/opacity:([\d.]+)/.exec(box(h, 'late')!)![1]);
      assert.ok(Math.abs(o - 0.2) < 0.005, `ghosts ${ghosts}: ${o}`);
      assert.match(box(h, 'late')!, /data-ghost="1"/);
      // As its entrance lands: where its base puts it, not part way up its rise.
      assert.match(box(h, 'late')!, /translate\(0px, -?0(\.\d+)?px\)/);
      assert.match(box(h, 'other')!, ghosts ? /opacity:0\.11[;"]/ : /opacity:0[;"]/);
    }
  });
  test('an instance\'s parts too, which run on its clock; never in a render; not once it is on', () => {
    const lib: Library = component({ id: 'cp-x', elements: [{ id: 'part', type: 'text', x: 200, y: 150, w: 300, h: 80, ...B, text: 'PART', enter: { cue: null, preset: 'fade' } } as DocElement] });
    const inst: DocElement = { id: 'i', type: 'instance', x: 960, y: 540, w: 400, h: 300, ...B, ref: 'cp-x', args: {}, enter: { cue: 'worth', preset: 'fade' } } as DocElement;
    const draw2 = (focus?: string) => {
      const scene: SceneDoc = { title: 't', background: { kind: 'none' }, camera: [], cues: {}, elements: [inst], timing: { source: 'clock', frames, end: 600, words: 0 } };
      return renderToStaticMarkup(
        <Thumbnail component={DocScene as React.FC<Record<string, unknown>>} inputProps={{ scene, library: lib, editor: true, mute: true, base: false, focus }} compositionWidth={1920} compositionHeight={1080} durationInFrames={600} fps={30} frameToDisplay={90} />,
      );
    };
    const part = (h: string) => Number(/opacity:([\d.]+)/.exec(box(h, 'i/part')!)![1]);
    assert.equal(part(draw2()), 0);
    assert.ok(part(draw2('i')) > 0.9, 'its part is drawn, landed, inside it');
    assert.ok(!at('late', false).includes('LATE'));
    const scene: SceneDoc = { title: 't', background: { kind: 'none' }, camera: [], cues: {}, elements: [late], timing: { source: 'clock', frames, end: 600, words: 0 } };
    const on = renderToStaticMarkup(
      <Thumbnail component={DocScene as React.FC<Record<string, unknown>>} inputProps={{ scene, library: { components: {}, layouts: {}, templates: {} }, editor: true, mute: true, base: false, focus: 'late' }} compositionWidth={1920} compositionHeight={1080} durationInFrames={600} fps={30} frameToDisplay={500} />,
    );
    assert.match(box(on, 'late')!, /opacity:0\.5[;"]/);
  });
});

/**
 * What an element hands the player that plays its file: the frame it starts on and the props of the tag (its volume,
 * where in the file it starts). Markup can't say those, so the element's own components are run one by one, down to
 * the tag, which is never run itself. Run as the editor draws it, which draws an element whether it is on or not.
 */
const played = (el: DocElement, frames: Record<string, number>, more: Partial<RenderCtx> = {}) => {
  const ctx: RenderCtx = { frame: 0, fps: 30, cue: (c) => (c === null ? 0 : (frames[c] ?? 10_000_000)), library: { components: {}, layouts: {}, templates: {} }, args: {}, depth: 0, layer: [el], editor: true, ...more };
  type Run = React.ReactElement<Record<string, unknown>> & { type: React.FC<Record<string, unknown>> };
  const view = (ElementView as unknown as { type: React.FC<{ el: DocElement; ctx: RenderCtx; path: string }> }).type;
  const body = elementsIn(runComponent(view, { el, ctx, path: el.id }).out).find((e) => 'raw' in e.props) as Run;
  const own = runComponent(body.type, body.props).out as Run;
  const parts = elementsIn(runComponent(own.type, own.props).out);
  return {
    sequence: parts.find((e) => 'from' in e.props)?.props as { from: number; durationInFrames?: number } | undefined,
    tag: parts.find((e) => 'src' in e.props)?.props as { src: string; startFrom: number; volume: number | ((f: number) => number); muted?: boolean; playbackRate?: number; loop?: boolean } | undefined,
  };
};

describe('a video element', () => {
  const none: Library = { components: {}, layouts: {}, templates: {} };
  const video = (extra: Record<string, unknown> = {}) =>
    ({ id: 'v', type: 'video', x: 960, y: 540, w: 800, h: 450, ...B, src: 'clips/demo.mp4', enter: { cue: 'go', preset: 'none' }, ...extra }) as DocElement;
  const tag = (m: string) => m.match(/<video[^>]*>/)?.[0];
  test('is on from its entrance: its file under public/, in its box, filling it unless it is told to fit inside', () => {
    assert.equal(tag(draw([video()], { go: 100 }, none, 50)), undefined);
    const on = draw([video({ radius: 12 })], { go: 100 }, none, 150);
    assert.match(on, /<div data-el="v" data-type="video" style="position:absolute;left:560px;top:315px;width:800px;height:450px/);
    assert.match(tag(on)!, /src="\/clips\/demo\.mp4[#"]/);
    assert.match(tag(on)!, /object-fit:cover;border-radius:12px/);
    assert.match(tag(draw([video({ fit: 'contain' })], { go: 100 }, none, 150))!, /object-fit:contain/);
  });
  test('starts the file where it is told to, in seconds, on the frame it comes on', () => {
    assert.match(tag(draw([video({ from: 2 })], { go: 100 }, none, 150))!, /src="\/clips\/demo\.mp4#t=2[,"]/);
    const p = played(video({ from: 2.5 }), { go: 100 });
    assert.equal(p.sequence?.from, 100);
    assert.equal(p.tag?.startFrom, 75);
    // With no entrance it plays from the scene's start; one that leads the start by its delay, from the start too.
    assert.equal(played(video({ enter: undefined }), {}).sequence?.from, 0);
    assert.equal(played(video({ enter: { cue: null, preset: 'none', delay: -20 } }), {}).sequence?.from, 0);
    assert.equal(played(video({ enter: { cue: 'go', preset: 'fade', delay: 15 } }), { go: 100 }).sequence?.from, 115);
  });
  test('is silent unless it is given a volume, which stays between 0 and 1; its speed is 1 unless set, and it loops when asked', () => {
    const quiet = played(video(), { go: 100 }).tag!;
    assert.deepEqual([quiet.volume, quiet.muted, quiet.playbackRate, quiet.loop], [0, true, 1, undefined]);
    const loud = played(video({ volume: 0.4, rate: 1.5, loop: true }), { go: 100 }).tag!;
    assert.deepEqual([loud.volume, loud.muted, loud.playbackRate, loud.loop], [0.4, false, 1.5, true]);
    assert.equal(played(video({ volume: 3 }), { go: 100 }).tag!.volume, 1);
    assert.deepEqual([played(video({ volume: -1 }), { go: 100 }).tag!.volume, played(video({ volume: -1 }), { go: 100 }).tag!.muted], [0, true]);
  });
  test('with no file it draws nothing in a render, and says so in the editor', () => {
    const bare = video({ src: '' });
    assert.equal(tag(draw([bare], { go: 100 }, none, 150)), undefined);
    assert.ok(!draw([bare], { go: 100 }, none, 150).includes('no video file'));
    assert.ok(draw([bare], { go: 100 }, none, 150, true).includes('no video file'));
    assert.equal(tag(draw([bare], { go: 100 }, none, 150, true)), undefined);
  });
  test("in a library doc, a use's slot fills its file, and a move still swaps it", () => {
    const lib = component({
      id: 'cp-clip',
      cues: ['swap'],
      params: [{ name: 'clip', kind: 'text' }],
      elements: [{ id: 'c', type: 'video', x: 200, y: 150, w: 400, h: 300, ...B, src: 'clips/own.mp4', slot: 'clip', steps: [{ id: 's', cue: 'swap', set: {}, props: { src: 'clips/moved.mp4' } }] }],
    });
    const use = (args: Record<string, unknown>): DocElement => ({ id: 'i', type: 'instance', x: 960, y: 540, w: 400, h: 300, ...B, ref: 'cp-clip', args, cueMap: { swap: 'swap' } });
    const src = (args: Record<string, unknown>, frame: number) => tag(draw([use(args)], { swap: 100 }, lib, frame))?.match(/src="\/([^"#]+)/)?.[1];
    assert.equal(src({}, 50), 'clips/own.mp4');
    assert.equal(src({ clip: 'clips/filled.mp4' }, 50), 'clips/filled.mp4');
    assert.equal(src({ clip: 'clips/filled.mp4' }, 200), 'clips/moved.mp4');
  });
});

describe('an audio element', () => {
  const none: Library = { components: {}, layouts: {}, templates: {} };
  const audio = (extra: Record<string, unknown> = {}) =>
    ({ id: 'a', type: 'audio', x: 200, y: 200, w: 300, h: 80, ...B, src: 'music/bed.mp3', enter: { cue: 'go', preset: 'none' }, exit: { cue: 'stop', preset: 'none' }, ...extra }) as DocElement;
  const frames = { go: 100, stop: 300 };
  const tag = (m: string) => m.match(/<audio[^>]*>/)?.[0];
  const near = (got: number, want: number, what: string) => assert.ok(Math.abs(got - want) < 1e-9, `${what}: ${got}, not ${want}`);
  test('plays from the frame it comes on to the frame it leaves, and draws nothing in a render', () => {
    assert.equal(tag(draw([audio()], frames, none, 50)), undefined);
    const on = draw([audio()], frames, none, 150);
    assert.match(tag(on)!, /src="\/music\/bed\.mp3"/);
    assert.match(on, /<div data-el="a" data-type="audio"[^>]*><audio[^>]*><\/audio><\/div>/);
    assert.equal(tag(draw([audio()], frames, none, 350)), undefined);
    const seq = played(audio(), frames).sequence;
    assert.deepEqual([seq?.from, seq?.durationInFrames], [100, 200]);
  });
  test('with no exit it plays on to the end of the scene; one that would leave before it came on is given no length', () => {
    assert.equal(played(audio({ exit: undefined }), frames).sequence?.durationInFrames, undefined);
    assert.equal(played(audio({ exit: { cue: 'go', preset: 'none' } }), frames).sequence?.durationInFrames, undefined);
  });
  test('starts the file where it is told to, in seconds, and loops when asked', () => {
    const p = played(audio({ from: 1.5, loop: true }), frames).tag!;
    assert.deepEqual([p.startFrom, p.loop], [45, true]);
    assert.equal(played(audio(), frames).tag!.startFrom, 0);
  });
  test('its volume is 1 unless set, kept between 0 and 1, all the way through', () => {
    const vol = (extra: Record<string, unknown>) => played(audio(extra), frames).tag!.volume as (f: number) => number;
    for (const f of [0, 1, 100, 199]) near(vol({})(f), 1, `frame ${f}`);
    near(vol({ volume: 0.3 })(50), 0.3, 'set');
    near(vol({ volume: 4 })(50), 1, 'over 1');
    near(vol({ volume: -2 })(50), 0, 'under 0');
  });
  test('a fade brings it up over that many frames from its entrance, and down over as many to its exit', () => {
    const vol = played(audio({ volume: 0.8, fade: 10 }), frames).tag!.volume as (f: number) => number;
    near(vol(0), 0, 'the frame it comes on');
    near(vol(5), 0.4, 'half way up');
    near(vol(10), 0.8, 'up');
    near(vol(100), 0.8, 'the middle');
    near(vol(195), 0.4, 'half way down');
    near(vol(200), 0, 'the frame it leaves');
    // With no exit there is nothing to fade down to.
    const on = played(audio({ volume: 0.8, fade: 10, exit: undefined }), frames).tag!.volume as (f: number) => number;
    near(on(5), 0.4, 'up, with no exit');
    near(on(5000), 0.8, 'never down');
  });
  test('it ducks under the narration to the share it is given, easing over 8 frames either side; with none given it never ducks', () => {
    // The narration plays from frame 150 to 250 of the scene: 50 to 150 of the sound.
    const voice = { from: 150, to: 250 };
    const vol = played(audio({ volume: 0.8, duck: 0.25 }), frames, { voice }).tag!.volume as (f: number) => number;
    near(vol(20), 0.8, 'before the narration');
    near(vol(46), 0.5, 'half way down, 4 frames before it');
    near(vol(50), 0.2, 'as it starts');
    near(vol(100), 0.2, 'under it');
    near(vol(154), 0.5, 'half way back, 4 frames after it');
    near(vol(170), 0.8, 'after it');
    const plain = played(audio({ volume: 0.8 }), frames, { voice }).tag!.volume as (f: number) => number;
    near(plain(100), 0.8, 'no duck set');
    // A duck of 0 is silence under the voice; one outside 0 to 1 is brought inside.
    near((played(audio({ duck: 0 }), frames, { voice }).tag!.volume as (f: number) => number)(100), 0, 'duck 0');
    near((played(audio({ duck: 7 }), frames, { voice }).tag!.volume as (f: number) => number)(100), 1, 'duck over 1');
  });
  test('the editor draws a chip to select and time, named for its file; with no file it says so and plays nothing', () => {
    const on = draw([audio()], frames, none, 150, true);
    assert.ok(on.includes('♪ bed.mp3'));
    assert.match(tag(on)!, /src="\/music\/bed\.mp3"/);
    const bare = draw([audio({ src: '' })], frames, none, 150, true);
    assert.ok(bare.includes('♪ no sound file'));
    assert.equal(tag(bare), undefined);
    assert.equal(played(audio({ src: '' }), frames).tag, undefined);
    // A render has nothing to show for one with no file.
    assert.match(draw([audio({ src: '' })], frames, none, 150), /<div data-el="a" data-type="audio"[^>]*><\/div>/);
  });
});
