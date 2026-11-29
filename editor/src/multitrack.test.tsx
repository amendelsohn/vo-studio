// Stage's multi-track timeline, drawn with stand-in hooks against the real store: its lanes (no take, the words, the
// cues, the camera only with shots, an element's lane), and what a click on each does.
// Run: node scripts/test.mjs editor/src/multitrack
import './test-browser';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import React from 'react';
import type { DocElement } from '../../src/doc/types';
import { parseScript } from '../shared/script-md';
import { newLesson, syncLesson } from '../shared/sync';
import { MultiTrack } from './panels/MultiTrack';
import { canvasTarget, useStore } from './store';
import { elementsIn, runComponent } from './test-hooks';

const SCRIPT = parseScript(
  ['# L', '', '## S1 · Opening %%scene:one%%', '', 'Let us start with %%cue:open%%opening, the most basic mode, and %%cue:stamp%%the only input is the title itself.', ''].join('\n'),
);
const lesson = newLesson({ id: 'L', title: 'L', script: 'x.md' });
syncLesson(lesson, SCRIPT, () => undefined);
const banner = { id: 'c1', type: 'text', text: 'Hi', name: 'Banner', x: 0, y: 0, w: 10, h: 10, rotation: 0, scale: 1, opacity: 1, enter: { cue: 'open', preset: 'fade' }, pulses: [{ cue: 'stamp', kind: 'pop' }] } as DocElement;
lesson.scenes.one.elements = [banner];
useStore.setState({
  doc: { lesson, script: SCRIPT, library: { components: {}, layouts: {}, templates: {} } },
  lessonId: 'L',
  sceneId: 'one',
  mode: 'stage',
  frame: 0,
  parked: null,
  baseEdit: false,
  selection: [],
  past: [],
  future: [],
} as never);

type El = React.ReactElement<Record<string, unknown>>;
// The timeline with its own lanes' components run too (the words lane, the bars' names), as React would.
const expand = (els: El[]): El[] =>
  els.flatMap((e) => (typeof e.type === 'function' ? [e, ...expand(elementsIn(runComponent(e.type as React.FC<object>, e.props).out) as El[])] : [e]));
const draw = () => expand(elementsIn(runComponent(MultiTrack, { t: canvasTarget(useStore.getState())! }).out) as El[]);
const byClass = (els: El[], c: string) => els.filter((e) => typeof e.props.className === 'string' && (e.props.className as string).split(' ').includes(c));
const text = (n: unknown): string =>
  Array.isArray(n) ? n.map(text).join('') : typeof n === 'string' ? n : React.isValidElement(n) ? text((n.props as { children?: unknown }).children) : '';
const click = (e: El, ev: Record<string, unknown> = {}) => (e.props.onClick as (x: unknown) => unknown)({ altKey: false, stopPropagation() {}, ...ev });

test('the lanes: a thin VO lane that says there is no take, the words, the cues, no camera without shots, a lane per element', () => {
  const els = draw();
  const lanes = byClass(els, 'mt-lane').map((e) => e.props.className);
  assert.deepEqual(lanes, ['mt-lane k-ruler', 'mt-lane k-vo', 'mt-lane k-words', 'mt-lane k-cues', 'mt-lane el']);
  assert.match(text(byClass(els, 'mt-lane').find((e) => e.props.className === 'mt-lane k-vo')!.props.children), /No take yet/);
  const timing = useStore.getState().doc.lesson!.scenes.one.timing;
  // Every word is printed or a tick, but for a tick that would sit under a printed word.
  const words = [...byClass(els, 'mt-word'), ...byClass(els, 'mt-wtick')];
  assert.ok(words.length > 0 && words.length <= timing.words);
  assert.ok(byClass(els, 'mt-word').length > 0);
  assert.deepEqual(
    els.filter((e) => typeof e.props['data-cue'] === 'string').map((e) => e.props['data-cue']),
    ['open', 'stamp'],
  );
  assert.equal(text(byClass(els, 'mt-lab').find((e) => (e.props.className as string).includes('el'))!.props.children), 'Banner');
  assert.equal(byClass(els, 'mt-bar').length, 1);
  // The bar carries its lane's name, quiet (not lit) while it isn't selected.
  assert.deepEqual(byClass(els, 'mt-bar-name').map((e) => [text(e.props.children), e.props.className]), [['Banner', 'mt-bar-name']]);
  assert.equal(text(byClass(els, 'mt-bar')[0].props.children), '');
  assert.equal(byClass(els, 'mt-pulse').length, 1);
});

test('a click on a cue parks on it; on a word jumps the playhead there; on a bar or a name selects the element', () => {
  const els = draw();
  click(els.find((e) => e.props['data-cue'] === 'stamp')!);
  assert.equal(useStore.getState().parked, 'stamp');
  const timing = useStore.getState().doc.lesson!.scenes.one.timing;
  const word = byClass(draw(), 'mt-word').at(-1)!;
  click(word);
  assert.equal(useStore.getState().frame, timing.wordFrames!.at(-1));
  assert.equal(useStore.getState().parked, null);
  click(byClass(draw(), 'mt-bar')[0]);
  assert.deepEqual(useStore.getState().selection, ['c1']);
  useStore.getState().select([]);
  click(byClass(draw(), 'mt-lab').find((e) => (e.props.className as string).includes('el'))!);
  assert.deepEqual(useStore.getState().selection, ['c1']);
  // The selected element's lane and name are lit.
  assert.ok(byClass(draw(), 'mt-lane').some((e) => e.props.className === 'mt-lane el sel'));
  // A pulse selects it and parks where it plays.
  useStore.getState().select([]);
  click(byClass(draw(), 'mt-pulse')[0]);
  assert.deepEqual(useStore.getState().selection, ['c1']);
  assert.equal(useStore.getState().parked, 'stamp');
  useStore.setState({ parked: null, frame: 0, selection: [] });
});

test('the parked cue is lit; the camera gets a lane with shots, and its name clears the selection', () => {
  useStore.getState().park('open');
  assert.ok(draw().some((e) => e.props['data-cue'] === 'open' && (e.props.className as string).includes('active')));
  const was = useStore.getState().doc;
  const l = structuredClone(was.lesson!);
  l.scenes.one.camera = [{ id: 'k1', cue: 'stamp', x: 960, y: 540, zoom: 1.2 }];
  useStore.setState({ doc: { ...was, lesson: l }, selection: ['c1'] } as never);
  try {
    const els = draw();
    assert.ok(byClass(els, 'k-camera').length > 0);
    const shot = byClass(els, 'mt-shot')[0];
    assert.match(text(shot.props.children), /zoom 1\.2×/);
    click(shot);
    assert.deepEqual(useStore.getState().selection, []);
    assert.equal(useStore.getState().parked, 'stamp');
  } finally {
    useStore.setState({ doc: was, parked: null, frame: 0, selection: [] } as never);
  }
});

test("the selected bar's name is lit, clear of its pulse; two cues on one word share a pill whose hover lists each", () => {
  useStore.setState({ selection: ['c1'] });
  const named = byClass(draw(), 'mt-bar-name');
  assert.equal(named.length, 1);
  assert.equal(text(named[0].props.children), 'Banner');
  assert.equal(named[0].props.className, 'mt-bar-name on');
  useStore.setState({ selection: [] });

  const was = useStore.getState().doc;
  const script = parseScript(
    ['# L', '', '## S1 · Opening %%scene:one%%', '', 'Let us start with %%cue:open%%%%cue:also%%opening, the most basic mode, and %%cue:stamp%%the only input is the title itself.', ''].join('\n'),
  );
  const l = structuredClone(was.lesson!);
  syncLesson(l, script, () => undefined);
  useStore.setState({ doc: { ...was, lesson: l, script } } as never);
  try {
    assert.equal(l.scenes.one.timing.frames.open, l.scenes.one.timing.frames.also);
    const els = draw();
    const shared = byClass(els, 'mt-cue').filter((e) => (e.props.className as string).includes('shared'));
    assert.equal(shared.length, 1);
    assert.equal(shared[0].props['data-cue'], 'open');
    assert.match(String(shared[0].props.title), /@open, @also/);
    assert.match(text(byClass(elementsIn(shared[0].props.children as React.ReactNode) as El[], 'pill')[0].props.children), /^@open \+1$/);
    // Its hover lists each, each its own cue to drag, click or rename.
    const pop = byClass(elementsIn(shared[0].props.children as React.ReactNode) as El[], 'mt-cue-pop')[0];
    const each = elementsIn(pop.props.children as React.ReactNode).filter((e) => typeof e.props['data-cue'] === 'string') as El[];
    assert.deepEqual(each.map((e) => e.props['data-cue']), ['open', 'also']);
    // The pill parks on the first; one in the list on itself.
    click(shared[0]);
    assert.equal(useStore.getState().parked, 'open');
    click(each[1]);
    assert.equal(useStore.getState().parked, 'also');
  } finally {
    useStore.setState({ doc: was, parked: null, frame: 0, selection: [] } as never);
  }
});
