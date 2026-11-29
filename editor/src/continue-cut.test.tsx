// Continue from last scene, drawn: the continued element's first frame in this scene against the frame the same
// element ends on in the scene before. "Starts as it ended" means the two draw the same. The core's own elements, and
// what an element's definition says of how it continues (`ElementDef.continues`), on the test plugin's tally. Run:
//   node scripts/test.mjs editor/src/continue-cut.test.tsx
import './test-browser';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Thumbnail } from '@remotion/player';
import { DocScene } from '../../src/doc/DocScene';
import type { DocElement, LessonDoc, Library, SceneDoc } from '../../src/doc/types';
import { continueFromPrevious } from './actions';
import { useStore } from './store';
import { installContinueProject, type TallyEl } from './test-plugin';

installContinueProject();

const base = { rotation: 0, scale: 1, opacity: 1 };
const END = 300;
const EMPTY: Library = { components: {}, layouts: {}, templates: {} };
// The library the video open now draws from.
let lib = EMPTY;
const scene = (elements: unknown[], frames: Record<string, number>, shelf: string[] = []) =>
  ({ title: 'T', background: { kind: 'none' }, camera: [], cues: Object.fromEntries([...Object.keys(frames), ...shelf].map((c) => [c, {}])), elements, timing: { source: 'clock', frames, end: END, words: 0 } }) as unknown as SceneDoc;
const lesson = (scenes: Record<string, SceneDoc>) =>
  ({ version: 2, id: 'L', title: 'L', script: 'x', fps: 30, width: 1920, height: 1080, wpm: 150, scenes, order: Object.keys(scenes), video: { defaultTransition: { kind: 'cut' }, transitions: {}, exclude: [], outro: null, inserts: [], endsFade: 0 } }) as unknown as LessonDoc;
let flash = '';
const open = (l: LessonDoc) => {
  useStore.setState({ parked: null } as never);
  useStore.setState({ doc: { lesson: l, script: null, library: lib }, mode: 'stage', sceneId: 'b', lessonId: 'L', frame: 0, parked: null, baseEdit: false, selection: [], cuePick: null, assetPick: null, past: [], future: [], home: false, flash: (m: string) => void (flash = m) } as never);
};
const sc = (id: string) => useStore.getState().doc!.lesson!.scenes[id];
// The element under one id either side, so only what it draws differs. A mark's words at full opacity sit in a span of
// their own: the same pixels as words with no mark.
const draw = (s: SceneDoc, frame: number) =>
  renderToStaticMarkup(
    <Thumbnail
      component={DocScene as React.FC<Record<string, unknown>>}
      inputProps={{ scene: { ...s, elements: s.elements.map((e) => ({ ...e, id: 'x' })) }, library: lib, editor: false, mute: true, base: false }}
      compositionWidth={1920}
      compositionHeight={1080}
      durationInFrames={END}
      fps={30}
      frameToDisplay={frame}
    />,
  ).replace(/<span style="opacity:1">([^<]*)<\/span>/g, '$1');
/** Continues b's element from a's: what a's last frame and b's first draw. */
const cut = (a: DocElement, b: DocElement, aFrames: Record<string, number>, bFrames: Record<string, number>, shelf: string[] = [], library = EMPTY) => {
  lib = library;
  open(lesson({ a: scene([a], aFrames), b: scene([b], bFrames, shelf) }));
  continueFromPrevious(b.id);
  assert.match(flash, /^Starts as it ended/);
  return [draw(sc('a'), END - 1), draw(sc('b'), 0)];
};

test('a pasted pill whose mark came in there draws the same either side of the cut', () => {
  const pill = { id: 'p', type: 'pill', x: 400, y: 300, w: 300, h: 80, ...base, text: 'Go {@take}again', tone: 'good' } as DocElement;
  const [was, now] = cut(pill, { ...pill, x: 900 }, { take: 10 }, { add: 30 }, ['take']);
  assert.equal(now, was);
});

test('a pasted table whose rows came in there has them in at the cut, not coming in again', () => {
  const table = { id: 'g', type: 'table', x: 960, y: 540, w: 560, h: 300, ...base, rows: [{ cells: ['One', '3'] }, { cells: ['Two', '4'], cue: 'r1' }, { cells: ['Three', '5'], cue: 'r2' }] } as DocElement;
  const [was, now] = cut(table, { ...table, x: 100 }, { r1: 10, r2: 40 }, { add: 30 }, ['r1', 'r2']);
  assert.match(flash, /came in on @r1, @r2/);
  assert.equal(now, was);
  // A row that had not come in by the end there waits on its cue here as it did.
  cut(table, { ...table, x: 100 }, { r1: 10 }, { add: 30, r2: 200 }, ['r1']);
  assert.deepEqual((sc('b').elements[0] as { rows: { cue?: string }[] }).rows.map((r) => r.cue), [undefined, undefined, 'r2']);
});

/* ------------------------------------------- what an element's definition says of how it continues (`continues`) */

const tally = (id: string, more: Partial<TallyEl> = {}) => ({ id, type: 'test.tally', x: 960, y: 540, w: 600, h: 300, ...base, lines: [], ...more } satisfies TallyEl) as unknown as DocElement;
const tallyIn = (id: string) => sc(id).elements[0] as unknown as TallyEl;

// `lists`: a field holding items that each land on a cue.
test("a pasted element of a plugin's whose listed items came in there has them landed at the cut, not landing again", () => {
  const t = tally('k', { lines: [{ label: 'first', cue: 'r1' }, { label: 'second' }], sumCue: 'tot' });
  const [was, now] = cut(t, { ...t, x: 100 }, { r1: 10, tot: 40 }, { add: 30 }, ['r1', 'tot']);
  assert.match(flash, /came in on @r1, @tot/);
  assert.equal(now, was);
  assert.deepEqual([tallyIn('b').lines, tallyIn('b').sumCue], [[{ label: 'first' }, { label: 'second' }], null]);
  // An item on a cue both scenes place, in by the end there and later here, shows from the cut too.
  cut(t, { ...t, x: 100 }, { r1: 10, tot: 40 }, { r1: 120 }, ['tot']);
  assert.match(flash, /came in on @r1, @tot/);
  assert.deepEqual(tallyIn('b').lines, [{ label: 'first' }, { label: 'second' }]);
  // One still to come there keeps its cue here.
  cut(t, { ...t, x: 100 }, { tot: 40 }, { r1: 120 }, ['tot']);
  assert.deepEqual(tallyIn('b').lines, [{ label: 'first', cue: 'r1' }, { label: 'second' }]);
});

// `timing`: fields timed each to its own scene's cues. Two that differ only there show the same, and this scene's
// timing is kept: but not where it would hide at the cut what showed there at the end (`late`).
test("an element whose part lands on this scene's later cue has it landed at the cut, as it ended; one that hadn't landed there keeps its cue", () => {
  const [was, now] = cut(tally('k1', { sumCue: 'res' }), tally('k2', { x: 100, sumCue: 'sum' }), { res: 40 }, { sum: 200 });
  assert.equal(now, was);
  assert.equal(tallyIn('b').sumCue, null);
  assert.match(flash, /what waited here on @sum shows from the cut/);
  // Not landed by the end there: this scene's cue is kept, and nothing is said of it.
  cut(tally('k1', { sumCue: 'res' }), tally('k2', { x: 100, sumCue: 'sum' }), { res: 400 }, { sum: 200 });
  assert.equal(tallyIn('b').sumCue, 'sum');
  assert.doesNotMatch(flash, /waited/);
  // On with the element there (no cue): landed, so one that waits here takes the start.
  cut(tally('k1'), tally('k2', { x: 100, sumCue: 'sum' }), {}, { sum: 200 });
  assert.equal(tallyIn('b').sumCue, null);
});

test("this scene's own timing is not the match's: a part timed there to that scene's cue is left as this scene has it", () => {
  // Here the sum is on with the element: the cue it waited on there is not copied over.
  const [was, now] = cut(tally('k1', { sumCue: 'res' }), tally('k2', { x: 100 }), { res: 40 }, { add: 30 });
  assert.equal(now, was);
  assert.equal('sumCue' in tallyIn('b'), false);
  assert.equal(flash, 'Starts as it ended in "T".');
});

// `shows` and `carry`: what it shows apart from what Continue sets, and its own way of finishing.
test('an element that finishes its own way keeps what is its own, says what it did, and continued again still finds the one it continued from', () => {
  // Two of its three lines had landed there: the third waits on a cue neither scene has reached by then.
  const lines = [{ label: 'first' }, { label: 'second' }, { label: 'third', cue: 'later' }];
  lib = EMPTY;
  open(lesson({ a: scene([tally('t1', { heading: 'Before', lines })], {}, ['later']), b: scene([tally('t2', { x: 100, heading: 'After', lines })], { later: 200 }) }));
  continueFromPrevious('t2');
  // Their headings differ, and they show the same all the same.
  assert.equal(flash, 'Starts as it ended in "T"; 2 of its lines had landed there.');
  assert.deepEqual([tallyIn('b').heading, tallyIn('b').carried, tallyIn('b').x], ['After', 2, 960]);
  assert.deepEqual(tallyIn('b').lines, lines);
  // Again: what the first run set is no part of what it shows, so the match is found, and nothing changes.
  const [once, steps] = [JSON.stringify(sc('b')), useStore.getState().past.length];
  flash = '';
  continueFromPrevious('t2');
  assert.equal(flash, 'Starts as it ended in "T".');
  assert.equal(JSON.stringify(sc('b')), once);
  assert.equal(useStore.getState().past.length, steps);
  // Undo takes the first run back in one step.
  useStore.getState().undo();
  assert.deepEqual([tallyIn('b').carried, tallyIn('b').x], [undefined, 100]);
  // One that shows something else is no match.
  open(lesson({ a: scene([tally('t1', { lines })], {}, ['later']), b: scene([tally('t2', { lines: [{ label: 'other' }] })], {}) }));
  continueFromPrevious('t2');
  assert.match(flash, /^Nothing on screen at the end of "T" shows the same/);
});

/* --------------------------------------------------------------------------------- layouts and components */

// A layout continued: its own clock carries on from where it was there, so what came on with it or on its auto beats is
// on at the cut, part way in where it was part way in, and what was still to come comes as long after the cut.
test("a layout's parts are on at the cut as they were, not coming on again, and its beats still to come play then (ui120, rv121 r3)", () => {
  const pill = (id: string, x: number, cue: string | null) => ({ id, type: 'pill', x, y: 540, w: 300, h: 80, ...base, text: id.toUpperCase(), tone: 'good', enter: { cue, preset: 'fade' } });
  const doc = { version: 1, id: 'ly-zz-beats', kind: 'layout', name: 'zz Beats', size: { w: 1920, h: 1080 }, cues: ['c1', 'c2', 'c3'], params: [], elements: [pill('p0', 300, null), pill('p1', 700, 'c1'), pill('p2', 1100, 'c2'), pill('p3', 1500, 'c3')] };
  const library = { components: {}, layouts: { [doc.id]: doc }, templates: {} } as unknown as Library;
  const inst = (id: string, extra: Record<string, unknown>) => ({ id, type: 'instance', ref: doc.id, x: 960, y: 540, w: 1920, h: 1080, ...base, args: {}, ...extra }) as DocElement;
  // Coming on at 270 there: p0 with it, its auto beats at 282 and 294 part way in at the end, 306 still to come.
  const [was, now] = cut(inst('S1', { enter: { cue: 'in', preset: 'fade', dur: 10 } }), inst('S2', {}), { in: 270 }, { add: 30 }, [], library);
  assert.equal(now, was);
  assert.deepEqual((sc('b').elements[0] as { clockFrom?: unknown }).clockFrom, { cue: null, delay: -29 });
  // Nothing set by hand changed: the flash says nothing of the clock.
  assert.doesNotMatch(flash, /clock/);
  // Continued again into a third scene, from a copy of the continued one: its clock carries on from there in turn, and
  // the flash says so in frames before this scene, not as a clock "at the start - 29 f" (ui126).
  open(lesson({ a: sc('a'), b: sc('b'), c: scene([{ ...structuredClone(sc('b').elements[0]), id: 'S3' }], { add: 30 }) }));
  useStore.setState({ sceneId: 'c' } as never);
  continueFromPrevious('S3');
  assert.deepEqual((sc('c').elements[0] as { clockFrom?: unknown }).clockFrom, { cue: null, delay: -328 });
  assert.match(flash, /; its layout's clock carries on from the scene before: it started 328 f before this scene, not 29 f before\.$/);
  assert.equal(draw(sc('c'), 0), draw(sc('b'), END - 1));
  const shows = (frame: number, word: string) => draw(sc('b'), frame).includes(`>${word}<`);
  assert.deepEqual([shows(0, 'P3'), shows(30, 'P3')], [false, true]);
  // One mapped here to a cue of this scene's keeps that cue's frame: p3 waits for @later.
  cut(inst('S1', { enter: { cue: 'in', preset: 'fade', dur: 10 } }), inst('S2', { cueMap: { c3: 'later' } }), { in: 270 }, { later: 200 }, [], library);
  assert.deepEqual((sc('b').elements[0] as { cueMap?: unknown }).cueMap, { c3: 'later' });
  assert.deepEqual([shows(30, 'P3'), shows(230, 'P3')], [false, true]);
});

// A component with no cues and nothing timed (a chip) draws the same on any clock: continued, it gets none, so its
// inspector shows no clock line. One whose part pops in at its start (a stamp) keeps the clock, or it pops in again.
test("a continued chip gets no clock, as it draws the same without one; a stamp keeps its clock, which stops it popping in again at the cut (ui126)", () => {
  const pill = (extra: Record<string, unknown> = {}) => ({ id: 'p', type: 'pill', x: 220, y: 50, w: 440, h: 100, ...base, text: 'Start here', tone: 'accent', variant: 'chip', size: 40, slot: 'text', ...extra });
  const chip = { version: 1, id: 'cp-zz-chip', kind: 'component', name: 'zz Chip', size: { w: 440, h: 100 }, cues: [], params: [{ name: 'text', kind: 'text', default: 'Start here' }], elements: [pill()] };
  const stamp = { ...chip, id: 'cp-zz-stamp', name: 'zz Stamp', elements: [pill({ enter: { cue: null, preset: 'pop' } })] };
  const library = { components: { [chip.id]: chip, [stamp.id]: stamp }, layouts: {}, templates: {} } as unknown as Library;
  const inst = (id: string, ref: string, extra: Record<string, unknown> = {}) => ({ id, type: 'instance', ref, x: 960, y: 900, w: 440, h: 100, ...base, args: { text: 'Stop here' }, ...extra }) as DocElement;
  const clockOf = () => (sc('b').elements[0] as { clockFrom?: unknown }).clockFrom;
  // Each on at 250 there, the pop over by the end.
  let [was, now] = cut(inst('C1', chip.id, { enter: { cue: 'in', preset: 'pop' } }), inst('C2', chip.id), { in: 250 }, { add: 30 }, [], library);
  assert.equal(now, was);
  assert.equal(clockOf(), undefined);
  assert.doesNotMatch(flash, /clock/);
  // The proof: given the clock it would have had, the chip draws the same at every frame.
  const carried = { ...sc('b'), elements: [{ ...sc('b').elements[0], clockFrom: { cue: null, delay: -49 } } as DocElement] };
  for (const f of [0, 5, 150, END - 1]) assert.equal(draw(carried, f), draw(sc('b'), f), `frame ${f}`);
  // The stamp keeps its clock: without it, its pill pops in again at the cut.
  [was, now] = cut(inst('S1', stamp.id, { enter: { cue: 'in', preset: 'pop' } }), inst('S2', stamp.id), { in: 250 }, { add: 30 }, [], library);
  assert.equal(now, was);
  assert.deepEqual(clockOf(), { cue: null, delay: -49 });
  const fresh = { ...sc('b'), elements: [{ ...sc('b').elements[0], clockFrom: undefined } as DocElement] };
  assert.notEqual(draw(fresh, 0), now);
});

// A layout's cue that took a part off or moved it there by the end, mapped here to a later cue: on the clock that carries
// on it has played by the cut, so the part is gone or moved as it was there (rv121 r4).
test("a layout's part taken off or moved there is off or moved at the cut, not back where it started (rv121 r4)", () => {
  const text = (id: string, y: number, extra: Record<string, unknown> = {}) => ({ id, type: 'text', x: 400, y, w: 400, h: 100, ...base, text: id.toUpperCase(), size: 40, ...extra });
  const doc = { version: 1, id: 'ly-zz-x', kind: 'layout', name: 'zz X', size: { w: 1920, h: 1080 }, cues: ['c1', 'c2', 'c3'], params: [], elements: [text('p1', 200, { enter: { cue: 'c1', preset: 'fade' } }), text('p2', 400, { exit: { cue: 'c2', preset: 'fade' } }), text('p3', 600, { steps: [{ id: 's', cue: 'c3', set: { x: 1200 } }] })] };
  const library = { components: {}, layouts: { [doc.id]: doc }, templates: {} } as unknown as Library;
  const inst = (id: string, cueMap: Record<string, string>) => ({ id, type: 'instance', ref: doc.id, x: 960, y: 540, w: 1920, h: 1080, ...base, args: {}, cueMap }) as DocElement;
  const [was, now] = cut(inst('S1', { c1: 'red', c2: 'gold', c3: 'blue' }), inst('S2', { c1: 'one', c2: 'two', c3: 'three' }), { red: 13, gold: 40, blue: 60 }, { one: 100, two: 150, three: 200 }, [], library);
  assert.equal(now, was);
  assert.deepEqual([was.includes('>P2<'), /left:1000px/.test(now)], [false, true]);
  assert.deepEqual((sc('b').elements[0] as { cueMap?: unknown }).cueMap, { c1: null, c2: null, c3: null });
});

// A layout's clock carries on from before the cut (clockFrom), so a part of a plugin's in it with no entrance starts
// before frame 0 here: what had landed by the end is landed at the cut, and what was still to come lands as long after.
test("a plugin's element in a layout continued has landed at the cut what had landed at the end, and the rest still to land (rv124)", () => {
  const part = tally('tl', { lines: [{ label: 'first', cue: 'c1' }, { label: 'second', cue: 'c2' }, { label: 'third', cue: 'c3' }] });
  const doc = { version: 1, id: 'ly-zz-tally', kind: 'layout', name: 'zz Tally', size: { w: 1920, h: 1080 }, cues: ['c1', 'c2', 'c3'], params: [], elements: [part] };
  const library = { components: {}, layouts: { [doc.id]: doc }, templates: {} } as unknown as Library;
  const inst = (id: string, extra: Record<string, unknown>) => ({ id, type: 'instance', ref: doc.id, x: 960, y: 540, w: 1920, h: 1080, ...base, args: {}, ...extra }) as DocElement;
  // On at 270 there, its auto beats at 282, 294 and 306: two lines have landed by the end, the third is still to come.
  const [was, now] = cut(inst('S1', { enter: { cue: 'in', preset: 'fade', dur: 10 } }), inst('S2', {}), { in: 270 }, { add: 30 }, [], library);
  assert.deepEqual((sc('b').elements[0] as { clockFrom?: unknown }).clockFrom, { cue: null, delay: -29 });
  assert.equal(now, was);
  // A line not landed yet is drawn clear; one that has, in full.
  const waiting = (html: string) => ['first', 'second', 'third'].filter((w) => html.includes(`<span style="opacity:0">${w}</span>`));
  assert.ok(['first', 'second', 'third'].every((w) => now.includes(w)));
  assert.deepEqual([waiting(now), waiting(draw(sc('b'), 30))], [['third'], []]);
});
