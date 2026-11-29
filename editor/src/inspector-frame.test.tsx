// The inspector with nothing selected (the scene's settings) shows nothing that moves with the playhead, so playback,
// which moves it every frame, doesn't re-render it. Its camera list offers a full-stage shot at a cue with none, and at one
// with a shot that isn't the full stage, sets that one back. Each component run with stand-in hooks against the real store: a
// store read whose value changes is a re-render. Run: node scripts/test.mjs editor/src/inspector-frame
import './test-browser';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import React from 'react';
import type { CameraShot, LessonDoc } from '../../src/doc/types';
import { Inspector } from './panels/Inspector';
import { CueTab } from './panels/CueTab';
import { canvasTarget, useStore } from './store';
import { elementsIn, runComponent } from './test-hooks';

const lesson = {
  version: 2, id: 'L', title: 'L', script: 'x.md', fps: 30, width: 1920, height: 1080, wpm: 150, order: ['s1'],
  scenes: { s1: { title: 'S1', background: { kind: 'color' }, camera: [], cues: { a: {} }, elements: [], timing: { source: 'clock', frames: { a: 100 }, end: 300, words: 0 } } },
  video: { defaultTransition: { kind: 'cut' }, transitions: {}, exclude: [], outro: false, inserts: [], endsFade: 0 },
} as unknown as LessonDoc;
useStore.setState({ doc: { lesson, script: null, library: { components: {}, layouts: {}, templates: {} } }, lessonId: 'L', sceneId: 's1', mode: 'stage', frame: 10, parked: null, baseEdit: false, selection: [], past: [], future: [], home: false } as never);

/** The inspector and the scene settings it shows: every store read they subscribe to. */
const reads = () => {
  const root = runComponent(Inspector, {});
  const [settings] = elementsIn(root.out);
  assert.ok(settings && 'scene' in settings.props);
  return [...root.reads, ...runComponent(settings.type as React.FC<object>, settings.props).reads];
};
/** What the reads give before and after moving the playhead to `frame`, where they differ. */
const changed = (frame: number) => {
  const rs = reads();
  const was = rs.map((r) => r());
  useStore.setState({ frame });
  return rs.flatMap((r, i) => (Object.is(r(), was[i]) ? [] : [[was[i], r()]]));
};

test("the playhead moving within a cue re-renders neither the inspector nor the scene's settings", () => {
  assert.deepEqual(changed(20), []);
  // Onto @a: the "+ full-stage shot @a" button changes, and that re-renders.
  assert.deepEqual(changed(100), [[null, 'a']]);
});

/** The words the scene's settings show, at the playhead's cue (@a, or the start) with these camera shots. */
const said = (camera: CameraShot[], frame = 100) => {
  const was = useStore.getState().doc;
  useStore.setState({ frame, doc: { ...was, lesson: { ...lesson, scenes: { s1: { ...lesson.scenes.s1, camera } } } } });
  try {
    const [settings] = elementsIn(runComponent(Inspector, {}).out);
    return text(runComponent(settings.type as React.FC<object>, settings.props).out);
  } finally {
    useStore.setState({ doc: was });
  }
};
const text = (n: unknown): string =>
  Array.isArray(n) ? n.map(text).join('') : typeof n === 'string' ? n : React.isValidElement(n) ? text((n.props as { children?: unknown }).children) : '';

test('a full-stage shot is offered at a cue with no shot yet; at one with a shot, a button sets that one back', () => {
  assert.match(said([]), /\+ full-stage shot @a/);
  // A second shot at @a would only hide the push-in there: the button sets that one back instead.
  const pushed = said([{ id: 'c1', cue: 'a', x: 500, y: 300, zoom: 2 }]);
  assert.doesNotMatch(pushed, /\+ full-stage shot/);
  assert.match(pushed, /Full stage @a/);
  // Zoom 1 off centre is not the full stage. Centred, there is nothing to set back.
  assert.match(said([{ id: 'c1', cue: 'a', x: 500, y: 300, zoom: 1 }]), /Full stage @a/);
  assert.doesNotMatch(said([{ id: 'c1', cue: 'a', x: 960, y: 540, zoom: 1 }]), /full.stage/i);
  // One at another cue leaves @a's offer.
  assert.match(said([{ id: 'c1', cue: null, x: 500, y: 300, zoom: 2 }]), /\+ full-stage shot @a/);
  // At the start, a shot stored with no cue at all, as a file written outside the editor can have it, is the start's.
  assert.match(said([{ id: 'c1', x: 500, y: 300, zoom: 2 } as CameraShot], 10), /Full stage at start/);
});

test("the Cue tab says what a cue's numbers are: the frame it lands on, and its offset in frames", () => {
  // A bare "@a f100 [0]" says nothing: each number has a label, a unit or a title. Parked on @a, the tab shows them.
  useStore.setState({ parked: 'a', frame: 100 });
  try {
    const t = canvasTarget(useStore.getState())!;
    const out = runComponent(CueTab, { t, scene: lesson.scenes.s1, onOpenElement: () => undefined }).out;
    const parts = elementsIn(out);
    const num = parts.find((e) => typeof e.props.onChange === 'function' && 'int' in e.props);
    assert.match(String(num?.props.title), /^Offset of @a in frames: a deliberate lead \(−\) or lag \(\+\)/);
    const at = parts.find((e) => e.props.className === 'tnum');
    assert.equal(at?.props.title, 'Lands at frame 100 of the scene, its offset included');
    assert.equal(parts.find((e) => text(e) === 'frames')?.props.title, 'frames');
    assert.match(text(out), /@a.*1 of 1/);
  } finally {
    useStore.setState({ parked: null, frame: 10 });
  }
});
