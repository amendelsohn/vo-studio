// The element editor says where an edit goes one way (edits-where.ts): its chip and tooltip, the Timing hint, and a
// Pulse or Frame it that is off while the element isn't on at the parked cue. The inspector run with stand-in hooks
// against the real store. Run: node scripts/test.mjs editor/src/inspector-where
import './test-browser';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import React from 'react';
import type { DocElement, LessonDoc } from '../../src/doc/types';
import { Inspector } from './panels/Inspector';
import { useStore } from './store';
import { elementsIn, runComponent } from './test-hooks';

const open = (el: DocElement, parked: string | null, frame: number) => {
  const lesson = {
    version: 2, id: 'L', title: 'L', script: 'x.md', fps: 30, width: 1920, height: 1080, wpm: 150, order: ['s1'],
    scenes: { s1: { title: 'S1', background: { kind: 'color' }, camera: [], cues: { deals: {}, paid: {}, worth: {} }, elements: [el], timing: { source: 'clock', frames: { deals: 86, paid: 566, worth: 1039 }, end: 1170, words: 0 } } },
    video: { defaultTransition: { kind: 'cut' }, transitions: {}, exclude: [], outro: false, inserts: [], endsFade: 0 },
  } as unknown as LessonDoc;
  useStore.setState({ doc: { lesson, script: null, library: { components: {}, layouts: {}, templates: {} } }, lessonId: 'L', sceneId: 's1', mode: 'stage', frame, parked, baseEdit: false, selection: [el.id], assetPick: null, past: [], future: [], home: false } as never);
};
type El = React.ReactElement<Record<string, unknown>>;
const run = (el: El) => elementsIn(runComponent(el.type as React.FC<object>, el.props).out);
const named = (els: El[], name: string) => els.filter((e) => (e.type as { name?: string }).name === name);
const text = (n: unknown): string =>
  Array.isArray(n) ? n.map(text).join('') : typeof n === 'string' || typeof n === 'number' ? String(n) : React.isValidElement(n) ? text((n.props as { children?: unknown }).children) : '';
const inspector = () => run(named(elementsIn(runComponent(Inspector, {}).out), 'ElementInspector')[0]);
/** The state line: its words, then the cue it names as a cue pill. */
const chip = (els: El[]) => els.find((e) => typeof e.props.className === 'string' && /^el-state\b/.test(e.props.className))!;
const pill = (c: El) => elementsIn([c.props.children].flat(3) as React.ReactNode).find((e) => /^chip cue/.test(String(e.props.className)));
/** The line under it: why, and what to do instead. */
const why = (els: El[]) => els.find((e) => typeof e.props.className === 'string' && /\bel-why\b/.test(e.props.className));
const el = (extra: object) => ({ id: 'ap', type: 'text', x: 960, y: 944, w: 800, h: 128, rotation: 0, scale: 1, opacity: 1, text: 'COUNT = 1', ...extra }) as DocElement;

test('parked on @deals, one that comes on at @worth: the chip names its entrance, Pulse and Frame it are off and say why', () => {
  open(el({ enter: { cue: 'worth', preset: 'none' } }), 'deals', 86);
  const els = inspector();
  const c = chip(els);
  assert.equal(text(c.props.children), 'edits its entrance@worth');
  // Only the cue's name is a pill; the words are words.
  assert.equal(pill(c)!.props.className, 'chip cue');
  assert.equal(text(pill(c)!.props.children), '@worth');
  assert.equal(c.props.title, 'It comes on at @worth, after @deals: edits change how it looks as it comes on, not a move at @deals');
  // The reason, once, under the chip; not again under Timing.
  const w = why(els)!;
  assert.equal(text(w.props.children), 'Not on yet at @deals.');
  assert.equal(els.filter((e) => /\bhint\b/.test(String(e.props.className)) && /Not on yet at @deals/.test(text(e.props.children))).length, 1);
  assert.ok(!els.some((e) => text(e.props.children) === 'Park on a cue to record a move.'), 'no "park on a cue" while parked');
  // Off, but focusable: aria-disabled and a click that does nothing, its reason the line under the chip.
  const frameIt = els.find((e) => e.props['aria-label'] === 'Frame it @deals')!;
  assert.equal(frameIt.props.disabled, undefined);
  assert.equal(frameIt.props['aria-disabled'], true);
  assert.equal(frameIt.props['aria-describedby'], w.props.id);
  assert.match(String(frameIt.props.title), /^Not on screen at @deals: it comes on at @worth/);
  const pulses = named(els, 'Pulses')[0];
  assert.equal(pulses.props.describedBy, w.props.id);
  const pulse = run(pulses).find((e) => e.type === 'button' && /Pulse/.test(text(e.props.children)))!;
  assert.equal(pulse.props['aria-disabled'], true);
  assert.equal(pulse.props['aria-describedby'], w.props.id);
  assert.match(String(pulse.props.title), /^Not on screen at @deals/);
  const before = JSON.stringify(useStore.getState().doc.lesson);
  (frameIt.props.onClick as () => void)();
  (pulse.props.onClick as () => void)();
  assert.equal(JSON.stringify(useStore.getState().doc.lesson), before, 'their clicks do nothing');
});

test('parked on @deals, one on there: the chip is the cue\'s, moves record there, Pulse and Frame it are on', () => {
  open(el({}), 'deals', 86);
  const els = inspector();
  const c = chip(els);
  assert.equal(text(c.props.children), 'editing@deals');
  assert.equal(pill(c)!.props.className, 'chip cue editing');
  // The chip says it: no line under it, and no "Moves record at" under Timing saying it again.
  assert.equal(why(els), undefined);
  assert.ok(!els.some((e) => /Moves record at/.test(text(e.props.children))));
  const frameIt = els.find((e) => e.props['aria-label'] === 'Frame it @deals')!;
  assert.equal(frameIt.props['aria-disabled'], undefined);
  assert.equal(frameIt.props['aria-describedby'], undefined);
  const pulse = run(named(els, 'Pulses')[0]).find((e) => e.type === 'button' && /Pulse/.test(text(e.props.children)))!;
  assert.equal(pulse.props['aria-disabled'], undefined);
});

test('at Start: the chip says at Start, as the transport does', () => {
  open(el({}), null, 0);
  const els = inspector();
  assert.equal(text(chip(els).props.children), 'at Start');
  assert.equal(text(why(els)!.props.children), 'Park on a cue to record a move.');
});

test('the toolbar: one Tab stop, its lock and hide named the same whichever way they are set, its groups split by hairlines', () => {
  for (const locked of [false, true]) {
    open(el({ locked, hidden: locked }), 'deals', 86);
    const els = inspector();
    const bar = els.find((e) => e.props['aria-label'] === 'Element actions')!;
    assert.equal(bar.props.role, 'toolbar');
    assert.equal(typeof bar.props.onKeyDown, 'function');
    const kids = elementsIn([bar.props.children].flat(3) as React.ReactNode);
    const toggles = kids.filter((e) => typeof e.props.label === 'string');
    assert.deepEqual(toggles.map((e) => e.props.label), ['Lock', 'Hide']);
    const stops = els.filter((e) => e.props.tabIndex !== undefined && (e.props['aria-label'] || e.props.label)).map((e) => e.props.tabIndex);
    assert.deepEqual(stops, [0, -1, -1, -1, -1, -1, -1], 'Frame it, then the rest out of the Tab order');
    assert.equal(kids.filter((e) => e.props.className === 'tb-sep').length, 3);
  }
});
