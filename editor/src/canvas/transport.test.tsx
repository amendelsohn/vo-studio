// The transport under the stage: what its time readout says, and its width.
// Run: node scripts/test.mjs editor/src/canvas/transport
import '../test-browser';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import React from 'react';
import type { LessonDoc } from '../../../src/doc/types';
import { canvasTarget, useStore } from '../store';
import { elementsIn, runComponent } from '../test-hooks';
import { Transport } from './Canvas';

// 544 frames: the last is f543, at 0:18.1.
const lesson = {
  version: 2, id: 'L', title: 'L', script: 'x.md', fps: 30, width: 1920, height: 1080, wpm: 150, order: ['s1'],
  scenes: { s1: { title: 'S1', background: { kind: 'color' }, camera: [], cues: { a: {} }, elements: [], timing: { source: 'clock', frames: { a: 500 }, end: 544, words: 0 } } },
  video: { defaultTransition: { kind: 'cut' }, transitions: {}, exclude: [], outro: false, inserts: [], endsFade: 0 },
} as unknown as LessonDoc;

/** The words in what a component returned. */
const text = (n: unknown): string =>
  Array.isArray(n) ? n.map(text).join('') : typeof n === 'string' || typeof n === 'number' ? String(n) : React.isValidElement(n) ? text((n.props as { children?: unknown }).children) : '';
/** The transport as it is drawn now. */
const transport = () => elementsIn(runComponent(Transport, { target: canvasTarget(useStore.getState())!, playing: false, player: { current: null }, view: 1, onView: () => {} }).out);
/** The readout as the transport shows it now, and where its slider is. */
const shown = () => {
  const els = transport();
  const tc = els.find((e) => e.props.className === 'tc');
  return { readout: text(tc?.props.children), slider: els.find((e) => e.type === 'input')?.props.value };
};

test('a scene shortened under the playhead (a longer tail undone) reads at its last frame, where the stage draws it', () => {
  useStore.setState({ doc: { lesson, script: null, library: { components: {}, layouts: {}, templates: {} } }, lessonId: 'L', sceneId: 's1', mode: 'stage', frame: 0, parked: null, baseEdit: false, selection: [], past: [], future: [], home: false } as never);
  useStore.getState().edit((d) => void (d.lesson!.scenes.s1.timing.end = 700));
  useStore.setState({ frame: 603 });
  assert.deepEqual(shown(), { readout: '0:20.1 / 0:23.3', slider: 603 });
  const title = () => transport().find((e) => e.props.className === 'tc')?.props.title;
  assert.equal(title(), '0:20.1 / 0:23.3 · frame 603');
  useStore.getState().undo();
  assert.equal(useStore.getState().frame, 603);
  assert.deepEqual(shown(), { readout: '0:18.1 / 0:18.1', slider: 543 });
  assert.equal(title(), '0:18.1 / 0:18.1 · frame 543');
  // Parked on a cue, what it says past the cue is counted from there too: in the title, the readout keeping to the
  // time so it keeps one width.
  useStore.setState({ parked: 'a' });
  assert.deepEqual(shown(), { readout: '0:18.1 / 0:18.1', slider: 543 });
  assert.equal(title(), '0:18.1 / 0:18.1 · frame 543 · @a +43f, its moves done');
  // The time in a span of its own, kept to one line.
  assert.equal(text(transport().find((e) => e.props.className === 'tc-now')?.props.children), '0:18.1 / 0:18.1');
});

test('the base-mode button keeps one width across its labels: the sizers set it unseen, the one it shows on top and in its title', () => {
  const button = () => transport().find((e) => typeof e.props.className === 'string' && e.props.className.includes('modebtn'))!;
  const label = () => {
    const b = elementsIn(button().props.children as React.ReactNode);
    const sizers = b.filter((e) => e.props.className === 'sizer');
    assert.deepEqual(sizers.map((e) => [text(e.props.children), e.props['aria-hidden']]), [['Base mode', 'true'], ['at Start', 'true'], ['Editing @deals', 'true']]);
    const shown = text(b.find((e) => e.props.className === 'label')?.props.children);
    assert.ok(String(button().props.title).startsWith(`${shown}. `));
    return shown;
  };
  useStore.setState({ parked: null, baseEdit: false, frame: 10 });
  // Before the first cue: the scene's start, as the Cue tab calls it, said as a state ("at"), not a command.
  assert.equal(label(), 'at Start');
  useStore.setState({ frame: 520 });
  assert.equal(label(), 'Editing @a');
  useStore.setState({ baseEdit: true });
  assert.equal(label(), 'Base mode');
  // What the short label leaves out is in the title.
  assert.match(String(button().props.title), /its moves hidden/);
  useStore.setState({ baseEdit: false });
});

test('with one selected that is not on yet at the cue, the pill says its edits go to its entrance, not a move', () => {
  const two = { ...lesson.scenes.s1, cues: { a: {}, b: {} }, timing: { ...lesson.scenes.s1.timing, frames: { a: 100, b: 500 } } };
  const later = { id: 'later', type: 'text', x: 0, y: 0, w: 10, h: 10, rotation: 0, scale: 1, opacity: 1, text: 'x', enter: { cue: 'b', preset: 'none' } };
  const on = { ...later, id: 'on', enter: undefined };
  const doc = { ...lesson, scenes: { s1: { ...two, elements: [later, on] } } } as unknown as LessonDoc;
  useStore.setState({ doc: { lesson: doc, script: null, library: { components: {}, layouts: {}, templates: {} } }, frame: 100, parked: 'a', baseEdit: false, selection: ['later'] } as never);
  const button = () => transport().find((e) => typeof e.props.className === 'string' && e.props.className.includes('modebtn'))!;
  assert.equal(button().props.className, 'small modebtn editing elsewhere');
  assert.equal(button().props.title, "Editing @a. Moves record at this cue, but the selection isn't on yet: its edits change its entrance (@b). B turns base mode on instead: edits change the base state, its moves hidden.");
  // One on at the cue: the cue's own story.
  useStore.setState({ selection: ['on'] });
  assert.equal(button().props.className, 'small modebtn editing');
  assert.match(String(button().props.title), /^Editing @a\. Edits are recorded as a move at this cue\./);
  useStore.setState({ doc: { lesson, script: null, library: { components: {}, layouts: {}, templates: {} } }, parked: null, selection: [] } as never);
});

const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'styles.css'), 'utf8');
const rule = (sel: string) => new RegExp(`^${sel.replace(/[.[\]'()>]/g, '\\$&')} \\{([^}]*)\\}`, 'm').exec(css)?.[1] ?? '';

test('the readout keeps one width as the playhead moves, so the slider beside it does: the time only, tabular, on one line', () => {
  assert.match(rule('.tc'), /font-variant-numeric: tabular-nums;/);
  assert.match(rule('.tc-now'), /white-space: nowrap;/);
  // "9:59.9 / 9:59.9" at one width: the frame and a park's cue are in its title, so a park never widens it.
  assert.match(rule('.transport .tc'), /flex: none; width: 14\.5ch;/);
  assert.match(rule('.transport .tc'), /overflow: hidden; text-overflow: ellipsis;/);
});

test('the transport row: the slider never under 72px and laid out at 96px before a park\'s note has room, the buttons and zoom never squeezed, and what does not fit going under', () => {
  assert.match(rule(".transport input[type='range']"), /flex: 1 1 96px; min-width: 72px;/);
  assert.match(rule('.transport > button, .transport > select'), /flex: none; white-space: nowrap;/);
  assert.match(rule('.transport'), /flex-wrap: wrap; justify-content: flex-end;/);
  // The base-mode button's labels share one grid cell; the sizers bold, as Editing is, so it doesn't widen it.
  assert.match(rule('.transport .modebtn > span'), /grid-area: 1 \/ 1;/);
  assert.match(rule('.transport .modebtn > .sizer'), /visibility: hidden; font-weight: 700;/);
  assert.match(rule('.transport .modebtn > .label'), /width: 0; min-width: 100%;/);
});

const stageCss = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'stage-layout.css'), 'utf8');

test('the transport is defined once, in styles.css: every control in the row one 28px pill, its select the one pill select', () => {
  assert.match(rule('.transport > button'), /height: 28px; border-radius: var\(--r-pill\);/);
  assert.match(rule('select.pill'), /height: 28px; padding: 0 8px 0 12px; border-color: transparent; border-radius: var\(--r-pill\);/);
  // Its select is a select.pill, which sets the height and radius: the transport doesn't say them again.
  assert.doesNotMatch(rule('.transport > button, .transport > select'), /height|border-radius/);
  // Stage's stylesheet once restated it (height, radius, a second select padding, a second readout width).
  assert.doesNotMatch(stageCss, /^\.transport (> (button|select)|\.tc|input)/m);
  // The scrubber's thumb is the playhead's amber, as every slider's is.
  assert.match(rule("input[type='checkbox'], input[type='range']"), /accent-color: var\(--accent\);/);
});
