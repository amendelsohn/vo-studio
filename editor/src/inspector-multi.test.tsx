// With several selected, the inspector has Duplicate, as Ctrl+D: one copy of each, laid out and stacked as the
// originals are, in one undo step. Run: node scripts/test.mjs editor/src/inspector-multi
import './test-browser';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { DocElement, ImageEl, LessonDoc } from '../../src/doc/types';
import { duplicateSelection } from './actions';
import { Inspector } from './panels/Inspector';
import { useStore } from './store';

const base = { rotation: 0, scale: 1, opacity: 1 };
const picture = (id: string, x: number, y: number, file: string): ImageEl => ({ id, type: 'image', x, y, w: 200, h: 279, ...base, src: `images/${file}.png` }) as ImageEl;
const elements: DocElement[] = [picture('a', 400, 400, 'x'), picture('b', 500, 450, 'y'), picture('c', 900, 400, 'q')];
const lesson = {
  version: 2, id: 'T1', title: 'T1', script: 'x.md', fps: 30, width: 1920, height: 1080, wpm: 150, order: ['s1'],
  scenes: { s1: { title: 'S1', background: { kind: 'color' }, camera: [], cues: {}, elements, timing: { source: 'clock', frames: {}, end: 300, words: 0 } } },
  video: { defaultTransition: { kind: 'cut' }, transitions: {}, exclude: [], outro: false, inserts: [], endsFade: 0 },
} as unknown as LessonDoc;

test('several selected: Duplicate copies them as they stand to each other and stack, in one undo step', () => {
  useStore.setState({ doc: { lesson, script: null, library: { components: {}, layouts: {}, templates: {} } }, lessonId: 'T1', sceneId: 's1', mode: 'stage', frame: 0, parked: null, baseEdit: false, selection: ['b', 'a'], past: [], future: [], home: false } as never);
  // A server render reads the store's first state (zustand's getInitialState).
  Object.assign(useStore.getInitialState(), useStore.getState());
  assert.match(renderToStaticMarkup(<Inspector />), /<button class="small" title="Ctrl\+D[^"]*">Duplicate<\/button>/);
  duplicateSelection();
  const els = () => useStore.getState().doc.lesson!.scenes.s1.elements as ImageEl[];
  const file = (e: ImageEl) => e.src.replace(/^images\/|\.png$/g, '');
  // On top of the rest, in the originals' order, each the same step away from its original.
  assert.deepEqual(els().map(file), ['x', 'y', 'q', 'x', 'y']);
  const [a, b, , a2, b2] = els();
  assert.deepEqual([a2.x - a.x, a2.y - a.y], [b2.x - b.x, b2.y - b.y]);
  assert.notDeepEqual([a2.x, a2.y], [a.x, a.y]);
  assert.deepEqual(useStore.getState().selection, [a2.id, b2.id]);
  useStore.getState().undo();
  assert.deepEqual(els().map((e) => e.id), ['a', 'b', 'c']);
});
