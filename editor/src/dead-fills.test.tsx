// A use's fill or cue mapping under a name its doc no longer has (a slot or cue renamed or deleted while its video
// wasn't open, then "Keep mine" in another tab): it does nothing, and the instance's inspector says so, with a remove.
// Run: node scripts/test.mjs editor/src/dead-fills
import './test-browser';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { DocElement, InstanceEl, LessonDoc, LibraryDoc, SceneDoc, TextEl } from '../../src/doc/types';
import { dropDeadKey } from './actions';
import { Inspector } from './panels/Inspector';
import { useStore } from './store';

const base = { rotation: 0, scale: 1, opacity: 1 };
const line = (id: string, slot: string): TextEl => ({ id, type: 'text', x: 150, y: 200, w: 200, h: 80, ...base, text: 'Words', size: 48, slot });
const PAIR: LibraryDoc = {
  version: 1, id: 'cp-zz-pair', kind: 'component', name: 'zz Pair', size: { w: 600, h: 400 }, cues: ['c1'],
  params: [{ name: 'line1', kind: 'text' }, { name: 'line2', kind: 'text' }],
  elements: [line('k1', 'line1'), line('k2', 'line2')],
};
// A layout placing the pair, for a use of it inside another's.
const WRAP: LibraryDoc = {
  version: 1, id: 'ly-zz-wrap', kind: 'layout', name: 'zz Wrap', size: { w: 1920, h: 1080 }, cues: [], params: [],
  elements: [{ id: 'pp', type: 'instance', ref: PAIR.id, x: 960, y: 540, w: 600, h: 400, ...base, args: {} } as InstanceEl],
};
const inst = (id: string, ref: string, extra: Partial<InstanceEl>): InstanceEl => ({ id, type: 'instance', ref, x: 960, y: 540, w: 600, h: 400, ...base, args: {}, ...extra }) as InstanceEl;
const scene = (elements: DocElement[]): SceneDoc =>
  ({ title: 'S1', background: { kind: 'color' }, camera: [], cues: { pair: {} }, elements, timing: { source: 'clock', frames: { pair: 30 }, end: 300, words: 0 } }) as unknown as SceneDoc;
const lesson = (elements: DocElement[]): LessonDoc =>
  ({ version: 2, id: 'T1', title: 'T1', script: 'x.md', fps: 30, width: 1920, height: 1080, wpm: 150, scenes: { s1: scene(elements) }, order: ['s1'], video: { defaultTransition: { kind: 'cut' }, transitions: {}, exclude: [], outro: false, inserts: [], endsFade: 0 } }) as unknown as LessonDoc;

/** The video T1 open on its scene, holding `elements`. */
const open = (elements: DocElement[]) => {
  const state = {
    doc: { lesson: lesson(elements), script: null, library: { components: { [PAIR.id]: PAIR }, layouts: { [WRAP.id]: WRAP }, templates: {} } },
    lessonId: 'T1', sceneId: 's1', mode: 'stage', frame: 0, parked: null, baseEdit: false, past: [], future: [], home: false,
  };
  useStore.setState(state as never);
};
/** The inspector with `selected` picked, as a server render draws it. */
const show = (selected: string) => {
  useStore.setState({ selection: [selected] } as never);
  // A server render reads the store's first state (zustand's getInitialState).
  Object.assign(useStore.getInitialState(), useStore.getState());
  return renderToStaticMarkup(<Inspector />);
};
const top = () => useStore.getState().doc.lesson!.scenes.s1.elements[0] as InstanceEl;

describe('a fill or mapping under a name the doc no longer has', () => {
  test('the inspector names each, and remove takes it off, leaving the live ones', () => {
    open([inst('i', PAIR.id, { args: { line1: 'A', ward: 'W' }, cueMap: { c1: 'pair', gone: 'pair' } })]);
    const html = show('i');
    assert.match(html, /fills “ward”, which zz Pair doesn&#x27;t have/);
    assert.match(html, /maps @gone, which zz Pair doesn&#x27;t have/);
    assert.doesNotMatch(html, /fills “line1”|maps @c1,/);
    dropDeadKey('i', 'args', 'ward');
    dropDeadKey('i', 'cueMap', 'gone');
    assert.deepEqual(top().args, { line1: 'A' });
    assert.deepEqual(top().cueMap, { c1: 'pair' });
    assert.doesNotMatch(show('i'), /doesn&#x27;t have/);
    // Each a step of its own.
    useStore.getState().undo();
    assert.deepEqual(top().cueMap, { c1: 'pair', gone: 'pair' });
  });

  test("one a scene's override gives the layout's own use of the doc, inside the layout's instance", () => {
    open([inst('w', WRAP.id, { w: 1920, h: 1080, overrides: { pp: { args: { line2: 'B', ward: 'W' } } as Partial<DocElement> } })]);
    assert.match(show('w/pp'), /fills “ward”, which zz Pair doesn&#x27;t have/);
    dropDeadKey('w/pp', 'args', 'ward');
    assert.deepEqual(top().overrides?.pp, { args: { line2: 'B' } });
  });
});
