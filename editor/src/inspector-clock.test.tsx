// A copy keeping its original's clock (clockFrom): its inspector says where that clock starts as the render plays it,
// and Start at its entrance drops it. The inspector run with stand-in hooks against the real store.
// Run: node scripts/test.mjs editor/src/inspector-clock
import './test-browser';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type React from 'react';
import type { DocElement, InstanceEl, LessonDoc, LibraryDoc } from '../../src/doc/types';
import { Inspector } from './panels/Inspector';
import { useStore } from './store';
import { elementsIn, runComponent } from './test-hooks';

const base = { rotation: 0, scale: 1, opacity: 1 };
// Two beats of its own and a pill.
const BEATS: LibraryDoc = {
  version: 1, id: 'ly-zz-beats', kind: 'layout', name: 'zz Beats', size: { w: 1920, h: 1080 }, cues: ['b1', 'b2'], params: [],
  elements: [{ id: 'p', type: 'pill', x: 960, y: 540, w: 300, h: 80, ...base, text: 'A', enter: { cue: 'b1', preset: 'fade' } } as DocElement],
};
// Beats inside another layout, coming on at that layout's second beat.
const OUTER: LibraryDoc = {
  version: 1, id: 'ly-zz-outer', kind: 'layout', name: 'zz Outer', size: { w: 1920, h: 1080 }, cues: ['a', 'b'], params: [],
  elements: [] as DocElement[],
};
const inst = (id: string, ref: string, extra: Partial<InstanceEl>) => ({ id, type: 'instance', ref, x: 960, y: 540, w: 1920, h: 1080, ...base, args: {}, ...extra }) as InstanceEl;
const open = (el: InstanceEl, selection: string, outer: DocElement[] = []) => {
  const lesson = {
    version: 2, id: 'L', title: 'L', script: 'x.md', fps: 30, width: 1920, height: 1080, wpm: 150, order: ['s1'],
    scenes: { s1: { title: 'S1', background: { kind: 'color' }, camera: [], cues: {}, elements: [el], timing: { source: 'clock', frames: { in: 100, late: 200 }, end: 300, words: 0 } } },
    video: { defaultTransition: { kind: 'cut' }, transitions: {}, exclude: [], outro: false, inserts: [], endsFade: 0 },
  } as unknown as LessonDoc;
  const layouts = { [BEATS.id]: BEATS, [OUTER.id]: { ...OUTER, elements: outer } };
  useStore.setState({ doc: { lesson, script: null, library: { components: {}, layouts, templates: {} } }, lessonId: 'L', sceneId: 's1', mode: 'stage', frame: 0, parked: null, baseEdit: false, selection: [selection], past: [], future: [], home: false } as never);
};
const run = (el: React.ReactElement<Record<string, unknown>>) => elementsIn(runComponent(el.type as React.FC<object>, el.props).out);
const named = (els: React.ReactElement<Record<string, unknown>>[], name: string) => els.find((e) => (e.type as { name?: string }).name === name)!;
const instanceContent = () => run(named(run(named(run(named(elementsIn(runComponent(Inspector, {}).out), 'ElementInspector')), 'Content')), 'InstanceContent'));
/** The kept clock's hint, its words and its button. */
const hint = () => {
  const box = instanceContent().find((e) => e.type === 'div' && e.props.className === 'hint' && elementsIn(e.props.children as React.ReactNode).some((b) => b.props.children === 'Start at its entrance' || b.props.children === 'Start from this scene'));
  if (!box) return undefined;
  const words = ([] as unknown[]).concat(box.props.children).filter((c): c is string => typeof c === 'string').join('');
  return { words, button: elementsIn(box.props.children as React.ReactNode).find((b) => b.type === 'button')! };
};
/** What a doc cue's select calls a mapping to null. */
const nullOption = () => instanceContent().find((e) => e.type === 'option' && e.props.value === '__start')!.props.children;
const scene = () => useStore.getState().doc.lesson!.scenes.s1.elements;

test("a copy made at a later cue says its layout's clock starts on the original's cue, so far before it comes on", () => {
  open(inst('I', BEATS.id, { enter: { cue: 'late', preset: 'fade' }, clockFrom: { cue: 'in' } }), 'I');
  assert.match(hint()!.words, /clock starts at @in, 100 f before it comes on/);
});

test('Start at its entrance drops the kept clock, and the hint goes with it', () => {
  open(inst('I', BEATS.id, { enter: { cue: 'late', preset: 'fade' }, clockFrom: { cue: 'in' } }), 'I');
  (hint()!.button.props.onClick as () => void)();
  assert.equal((scene()[0] as InstanceEl).clockFrom, undefined);
  assert.equal(hint(), undefined);
});

test("a clock kept on a cue the scene doesn't have, or one after the entrance, plays from the entrance, and says so", () => {
  for (const cue of ['gone', 'late']) {
    open(inst('I', BEATS.id, { enter: { cue: 'in', preset: 'fade' }, clockFrom: { cue } }), 'I');
    assert.match(hint()!.words, /isn't before it comes on now, so the layout plays from its own entrance/, cue);
  }
});

test("nested, a clock kept on a cue neither the layout around it nor the scene has plays from the copy's entrance, as the render plays it", () => {
  const inner = inst('B', BEATS.id, { enter: { cue: 'b', preset: 'fade' }, clockFrom: { cue: 'gone' } });
  open(inst('O', OUTER.id, { enter: { cue: 'in', preset: 'fade' } }), 'O/B', [inner]);
  assert.match(hint()!.words, /isn't before it comes on now/);
  // One on the layout's own first beat, before the copy comes on at its second, counts from there.
  open(inst('O', OUTER.id, { enter: { cue: 'in', preset: 'fade' } }), 'O/B', [{ ...inner, clockFrom: { cue: 'a' } }]);
  assert.match(hint()!.words, /clock starts at @a, 12 f before it comes on/);
});

test("a clock kept from before the scene's start (a continued one's) carries on from the scene before, and a cue mapped to null had played by the cut", () => {
  open(inst('I', BEATS.id, { clockFrom: { cue: null, delay: -749 } }), 'I');
  assert.equal(hint()!.words, "Its layout's clock carries on from the scene before (it started 749 f before this scene): what it did there has played. ");
  assert.equal(hint()!.button.props.children, 'Start from this scene');
  assert.equal(nullOption(), 'had played by the cut');
  // A copy's clock kept before its entrance: null lands at that start. With no clock kept: with the entrance.
  open(inst('I', BEATS.id, { enter: { cue: 'late', preset: 'fade' }, clockFrom: { cue: 'in' } }), 'I');
  assert.deepEqual([hint()!.button.props.children, nullOption()], ['Start at its entrance', "with its clock's start"]);
  open(inst('I', BEATS.id, { enter: { cue: 'late', preset: 'fade' } }), 'I');
  assert.equal(nullOption(), 'with the entrance');
});
