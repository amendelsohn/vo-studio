// The warning under a text's or a pill's words for a reveal mark on a cue nothing places: inside an instance, its
// words wait on its doc's cues and on the scene's (instanceCue's `mark`), so only one on a name neither has stays
// hidden. The inspector run with stand-in hooks against the real store.
// Run: node scripts/test.mjs editor/src/inspector-marks
import './test-browser';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type React from 'react';
import type { DocElement, InstanceEl, LessonDoc, LibraryDoc } from '../../src/doc/types';
import { Inspector } from './panels/Inspector';
import { useStore } from './store';
import { elementsIn, runComponent } from './test-hooks';

const base = { rotation: 0, scale: 1, opacity: 1 };
// A stamp with a beat of its own, and a pill whose words wait on it, on the scene's @take, and on a name nothing has.
const STAMP: LibraryDoc = {
  version: 1, id: 'cp-zz-stamp', kind: 'component', name: 'zz Stamp', size: { w: 400, h: 120 }, cues: ['pop'], params: [],
  elements: [{ id: 'p', type: 'pill', x: 200, y: 60, w: 300, h: 80, ...base, text: 'Go {@pop}now {@take}again {@gone}never', tone: 'good' } as DocElement],
};
const open = (selection: string, elements: DocElement[]) => {
  const lesson = {
    version: 2, id: 'L', title: 'L', script: 'x.md', fps: 30, width: 1920, height: 1080, wpm: 150, order: ['s1'],
    scenes: { s1: { title: 'S1', background: { kind: 'color' }, camera: [], cues: {}, elements, timing: { source: 'clock', frames: { take: 100 }, end: 300, words: 0 } } },
    video: { defaultTransition: { kind: 'cut' }, transitions: {}, exclude: [], outro: false, inserts: [], endsFade: 0 },
  } as unknown as LessonDoc;
  useStore.setState({ doc: { lesson, script: null, library: { components: { [STAMP.id]: STAMP }, layouts: {}, templates: {} } }, lessonId: 'L', sceneId: 's1', mode: 'stage', frame: 0, parked: null, baseEdit: false, selection: [selection], past: [], future: [], home: false } as never);
};
const run = (el: React.ReactElement<Record<string, unknown>>) => elementsIn(runComponent(el.type as React.FC<object>, el.props).out);
const named = (els: React.ReactElement<Record<string, unknown>>[], name: string) => els.find((e) => (e.type as { name?: string }).name === name)!;
/** The warnings under the selected pill's words, joined (empty with none). */
const warning = () => {
  const content = named(run(named(elementsIn(runComponent(Inspector, {}).out), 'ElementInspector')), 'Content');
  const boxes = run(named(run(content), 'TextWarnings')).filter((e) => e.type === 'div' && e.props.className === 'hint warn');
  return boxes.map((b) => ([] as unknown[]).concat(b.props.children).join('')).join(' | ');
};
const inst = { id: 'S', type: 'instance', ref: STAMP.id, x: 960, y: 540, w: 400, h: 120, ...base, args: {} } as InstanceEl;

test("inside an instance, a mark on the scene's cue or the doc's own isn't lost; one on a name neither has is", () => {
  open('S/p', [inst]);
  assert.equal(warning(), "{@gone} isn't a cue of zz Stamp or on a word of the VO, so what follows stays hidden.");
});

test("inside an instance, a mark on the doc's cue mapped to one the scene doesn't place is lost, and says so", () => {
  open('S/p', [{ ...inst, cueMap: { pop: 'shelf' } } as InstanceEl]);
  assert.equal(warning(), "{@gone} isn't a cue of zz Stamp or on a word of the VO, so what follows stays hidden. | {@pop} is mapped to a cue that isn't on a word of the VO, so what follows stays hidden.");
  open('S/p', [{ ...inst, cueMap: { pop: 'take' } } as InstanceEl]);
  assert.equal(warning(), "{@gone} isn't a cue of zz Stamp or on a word of the VO, so what follows stays hidden.");
});

test('in the scene, a mark on a cue the VO has no word for is lost, as it was', () => {
  open('t', [{ id: 't', type: 'pill', x: 960, y: 540, w: 300, h: 80, ...base, text: 'Go {@take}again {@pop}now', tone: 'good' } as DocElement]);
  assert.equal(warning(), "{@pop} isn't a cue on a word of the VO, so what follows stays hidden.");
});
